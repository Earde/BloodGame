import * as THREE from 'three'
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js'
import {
  chainOnBeforeCompile,
  createRenderPipeline,
  type QualityTier,
  type RenderPipelineHandle,
} from './renderer-core'

export type { QualityTier, RenderMode } from './renderer-core'

export interface PbrTextureSet {
  map: THREE.Texture
  normalMap: THREE.Texture
  armMap: THREE.Texture
}

export interface AtmosphereResult {
  hlBoost: number
  tlBaseBoost: number
  tlBrakeBoost: number
}

export interface EnvironmentHandle {
  pipeline: RenderPipelineHandle
  fog: THREE.Fog
  hemi: THREE.HemisphereLight
  sun: THREE.DirectionalLight
  rimFill: THREE.DirectionalLight
  stars: THREE.Points
  roadMat: THREE.MeshStandardMaterial
  carBodyMat: THREE.MeshPhysicalMaterial
  carGlassMat: THREE.MeshPhysicalMaterial
  carTiresMat: THREE.MeshStandardMaterial
  carRimsMat: THREE.MeshStandardMaterial
  carTrimMat: THREE.MeshStandardMaterial
  carHeadlightMat: THREE.MeshBasicMaterial
  carTaillightMat: THREE.MeshBasicMaterial
  sunDir: THREE.Vector3
  trackedTextures: THREE.Texture[]
  extraVramBytes: number
  applyQuality: (tier: QualityTier) => void
  applyAtmosphere: (timeOfDay: number, headlightIntensity: number, out?: AtmosphereResult) => AtmosphereResult
  dispose: () => void
}

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 clipPos = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
  gl_Position = vec4(clipPos.xy, clipPos.w * 0.99998, clipPos.w);
}
`

const SKY_FRAG = /* glsl */ `
uniform sampler2D uSunsetTex;
uniform sampler2D uNightTex;
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uHorizonTint;
uniform vec3 uSunGlow;
uniform vec3 uGroundTint;
uniform float uSunIntensity;
uniform float uMoonIntensity;
uniform float uNightMix;
uniform float uHdrYaw;
varying vec3 vDir;

vec2 dirToEquirect(vec3 d, float yaw) {
  float c = cos(yaw);
  float s = sin(yaw);
  vec3 r = vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
  float u = atan(r.z, r.x) * 0.15915494 + 0.5;
  float v = asin(clamp(r.y, -1.0, 1.0)) * 0.31830989 + 0.5;
  return vec2(u, v);
}

