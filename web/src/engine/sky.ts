import * as THREE from 'three'
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js'

export const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 clipPos = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0);
  gl_Position = vec4(clipPos.xy, clipPos.w * 0.99998, clipPos.w);
}
`

export const SKY_FRAG = /* glsl */ `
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

  vec3 sunsetRaw = max(texture2D(uSunsetTex, uvHdr).rgb, vec3(0.0));
  vec3 nightRaw = max(texture2D(uNightTex, uvHdr).rgb, vec3(0.0));

  vec3 daySky = clamp(sunsetRaw * 0.58, vec3(0.0), vec3(2.4));
  float sunDot = max(dot(d, normalize(uSunDir)), 0.0001);
  float horizonBand = exp(-hUp * 8.0);
  daySky = mix(daySky, uHorizonTint, horizonBand * 0.42);
  float mieGlow = (pow(sunDot, 6.0) * 0.18 + pow(sunDot, 36.0) * 0.28 + pow(sunDot, 160.0) * 0.42) * uSunIntensity;
  daySky += uSunGlow * mieGlow;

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

export interface SkyUniforms {
  uSunsetTex: { value: THREE.Texture }
  uNightTex: { value: THREE.Texture }
  uSunDir: { value: THREE.Vector3 }
  uMoonDir: { value: THREE.Vector3 }
  uHorizonTint: { value: THREE.Color }
  uSunGlow: { value: THREE.Color }
  uGroundTint: { value: THREE.Color }
  uSunIntensity: { value: number }
  uMoonIntensity: { value: number }
  uNightMix: { value: number }
  uHdrYaw: { value: number }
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

export function createPinpointStars(count: number): {
  points: THREE.Points
  opacityUniform: { value: number }
} {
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
    tmpDir.set(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta))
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

export interface SkySystemHandle {
  uniforms: SkyUniforms
  skyDome: THREE.Mesh
  stars: THREE.Points
  starOpacityUniform: { value: number }
  envTextures: {
    day: THREE.Texture
    golden: THREE.Texture
    night: THREE.Texture
  }
  sunDirs: {
    day: THREE.Vector3
    golden: THREE.Vector3
    moon: THREE.Vector3
  }
  trackedTextures: THREE.Texture[]
  pmremVramBytes: number
  applyGolden: () => void
  applyDay: () => void
  applyNight: () => void
  dispose: () => void
}

export async function createSkySystem(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  sunsetUrl: string,
  nightUrl: string,
  starCount = 1200,
): Promise<SkySystemHandle> {
  const rgbeLoader = new RGBELoader()
  const [sunsetHdr, nightHdr] = await Promise.all([
    rgbeLoader.loadAsync(sunsetUrl),
    rgbeLoader.loadAsync(nightUrl),
  ])

  // Preserve exact equirect HDRI sampling settings (no mipmap seams).
  sunsetHdr.mapping = THREE.EquirectangularReflectionMapping
  sunsetHdr.generateMipmaps = false
  sunsetHdr.minFilter = THREE.LinearFilter
  nightHdr.mapping = THREE.EquirectangularReflectionMapping
  nightHdr.generateMipmaps = false
  nightHdr.minFilter = THREE.LinearFilter

  const uniforms: SkyUniforms = {
    uSunsetTex: { value: sunsetHdr },
    uNightTex: { value: nightHdr },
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

  const skyGeo = new THREE.SphereGeometry(18, 40, 24)
  const skyMat = new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: true,
  })
  const skyDome = new THREE.Mesh(skyGeo, skyMat)
  skyDome.frustumCulled = false
  skyDome.renderOrder = -100
  scene.add(skyDome)

  const sunDirs = {
    day: new THREE.Vector3(0.36, 0.84, 0.42).normalize(),
    golden: new THREE.Vector3(0.76, 0.26, -0.58).normalize(),
    moon: new THREE.Vector3(-0.48, 0.56, -0.67).normalize(),
  }

  const applyGolden = () => {
    uniforms.uSunDir.value.copy(sunDirs.golden)
    uniforms.uHorizonTint.value.set('#ffaa72')
    uniforms.uSunGlow.value.set('#ffc478')
    uniforms.uGroundTint.value.set('#463840')
    uniforms.uSunIntensity.value = 0.92
    uniforms.uMoonIntensity.value = 0.0
    uniforms.uNightMix.value = 0.0
    uniforms.uHdrYaw.value = 1.15
  }
  const applyDay = () => {
    uniforms.uSunDir.value.copy(sunDirs.day)
    uniforms.uHorizonTint.value.set('#bfe0fa')
    uniforms.uSunGlow.value.set('#fff1cf')
    uniforms.uGroundTint.value.set('#4e545c')
    uniforms.uSunIntensity.value = 0.65
    uniforms.uMoonIntensity.value = 0.0
    uniforms.uNightMix.value = 0.0
    uniforms.uHdrYaw.value = 2.65
  }
  const applyNight = () => {
    uniforms.uMoonDir.value.copy(sunDirs.moon)
    uniforms.uHorizonTint.value.set('#1a396c')
    uniforms.uSunGlow.value.set('#305490')
    uniforms.uGroundTint.value.set('#121a2d')
    uniforms.uSunIntensity.value = 0.0
    uniforms.uMoonIntensity.value = 1.0
    uniforms.uNightMix.value = 1.0
    uniforms.uHdrYaw.value = 0.4
  }

  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileCubemapShader()
  const bakeScene = new THREE.Scene()
  const bakeMesh = new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), skyMat)
  bakeMesh.frustumCulled = false
  bakeScene.add(bakeMesh)

  applyDay()
  const dayEnvRT = pmrem.fromScene(bakeScene, 0.025)
  applyNight()
  const nightEnvRT = pmrem.fromScene(bakeScene, 0.025)
  applyGolden()
  const sunsetEnvRT = pmrem.fromScene(bakeScene, 0.025)
  bakeMesh.geometry.dispose()
  pmrem.dispose()

  scene.background = null

  const { points: stars, opacityUniform: starOpacityUniform } = createPinpointStars(starCount)
  scene.add(stars)

  return {
    uniforms,
    skyDome,
    stars,
    starOpacityUniform,
    envTextures: {
      day: dayEnvRT.texture,
      golden: sunsetEnvRT.texture,
      night: nightEnvRT.texture,
    },
    sunDirs,
    trackedTextures: [sunsetHdr, nightHdr],
    // Three PMREM cubemap render targets (6 faces x 256x256 x 8B RGBA16F).
    pmremVramBytes: 3 * 6 * 256 * 256 * 8,
    applyGolden,
    applyDay,
    applyNight,
    dispose: () => {
      dayEnvRT.dispose()
      sunsetEnvRT.dispose()
      nightEnvRT.dispose()
      skyGeo.dispose()
      skyMat.dispose()
      stars.geometry.dispose()
      ;(stars.material as THREE.Material).dispose()
      sunsetHdr.dispose()
      nightHdr.dispose()
    },
  }
}
