import * as THREE from 'three'
import { chainOnBeforeCompile } from './shader-utils'

export type RenderMode = 'beauty' | 'clay' | 'value' | 'roughness' | 'normal' | 'albedo' | 'ao'
export interface AovMaterialCache { get: (src: THREE.Material, hasUv?: boolean, hasColor?: boolean) => THREE.ShaderMaterial; dispose: () => void }
export interface AovOverrideManager { apply: (mode: RenderMode) => void; restore: () => void; dispose: () => void }

function extractUv(tex: THREE.Texture | null | undefined, out: THREE.Matrix3): THREE.Texture | null {
  if (!tex) return null
  tex.updateMatrix()
  out.copy(tex.matrix)
  return tex
}

function getCutoutAlpha(src: THREE.Material, outUv: THREE.Matrix3): { tex: THREE.Texture | null; test: number } {
  const test = 'alphaTest' in src && typeof src.alphaTest === 'number' ? src.alphaTest : 0
  const map = 'map' in src && src.map instanceof THREE.Texture ? src.map : null
  if (test <= 0 || !map) return { tex: null, test: 0 }
  return { tex: extractUv(map, outUv), test }
}

function makeSolidTex(r: number, g: number, b: number): THREE.DataTexture {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1)
  t.needsUpdate = true
  return t
}

function makeCache(
  build: (src: THREE.Material, dummy: THREE.DataTexture, hasUv: boolean, hasColor: boolean) => THREE.ShaderMaterial,
  update: (mat: THREE.ShaderMaterial, src: THREE.Material, hasUv: boolean) => void,
  rgb: [number, number, number],
): AovMaterialCache {
  const cache = new Map<THREE.Material, Array<THREE.ShaderMaterial | undefined>>()
  const dummy = makeSolidTex(rgb[0], rgb[1], rgb[2])
  return {
    get: (src, hasUv = true, hasColor = false) => {
      const key = (hasUv ? 1 : 0) | (hasColor ? 2 : 0)
      let bucket = cache.get(src)
      if (!bucket) { bucket = []; cache.set(src, bucket) }
      const hit = bucket[key]
      if (hit) { update(hit, src, hasUv); return hit }
      const mat = build(src, dummy, hasUv, hasColor)
      bucket[key] = mat
      return mat
    },
    dispose: () => {
      for (const bucket of cache.values()) {
        for (const m of bucket) m?.dispose()
      }
      cache.clear()
      dummy.dispose()
    },
  }
}

