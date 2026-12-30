import * as THREE from 'three'
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js'

export type QualityTier = 'low' | 'medium' | 'high'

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
  fog: THREE.Fog
  hemi: THREE.HemisphereLight
  sun: THREE.DirectionalLight
  rimFill: THREE.DirectionalLight
  lampLightA: THREE.PointLight
  lampLightB: THREE.PointLight
  stars: THREE.Points
  roadMat: THREE.MeshStandardMaterial
  sidewalkMat: THREE.MeshStandardMaterial
  sandMat: THREE.MeshStandardMaterial
  grassMat: THREE.MeshStandardMaterial
  oceanMat: THREE.ShaderMaterial
  carBodyMat: THREE.MeshPhysicalMaterial
  carGlassMat: THREE.MeshPhysicalMaterial
  carTiresMat: THREE.MeshStandardMaterial
  carRimsMat: THREE.MeshStandardMaterial
  carTrimMat: THREE.MeshStandardMaterial
  carHeadlightMat: THREE.MeshBasicMaterial
  carTaillightMat: THREE.MeshBasicMaterial
  carShadowProxyGeo: THREE.BufferGeometry
  carShadowProxyMat: THREE.MeshBasicMaterial
  sunOffsetVec: THREE.Vector3
  windTimeUniform: { value: number }
  oceanTimeUniform: { value: number }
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
uniform vec3 uZenith;
uniform vec3 uMid;
uniform vec3 uHorizon;
uniform vec3 uSunGlow;
uniform vec3 uGround;
uniform float uCloudStrength;
uniform float uCloudWarmth;
uniform float uSunIntensity;
uniform float uMoonIntensity;
uniform float uNightMix;
uniform float uHdrYaw;
varying vec3 vDir;

vec2 dirToEquirect(vec3 d, float yaw) {
  float c = cos(yaw), s = sin(yaw);
  vec3 r = vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
  float u = atan(r.z, r.x) * 0.15915494 + 0.5;
  float v = asin(clamp(r.y, -1.0, 1.0)) * 0.31830989 + 0.5;
  return vec2(u, v);
}

