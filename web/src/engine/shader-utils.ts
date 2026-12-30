import * as THREE from 'three'
import { BlendFunction, Effect } from 'postprocessing'

type CompileCallback = THREE.Material['onBeforeCompile']

/**
 * Safely chains a custom shader patch onto a material's existing `onBeforeCompile`
 * and `customProgramCacheKey` without clobbering CSM or prior patches.
 */
export function chainOnBeforeCompile(
  mat: THREE.Material,
  cacheKeySuffix: string,
  patchFn: (
    shader: THREE.WebGLProgramParametersWithUniforms,
    renderer: THREE.WebGLRenderer,
  ) => void,
): void {
  const prevCompile: CompileCallback = mat.onBeforeCompile
  const prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey() : ''
  mat.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) {
      prevCompile.call(mat, shader, renderer)
    }
    patchFn(shader, renderer)
  }
  mat.customProgramCacheKey = () =>
    prevKey ? `${prevKey}|${cacheKeySuffix}` : cacheKeySuffix
  mat.needsUpdate = true
}

const VALUE_MODE_FRAG = /* glsl */ `
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  float luma = dot(inputColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  outputColor = vec4(vec3(luma), inputColor.a);
}
`

export class ValueModeEffect extends Effect {
  constructor() {
    super('ValueModeEffect', VALUE_MODE_FRAG, {
      blendFunction: BlendFunction.NORMAL,
    })
    this.blendMode.opacity.value = 0.0
  }
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/**
 * Generates a 32x32x32 sRGB Vice Coast filmic LUT3D (128 KiB VRAM):
 * gentle contrast S-curve, cool cobalt shadow fill, warm golden highlight lift,
 * and modest vibrance without clipping Corsa Red.
 */
export function createViceCoastLut3D(size = 32): THREE.Data3DTexture {
  const data = new Uint8Array(size * size * size * 4)
  const inv = 1 / (size - 1)
  let ptr = 0

  for (let b = 0; b < size; b++) {
    const bin = b * inv
    for (let g = 0; g < size; g++) {
      const gin = g * inv
      for (let r = 0; r < size; r++) {
        const rin = r * inv

        const sCurve = (x: number): number => {
          const lifted = x * 0.992 + 0.004
          const centered = lifted - 0.48
          return clamp01(0.48 + centered * (1.07 - 0.14 * centered * centered * 4.0))
        }

        let cr = sCurve(rin)
        let cg = sCurve(gin)
        let cb = sCurve(bin)

        const luma = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb
        const shadowW = Math.pow(1 - smoothstep(0.0, 0.46, luma), 1.35)
        const highW = smoothstep(0.40, 0.94, luma)

        cr += -0.010 * shadowW + 0.024 * highW
        cg += 0.004 * shadowW + 0.008 * highW
        cb += 0.024 * shadowW - 0.018 * highW

        const maxC = Math.max(cr, cg, cb)
        const minC = Math.min(cr, cg, cb)
        const sat = maxC - minC
        const vib = 0.08 * (1 - sat)
        const gLuma = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb
        cr = gLuma + (cr - gLuma) * (1 + vib)
        cg = gLuma + (cg - gLuma) * (1 + vib)
        cb = gLuma + (cb - gLuma) * (1 + vib)

        data[ptr++] = Math.round(clamp01(cr) * 255)
        data[ptr++] = Math.round(clamp01(cg) * 255)
        data[ptr++] = Math.round(clamp01(cb) * 255)
        data[ptr++] = 255
      }
    }
  }

  const tex = new THREE.Data3DTexture(data, size, size, size)
  tex.format = THREE.RGBAFormat
  tex.type = THREE.UnsignedByteType
  tex.minFilter = THREE.LinearFilter
  tex.magFilter = THREE.LinearFilter
  tex.unpackAlignment = 1
  tex.flipY = false
  tex.generateMipmaps = false
  tex.needsUpdate = true
  return tex
}

const ROUGHNESS_AOV_VERT = /* glsl */ `
uniform mat3 uUvTransform;
varying vec2 vAovUv;
void main() {
  vec3 uvTransformed = uUvTransform * vec3(uv, 1.0);
  vAovUv = uvTransformed.xy;
  vec4 mvPosition = vec4(position, 1.0);
  #ifdef USE_INSTANCING
    mvPosition = instanceMatrix * mvPosition;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * mvPosition;
}
`

const ROUGHNESS_AOV_FRAG = /* glsl */ `
uniform float uRoughness;
uniform float uMetalness;
uniform float uHasRoughMap;
uniform float uHasMetalMap;
uniform sampler2D uRoughnessMap;
uniform sampler2D uMetalnessMap;
varying vec2 vAovUv;
void main() {
  float rough = uRoughness;
  if (uHasRoughMap > 0.5) {
    rough *= texture2D(uRoughnessMap, vAovUv).g;
  }
  float metal = uMetalness;
  if (uHasMetalMap > 0.5) {
    metal *= texture2D(uMetalnessMap, vAovUv).b;
  }
  gl_FragColor = vec4(clamp(rough, 0.0, 1.0), clamp(metal, 0.0, 1.0), 0.18, 1.0);
}
`

export function createRoughnessAovMaterialCache(): {
  get: (src: THREE.Material) => THREE.ShaderMaterial
  dispose: () => void
} {
  const cache = new Map<THREE.Material, THREE.ShaderMaterial>()
  const dummyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  dummyTex.needsUpdate = true

  const get = (src: THREE.Material): THREE.ShaderMaterial => {
    const existing = cache.get(src)
    if (existing) return existing

    let roughness = 0.7
    let metalness = 0.0
    let roughMap: THREE.Texture | null = null
    let metalMap: THREE.Texture | null = null
    const uvMatrix = new THREE.Matrix3()

    if (src instanceof THREE.MeshStandardMaterial || src instanceof THREE.MeshPhysicalMaterial) {
      roughness = src.roughness
      metalness = src.metalness
      roughMap = src.roughnessMap
      metalMap = src.metalnessMap
      const refMap = roughMap ?? metalMap ?? src.map
      if (refMap) {
        refMap.updateMatrix()
        uvMatrix.copy(refMap.matrix)
      }
    }

    const mat = new THREE.ShaderMaterial({
      vertexShader: ROUGHNESS_AOV_VERT,
      fragmentShader: ROUGHNESS_AOV_FRAG,
      uniforms: {
        uUvTransform: { value: uvMatrix },
        uRoughness: { value: roughness },
        uMetalness: { value: metalness },
        uHasRoughMap: { value: roughMap ? 1.0 : 0.0 },
        uHasMetalMap: { value: metalMap ? 1.0 : 0.0 },
        uRoughnessMap: { value: roughMap ?? dummyTex },
        uMetalnessMap: { value: metalMap ?? dummyTex },
      },
      side: src.side,
    })
    cache.set(src, mat)
    return mat
  }

  return {
    get,
    dispose: () => {
      for (const m of cache.values()) m.dispose()
      cache.clear()
      dummyTex.dispose()
    },
  }
}

export function createCalibrationRig(setupMaterial: (mat: THREE.Material) => void): {
  group: THREE.Group
  dispose: () => void
} {
  const group = new THREE.Group()
  group.name = 'lookdev_calibration_rig'
  group.visible = false

  const sphereGeo = new THREE.SphereGeometry(0.36, 48, 32)
  const pedestalGeo = new THREE.CylinderGeometry(0.22, 0.26, 0.55, 24)
  const pedestalMat = new THREE.MeshStandardMaterial({
    color: 0x2b303a,
    roughness: 0.78,
    metalness: 0.1,
  })
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xe6eaf0,
    metalness: 1.0,
    roughness: 0.06,
  })
  const greyMat = new THREE.MeshStandardMaterial({
    color: 0x808080,
    metalness: 0.0,
    roughness: 0.85,
  })
  const corsaMat = new THREE.MeshPhysicalMaterial({
    color: 0xc81d25,
    metalness: 0.15,
    roughness: 0.30,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
  })

  const mats: THREE.Material[] = [pedestalMat, chromeMat, greyMat, corsaMat]
  for (const m of mats) {
    setupMaterial(m)
  }

  const specs: Array<{ name: string; x: number; mat: THREE.Material }> = [
    { name: 'calib_chrome', x: -0.95, mat: chromeMat },
    { name: 'calib_grey50', x: 0.0, mat: greyMat },
    { name: 'calib_corsa_clearcoat', x: 0.95, mat: corsaMat },
  ]

  for (const spec of specs) {
    const pedestal = new THREE.Mesh(pedestalGeo, pedestalMat)
    pedestal.name = `${spec.name}_pedestal`
    pedestal.position.set(spec.x, 0.275, 0)
    pedestal.castShadow = true
    pedestal.receiveShadow = true
    group.add(pedestal)

    const sphere = new THREE.Mesh(sphereGeo, spec.mat)
    sphere.name = spec.name
    sphere.position.set(spec.x, 0.91, 0)
    sphere.castShadow = true
    sphere.receiveShadow = true
    group.add(sphere)
  }

  return {
    group,
    dispose: () => {
      sphereGeo.dispose()
      pedestalGeo.dispose()
      for (const m of mats) m.dispose()
    },
  }
}