const ROUGH_VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
uniform mat3 uRoughUv, uMetalUv, uAlphaUv;
varying vec2 vRoughUv, vMetalUv, vAlphaUv;
void main() {
  #ifdef USE_UV
    vRoughUv = (uRoughUv * vec3(uv, 1.0)).xy;
    vMetalUv = (uMetalUv * vec3(uv, 1.0)).xy;
    vAlphaUv = (uAlphaUv * vec3(uv, 1.0)).xy;
  #else
    vRoughUv = vec2(0.0);
    vMetalUv = vec2(0.0);
    vAlphaUv = vec2(0.0);
  #endif
  #include <skinbase_vertex>
  vec3 transformed = position;
  #include <skinning_vertex>
  vec4 mv = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    mv = instanceMatrix * mv;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * mv;
}`

const ROUGH_FRAG = /* glsl */ `
uniform float uRough, uMetal, uCcRough, uHasRough, uHasMetal, uAlphaTest;
uniform sampler2D uRoughMap, uMetalMap, uAlphaMap;
varying vec2 vRoughUv, vMetalUv, vAlphaUv;
void main() {
  if (uAlphaTest > 0.0 && texture2D(uAlphaMap, vAlphaUv).a < uAlphaTest) discard;
  float r = uRough * (uHasRough > 0.5 ? texture2D(uRoughMap, vRoughUv).g : 1.0);
  float m = uMetal * (uHasMetal > 0.5 ? texture2D(uMetalMap, vMetalUv).b : 1.0);
  gl_FragColor = vec4(clamp(r, 0.0, 1.0), clamp(m, 0.0, 1.0), clamp(uCcRough, 0.0, 1.0), 1.0);
}`

export function createRoughnessAovMaterialCache(): AovMaterialCache {
  const read = (src: THREE.Material) => {
    const isPbr = src instanceof THREE.MeshStandardMaterial || src instanceof THREE.MeshPhysicalMaterial
    const rUv = new THREE.Matrix3(); const mUv = new THREE.Matrix3(); const aUv = new THREE.Matrix3()
    const rMap = isPbr ? extractUv(src.roughnessMap, rUv) : null
    const mMap = isPbr ? extractUv(src.metalnessMap, mUv) : null
    const alpha = getCutoutAlpha(src, aUv)
    const cc = src instanceof THREE.MeshPhysicalMaterial && src.clearcoat > 0 ? src.clearcoatRoughness : 0.18
    return {
      rough: isPbr ? src.roughness : 0.7, metal: isPbr ? src.metalness : 0.0, cc,
      rMap, mMap, rUv, mUv, aUv, alpha,
    }
  }
  return makeCache(
    (src, dummy, hasUv) => {
      const s = read(src)
      return new THREE.ShaderMaterial({
        vertexShader: ROUGH_VERT, fragmentShader: ROUGH_FRAG, side: src.side,
        defines: hasUv ? { USE_UV: '' } : {},
        uniforms: {
          uRoughUv: { value: s.rUv }, uMetalUv: { value: s.mUv }, uAlphaUv: { value: s.aUv },
          uRough: { value: s.rough }, uMetal: { value: s.metal }, uCcRough: { value: s.cc },
          uHasRough: { value: hasUv && s.rMap ? 1.0 : 0.0 }, uHasMetal: { value: hasUv && s.mMap ? 1.0 : 0.0 },
          uAlphaTest: { value: hasUv ? s.alpha.test : 0.0 }, uRoughMap: { value: s.rMap ?? dummy },
          uMetalMap: { value: s.mMap ?? dummy }, uAlphaMap: { value: s.alpha.tex ?? dummy },
        },
      })
    },
    (mat, src, hasUv) => {
      const s = read(src); const u = mat.uniforms
      u.uRough.value = s.rough; u.uMetal.value = s.metal; u.uCcRough.value = s.cc
      u.uHasRough.value = hasUv && s.rMap ? 1.0 : 0.0; u.uHasMetal.value = hasUv && s.mMap ? 1.0 : 0.0
      u.uAlphaTest.value = hasUv ? s.alpha.test : 0.0; u.uRoughUv.value.copy(s.rUv)
      u.uMetalUv.value.copy(s.mUv); u.uAlphaUv.value.copy(s.aUv)
    },
    [255, 255, 255],
  )
}

const NORM_VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
uniform mat3 uNormUv, uAlphaUv;
varying vec3 vWPos, vWNrm;
varying vec2 vNormUv, vAlphaUv;
void main() {
  #ifdef USE_UV
    vNormUv = (uNormUv * vec3(uv, 1.0)).xy;
    vAlphaUv = (uAlphaUv * vec3(uv, 1.0)).xy;
  #else
    vNormUv = vec2(0.0);
    vAlphaUv = vec2(0.0);
  #endif
  #include <skinbase_vertex>
  vec3 objectNormal = normal;
  #include <skinnormal_vertex>
  vec3 transformed = position;
  #include <skinning_vertex>
  vec4 lp = vec4(transformed, 1.0); vec3 ln = objectNormal;
  #ifdef USE_INSTANCING
    lp = instanceMatrix * lp; ln = mat3(instanceMatrix) * ln;
  #endif
  vec4 wp = modelMatrix * lp;
  vWPos = wp.xyz; vWNrm = mat3(modelMatrix) * ln;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`