// Continuous 3D hash (Dave Hoskins) for seamless spherical value noise (ZERO polar/azimuth seams or ring clamps).
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise3(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  // Quintic C2-continuous interpolation for billowy organic edges.
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float n000 = hash13(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
  float nx00 = mix(n000, n100, u.x);
  float nx10 = mix(n010, n110, u.x);
  float nx01 = mix(n001, n101, u.x);
  float nx11 = mix(n011, n111, u.x);
  float nxy0 = mix(nx00, nx10, u.y);
  float nxy1 = mix(nx01, nx11, u.y);
  return mix(nxy0, nxy1, u.z);
}

const mat3 CLOUD_ROT3 = mat3(
   0.80,  0.60,  0.00,
  -0.48,  0.64,  0.60,
   0.36, -0.48,  0.80
);

// 4-octave isotropic 3D FBM evaluated directly on unit sphere direction.
float fbmCloud3(vec3 p) {
  float sum = 0.0;
  float amp = 0.52;
  float norm = 0.0;
  for (int i = 0; i < 4; i++) {
    sum += amp * vnoise3(p);
    norm += amp;
    p = CLOUD_ROT3 * p * 2.04 + vec3(11.3, 7.1, 13.7);
    amp *= 0.48;
  }
  return sum / norm;
}

// Fluffy rounded cumulus density field sampled on continuous 3D sphere direction (squash Y for stratified banks).
float cumulusDensity3(vec3 dir) {
  vec3 p = vec3(dir.x, dir.y * 2.35, dir.z) * 2.95 + vec3(2.4, 0.7, -1.9);
  vec3 warp = vec3(
    fbmCloud3(p * 0.52 + vec3(3.1, 1.7, 5.4)) - 0.5,
    fbmCloud3(p * 0.52 + vec3(8.2, 4.3, 2.1)) - 0.5,
    fbmCloud3(p * 0.52 + vec3(1.9, 9.6, 6.8)) - 0.5
  );
  vec3 q = p + warp * 0.48;
  float base = fbmCloud3(q);
  float detail = fbmCloud3(q * 2.10 + vec3(-4.2, 2.6, 3.8));
  float billow = base * 0.74 + detail * 0.26;
  // Soft painterly edges with generous cobalt sky gaps.
  float d = smoothstep(0.49, 0.78, billow);
  return pow(d, 0.92);
}

void main() {
  vec3 d = normalize(vDir);
  float elev = clamp(d.y, -1.0, 1.0);
  float hUp = max(elev, 0.0);
  vec3 sunDirN = normalize(uSunDir);
  float sunDot = max(dot(d, sunDirN), 0.0001);

  // Vivid coastal sky gradient: cobalt zenith -> cerulean mid -> warm apricot-peach horizon (ZERO purple wash!).
  vec3 sky = mix(uHorizon, uMid, smoothstep(0.0, 0.14, hUp));
  sky = mix(sky, uZenith, smoothstep(0.11, 0.40, hUp));

  // Luminous warm peach-apricot atmospheric horizon glow wrapping behind palms & cliffs.
  float band = exp(-hUp * 9.5);
  float sunAzimuthGlow = pow(sunDot, 1.45);
  vec3 horizonGlowCol = mix(uHorizon, uSunGlow, 0.24 + 0.40 * sunAzimuthGlow);
  sky = mix(sky, horizonGlowCol, band * 0.60 * (1.0 - uNightMix * 0.78));

  // Volumetric backlit coral-peach-gold cumulus clouds on continuous 3D direction (no wrap seam or ring clamp!).
  if (hUp > 0.0 && uCloudStrength > 0.01) {
    float dCenter = cumulusDensity3(d);
    if (dCenter > 0.001) {
      // Soft 2-tap directional self-shadowing along tangent toward sun direction.
      vec3 dNearDir = normalize(d + sunDirN * 0.075);
      vec3 dFarDir = normalize(d + sunDirN * 0.175);
      float dNear = cumulusDensity3(dNearDir);
      float dFar = cumulusDensity3(dFarDir);
      float shadowOcc = clamp(dNear * 0.62 + dFar * 0.38, 0.0, 1.0);

      float lightTerm = clamp((1.0 - shadowOcc) * 0.74 + (1.0 - dCenter) * 0.26, 0.0, 1.0);
      float rim = clamp((dCenter - dNear) * 1.9 + 0.28, 0.0, 1.0);
      float forwardScatter = pow(sunDot, 2.0) * 0.52;

      vec3 cShadowDay = mix(uMid * 0.88, vec3(0.76, 0.84, 0.96), 0.56);
      vec3 cLitDay = vec3(0.99, 0.99, 0.97);
      vec3 cShadowGold = vec3(0.58, 0.56, 0.74); // Cool periwinkle-rose shaded belly
      vec3 cMidGold = vec3(1.0, 0.66, 0.50);    // Warm coral-peach body
      vec3 cRimGold = vec3(1.0, 0.87, 0.64);    // Golden backlit rim (clamped <= 1.0 to avoid bloom blowout)

      float litAmt = clamp(lightTerm * 0.54 + rim * 0.38 + forwardScatter * 0.38, 0.0, 1.0);
      vec3 goldCloud = mix(cShadowGold, cMidGold, smoothstep(0.10, 0.60, litAmt));
      goldCloud = mix(goldCloud, cRimGold, smoothstep(0.56, 0.95, litAmt) * (0.48 + 0.52 * pow(sunDot, 1.3)));

      vec3 dayCloud = mix(cShadowDay, cLitDay, smoothstep(0.10, 0.78, litAmt));
      vec3 cloudCol = mix(dayCloud, goldCloud, uCloudWarmth);

      // Gentle horizon fade only (NO zenith ring clamp!).
      float hMask = smoothstep(0.02, 0.16, hUp);
      sky = mix(sky, cloudCol, clamp(dCenter * hMask * uCloudStrength * 1.08, 0.0, 0.92));
    }
  }

  // Natural atmospheric golden Mie glow (replaces hard circular white sun dot!).
  float mieWide = pow(sunDot, 5.0) * 0.22 * uSunIntensity;
  float mieMid = pow(sunDot, 22.0) * 0.32 * uSunIntensity;
  float mieCore = pow(sunDot, 150.0) * 0.48 * uSunIntensity;
  sky += uSunGlow * (mieWide + mieMid) + vec3(1.0, 0.89, 0.66) * mieCore;

  // Night mode: seamless 3D sapphire star dust & soft moon glow (zero equirect seam).
  if (uNightMix > 0.01) {
    float highMask = smoothstep(0.14, 0.46, hUp);
    float nebula = fbmCloud3(d * 3.8 + vec3(1.3, 4.7, -2.6));
    float milky = smoothstep(0.42, 0.78, nebula) * highMask;
    sky += vec3(0.05, 0.11, 0.26) * milky * uNightMix * 0.58;

    // Diagonal subtle Milky Way glow ribbon across zenith.
    float bandDist = abs(dot(d, normalize(vec3(0.55, -0.35, 0.75))));
    float mwBand = exp(-bandDist * bandDist * 16.0) * smoothstep(0.08, 0.36, hUp);
    sky += vec3(0.04, 0.07, 0.16) * mwBand * uNightMix;

    float moonDot = max(dot(d, normalize(uMoonDir)), 0.0001);
    float moonGlow = pow(moonDot, 28.0) * 0.24 + pow(moonDot, 6.0) * 0.08;
    float moonDisk = smoothstep(0.9986, 0.9994, moonDot) * 1.05;
    sky += vec3(0.42, 0.64, 1.0) * moonGlow * uMoonIntensity * uNightMix;
    sky += vec3(0.90, 0.94, 1.0) * moonDisk * uMoonIntensity * uNightMix;

    float cityAlign = max(0.0, -d.x * 0.8 + 0.2);
    sky += vec3(0.12, 0.07, 0.14) * exp(-hUp * 12.0) * (0.35 + 0.65 * cityAlign) * uNightMix * 0.38;
  }

  if (elev < 0.0) {
    float g = smoothstep(0.0, -0.35, elev);
    sky = mix(uHorizon * 0.84, uGround, g);
  }

  gl_FragColor = vec4(sky, 1.0);
}
`

function createSkyMaterial(sunsetTex: THREE.Texture, nightTex: THREE.Texture) {
  const uniforms = {
    uSunsetTex: { value: sunsetTex },
    uNightTex: { value: nightTex },
    uSunDir: { value: new THREE.Vector3(0.76, 0.25, -0.58).normalize() },
    uMoonDir: { value: new THREE.Vector3(-0.48, 0.56, -0.67).normalize() },
    uZenith: { value: new THREE.Color('#1852b8') },
    uMid: { value: new THREE.Color('#528cd4') },
    uHorizon: { value: new THREE.Color('#ffaa6e') },
    uSunGlow: { value: new THREE.Color('#ffc478') },
    uGround: { value: new THREE.Color('#52424a') },
    uCloudStrength: { value: 0.84 },
    uCloudWarmth: { value: 0.96 },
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
  float hFade = smoothstep(0.03, 0.22, vElev);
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
  // Orthonormal basis for a tilted coastal Milky Way cluster band.
  const bandN = new THREE.Vector3(0.55, -0.35, 0.75).normalize()
  const bandU = new THREE.Vector3(0.83, 0.14, -0.54).normalize()
  const bandV = new THREE.Vector3().crossVectors(bandN, bandU).normalize()
  const tmpDir = new THREE.Vector3()

  for (let i = 0; i < count; i++) {
    const r = 420
    if (i < count * 0.36) {
      // Concentrated Milky Way star band.
      const ang = rnd() * Math.PI * 2
      const spread = (rnd() + rnd() + rnd() - 1.5) * 0.24
      tmpDir
        .copy(bandU).multiplyScalar(Math.cos(ang))
        .addScaledVector(bandV, Math.sin(ang))
        .addScaledVector(bandN, spread)
        .normalize()
      if (tmpDir.y < 0.04) tmpDir.y = Math.abs(tmpDir.y) + 0.05
      tmpDir.normalize()
    } else {
      // Uniform upper-hemisphere field.
      const theta = rnd() * Math.PI * 2
      const phi = Math.acos(0.03 + rnd() * 0.97)
      tmpDir.set(
        Math.sin(phi) * Math.cos(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.sin(theta),
      )
    }
    pos[i * 3 + 0] = tmpDir.x * r
    pos[i * 3 + 1] = tmpDir.y * r
    pos[i * 3 + 2] = tmpDir.z * r

    const tint = rnd()
    const isHeroStar = rnd() > 0.94
    const bright = isHeroStar
      ? 0.92 + rnd() * 0.28
      : 0.34 + Math.pow(rnd(), 2.0) * 0.62
    size[i] = isHeroStar
      ? 2.8 + rnd() * 1.4
      : 1.15 + Math.pow(rnd(), 1.8) * 1.75
    // Subtle blue-white, pure-white, and warm gold stellar temperatures.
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

/** Lightweight ~24-tri rounded chassis shadow caster for `medium` preset multi-car headroom. */
function createCarShadowProxyGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(2.05, 0.72, 4.25, 1, 1, 1)
  geo.translate(0, 0.56, 0)
  return geo
}

export async function createEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  maxAniso: number,
): Promise<EnvironmentHandle> {
  const fog = new THREE.Fog('#e69c79', 82, 265)
  scene.fog = fog

  const hemi = new THREE.HemisphereLight('#7ab8ff', '#6c565a', 0.98)
  scene.add(hemi)

  // Tight texel-snapped directional shadow frustum.
  const sun = new THREE.DirectionalLight('#ffca82', 2.55)
  sun.shadow.camera.near = 2
  sun.shadow.camera.far = 96
  sun.shadow.camera.left = -24
  sun.shadow.camera.right = 24
  sun.shadow.camera.top = 24
  sun.shadow.camera.bottom = -24
  sun.shadow.bias = -0.00025
  sun.shadow.normalBias = 0.015
  sun.shadow.radius = 2.6
  scene.add(sun)
  scene.add(sun.target)

  // Cool cobalt opposing rim/fill aimed toward rear/side faces keeps bumpers, tires, trunks & poles readable.
  const rimFill = new THREE.DirectionalLight('#6496e8', 0.85)
  rimFill.position.set(-24, 18, 28)
  scene.add(rimFill)

  // Two nearest warm amber streetlamp PointLights for rich Night bounce onto sidewalks/benches/car.
  const lampLightA = new THREE.PointLight('#ffaa3e', 0.0, 28.0, 1.35)
  const lampLightB = new THREE.PointLight('#ffaa3e', 0.0, 28.0, 1.35)
  scene.add(lampLightA)
  scene.add(lampLightB)

  const rgbeLoader = new RGBELoader()
  const texLoader = new THREE.TextureLoader()

  const [sunsetHdr, nightHdr, asphaltTex, tileTex, sandTex, grassTex] = await Promise.all([
    rgbeLoader.loadAsync('./assets/env/qwantani_sunset_puresky_1k.hdr'),
    rgbeLoader.loadAsync('./assets/env/rogland_clear_night_1k.hdr'),
    loadPbrSet(texLoader, './assets/textures/asphalt_02', 'asphalt_02', 5, 290, maxAniso),
    loadPbrSet(texLoader, './assets/textures/concrete_tiles_02', 'concrete_tiles_02', 2.4, 290, maxAniso),
    loadPbrSet(texLoader, './assets/textures/coast_sand_01', 'coast_sand_01', 4, 180, maxAniso),
    loadPbrSet(texLoader, './assets/textures/leafy_grass', 'leafy_grass', 48, 180, maxAniso),
  ])

  sunsetHdr.mapping = THREE.EquirectangularReflectionMapping
  nightHdr.mapping = THREE.EquirectangularReflectionMapping

  // Graded coastal sky dome matching ref-01..03 (no blown-out white haze or brown night hills!).
  const skyGeo = new THREE.SphereGeometry(18, 40, 24)
  const { mat: skyMat, uniforms: skyU } = createSkyMaterial(sunsetHdr, nightHdr)
  const skyDome = new THREE.Mesh(skyGeo, skyMat)
  skyDome.frustumCulled = false
  skyDome.renderOrder = -100
  scene.add(skyDome)

  // Bake crisp PMREM cubemaps directly from our graded sky dome for cohesive Golden, Day & Night reflections.
  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileCubemapShader()
  const bakeScene = new THREE.Scene()
  const bakeMesh = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), skyMat)
  bakeMesh.frustumCulled = false
  bakeScene.add(bakeMesh)

  const setSkyGolden = () => {
    skyU.uSunDir.value.set(0.76, 0.25, -0.58).normalize()
    skyU.uZenith.value.set('#1852b8')
    skyU.uMid.value.set('#528cd4')
    skyU.uHorizon.value.set('#ffaa6e')
    skyU.uSunGlow.value.set('#ffc478')
    skyU.uGround.value.set('#52424a')
    skyU.uCloudStrength.value = 0.84
    skyU.uCloudWarmth.value = 0.96
    skyU.uSunIntensity.value = 0.92
    skyU.uMoonIntensity.value = 0.0
    skyU.uNightMix.value = 0.0
  }
  const setSkyDay = () => {
    skyU.uSunDir.value.set(0.36, 0.84, 0.42).normalize()
    skyU.uZenith.value.set('#1d62c8')
    skyU.uMid.value.set('#5ea6ec')
    skyU.uHorizon.value.set('#bfe0fa')
    skyU.uSunGlow.value.set('#fff1cf')
    skyU.uGround.value.set('#565b62')
    skyU.uCloudStrength.value = 0.62
    skyU.uCloudWarmth.value = 0.06
    skyU.uSunIntensity.value = 0.78
    skyU.uMoonIntensity.value = 0.0
    skyU.uNightMix.value = 0.0
  }
  const setSkyNight = () => {
    skyU.uMoonDir.value.set(-0.48, 0.56, -0.67).normalize()
    skyU.uZenith.value.set('#05122e')
    skyU.uMid.value.set('#0d2450')
    skyU.uHorizon.value.set('#1a396c')
    skyU.uSunGlow.value.set('#305490')
    skyU.uGround.value.set('#1a263e')
    skyU.uCloudStrength.value = 0.0
    skyU.uCloudWarmth.value = 0.0
    skyU.uSunIntensity.value = 0.0
    skyU.uMoonIntensity.value = 1.0
    skyU.uNightMix.value = 1.0
  }

  setSkyDay()
  const dayEnvRT = pmrem.fromScene(bakeScene, 0.03)
  setSkyNight()
  const nightEnvRT = pmrem.fromScene(bakeScene, 0.03)
  setSkyGolden()
  const sunsetEnvRT = pmrem.fromScene(bakeScene, 0.03)
  bakeMesh.geometry.dispose()
  pmrem.dispose()

  scene.background = null

  const trackedTextures: THREE.Texture[] = [
    asphaltTex.map, asphaltTex.normalMap, asphaltTex.armMap,
    tileTex.map, tileTex.normalMap, tileTex.armMap,
    sandTex.map, sandTex.normalMap, sandTex.armMap,
    grassTex.map, grassTex.normalMap, grassTex.armMap,
    sunsetHdr, nightHdr,
  ]
  // Three PMREM cubemap render targets (6 faces x 256x256 x 8B RGBA16F).
  const extraVramBytes = 3 * 6 * 256 * 256 * 8

  const { points: stars, opacityUniform: starOpacityUniform } = createPinpointStars(1450)
  const starMat = stars.material as THREE.ShaderMaterial
  scene.add(stars)

  const windTimeUniform = { value: 0.0 }
  const oceanTimeUniform = { value: 0.0 }

  // Dry, gritty, weathered matte tarmac (ZERO glossy wet-plastic specular blobs!).
  const roadMat = new THREE.MeshStandardMaterial({
    color: '#abafb6',
    map: asphaltTex.map,
    normalMap: asphaltTex.normalMap,
    normalScale: new THREE.Vector2(0.95, 0.95),
    roughnessMap: asphaltTex.armMap,
    roughness: 0.94,
    metalness: 0.0,
    envMapIntensity: 0.08,
  })
  roadMat.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.vertexShader = 'varying vec3 vRoadWp;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nvRoadWp = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;',
    )
    shader.fragmentShader = 'varying vec3 vRoadWp;\n' + shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float laneWear = smoothstep(1.45, 0.25, abs(abs(vRoadWp.x) - 3.3));
        float macro = 0.92 + 0.08 * sin(vRoadWp.z * 0.075 + vRoadWp.x * 0.19);
        float grit = 0.96 + 0.04 * sin(vRoadWp.z * 0.48 - vRoadWp.x * 0.9);
        float centerWarm = smoothstep(2.2, 0.0, abs(vRoadWp.x)) * 0.03;
        diffuseColor.rgb *= mix(1.0, 0.84, laneWear * 0.42) * macro * grit + centerWarm;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float trackPolish = smoothstep(1.3, 0.20, abs(abs(vRoadWp.x) - 3.3));
        roughnessFactor = clamp(roughnessFactor - trackPolish * 0.03, 0.88, 0.99);`,
      )
  }

  // Warm sunlit sandstone tiled sidewalks matching ref-01..03.
  const sidewalkMat = new THREE.MeshStandardMaterial({
    color: '#f7ebd8',
    map: tileTex.map,
    normalMap: tileTex.normalMap,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: tileTex.armMap,
    roughness: 0.84,
    metalness: 0.01,
    envMapIntensity: 0.24,
  })

  // Coastal beach sand with distinct damp wet-sand shoreline transition at x = 42..45m beside ocean surf foam.
  const sandMat = new THREE.MeshStandardMaterial({
    color: '#f2d3a8',
    map: sandTex.map,
    normalMap: sandTex.normalMap,
    normalScale: new THREE.Vector2(0.80, 0.80),
    roughnessMap: sandTex.armMap,
    roughness: 0.95,
    metalness: 0.0,
    envMapIntensity: 0.22,
  })
  sandMat.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.vertexShader = 'varying vec3 vSandWp;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nvSandWp = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;',
    )
    shader.fragmentShader = 'varying vec3 vSandWp;\n' + shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float shoreEdge = vSandWp.x + sin(vSandWp.z * 0.11) * 1.15 + sin(vSandWp.z * 0.27 + 1.4) * 0.45;
        float wet = smoothstep(39.8, 43.8, shoreEdge);
        float deepWet = smoothstep(42.2, 44.6, shoreEdge);
        diffuseColor.rgb *= mix(1.0, 0.56, wet) * mix(1.0, 0.72, deepWet);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float shoreEdgeR = vSandWp.x + sin(vSandWp.z * 0.11) * 1.15 + sin(vSandWp.z * 0.27 + 1.4) * 0.45;
        float wetR = smoothstep(40.2, 44.0, shoreEdgeR);
        roughnessFactor = mix(roughnessFactor, 0.18, wetR);`,
      )
  }

  // Matte coastal park turf: ZERO sky specular sheen (fixes cyan Night grass!) + rich multi-scale breakup.
  const grassMat = new THREE.MeshStandardMaterial({
    color: '#94be6c',
    map: grassTex.map,
    normalMap: grassTex.normalMap,
    normalScale: new THREE.Vector2(1.15, 1.15),
    roughnessMap: grassTex.armMap,
    roughness: 0.96,
    metalness: 0.0,
    envMapIntensity: 0.04,
  })
  grassMat.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.vertexShader = 'varying vec3 vGrassWp;\n' + shader.vertexShader.replace(
      '#include <worldpos_vertex>',
      '#include <worldpos_vertex>\nvGrassWp = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;',
    )
    shader.fragmentShader = 'varying vec3 vGrassWp;\n' + shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float gMacro = sin(vGrassWp.z * 0.075 + vGrassWp.x * 0.09) * cos(vGrassWp.x * 0.13 - vGrassWp.z * 0.05);
        float gMid = sin(vGrassWp.z * 0.29 + cos(vGrassWp.x * 0.24) * 1.6);
        float gFine = cos(vGrassWp.x * 0.85 - vGrassWp.z * 0.72);
        float gShade = clamp(0.88 + gMacro * 0.16 + gMid * 0.09 + gFine * 0.05, 0.68, 1.18);
        vec3 warmDry = vec3(1.10, 1.02, 0.82);
        vec3 lushDeep = vec3(0.84, 1.02, 0.80);
        diffuseColor.rgb *= mix(lushDeep, warmDry, smoothstep(-0.5, 0.65, gMacro * 0.6 + gMid * 0.4)) * gShade;`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = max(roughnessFactor, 0.94);`,
      )
  }

  // Sparkling turquoise-to-sapphire coastal ocean with organic scalloped surf foam & seamless horizon blend.
  const oceanUniforms = {
    uTime: oceanTimeUniform,
    uShallow: { value: new THREE.Color('#18bed6') },
    uDeep: { value: new THREE.Color('#0a529c') },
    uSkySpec: { value: new THREE.Color('#ffbe72') },
    uSkyZenith: { value: new THREE.Color('#1f58b8') },
    uFoam: { value: new THREE.Color('#f0f8fc') },
    uFoamStrength: { value: 0.85 },
    uSparkleStrength: { value: 0.42 },
    uFogColor: { value: new THREE.Color('#e69c79') },
    uFogNear: { value: 82.0 },
    uFogFar: { value: 265.0 },
  }
  const oceanMat = new THREE.ShaderMaterial({
    uniforms: oceanUniforms,
    vertexShader: `varying vec3 vWp; void main(){ vec4 wp = modelMatrix * instanceMatrix * vec4(position,1.0); vWp = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: `
      uniform float uTime; uniform vec3 uShallow; uniform vec3 uDeep; uniform vec3 uSkySpec; uniform vec3 uSkyZenith;
      uniform vec3 uFoam; uniform float uFoamStrength; uniform float uSparkleStrength;
      uniform vec3 uFogColor; uniform float uFogNear; uniform float uFogFar; varying vec3 vWp;
      void main(){
        float curve = sin(vWp.z * 0.11) * 1.15 + sin(vWp.z * 0.27 + 1.4) * 0.45;
        float distShore = max(0.0, vWp.x - (43.4 + curve));
        float shore = clamp(distShore / 62.0, 0.0, 1.0);

        float w1 = sin(vWp.x * 0.55 - uTime * 1.35 + sin(vWp.z * 0.16) * 2.1);
        float w2 = sin(vWp.z * 0.42 + uTime * 0.92 + vWp.x * 0.18);
        float w3 = sin((vWp.x * 0.85 + vWp.z * 0.65) - uTime * 1.55);
        float waveH = (w1 + w2 * 0.7 + w3 * 0.4) * 0.5;

        vec3 V = normalize(cameraPosition - vWp);
        float fresnel = pow(1.0 - max(V.y, 0.0), 4.0);
        float sparkle = pow(max(0.0, w1 * w2 * 0.75 + w3 * 0.35), 14.0);

        vec3 base = mix(uShallow, uDeep, smoothstep(0.0, 0.90, shore));
        vec3 reflCol = mix(uSkyZenith * 0.72, uSkySpec, clamp(0.28 + fresnel * 0.72, 0.0, 1.0));
        vec3 col = mix(base, reflCol, fresnel * 0.46);
        col += uSkySpec * (max(0.0, waveH) * 0.06 + sparkle * uSparkleStrength);

        // Delicate organic scalloped surf foam ribbons hugging the curved wet shoreline.
        float fe = 1.0 - smoothstep(0.0, 3.2, distShore);
        float fNoise = 0.45 + 0.55 * sin(vWp.z * 0.52 + sin(vWp.x * 0.6) * 2.2);
        float waveLine1 = smoothstep(0.55, 0.90, sin(distShore * 1.65 - uTime * 1.55 + curve * 0.8)) * fe;
        float waveLine2 = smoothstep(0.72, 0.96, sin(distShore * 0.95 - uTime * 1.15 - 1.2 + vWp.z * 0.10)) * (1.0 - smoothstep(0.0, 7.0, distShore));
        float foamMask = clamp((fe * 0.46 * fNoise) + waveLine1 * 0.52 + waveLine2 * 0.24, 0.0, 0.85) * uFoamStrength;
        col = mix(col, uFoam, foamMask);

        float distCam = length(vWp - cameraPosition);
        col = mix(col, uFogColor, smoothstep(uFogNear, uFogFar, distCam));
        gl_FragColor = vec4(col, 1.0);
      }`,
  })

  // Hero Ferrari Rosso Corsa silky clearcoat enamel (rich deep crimson, ZERO blown-out white hood hotspot!).
  const carBodyMat = new THREE.MeshPhysicalMaterial({
    color: '#e8d8d8',
    roughness: 0.34,
    metalness: 0.16,
    clearcoat: 0.72,
    clearcoatRoughness: 0.28,
    envMapIntensity: 0.36,
  })
  const carGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#2c4460',
    roughness: 0.06,
    metalness: 0.20,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.70,
    side: THREE.DoubleSide,
  })
  const carTiresMat = new THREE.MeshStandardMaterial({ color: '#242830', roughness: 0.88, metalness: 0.0, envMapIntensity: 0.16 })
  const carRimsMat = new THREE.MeshStandardMaterial({ color: '#9aa3b2', roughness: 0.30, metalness: 0.84, envMapIntensity: 0.72 })
  const carTrimMat = new THREE.MeshStandardMaterial({ color: '#22262e', roughness: 0.62, metalness: 0.25, envMapIntensity: 0.35 })
  const carHeadlightMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 2.65, 1.9), side: THREE.DoubleSide, toneMapped: false })
  // Pure white base multiplied by per-instance crimson/brake color in main.ts.
  const carTaillightMat = new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide, toneMapped: false })

  const carShadowProxyGeo = createCarShadowProxyGeometry()
  const carShadowProxyMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })

  // Pre-allocated atmosphere colors (zero per-frame allocations).
  const cFogDay = new THREE.Color('#b8daf8')
  const cFogGold = new THREE.Color('#eaa87d')
  const cFogNight = new THREE.Color('#0f2345')
  const cSunDay = new THREE.Color('#fff1d4')
  const cSunGold = new THREE.Color('#ffca82')
  const cMoon = new THREE.Color('#90b8ff')
  const cHemiDay = new THREE.Color('#80c4ff')
  const cHemiGold = new THREE.Color('#7ab8ff')
  const cHemiNight = new THREE.Color('#4a6ea8')
  const cGroundDay = new THREE.Color('#665c52')
  const cGroundGold = new THREE.Color('#6c565a')
  const cGroundNight = new THREE.Color('#383e38')
  const cGrassDay = new THREE.Color('#94be6c')
  const cGrassGold = new THREE.Color('#92ba68')
  // Warmer olive-forest tint compensates for cool blue moonlight + dark leafy_grass map so Night turf stays readable matte green (never black or cyan!).
  const cGrassNight = new THREE.Color('#789452')
  const cOceanShallowDay = new THREE.Color('#18bed6')
  const cOceanDeepDay = new THREE.Color('#0a529c')
  const cOceanShallowNight = new THREE.Color('#0c3863')
  const cOceanDeepNight = new THREE.Color('#041536')
  const cFoamDay = new THREE.Color('#f4fafd')
  const cFoamNight = new THREE.Color('#466b96')
  const cSkyZenithDay = new THREE.Color('#1d62c8')
  const cSkyZenithGold = new THREE.Color('#1852b8')
  const cSkyZenithNight = new THREE.Color('#05122e')
  const cSkyMidDay = new THREE.Color('#5ea6ec')
  const cSkyMidGold = new THREE.Color('#528cd4')
  const cSkyMidNight = new THREE.Color('#0d2450')
  const cSkyHorizDay = new THREE.Color('#bfe0fa')
  const cSkyHorizGold = new THREE.Color('#ffaa6e')
  const cSkyHorizNight = new THREE.Color('#1a396c')
  const cSkyGlowDay = new THREE.Color('#fff1cf')
  const cSkyGlowGold = new THREE.Color('#ffc478')
  const cSkyGlowNight = new THREE.Color('#305490')
  const cSkyGroundDay = new THREE.Color('#565b62')
  const cSkyGroundGold = new THREE.Color('#52424a')
  const cSkyGroundNight = new THREE.Color('#1a263e')
  const cSunDirDay = new THREE.Vector3(0.36, 0.84, 0.42).normalize()
  const cSunDirGold = new THREE.Vector3(0.76, 0.25, -0.58).normalize()
  const cRoadDay = new THREE.Color('#abafb6')
  const cRoadNight = new THREE.Color('#969eae')
  const sunOffsetVec = new THREE.Vector3(38, 16, -28)
  let currentEnvMode: 'day' | 'golden' | 'night' | null = null
  let baseEnvIntensity = 0.84

  const applyQuality = (tier: QualityTier) => {
    if (tier === 'low') {
      baseEnvIntensity = 0.82
      carBodyMat.clearcoat = 0.0
      carGlassMat.clearcoat = 0.0
      lampLightA.intensity = 0
      lampLightB.intensity = 0
    } else if (tier === 'medium') {
      baseEnvIntensity = 0.82
      carBodyMat.clearcoat = 0.72
      carBodyMat.clearcoatRoughness = 0.28
      carGlassMat.clearcoat = 1.0
    } else {
      baseEnvIntensity = 0.86
      carBodyMat.clearcoat = 0.72
      carBodyMat.clearcoatRoughness = 0.28
      carGlassMat.clearcoat = 1.0
    }
    scene.environmentIntensity = currentEnvMode === 'night' ? Math.max(baseEnvIntensity, 0.95) : baseEnvIntensity
  }

  const applyAtmosphere = (timeOfDay: number, headlightIntensity: number, out?: AtmosphereResult): AtmosphereResult => {
    const h = ((timeOfDay % 24) + 24) % 24
    const night = headlightIntensity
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

    if (night > 0.30) {
      const k = Math.min(1, (night - 0.30) / 0.70)
      skyU.uZenith.value.copy(cSkyZenithGold).lerp(cSkyZenithNight, k)
      skyU.uMid.value.copy(cSkyMidGold).lerp(cSkyMidNight, k)
      skyU.uHorizon.value.copy(cSkyHorizGold).lerp(cSkyHorizNight, k)
      skyU.uSunGlow.value.copy(cSkyGlowGold).lerp(cSkyGlowNight, k)
      skyU.uGround.value.copy(cSkyGroundGold).lerp(cSkyGroundNight, k)
      skyU.uSunDir.value.copy(cSunDirGold)
      skyU.uCloudStrength.value = THREE.MathUtils.lerp(0.68, 0.0, k)
      skyU.uCloudWarmth.value = THREE.MathUtils.lerp(0.90, 0.0, k)
      skyU.uSunIntensity.value = THREE.MathUtils.lerp(0.62, 0.0, k)
      skyU.uMoonIntensity.value = k
      skyU.uNightMix.value = k

      fog.color.copy(cFogGold).lerp(cFogNight, k)
      fog.near = 58; fog.far = 225
      sun.color.copy(cSunGold).lerp(cMoon, k)
      sun.intensity = THREE.MathUtils.lerp(1.45, 0.78, k)
      sunOffsetVec.set(-24, 30, -26)
      hemi.color.copy(cHemiGold).lerp(cHemiNight, k)
      hemi.groundColor.copy(cGroundGold).lerp(cGroundNight, k)
      hemi.intensity = THREE.MathUtils.lerp(0.98, 0.88, k)
      rimFill.intensity = THREE.MathUtils.lerp(0.85, 0.68, k)
      rimFill.position.set(-24, 18, 28)
      scene.environmentIntensity = THREE.MathUtils.lerp(baseEnvIntensity, 0.95, k)
      renderer.toneMappingExposure = 1.04
      roadMat.color.copy(cRoadDay).lerp(cRoadNight, k)
      roadMat.envMapIntensity = 0.08
      grassMat.color.copy(cGrassGold).lerp(cGrassNight, k)
      grassMat.envMapIntensity = 0.04
      oceanUniforms.uShallow.value.copy(cOceanShallowDay).lerp(cOceanShallowNight, k)
      oceanUniforms.uDeep.value.copy(cOceanDeepDay).lerp(cOceanDeepNight, k)
      oceanUniforms.uSkySpec.value.copy(cMoon).multiplyScalar(0.38)
      oceanUniforms.uSkyZenith.value.copy(cSkyZenithNight).lerp(cSkyMidNight, 0.45)
      oceanUniforms.uFoam.value.copy(cFoamDay).lerp(cFoamNight, k)
      oceanUniforms.uFoamStrength.value = THREE.MathUtils.lerp(0.92, 0.44, k)
      oceanUniforms.uSparkleStrength.value = THREE.MathUtils.lerp(0.42, 0.14, k)
      starOpacityUniform.value = k * 0.98
    } else if (isGolden) {
      skyU.uZenith.value.copy(cSkyZenithGold)
      skyU.uMid.value.copy(cSkyMidGold)
      skyU.uHorizon.value.copy(cSkyHorizGold)
      skyU.uSunGlow.value.copy(cSkyGlowGold)
      skyU.uGround.value.copy(cSkyGroundGold)
      skyU.uSunDir.value.copy(cSunDirGold)
      skyU.uCloudStrength.value = 0.84
      skyU.uCloudWarmth.value = 0.96
      skyU.uSunIntensity.value = 0.92
      skyU.uMoonIntensity.value = 0.0
      skyU.uNightMix.value = 0.0

      fog.color.copy(cFogGold)
      fog.near = 82; fog.far = 265
      sun.color.copy(cSunGold)
      sun.intensity = 2.55
      sunOffsetVec.set(38, 16, -28)
      hemi.color.copy(cHemiGold)
      hemi.groundColor.copy(cGroundGold)
      hemi.intensity = 0.98
      rimFill.intensity = 0.85
      rimFill.position.set(-24, 18, 28)
      scene.environmentIntensity = baseEnvIntensity
      renderer.toneMappingExposure = 0.97
      roadMat.color.copy(cRoadDay)
      roadMat.envMapIntensity = 0.08
      grassMat.color.copy(cGrassGold)
      grassMat.envMapIntensity = 0.04
      oceanUniforms.uShallow.value.copy(cOceanShallowDay)
      oceanUniforms.uDeep.value.copy(cOceanDeepDay)
      oceanUniforms.uSkySpec.value.copy(cSkyGlowGold)
      oceanUniforms.uSkyZenith.value.copy(cSkyZenithGold)
      oceanUniforms.uFoam.value.copy(cFoamDay)
      oceanUniforms.uFoamStrength.value = 0.92
      oceanUniforms.uSparkleStrength.value = 0.42
      starOpacityUniform.value = 0.0
    } else {
      skyU.uZenith.value.copy(cSkyZenithDay)
      skyU.uMid.value.copy(cSkyMidDay)
      skyU.uHorizon.value.copy(cSkyHorizDay)
      skyU.uSunGlow.value.copy(cSkyGlowDay)
      skyU.uGround.value.copy(cSkyGroundDay)
      skyU.uSunDir.value.copy(cSunDirDay)
      skyU.uCloudStrength.value = 0.62
      skyU.uCloudWarmth.value = 0.06
      skyU.uSunIntensity.value = 0.78
      skyU.uMoonIntensity.value = 0.0
      skyU.uNightMix.value = 0.0

      fog.color.copy(cFogDay)
      fog.near = 92; fog.far = 285
      sun.color.copy(cSunDay)
      sun.intensity = 2.35
      sunOffsetVec.set(20, 48, 24)
      hemi.color.copy(cHemiDay)
      hemi.groundColor.copy(cGroundDay)
      hemi.intensity = 0.92
      rimFill.intensity = 0.58
      rimFill.position.set(-22, 18, 24)
      scene.environmentIntensity = baseEnvIntensity
      renderer.toneMappingExposure = 0.91
      roadMat.color.copy(cRoadDay)
      roadMat.envMapIntensity = 0.08
      grassMat.color.copy(cGrassDay)
      grassMat.envMapIntensity = 0.04
      oceanUniforms.uShallow.value.copy(cOceanShallowDay)
      oceanUniforms.uDeep.value.copy(cOceanDeepDay)
      oceanUniforms.uSkySpec.value.copy(cSkyGlowDay)
      oceanUniforms.uSkyZenith.value.copy(cSkyZenithDay)
      oceanUniforms.uFoam.value.copy(cFoamDay)
      oceanUniforms.uFoamStrength.value = 0.92
      oceanUniforms.uSparkleStrength.value = 0.36
      starOpacityUniform.value = 0.0
    }
    stars.visible = starOpacityUniform.value > 0.02
    oceanUniforms.uFogColor.value.copy(fog.color)
    oceanUniforms.uFogNear.value = fog.near
    oceanUniforms.uFogFar.value = fog.far

    const hlBoost = 3.0 + headlightIntensity * 3.0
    carHeadlightMat.color.setRGB(1.0 * hlBoost, 0.88 * hlBoost, 0.62 * hlBoost)
    const tlBaseBoost = 1.6
    const tlBrakeBoost = 3.2
    if (out) {
      out.hlBoost = hlBoost
      out.tlBaseBoost = tlBaseBoost
      out.tlBrakeBoost = tlBrakeBoost
      return out
    }
    return { hlBoost, tlBaseBoost, tlBrakeBoost }
  }

  const dispose = () => {
    dayEnvRT.dispose()
    sunsetEnvRT.dispose()
    nightEnvRT.dispose()
    skyGeo.dispose()
    skyMat.dispose()
    roadMat.dispose()
    sidewalkMat.dispose()
    sandMat.dispose()
    grassMat.dispose()
    oceanMat.dispose()
    carBodyMat.dispose()
    carGlassMat.dispose()
    carTiresMat.dispose()
    carRimsMat.dispose()
    carTrimMat.dispose()
    carHeadlightMat.dispose()
    carTaillightMat.dispose()
    carShadowProxyGeo.dispose()
    carShadowProxyMat.dispose()
    stars.geometry.dispose()
    starMat.dispose()
    for (const t of trackedTextures) t.dispose()
  }

  return {
    fog, hemi, sun, rimFill, lampLightA, lampLightB, stars,
    roadMat, sidewalkMat, sandMat, grassMat, oceanMat,
    carBodyMat, carGlassMat, carTiresMat, carRimsMat, carTrimMat, carHeadlightMat, carTaillightMat,
    carShadowProxyGeo, carShadowProxyMat,
    sunOffsetVec, windTimeUniform, oceanTimeUniform, trackedTextures, extraVramBytes,
    applyQuality, applyAtmosphere, dispose,
  }
}