void main() {
  vec3 d = normalize(vDir);
  float elev = clamp(d.y, -1.0, 1.0);
  float hUp = max(elev, 0.0);
  vec2 uvHdr = dirToEquirect(d, uHdrYaw);

  // Sample real Poly Haven HDRIs for both Golden/Day sky and Night starry sky.
  vec3 sunsetRaw = max(texture2D(uSunsetTex, uvHdr).rgb, vec3(0.0));
  vec3 nightRaw = max(texture2D(uNightTex, uvHdr).rgb, vec3(0.0));

  // Grade sunset/day HDRI with controlled HDR highlights so clearcoat reflections stay crisp.
  vec3 daySky = clamp(sunsetRaw * 0.58, vec3(0.0), vec3(2.4));
  float sunDot = max(dot(d, normalize(uSunDir)), 0.0001);
  float horizonBand = exp(-hUp * 8.0);
  daySky = mix(daySky, uHorizonTint, horizonBand * 0.42);
  float mieGlow = (pow(sunDot, 6.0) * 0.18 + pow(sunDot, 36.0) * 0.28 + pow(sunDot, 160.0) * 0.42) * uSunIntensity;
  daySky += uSunGlow * mieGlow;

  // Grade night HDRI into deep sapphire dusk/night atmosphere with soft moon glow.
  vec3 nightSky = clamp(nightRaw * 1.15, vec3(0.0), vec3(1.6)) * vec3(0.58, 0.78, 1.28);
  nightSky += mix(vec3(0.02, 0.05, 0.14), vec3(0.08, 0.14, 0.28), horizonBand) * 0.65;
  float moonDot = max(dot(d, normalize(uMoonDir)), 0.0001);
  float moonHalo = pow(moonDot, 12.0) * 0.10 + pow(moonDot, 48.0) * 0.22;
  float moonDisk = smoothstep(0.9986, 0.9994, moonDot) * 0.95;
  nightSky += (vec3(0.45, 0.66, 1.0) * moonHalo + vec3(0.92, 0.96, 1.0) * moonDisk) * uMoonIntensity;

  vec3 sky = mix(daySky, nightSky, clamp(uNightMix, 0.0, 1.0));

  if (elev < 0.0) {
    float g = smoothstep(0.0, -0.35, elev);
    sky = mix(sky, uGroundTint, g);
  }

  gl_FragColor = vec4(sky, 1.0);
}
`

function createSkyMaterial(sunsetTex: THREE.Texture, nightTex: THREE.Texture) {
  const uniforms = {
    uSunsetTex: { value: sunsetTex },
    uNightTex: { value: nightTex },
    uSunDir: { value: new THREE.Vector3(0.76, 0.26, -0.58).normalize() },
    uMoonDir: { value: new THREE.Vector3(-0.48, 0.56, -0.67).normalize() },
    uHorizonTint: { value: new THREE.Color('#ffaa72') },
    uSunGlow: { value: new THREE.Color('#ffc478') },
    uGroundTint: { value: new THREE.Color('#3b3238') },
    uSunIntensity: { value: 0.92 },
    uMoonIntensity: { value: 0.0 },
    uNightMix: { value: 0.0 },
    uHdrYaw: { value: 1.15 },
  }
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: true,
  })
  return { mat, uniforms }
}

const STAR_VERT = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
varying vec3 vColor;
varying float vElev;
void main() {
  vec3 dir = normalize(position);
  vElev = dir.y;
  vColor = aColor;
  vec4 mvPosition = mat4(mat3(viewMatrix)) * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  gl_Position.z = gl_Position.w * 0.99996;
  gl_PointSize = aSize;
}
`

const STAR_FRAG = /* glsl */ `
uniform float uOpacity;
varying vec3 vColor;
varying float vElev;
void main() {
  float hFade = smoothstep(0.04, 0.22, vElev);
  vec2 cxy = gl_PointCoord - 0.5;
  float r = length(cxy);
  float alpha = smoothstep(0.5, 0.08, r) * hFade * uOpacity;
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(vColor, alpha);
}
`

function createPinpointStars(count: number): { points: THREE.Points; opacityUniform: { value: number } } {
  const pos = new Float32Array(count * 3)
  const col = new Float32Array(count * 3)
  const size = new Float32Array(count)
  let seed = 1337
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  const tmpDir = new THREE.Vector3()
  for (let i = 0; i < count; i++) {
    const theta = rnd() * Math.PI * 2
    const phi = Math.acos(0.04 + rnd() * 0.96)
    tmpDir.set(
      Math.sin(phi) * Math.cos(theta),
      Math.cos(phi),
      Math.sin(phi) * Math.sin(theta),
    )
    const r = 420
    pos[i * 3 + 0] = tmpDir.x * r
    pos[i * 3 + 1] = tmpDir.y * r
    pos[i * 3 + 2] = tmpDir.z * r
    const hero = rnd() > 0.94
    const bright = hero ? 0.92 + rnd() * 0.26 : 0.34 + Math.pow(rnd(), 2.0) * 0.62
    size[i] = hero ? 2.6 + rnd() * 1.4 : 1.15 + Math.pow(rnd(), 1.8) * 1.65
    const tint = rnd()
    if (tint < 0.25) {
      col[i * 3 + 0] = 0.72 * bright
      col[i * 3 + 1] = 0.84 * bright
      col[i * 3 + 2] = 1.00 * bright
    } else if (tint > 0.84) {
      col[i * 3 + 0] = 1.00 * bright
      col[i * 3 + 1] = 0.88 * bright
      col[i * 3 + 2] = 0.72 * bright
    } else {
      col[i * 3 + 0] = 0.92 * bright
      col[i * 3 + 1] = 0.95 * bright
      col[i * 3 + 2] = 1.00 * bright
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3))
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
  const opacityUniform = { value: 0.0 }
  const mat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: opacityUniform },
    vertexShader: STAR_VERT,
    fragmentShader: STAR_FRAG,
    transparent: true,
    depthWrite: false,
    fog: false,
  })
  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false
  points.renderOrder = -99
  return { points, opacityUniform }
}