const NORM_FRAG = /* glsl */ `
uniform sampler2D uNormMap, uAlphaMap;
uniform float uHasNorm, uAlphaTest;
uniform vec2 uNormScale;
varying vec3 vWPos, vWNrm;
varying vec2 vNormUv, vAlphaUv;
void main() {
  if (uAlphaTest > 0.0 && texture2D(uAlphaMap, vAlphaUv).a < uAlphaTest) discard;
  vec3 n = normalize(vWNrm + vec3(1e-6));
  if (!gl_FrontFacing && uAlphaTest <= 0.0) n = -n;
  if (uHasNorm > 0.5) {
    vec3 mapN = texture2D(uNormMap, vNormUv).xyz * 2.0 - 1.0;
    mapN.xy *= uNormScale;
    vec3 dp1 = dFdx(vWPos); vec3 dp2 = dFdy(vWPos);
    vec2 duv1 = dFdx(vNormUv); vec2 duv2 = dFdy(vNormUv);
    vec3 t = cross(dp2, n) * duv1.x + cross(n, dp1) * duv2.x;
    vec3 b = cross(dp2, n) * duv1.y + cross(n, dp1) * duv2.y;
    float invMax = inversesqrt(max(dot(t, t), dot(b, b)) + 1e-8);
    if (invMax > 0.0 && invMax < 1e4) n = normalize(t * (mapN.x * invMax) + b * (mapN.y * invMax) + n * mapN.z + vec3(1e-5));
  }
  gl_FragColor = vec4(n * 0.5 + 0.5, 1.0);
}`

export function createWorldNormalAovMaterialCache(): AovMaterialCache {
  const read = (src: THREE.Material) => {
    const isPbr = src instanceof THREE.MeshStandardMaterial || src instanceof THREE.MeshPhysicalMaterial
    const nUv = new THREE.Matrix3(); const aUv = new THREE.Matrix3()
    const nMap = isPbr ? extractUv(src.normalMap, nUv) : null
    const scale = isPbr && nMap ? src.normalScale.clone() : new THREE.Vector2(1, 1)
    return { nMap, nUv, aUv, scale, alpha: getCutoutAlpha(src, aUv) }
  }
  return makeCache(
    (src, dummy, hasUv) => {
      const s = read(src)
      return new THREE.ShaderMaterial({
        vertexShader: NORM_VERT, fragmentShader: NORM_FRAG, side: src.side,
        defines: hasUv ? { USE_UV: '' } : {},
        uniforms: {
          uNormMap: { value: s.nMap ?? dummy }, uAlphaMap: { value: s.alpha.tex ?? dummy },
          uHasNorm: { value: hasUv && s.nMap ? 1.0 : 0.0 }, uNormScale: { value: s.scale },
          uAlphaTest: { value: hasUv ? s.alpha.test : 0.0 }, uNormUv: { value: s.nUv }, uAlphaUv: { value: s.aUv },
        },
      })
    },
    (mat, src, hasUv) => {
      const s = read(src); const u = mat.uniforms
      u.uHasNorm.value = hasUv && s.nMap ? 1.0 : 0.0
      u.uNormScale.value.copy(s.scale); u.uNormUv.value.copy(s.nUv)
      u.uAlphaUv.value.copy(s.aUv); u.uAlphaTest.value = hasUv ? s.alpha.test : 0.0
    },
    [128, 128, 255],
  )
}

const ALBEDO_VERT = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
uniform mat3 uMapUv;
varying vec2 vMapUv;
varying vec3 vVertCol;
void main() {
  #ifdef USE_UV
    vMapUv = (uMapUv * vec3(uv, 1.0)).xy;
  #else
    vMapUv = vec2(0.0);
  #endif
  vVertCol = vec3(1.0);
  #if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
    vVertCol *= color.rgb;
  #endif
  #ifdef USE_INSTANCING_COLOR
    vVertCol *= instanceColor;
  #endif
  #include <skinbase_vertex>
  vec3 transformed = position;
  #include <skinning_vertex>
  vec4 mv = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    mv = instanceMatrix * mv;
  #endif
  gl_Position = projectionMatrix * modelViewMatrix * mv;
}`

const ALBEDO_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform sampler2D uMap;
uniform float uHasMap, uAlphaTest, uIsDielectric, uWarnGamut;
varying vec2 vMapUv;
varying vec3 vVertCol;
vec3 linToSrgb(vec3 c) {
  vec3 x = clamp(c, 0.0, 1.0);
  return mix(x * 12.92, 1.055 * pow(max(x, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), x));
}
void main() {
  vec4 tex = uHasMap > 0.5 ? texture2D(uMap, vMapUv) : vec4(1.0);
  if (uAlphaTest > 0.0 && tex.a < uAlphaTest) discard;
  vec3 srgb = linToSrgb(uColor * tex.rgb * vVertCol);
  if (uWarnGamut > 0.5 && uIsDielectric > 0.5) {
    float l = dot(srgb, vec3(0.2126, 0.7152, 0.0722));
    // Canonical dielectric sRGB gamut bounds: 38..230 (assets/material-palette.json).
    if (l < 0.14902) srgb = mix(srgb, vec3(1.0, 0.0, 0.78), 0.25);
    else if (l > 0.90196) srgb = mix(srgb, vec3(0.0, 0.92, 1.0), 0.25);
  }
  gl_FragColor = vec4(srgb, 1.0);
}`

