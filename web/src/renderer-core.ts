import * as THREE from 'three'
import { CSM } from 'three/examples/jsm/csm/CSM.js'
import {
  BlendFunction,
  BloomEffect,
  Effect,
  EffectComposer,
  EffectPass,
  LUT3DEffect,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing'
// @ts-expect-error -- n8ao@2.1.2 ships no TypeScript declaration (.d.ts) files
import { N8AOPostPass } from 'n8ao'

export type QualityTier = 'low' | 'medium' | 'high'
export type RenderMode = 'beauty' | 'clay' | 'value' | 'roughness' | 'normal'

export interface RenderPipelineOptions {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  initialSunDir?: THREE.Vector3
  bloomThreshold?: number
  bloomIntensity?: number
}

export interface RenderPipelineHandle {
  csm: CSM
  composer: EffectComposer
  setupMaterial: (mat: THREE.Material) => void
  updateSunDirection: (
    dir: THREE.Vector3,
    color?: THREE.ColorRepresentation,
    intensity?: number,
  ) => void
  setNightMix: (mix01: number) => void
  setRenderMode: (mode: RenderMode) => void
  setCalibrationRig: (visible: boolean, x?: number, y?: number, z?: number) => void
  applyQuality: (tier: QualityTier) => void
  resize: (width: number, height: number) => void
  render: () => void
  getRenderMode: () => RenderMode
  getExtraVramBytes: () => number
  dispose: () => void
}

interface N8AOConfiguration {
  halfRes: boolean
  aoSamples: number
  denoiseSamples: number
  aoRadius: number
  intensity: number
  distanceFalloff: number
  gammaCorrection: boolean
  transparencyAware: boolean
}

interface N8AOPostPassHandle {
  enabled: boolean
  configuration: N8AOConfiguration
  setSize: (width: number, height: number) => void
  writeTargetInternal?: THREE.WebGLRenderTarget
  readTargetInternal?: THREE.WebGLRenderTarget
  outputTargetInternal?: THREE.WebGLRenderTarget
  accumulationRenderTarget?: THREE.WebGLRenderTarget
  depthDownsampleTarget?: { dispose: () => void } | null
  transparencyRenderTargetDWFalse?: THREE.WebGLRenderTarget | null
  transparencyRenderTargetDWTrue?: THREE.WebGLRenderTarget | null
  dispose?: () => void
}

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

class ValueModeEffect extends Effect {
  constructor() {
    super('ValueModeEffect', VALUE_MODE_FRAG, {
      blendFunction: BlendFunction.NORMAL,
    })
    this.blendMode.opacity.value = 0.0
  }
}

function clamp01(v: number): number {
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
function createViceCoastLut3D(size = 32): THREE.Data3DTexture {
  const data = new Uint8Array(size * size * size * 4)
  const inv = 1 / (size - 1)
  let ptr = 0

  for (let b = 0; b < size; b++) {
    const bin = b * inv
    for (let g = 0; g < size; g++) {
      const gin = g * inv
      for (let r = 0; r < size; r++) {
        const rin = r * inv

        // Subtle filmic S-curve around mid-grey pivot (0.48).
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

        // Cool cobalt-teal shadow fill + warm golden highlight lift.
        cr += -0.010 * shadowW + 0.024 * highW
        cg += 0.004 * shadowW + 0.008 * highW
        cb += 0.024 * shadowW - 0.018 * highW

        // Gentle vibrance boost preserving near-clipped primaries.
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

function createCalibrationRig(setupMaterial: (mat: THREE.Material) => void): {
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

export function createRenderPipeline(options: RenderPipelineOptions): RenderPipelineHandle {
  const { renderer, scene, camera } = options
  const initialSunTowardSky = (options.initialSunDir?.clone() ?? new THREE.Vector3(0.65, 0.34, -0.68)).normalize()
  const csmCascades = 3

  // Fixed 3-cascade CSM so shader defines stay stable across quality switches.
  const csm = new CSM({
    maxFar: 110,
    cascades: csmCascades,
    mode: 'practical',
    parent: scene,
    shadowMapSize: 2048,
    shadowBias: -0.00025,
    lightDirection: initialSunTowardSky.clone().negate(),
    lightIntensity: 3.0,
    lightNear: 1,
    lightFar: 220,
    lightMargin: 80,
    camera,
  })
  for (const light of csm.lights) {
    light.shadow.normalBias = 0.03
  }

  // Fallback non-shadow directional light visible only on tier === 'low'.
  const lowSunLight = new THREE.DirectionalLight(0xffffff, 3.0)
  lowSunLight.castShadow = false
  lowSunLight.visible = false
  lowSunLight.position.copy(initialSunTowardSky).multiplyScalar(80)
  scene.add(lowSunLight)

  const csmMaterials = new Set<THREE.Material>()
  const setupMaterial = (mat: THREE.Material): void => {
    if (csmMaterials.has(mat)) return
    if (
      !(mat instanceof THREE.MeshStandardMaterial) &&
      !(mat instanceof THREE.MeshPhysicalMaterial)
    ) {
      return
    }
    csmMaterials.add(mat)

    const prevCompile: CompileCallback = mat.onBeforeCompile
    const prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey() : ''
    csm.setupMaterial(mat)
    const csmCompile: CompileCallback = mat.onBeforeCompile

    mat.onBeforeCompile = (shader, gl) => {
      if (csmCompile) {
        csmCompile.call(mat, shader, gl)
      }
      if (prevCompile) {
        prevCompile.call(mat, shader, gl)
      }
    }
    mat.customProgramCacheKey = () =>
      prevKey ? `${prevKey}|csm${csmCascades}` : `csm${csmCascades}`
    mat.needsUpdate = true
  }

  // Post-processing pipeline (HalfFloat, multisampling: 0 for N8AO depth reconstruction).
  const initialSize = renderer.getSize(new THREE.Vector2())
  const initW = Math.max(1, Math.floor(initialSize.x))
  const initH = Math.max(1, Math.floor(initialSize.y))

  const composer = new EffectComposer(renderer, {
    frameBufferType: THREE.HalfFloatType,
    multisampling: 0,
  })

  const renderPass = new RenderPass(scene, camera)
  const n8aoPass = new N8AOPostPass(scene, camera, initW, initH) as unknown as N8AOPostPassHandle
  n8aoPass.configuration.halfRes = true
  n8aoPass.configuration.aoSamples = 16
  n8aoPass.configuration.denoiseSamples = 8
  n8aoPass.configuration.aoRadius = 1.6
  n8aoPass.configuration.intensity = 2.2
  n8aoPass.configuration.distanceFalloff = 1.0
  n8aoPass.configuration.gammaCorrection = false

  const lutTex = createViceCoastLut3D(32)
  const bloomEffect = new BloomEffect({
    mipmapBlur: true,
    luminanceThreshold: options.bloomThreshold ?? 1.55,
    intensity: options.bloomIntensity ?? 0.45,
    blendFunction: BlendFunction.ADD,
  })
  const vignetteEffect = new VignetteEffect({
    offset: 0.34,
    darkness: 0.24,
  })
  const toneMappingEffect = new ToneMappingEffect({
    mode: ToneMappingMode.ACES_FILMIC,
  })
  const lutEffect = new LUT3DEffect(lutTex, {
    tetrahedralInterpolation: true,
    blendFunction: BlendFunction.NORMAL,
  })
  const valueEffect = new ValueModeEffect()
  const smaaEffect = new SMAAEffect({
    preset: SMAAPreset.MEDIUM,
  })

  // Keep SMAA in its own final pass because EffectPass sorts CONVOLUTION|DEPTH effects first.
  const gradePass = new EffectPass(
    camera,
    bloomEffect,
    vignetteEffect,
    toneMappingEffect,
    lutEffect,
    valueEffect,
  )
  const smaaPass = new EffectPass(camera, smaaEffect)

  composer.addPass(renderPass)
  composer.addPass(n8aoPass as unknown as RenderPass)
  composer.addPass(gradePass)
  composer.addPass(smaaPass)

  // AOV override materials.
  const clayMat = new THREE.MeshStandardMaterial({
    color: 0xb8b8b8,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.35,
    vertexColors: false,
  })
  setupMaterial(clayMat)
  chainOnBeforeCompile(clayMat, 'clay-no-instance-color', (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      '/* clay override: ignore vertex/instance color */',
    )
  })
  const normalMat = new THREE.MeshNormalMaterial({ side: THREE.FrontSide })
  const roughnessMatCache = new Map<THREE.Material, THREE.ShaderMaterial>()
  const dummyTex = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
  dummyTex.needsUpdate = true
  const savedMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>()

  const getRoughnessOverride = (src: THREE.Material): THREE.ShaderMaterial => {
    const existing = roughnessMatCache.get(src)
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
    roughnessMatCache.set(src, mat)
    return mat
  }

  const calibrationRig = createCalibrationRig(setupMaterial)
  scene.add(calibrationRig.group)

  let activeTier: QualityTier = 'high'
  let activeMode: RenderMode = 'beauty'
  let baseLutOpacity = 1.0
  let currentNightMix = 0.0
  let viewportW = initW
  let viewportH = initH
  let activeShadowMapSize = 2048
  const tmpSunDir = new THREE.Vector3()

  const restoreBeautyMaterials = (): void => {
    for (const [mesh, original] of savedMaterials.entries()) {
      mesh.material = original
    }
    savedMaterials.clear()
  }

  const shouldOverrideForAov = (mesh: THREE.Mesh): boolean => {
    if (mesh.userData?.isSky || mesh.userData?.skipAov) return false
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    if (!mat) return false
    if (mat.transparent) return false
    if (
      mat instanceof THREE.MeshStandardMaterial ||
      mat instanceof THREE.MeshPhysicalMaterial ||
      mat instanceof THREE.MeshBasicMaterial ||
      mat instanceof THREE.MeshLambertMaterial ||
      mat instanceof THREE.MeshPhongMaterial
    ) {
      return true
    }
    return false
  }

  const setRenderMode = (mode: RenderMode): void => {
    if (mode === activeMode) return

    if (activeMode !== 'beauty' && activeMode !== 'value') {
      restoreBeautyMaterials()
    }
    activeMode = mode

    if (mode === 'beauty') {
      valueEffect.blendMode.opacity.value = 0.0
      lutEffect.blendMode.opacity.value = baseLutOpacity
      return
    }

    if (mode === 'value') {
      valueEffect.blendMode.opacity.value = 1.0
      lutEffect.blendMode.opacity.value = 0.0
      return
    }

    // Geometry-overridden diagnostic AOVs: disable filmic LUT & value pass.
    valueEffect.blendMode.opacity.value = 0.0
    lutEffect.blendMode.opacity.value = 0.0

    scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return
      if (!shouldOverrideForAov(obj)) return
      savedMaterials.set(obj, obj.material)
      if (mode === 'clay') {
        obj.material = clayMat
      } else if (mode === 'normal') {
        obj.material = normalMat
      } else if (mode === 'roughness') {
        if (Array.isArray(obj.material)) {
          obj.material = obj.material.map((m) => getRoughnessOverride(m))
        } else {
          obj.material = getRoughnessOverride(obj.material)
        }
      }
    })
  }

  const getActiveCascades = (tier: QualityTier): number =>
    tier === 'high' ? csmCascades : tier === 'medium' ? 2 : 0

  const syncActiveCascadeBreaks = (): void => {
    if (activeTier !== 'medium' || csm.breaks.length < 2) return
    // Keep cascade 0..1 shadow frustums crisp, but extend cascade 1's shader
    // break past shadowFar so fragments beyond cascade 1 still receive
    // directional sunlight (unshadowed outside frustum) while cascade 2 is off.
    const b0 = csm.breaks[0]
    csm.breaks[1] = 100.0
    if (csm.breaks.length > 2) csm.breaks[2] = 100.0
    csm.shaders.forEach((shader) => {
      const breaksUniform = (shader as { uniforms?: { CSM_cascades?: { value?: THREE.Vector2[] } } } | null)
        ?.uniforms?.CSM_cascades?.value
      if (!breaksUniform || breaksUniform.length < 2) return
      breaksUniform[0].set(0, b0)
      breaksUniform[1].set(b0, 100.0)
      if (breaksUniform.length > 2) breaksUniform[2].set(100.0, 100.0)
    })
  }

  const updateSunDirection = (
    dir: THREE.Vector3,
    color?: THREE.ColorRepresentation,
    intensity?: number,
  ): void => {
    tmpSunDir.copy(dir).normalize()
    csm.lightDirection.copy(tmpSunDir).negate()
    lowSunLight.position.copy(tmpSunDir).multiplyScalar(80)

    const activeCascades = getActiveCascades(activeTier)
    for (let i = 0; i < csm.lights.length; i++) {
      const light = csm.lights[i]
      const lightEnabled = i < activeCascades
      if (color !== undefined) light.color.set(color)
      if (intensity !== undefined) light.intensity = intensity
      light.visible = lightEnabled
      light.castShadow = lightEnabled
    }
    if (color !== undefined) lowSunLight.color.set(color)
    if (intensity !== undefined) lowSunLight.intensity = intensity
    lowSunLight.visible = activeTier === 'low'
  }

  const setNightMix = (mix01: number): void => {
    const m = clamp01(mix01)
    currentNightMix = m
    // Preserve crisp golden LUT during daytime/sunset; ease back subtly at night.
    baseLutOpacity = 1.0 - m * 0.42
    if (activeMode === 'beauty') {
      lutEffect.blendMode.opacity.value = baseLutOpacity
    }
    if (activeTier === 'high') {
      vignetteEffect.blendMode.opacity.value = 1.0
      vignetteEffect.darkness = 0.24 + m * 0.07
    } else {
      vignetteEffect.blendMode.opacity.value = 0.0
    }
  }

  const setCalibrationRig = (visible: boolean, x?: number, y?: number, z?: number): void => {
    calibrationRig.group.visible = visible
    if (x !== undefined || y !== undefined || z !== undefined) {
      calibrationRig.group.position.set(
        x ?? calibrationRig.group.position.x,
        y ?? calibrationRig.group.position.y,
        z ?? calibrationRig.group.position.z,
      )
    }
  }

  const applyQuality = (tier: QualityTier): void => {
    activeTier = tier
    const dprCap = tier === 'low' ? 1.0 : tier === 'medium' ? 1.5 : 2.0
    const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    renderer.setPixelRatio(Math.min(rawDpr, dprCap))

    const useComposer = tier !== 'low'
    const activeCascades = getActiveCascades(tier)
    renderer.shadowMap.enabled = useComposer
    lowSunLight.visible = !useComposer

    const targetMapSize = tier === 'high' ? 2048 : 1024
    activeShadowMapSize = useComposer ? targetMapSize : 0
    csm.shadowMapSize = targetMapSize

    for (let i = 0; i < csm.lights.length; i++) {
      const light = csm.lights[i]
      const lightEnabled = i < activeCascades
      light.visible = lightEnabled
      light.castShadow = lightEnabled
      if (lightEnabled && (light.shadow.mapSize.x !== targetMapSize || light.shadow.mapSize.y !== targetMapSize)) {
        light.shadow.mapSize.set(targetMapSize, targetMapSize)
        if (light.shadow.map) {
          light.shadow.map.dispose()
          light.shadow.map = null
        }
      } else if (!lightEnabled && light.shadow.map) {
        light.shadow.map.dispose()
        light.shadow.map = null
      }
    }

    if (tier === 'high') {
      vignetteEffect.blendMode.opacity.value = 1.0
      vignetteEffect.darkness = 0.24 + currentNightMix * 0.07
    } else {
      vignetteEffect.blendMode.opacity.value = 0.0
    }

    n8aoPass.enabled = useComposer
    if (useComposer) {
      n8aoPass.configuration.aoSamples = tier === 'high' ? 16 : 8
      n8aoPass.configuration.denoiseSamples = tier === 'high' ? 8 : 4
      resize(viewportW, viewportH)
    }
    renderer.shadowMap.type = tier === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap
    renderer.shadowMap.needsUpdate = useComposer
  }

  const resize = (width: number, height: number): void => {
    const w = Math.max(1, Math.floor(width))
    const h = Math.max(1, Math.floor(height))
    viewportW = w
    viewportH = h
    const pr = renderer.getPixelRatio()
    composer.setSize(w, h)
    n8aoPass.setSize(Math.max(1, Math.floor(w * pr)), Math.max(1, Math.floor(h * pr)))
    csm.updateFrustums()
    syncActiveCascadeBreaks()
  }

  const render = (): void => {
    if (activeTier === 'low') {
      renderer.setRenderTarget(null)
      renderer.render(scene, camera)
      return
    }
    csm.update()
    composer.render()
  }

  const getExtraVramBytes = (): number => {
    if (activeTier === 'low') {
      // low skips CSM shadows, EffectComposer, N8AO, and LUT3D completely.
      return 0
    }
    const pr = renderer.getPixelRatio()
    const pw = Math.max(1, Math.floor(viewportW * pr))
    const ph = Math.max(1, Math.floor(viewportH * pr))
    const fullPx = pw * ph
    const halfPx = Math.max(1, Math.floor(pw / 2)) * Math.max(1, Math.floor(ph / 2))

    const activeCascades = getActiveCascades(activeTier)
    // CSM shadow maps (2 cascades on medium, 3 on high, 32-bit depth).
    const csmBytes = activeCascades * activeShadowMapSize * activeShadowMapSize * 4
    // EffectComposer ping-pong HalfFloat RGBA (8 B/px each) + depth buffer (4 B/px).
    const composerBytes = fullPx * (8 * 2 + 4)
    // N8AO half-res internal targets (write/read/depthDownsample) + full-res output target.
    const n8aoBytes = halfPx * (4 * 2 + 4 + 8) + fullPx * 8
    // 32^3 RGBA8 LUT3D.
    const lutBytes = 32 * 32 * 32 * 4
    return csmBytes + composerBytes + n8aoBytes + lutBytes
  }

  const dispose = (): void => {
    restoreBeautyMaterials()
    clayMat.dispose()
    normalMat.dispose()
    for (const m of roughnessMatCache.values()) m.dispose()
    roughnessMatCache.clear()
    dummyTex.dispose()
    lutTex.dispose()

    calibrationRig.dispose()
    scene.remove(calibrationRig.group)

    scene.remove(lowSunLight)
    csm.remove()
    csm.dispose()

    // Release N8AO internal GPU render targets safely.
    n8aoPass.writeTargetInternal?.dispose()
    n8aoPass.readTargetInternal?.dispose()
    n8aoPass.outputTargetInternal?.dispose()
    n8aoPass.accumulationRenderTarget?.dispose()
    n8aoPass.depthDownsampleTarget?.dispose()
    n8aoPass.transparencyRenderTargetDWFalse?.dispose()
    n8aoPass.transparencyRenderTargetDWTrue?.dispose()
    n8aoPass.dispose?.()

    composer.dispose()
  }

  return {
    csm,
    composer,
    setupMaterial,
    updateSunDirection,
    setNightMix,
    setRenderMode,
    setCalibrationRig,
    applyQuality,
    resize,
    render,
    getRenderMode: () => activeMode,
    getExtraVramBytes,
    dispose,
  }
}