async function loadPbrSet(
  loader: THREE.TextureLoader,
  dir: string,
  id: string,
  repeatX: number,
  repeatY: number,
  maxAniso: number,
): Promise<PbrTextureSet> {
  const base = `${dir}/${id}`
  const [map, normalMap, armMap] = await Promise.all([
    loader.loadAsync(`${base}_diffuse_1k.jpg`),
    loader.loadAsync(`${base}_nor_gl_1k.jpg`),
    loader.loadAsync(`${base}_arm_1k.jpg`),
  ])
  map.colorSpace = THREE.SRGBColorSpace
  for (const t of [map, normalMap, armMap]) {
    t.wrapS = THREE.RepeatWrapping
    t.wrapT = THREE.RepeatWrapping
    t.repeat.set(repeatX, repeatY)
    t.anisotropy = Math.min(8, maxAniso)
    t.needsUpdate = true
  }
  return { map, normalMap, armMap }
}

export async function createEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  maxAniso: number,
): Promise<EnvironmentHandle> {
  const fog = new THREE.Fog('#e69c79', 90, 290)
  scene.fog = fog

  const hemi = new THREE.HemisphereLight('#88beff', '#5f4d50', 0.92)
  scene.add(hemi)

  const sunDir = new THREE.Vector3(0.76, 0.26, -0.58).normalize()
  // State holder for sun color/intensity/position; csm.lights (medium/high) and
  // lowSunLight (low) are the sole directional sun sources added to the scene.
  const sun = new THREE.DirectionalLight('#ffca82', 2.45)
  sun.visible = false
  sun.position.copy(sunDir).multiplyScalar(48)

  const rimFill = new THREE.DirectionalLight('#6c9be8', 0.75)
  rimFill.position.set(-26, 18, 28)
  scene.add(rimFill)

  const pipeline = createRenderPipeline({
    renderer,
    scene,
    camera,
    initialSunDir: sunDir,
    bloomThreshold: 1.55,
    bloomIntensity: 0.44,
  })

  const rgbeLoader = new RGBELoader()
  const texLoader = new THREE.TextureLoader()

  const [sunsetHdr, nightHdr, asphaltTex] = await Promise.all([
    rgbeLoader.loadAsync('./assets/env/qwantani_sunset_puresky_1k.hdr'),
    rgbeLoader.loadAsync('./assets/env/rogland_clear_night_1k.hdr'),
    loadPbrSet(texLoader, './assets/textures/asphalt_02', 'asphalt_02', 42, 74, maxAniso),
  ])

  sunsetHdr.mapping = THREE.EquirectangularReflectionMapping
  sunsetHdr.generateMipmaps = false
  sunsetHdr.minFilter = THREE.LinearFilter
  nightHdr.mapping = THREE.EquirectangularReflectionMapping
  nightHdr.generateMipmaps = false
  nightHdr.minFilter = THREE.LinearFilter

  const skyGeo = new THREE.SphereGeometry(18, 40, 24)
  const { mat: skyMat, uniforms: skyU } = createSkyMaterial(sunsetHdr, nightHdr)
  const skyDome = new THREE.Mesh(skyGeo, skyMat)
  skyDome.frustumCulled = false
  skyDome.renderOrder = -100
  scene.add(skyDome)

  // Bake crisp PMREM cubemaps directly from the active HDR sky shader for cohesive reflections.
  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileCubemapShader()
  const bakeScene = new THREE.Scene()
  const bakeMesh = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), skyMat)
  bakeMesh.frustumCulled = false
  bakeScene.add(bakeMesh)

  const cSunDirDay = new THREE.Vector3(0.36, 0.84, 0.42).normalize()
  const cSunDirGold = new THREE.Vector3(0.76, 0.26, -0.58).normalize()
  const cMoonDir = new THREE.Vector3(-0.48, 0.56, -0.67).normalize()

  const applySkyGolden = () => {
    skyU.uSunDir.value.copy(cSunDirGold)
    skyU.uHorizonTint.value.set('#ffaa72')
    skyU.uSunGlow.value.set('#ffc478')
    skyU.uGroundTint.value.set('#463840')
    skyU.uSunIntensity.value = 0.92
    skyU.uMoonIntensity.value = 0.0
    skyU.uNightMix.value = 0.0
    skyU.uHdrYaw.value = 1.15
  }
  const applySkyDay = () => {
    skyU.uSunDir.value.copy(cSunDirDay)
    skyU.uHorizonTint.value.set('#bfe0fa')
    skyU.uSunGlow.value.set('#fff1cf')
    skyU.uGroundTint.value.set('#4e545c')
    skyU.uSunIntensity.value = 0.65
    skyU.uMoonIntensity.value = 0.0
    skyU.uNightMix.value = 0.0
    skyU.uHdrYaw.value = 2.65
  }
  const applySkyNight = () => {
    skyU.uMoonDir.value.copy(cMoonDir)
    skyU.uHorizonTint.value.set('#1a396c')
    skyU.uSunGlow.value.set('#305490')
    skyU.uGroundTint.value.set('#121a2d')
    skyU.uSunIntensity.value = 0.0
    skyU.uMoonIntensity.value = 1.0
    skyU.uNightMix.value = 1.0
    skyU.uHdrYaw.value = 0.4
  }

  applySkyDay()
  const dayEnvRT = pmrem.fromScene(bakeScene, 0.025)
  applySkyNight()
  const nightEnvRT = pmrem.fromScene(bakeScene, 0.025)
  applySkyGolden()
  const sunsetEnvRT = pmrem.fromScene(bakeScene, 0.025)
  bakeMesh.geometry.dispose()
  pmrem.dispose()

  scene.background = null

  const trackedTextures: THREE.Texture[] = [
    asphaltTex.map,
    asphaltTex.normalMap,
    asphaltTex.armMap,
    sunsetHdr,
    nightHdr,
  ]
  // Three PMREM cubemap render targets (6 faces x 256x256 x 8B RGBA16F).
  const pmremVramBytes = 3 * 6 * 256 * 256 * 8

  const { points: stars, opacityUniform: starOpacityUniform } = createPinpointStars(1200)
  const starMat = stars.material as THREE.ShaderMaterial
  scene.add(stars)

  // Flat weathered asphalt material: pipeline.setupMaterial FIRST, then chainOnBeforeCompile macro breakup.
  const roadMat = new THREE.MeshStandardMaterial({
    color: '#a8acb4',
    map: asphaltTex.map,
    normalMap: asphaltTex.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: asphaltTex.armMap,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.12,
  })
  pipeline.setupMaterial(roadMat)
  chainOnBeforeCompile(roadMat, 'asphalt-macro', (shader) => {
    shader.vertexShader = 'varying vec3 vRoadWp;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nvRoadWp = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;',
    )
    shader.fragmentShader = 'varying vec3 vRoadWp;\n' + shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float laneWear = smoothstep(1.5, 0.25, abs(abs(vRoadWp.x) - 4.2));
        float macroA = sin(vRoadWp.z * 0.065 + vRoadWp.x * 0.14);
        float macroB = cos(vRoadWp.z * 0.032 - vRoadWp.x * 0.08 + 1.1);
        float macro = clamp(0.94 + macroA * 0.04 + macroB * 0.03, 0.86, 1.04);
        vec3 warmShift = mix(vec3(0.98, 0.99, 1.01), vec3(1.03, 1.01, 0.97), clamp(macroA * 0.5 + 0.5, 0.0, 1.0));
        diffuseColor.rgb = max(diffuseColor.rgb * mix(1.0, 0.86, laneWear * 0.40) * macro * warmShift, vec3(0.0));`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float trackPolish = smoothstep(1.4, 0.20, abs(abs(vRoadWp.x) - 4.2));
        roughnessFactor = clamp(roughnessFactor - trackPolish * 0.04 + 0.02 * sin(vRoadWp.z * 0.09), 0.84, 0.99);`,
      )
  })

  // Cured Corsa Red clearcoat car paint & matte rubber tires, all registered with pipeline.setupMaterial.
  const carBodyMat = new THREE.MeshPhysicalMaterial({
    color: '#e8d8d8',
    roughness: 0.28,
    metalness: 0.14,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    envMapIntensity: 0.85,
  })
  const carGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#2c4460',
    roughness: 0.06,
    metalness: 0.20,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.45,
    side: THREE.DoubleSide,
  })
  const carTiresMat = new THREE.MeshStandardMaterial({
    color: '#23272f',
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.14,
  })
  const carRimsMat = new THREE.MeshStandardMaterial({
    color: '#a2aab8',
    roughness: 0.26,
    metalness: 0.88,
    envMapIntensity: 0.85,
  })
  const carTrimMat = new THREE.MeshStandardMaterial({
    color: '#20242c',
    roughness: 0.62,
    metalness: 0.25,
    envMapIntensity: 0.35,
  })
  const carHeadlightMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.0, 2.65, 1.9),
    side: THREE.DoubleSide,
    toneMapped: false,
  })
  const carTaillightMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    side: THREE.DoubleSide,
    toneMapped: false,
  })

  pipeline.setupMaterial(carBodyMat)
  pipeline.setupMaterial(carGlassMat)
  pipeline.setupMaterial(carTiresMat)
  pipeline.setupMaterial(carRimsMat)
  pipeline.setupMaterial(carTrimMat)

  const cFogDay = new THREE.Color('#c2e0fa')
  const cFogGold = new THREE.Color('#e8a67c')
  const cFogNight = new THREE.Color('#0f2345')
  const cSunDay = new THREE.Color('#fff2d6')
  const cSunGold = new THREE.Color('#ffca82')
  const cMoon = new THREE.Color('#92baff')
  const cHemiDay = new THREE.Color('#8bc8ff')
  const cHemiGold = new THREE.Color('#7ebaff')
  const cHemiNight = new THREE.Color('#4a6ea8')
  const cGroundDay = new THREE.Color('#5a5a60')
  const cGroundGold = new THREE.Color('#665256')
  const cGroundNight = new THREE.Color('#283244')
  const cRoadDay = new THREE.Color('#a8acb4')
  const cRoadNight = new THREE.Color('#8f98ab')

  let currentEnvMode: 'day' | 'golden' | 'night' | null = null
  let baseEnvIntensity = 0.86

  const applyQuality = (tier: QualityTier) => {
    pipeline.applyQuality(tier)
    if (tier === 'low') {
      baseEnvIntensity = 0.80
      carBodyMat.clearcoat = 0.0
      carGlassMat.clearcoat = 0.0
    } else if (tier === 'medium') {
      baseEnvIntensity = 0.86
      carBodyMat.clearcoat = 1.0
      carBodyMat.clearcoatRoughness = 0.06
      carGlassMat.clearcoat = 1.0
    } else {
      baseEnvIntensity = 0.90
      carBodyMat.clearcoat = 1.0
      carBodyMat.clearcoatRoughness = 0.06
      carGlassMat.clearcoat = 1.0
    }
    scene.environmentIntensity = currentEnvMode === 'night' ? Math.max(baseEnvIntensity, 0.92) : baseEnvIntensity
  }

  const applyAtmosphere = (timeOfDay: number, headlightIntensity: number, out?: AtmosphereResult): AtmosphereResult => {
    const h = ((timeOfDay % 24) + 24) % 24
    const night = Math.max(0, Math.min(1, headlightIntensity))
    const isGolden = h >= 16.5 && h <= 18.8
    const wantMode: 'day' | 'golden' | 'night' = night > 0.50 ? 'night' : isGolden ? 'golden' : 'day'

    if (wantMode !== currentEnvMode) {
      currentEnvMode = wantMode
      scene.environment = wantMode === 'night'
        ? nightEnvRT.texture
        : wantMode === 'golden'
          ? sunsetEnvRT.texture
          : dayEnvRT.texture
    }

    let sunIntensity = 2.45
    if (night > 0.25) {
      const k = Math.min(1, (night - 0.25) / 0.75)
      skyU.uHorizonTint.value.set('#ffaa72').lerp(cFogNight, k)
      skyU.uSunGlow.value.set('#ffc478').lerp(cMoon, k)
      skyU.uGroundTint.value.set('#463840').lerp(cGroundNight, k)
      skyU.uSunDir.value.copy(cSunDirGold)
      skyU.uMoonDir.value.copy(cMoonDir)
      skyU.uSunIntensity.value = THREE.MathUtils.lerp(0.65, 0.0, k)
      skyU.uMoonIntensity.value = k
      skyU.uNightMix.value = k
      skyU.uHdrYaw.value = THREE.MathUtils.lerp(1.15, 0.4, k)

      fog.color.copy(cFogGold).lerp(cFogNight, k)
      fog.near = 60
      fog.far = 240
      sun.color.copy(cSunGold).lerp(cMoon, k)
      sunIntensity = THREE.MathUtils.lerp(1.45, 0.80, k)
      sunDir.copy(cSunDirGold).lerp(cMoonDir, k).normalize()
      hemi.color.copy(cHemiGold).lerp(cHemiNight, k)
      hemi.groundColor.copy(cGroundGold).lerp(cGroundNight, k)
      hemi.intensity = THREE.MathUtils.lerp(0.92, 0.82, k)
      rimFill.intensity = THREE.MathUtils.lerp(0.75, 0.58, k)
      scene.environmentIntensity = THREE.MathUtils.lerp(baseEnvIntensity, 0.92, k)
      renderer.toneMappingExposure = 1.02
      roadMat.color.copy(cRoadDay).lerp(cRoadNight, k)
      starOpacityUniform.value = k * 0.95
      pipeline.setNightMix(k)
    } else if (isGolden) {
      applySkyGolden()
      fog.color.copy(cFogGold)
      fog.near = 90
      fog.far = 290
      sun.color.copy(cSunGold)
      sunIntensity = 2.45
      sunDir.copy(cSunDirGold)
      hemi.color.copy(cHemiGold)
      hemi.groundColor.copy(cGroundGold)
      hemi.intensity = 0.92
      rimFill.intensity = 0.75
      scene.environmentIntensity = baseEnvIntensity
      renderer.toneMappingExposure = 0.96
      roadMat.color.copy(cRoadDay)
      starOpacityUniform.value = 0.0
      pipeline.setNightMix(0.0)
    } else {
      applySkyDay()
      fog.color.copy(cFogDay)
      fog.near = 100
      fog.far = 310
      sun.color.copy(cSunDay)
      sunIntensity = 2.30
      sunDir.copy(cSunDirDay)
      hemi.color.copy(cHemiDay)
      hemi.groundColor.copy(cGroundDay)
      hemi.intensity = 0.90
      rimFill.intensity = 0.55
      scene.environmentIntensity = baseEnvIntensity
      renderer.toneMappingExposure = 0.92
      roadMat.color.copy(cRoadDay)
      starOpacityUniform.value = 0.0
      pipeline.setNightMix(0.0)
    }

    sun.intensity = sunIntensity
    sun.position.copy(sunDir).multiplyScalar(48)
    pipeline.updateSunDirection(sunDir, sun.color, sunIntensity)
    stars.visible = starOpacityUniform.value > 0.02

    const hlBoost = 3.0 + night * 3.0
    carHeadlightMat.color.setRGB(1.0 * hlBoost, 0.88 * hlBoost, 0.62 * hlBoost)
    const tlBaseBoost = 1.6
    const tlBrakeBoost = 3.4
    if (out) {
      out.hlBoost = hlBoost
      out.tlBaseBoost = tlBaseBoost
      out.tlBrakeBoost = tlBrakeBoost
      return out
    }
    return { hlBoost, tlBaseBoost, tlBrakeBoost }
  }

  const dispose = () => {
    pipeline.dispose()
    dayEnvRT.dispose()
    sunsetEnvRT.dispose()
    nightEnvRT.dispose()
    skyGeo.dispose()
    skyMat.dispose()
    roadMat.dispose()
    carBodyMat.dispose()
    carGlassMat.dispose()
    carTiresMat.dispose()
    carRimsMat.dispose()
    carTrimMat.dispose()
    carHeadlightMat.dispose()
    carTaillightMat.dispose()
    stars.geometry.dispose()
    starMat.dispose()
    for (const t of trackedTextures) t.dispose()
  }

  return {
    pipeline,
    fog,
    hemi,
    sun,
    rimFill,
    stars,
    roadMat,
    carBodyMat,
    carGlassMat,
    carTiresMat,
    carRimsMat,
    carTrimMat,
    carHeadlightMat,
    carTaillightMat,
    sunDir,
    trackedTextures,
    extraVramBytes: pmremVramBytes,
    applyQuality,
    applyAtmosphere,
    dispose,
  }
}