export function createAlbedoAovMaterialCache(options?: { warnGamut?: boolean }): AovMaterialCache {
  const warn = options?.warnGamut ?? true
  const read = (src: THREE.Material) => {
    const col = new THREE.Color(1, 1, 1)
    if ('color' in src && src.color instanceof THREE.Color) col.copy(src.color)
    const mUv = new THREE.Matrix3()
    const map = 'map' in src && src.map instanceof THREE.Texture ? extractUv(src.map, mUv) : null
    const alphaTest = 'alphaTest' in src && typeof src.alphaTest === 'number' && map ? src.alphaTest : 0
    const isPbr = src instanceof THREE.MeshStandardMaterial || src instanceof THREE.MeshPhysicalMaterial
    return { col, map, mUv, alphaTest, isDielectric: isPbr && src.metalness >= 0.2 ? 0.0 : 1.0 }
  }
  return makeCache(
    (src, dummy, hasUv, hasColor) => {
      const s = read(src)
      const useVertColors = hasColor && Boolean(src.vertexColors) && !src.userData?.hasBakeVcol
      return new THREE.ShaderMaterial({
        vertexShader: ALBEDO_VERT, fragmentShader: ALBEDO_FRAG,
        vertexColors: useVertColors, side: src.side,
        defines: hasUv ? { USE_UV: '' } : {},
        uniforms: {
          uColor: { value: s.col }, uMap: { value: s.map ?? dummy },
          uHasMap: { value: hasUv && s.map ? 1.0 : 0.0 }, uAlphaTest: { value: hasUv ? s.alphaTest : 0.0 },
          uIsDielectric: { value: s.isDielectric }, uWarnGamut: { value: warn ? 1.0 : 0.0 },
          uMapUv: { value: s.mUv },
        },
      })
    },
    (mat, src, hasUv) => {
      const s = read(src); const u = mat.uniforms
      u.uColor.value.copy(s.col); u.uMapUv.value.copy(s.mUv)
      u.uHasMap.value = hasUv && s.map ? 1.0 : 0.0
      u.uAlphaTest.value = hasUv ? s.alphaTest : 0.0; u.uIsDielectric.value = s.isDielectric
      u.uWarnGamut.value = warn ? 1.0 : 0.0
    },
    [255, 255, 255],
  )
}

export function createCalibrationRig(setupMaterial: (mat: THREE.Material) => void): {
  group: THREE.Group; dispose: () => void
} {
  const group = new THREE.Group()
  group.name = 'lookdev_calibration_rig'
  group.visible = false
  const sphereGeo = new THREE.SphereGeometry(0.32, 48, 32)
  const pedestalGeo = new THREE.CylinderGeometry(0.20, 0.24, 0.55, 24)
  const pedestalMat = new THREE.MeshStandardMaterial({ color: 0x2b303a, roughness: 0.78, metalness: 0.1 })
  const specs: Array<{ name: string; x: number; mat: THREE.Material }> = [
    { name: 'calib_chrome', x: -1.35, mat: new THREE.MeshStandardMaterial({ color: 0xe6eaf0, metalness: 1.0, roughness: 0.06 }) },
    { name: 'calib_grey18', x: -0.45, mat: new THREE.MeshStandardMaterial({ color: 0x777777, metalness: 0.0, roughness: 0.85 }) },
    { name: 'calib_satin', x: 0.45, mat: new THREE.MeshStandardMaterial({ color: 0x6b7f96, metalness: 0.0, roughness: 0.45 }) },
    { name: 'calib_corsa_clearcoat', x: 1.35, mat: new THREE.MeshPhysicalMaterial({ color: 0xc81d25, metalness: 0.15, roughness: 0.28, clearcoat: 1.0, clearcoatRoughness: 0.06 }) },
  ]
  const mats: THREE.Material[] = [pedestalMat, ...specs.map((s) => s.mat)]
  for (const m of mats) setupMaterial(m)
  for (const s of specs) {
    const p = new THREE.Mesh(pedestalGeo, pedestalMat)
    p.name = `${s.name}_pedestal`; p.position.set(s.x, 0.275, 0)
    p.castShadow = true; p.receiveShadow = true; group.add(p)
    const sp = new THREE.Mesh(sphereGeo, s.mat)
    sp.name = s.name; sp.position.set(s.x, 0.87, 0)
    sp.castShadow = true; sp.receiveShadow = true; group.add(sp)
  }
  return {
    group,
    dispose: () => { sphereGeo.dispose(); pedestalGeo.dispose(); for (const m of mats) m.dispose() },
  }
}

