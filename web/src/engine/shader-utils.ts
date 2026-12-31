import * as THREE from 'three'
import { BlendFunction, Effect } from 'postprocessing'

export { createCalibrationRig, createRoughnessAovMaterialCache } from './aov-modes'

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

// ANGLE-safe interleaved gradient noise triangular dither (+-0.5/255 in sRGB).
const DITHER_FRAG = /* glsl */ `
float ignNoise(vec2 p) {
  return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715))));
}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  float n1 = ignNoise(gl_FragCoord.xy);
  float n2 = ignNoise(gl_FragCoord.xy + vec2(17.0, 59.4));
  float tri = (n1 + n2 - 1.0) * (0.5 / 255.0);
  outputColor = vec4(clamp(inputColor.rgb + vec3(tri), 0.0, 1.0), inputColor.a);
}
`

export class InterleavedDitherEffect extends Effect {
  constructor() {
    super('InterleavedDitherEffect', DITHER_FRAG, {
      blendFunction: BlendFunction.NORMAL,
    })
    this.inputColorSpace = THREE.SRGBColorSpace
  }
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export function seededUnit(seed: number): number {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453
  return s - Math.floor(s)
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0))
  return t * t * (3 - 2 * t)
}

/**
 * Generates a 32x32x32 sRGB Vice Coast filmic LUT3D tuned for AgX (128 KiB VRAM):
 * restores crisp shadow punch under AgX's soft toe, adds warm golden highlight
 * lift and cool cobalt shadow fill, and gentle vibrance without clipping reds.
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

        const agxPunch = (x: number): number => {
          const toe = x - 0.022 * smoothstep(0.0, 0.28, x) * (1 - smoothstep(0.0, 0.28, x)) * 4.0
          const centered = toe - 0.46
          return clamp01(0.46 + centered * (1.14 - 0.14 * centered * centered * 4.0))
        }

        let cr = agxPunch(rin)
        let cg = agxPunch(gin)
        let cb = agxPunch(bin)

        const luma = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb
        const shadowW = Math.pow(1 - smoothstep(0.0, 0.44, luma), 1.45)
        const highW = smoothstep(0.42, 0.92, luma) * (1 - 0.30 * smoothstep(0.90, 1.0, luma))

        cr += -0.012 * shadowW + 0.024 * highW
        cg += 0.001 * shadowW + 0.008 * highW
        cb += 0.020 * shadowW - 0.020 * highW

        const maxC = Math.max(cr, cg, cb)
        const minC = Math.min(cr, cg, cb)
        const sat = maxC - minC
        const vib = 0.11 * (1 - sat)
        const gLuma = 0.2126 * cr + 0.7152 * cg + 0.0722 * cb
        const satScale = 1 + vib
        cr = gLuma + (cr - gLuma) * satScale
        cg = gLuma + (cg - gLuma) * satScale
        cb = gLuma + (cb - gLuma) * satScale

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