function shouldOverrideForAov(mesh: THREE.Mesh): boolean {
  if (mesh.userData?.isSky || mesh.userData?.skipAov) return false
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
  if (!mat || mat.transparent) return false
  return mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial ||
    mat instanceof THREE.MeshBasicMaterial || mat instanceof THREE.MeshLambertMaterial ||
    mat instanceof THREE.MeshPhongMaterial
}

export function createAovOverrideManager(
  scene: THREE.Scene, setupMaterial: (mat: THREE.Material) => void,
): AovOverrideManager {
  const clayMat = new THREE.MeshStandardMaterial({ color: 0xb8b8b8, roughness: 0.88, metalness: 0.0, envMapIntensity: 0.35, vertexColors: false })
  setupMaterial(clayMat)
  chainOnBeforeCompile(clayMat, 'clay-no-instance-color', (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '/* clay: ignore color */')
  })
  const clayCutouts = new Map<string, THREE.MeshStandardMaterial>()
  const roughness = createRoughnessAovMaterialCache()
  const normal = createWorldNormalAovMaterialCache()
  const albedo = createAlbedoAovMaterialCache({ warnGamut: true })
  const saved = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>()

  const getClay = (src: THREE.Material): THREE.Material => {
    const test = 'alphaTest' in src && typeof src.alphaTest === 'number' ? src.alphaTest : 0
    const map = 'map' in src && src.map instanceof THREE.Texture ? src.map : null
    if (test <= 0 || !map) return clayMat
    const key = `${map.uuid}|${test.toFixed(3)}|${src.side}`
    const hit = clayCutouts.get(key)
    if (hit) return hit
    const mat = new THREE.MeshStandardMaterial({
      color: 0xb8b8b8, roughness: 0.88, metalness: 0.0, envMapIntensity: 0.35,
      map, alphaTest: test, side: src.side, vertexColors: false,
    })
    setupMaterial(mat)
    chainOnBeforeCompile(mat, 'clay-cutout-neutral', (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <color_fragment>', '/* clay cutout: ignore color */')
        .replace('#include <map_fragment>', '#ifdef USE_MAP\n if (texture2D(map, vMapUv).a < alphaTest) discard;\n#endif')
    })
    clayCutouts.set(key, mat)
    return mat
  }

  const restore = (): void => {
    for (const [m, orig] of saved.entries()) m.material = orig
    saved.clear()
  }
  const mapMat = (mode: RenderMode, src: THREE.Material, hasUv: boolean, hasColor: boolean): THREE.Material =>
    mode === 'clay' ? getClay(src) : mode === 'roughness' ? roughness.get(src, hasUv, false)
      : mode === 'normal' ? normal.get(src, hasUv, false) : albedo.get(src, hasUv, hasColor)

  return {
    apply: (mode) => {
      restore()
      if (mode === 'beauty' || mode === 'value' || mode === 'ao') return
      scene.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh) || !shouldOverrideForAov(obj)) return
        const hasUv = Boolean(obj.geometry?.attributes?.uv)
        const hasColor = Boolean(obj.geometry?.attributes?.color)
        saved.set(obj, obj.material)
        obj.material = Array.isArray(obj.material)
          ? obj.material.map((m) => mapMat(mode, m, hasUv, hasColor)) : mapMat(mode, obj.material, hasUv, hasColor)
      })
    },
    restore,
    dispose: () => {
      restore(); clayMat.dispose()
      for (const m of clayCutouts.values()) m.dispose()
      clayCutouts.clear(); roughness.dispose(); normal.dispose(); albedo.dispose()
    },
  }
}
