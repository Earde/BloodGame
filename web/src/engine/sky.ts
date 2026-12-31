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
uniform vec3 uSunDir;
uniform vec3 uMoonDir;
uniform vec3 uHorizonTint;
uniform vec3 uSunGlow;
uniform vec3 uGroundTint;
uniform float uSunIntensity;
uniform float uMoonIntensity;
uniform float uNightMix;
uniform float uHdrYaw;
uniform float uBakeMode;
uniform float uTime;
varying vec3 vDir;

vec2 dirToEquirect(vec3 d, float yaw) {
  float c = cos(yaw);
  float s = sin(yaw);
  vec3 r = vec3(d.x * c - d.z * s, d.y, d.x * s + d.z * c);
  float u = atan(r.z, r.x + 1e-6) * 0.15915494 + 0.5;
  float v = asin(clamp(r.y, -0.9999, 0.9999)) * 0.31830989 + 0.5;
  return vec2(u, v);
}

// Grid-free analytic multi-sine wave field (avoids floor()/fract() seams on D3D11 ANGLE).
float skyWave(vec2 p) {
  float a = sin(p.x * 1.13 + sin(p.y * 0.89 + 0.7) * 0.65);
  float b = cos(p.y * 1.27 - sin(p.x * 0.79 - 1.1) * 0.58);
  float c = sin((p.x * 0.76 + p.y * 0.65) * 1.41 + 1.9);
  return (a * 0.42 + b * 0.36 + c * 0.22) * 0.5 + 0.5;
}

// 5-octave rotated, domain-warped analytic FBM for silky seam-free coastal clouds.
float skyFbm(vec2 p) {
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  vec2 warp = vec2(
    skyWave(p * 0.78 + vec2(1.7, -2.3)),
    skyWave(p * 0.84 + vec2(-3.1, 2.9))
  ) - 0.5;
  vec2 q = p + warp * 0.92;
  float sum = 0.0;
  float amp = 0.50;
  float norm = 0.0;
  for (int i = 0; i < 5; i++) {
    sum += amp * skyWave(q);
    norm += amp;
    q = rot * q * 2.12 + vec2(1.9, 1.3) + warp * 0.22;
    amp *= 0.50;
  }
  return sum / max(norm, 0.0001);
}

void main() {
  vec3 d = normalize(vDir + vec3(1e-5));
  vec3 sunDir = normalize(uSunDir + vec3(1e-5));
  vec3 moonDir = normalize(uMoonDir + vec3(1e-5));
  float elev = clamp(d.y, -1.0, 1.0);
  float hUp = max(elev, 0.0);
  float horizonBand = exp(-hUp * 7.2);
  float nightMix = clamp(uNightMix, 0.0, 1.0);
  float isBake = step(0.5, uBakeMode);

  float sunDot = max(dot(d, sunDir), 0.0001);
  float moonDot = max(dot(d, moonDir), 0.0001);
  float goldenAmt = 1.0 - smoothstep(0.32, 0.72, sunDir.y);

  vec2 drift = mix(vec2(uTime * 0.016, uTime * 0.007), vec2(0.0), isBake);
  float cloudHorizon = smoothstep(0.015, 0.095, elev);
  vec2 cloudUv = d.xz / max(hUp + 0.14, 0.12);
  vec2 cloudScale = vec2(cloudUv.x * 2.05, cloudUv.y * 2.65) + vec2(3.1, -1.8) + drift;
  vec2 cirrusUv = vec2(cloudUv.x * 1.55 + cloudUv.y * 0.65, cloudUv.y * 4.4 - cloudUv.x * 0.55) + vec2(1.4, 2.7) + drift * 1.4;
  float baseShape = 0.0;
  float cloudDensity = 0.0;
  float cloudPuff = 0.0;
  float cirrusDensity = 0.0;
  if (elev > 0.01) {
    baseShape = skyFbm(cloudScale);
    float detailShape = skyFbm(cloudScale * 2.45 + vec2(-2.2, 1.5));
    float wisp = skyFbm(cloudScale * 4.8 + vec2(3.4, -2.1));
    cloudPuff = baseShape * 0.52 + detailShape * 0.30 + wisp * 0.18;
    float edgeSoft = (cloudPuff - 0.5) * 1.65 + (wisp - 0.5) * 0.36;
    float edgeLo = mix(0.06, -0.02, goldenAmt);
    float edgeHi = mix(0.42, 0.30, goldenAmt);
    float zenithFade = 1.0 - smoothstep(0.46, 0.90, hUp) * 0.34;
    cloudDensity = smoothstep(edgeLo, edgeHi, edgeSoft) * cloudHorizon * zenithFade;
    float cirrusA = skyFbm(cirrusUv);
    float cirrusB = skyWave(cirrusUv * 2.6 + vec2(-1.3, 0.8));
    cirrusDensity = smoothstep(0.50, 0.80, cirrusA * 0.68 + cirrusB * 0.32) * smoothstep(0.04, 0.18, elev) * (1.0 - smoothstep(0.55, 0.92, hUp) * 0.40);
  }

  vec3 daySky = vec3(0.0);
  if (nightMix < 0.999) {
    vec2 uvHdr = dirToEquirect(d, uHdrYaw);
    vec3 sunsetRaw = max(texture2D(uSunsetTex, uvHdr).rgb, vec3(0.0));
    float hdrCap = mix(2.4, 18.0, isBake);
    vec3 hdrBase = clamp(sunsetRaw * 0.62, vec3(0.0), vec3(hdrCap));
    hdrBase = mix(hdrBase, uHorizonTint, clamp(horizonBand * 0.38, 0.0, 1.0));

    vec2 dHoriz = normalize(d.xz + vec2(1e-5));
    vec2 sHoriz = normalize(sunDir.xz + vec2(1e-5));
    float azGlow = smoothstep(-0.35, 0.95, dot(dHoriz, sHoriz));
    float hShift = hUp - (azGlow - 0.5) * 0.055;

    vec3 gZenith = vec3(0.032, 0.088, 0.345);
    vec3 gMid = mix(vec3(0.115, 0.195, 0.485), vec3(0.42, 0.28, 0.52), azGlow * 0.58);
    vec3 gCoral = mix(vec3(0.64, 0.30, 0.46), vec3(1.12, 0.44, 0.34), azGlow);
    vec3 gHorizon = mix(vec3(0.82, 0.42, 0.48), vec3(1.38, 0.66, 0.28), azGlow);

    vec3 sGrad = mix(gHorizon, gCoral, smoothstep(0.0, 0.095, hShift));
    sGrad = mix(sGrad, gMid, smoothstep(0.065, 0.22, hShift));
    sGrad = mix(sGrad, gZenith, smoothstep(0.16, 0.42, hShift));
    sGrad = mix(sGrad, hdrBase * vec3(1.0, 0.82, 0.88), 0.07);
    daySky = mix(hdrBase, sGrad, goldenAmt);

    float mieGlow = (
      pow(max(0.0001, sunDot), 10.0) * 0.10 +
      pow(max(0.0001, sunDot), 48.0) * 0.22 +
      pow(max(0.0001, sunDot), 220.0) * 0.52
    ) * uSunIntensity;
    daySky += uSunGlow * mieGlow * mix(1.0, 0.82, goldenAmt);

    if (isBake > 0.5) {
      float crispSun = pow(max(0.0001, sunDot), 480.0) * 14.0 + pow(max(0.0001, sunDot), 72.0) * 2.2;
      daySky += uSunGlow * crispSun * uSunIntensity;
    }

    if (cirrusDensity > 0.001) {
      vec3 cDay = mix(vec3(0.92, 0.90, 0.94), uSunGlow * 1.05, 0.25);
      vec3 cGold = mix(vec3(0.96, 0.56, 0.62), vec3(1.32, 0.74, 0.44), azGlow);
      daySky = mix(daySky, mix(cDay, cGold, goldenAmt), clamp(cirrusDensity * 0.46, 0.0, 1.0));
    }

    if (cloudDensity > 0.001) {
      vec2 sunStep = sunDir.xz * 0.16;
      float litNear = skyFbm(cloudScale + sunStep);
      float litFar = skyFbm(cloudScale + sunStep * 2.0);
      float occ = clamp((baseShape - litNear) * 5.8 + (baseShape - litFar) * 2.8, -1.0, 1.0);
      float topBias = smoothstep(0.05, 0.24, elev) * 0.20 + (cloudPuff - 0.5) * 0.36;
      float cloudLit = smoothstep(0.12, 0.84, clamp(0.46 + occ * 0.58 + topBias, 0.0, 1.0));
      float forwardScatter = pow(max(0.0001, sunDot), 5.0);
      float rimEdge = (1.0 - smoothstep(0.28, 0.88, cloudDensity)) * cloudHorizon;
      float silverLining = (forwardScatter * 0.65 + rimEdge * 0.54) * (1.0 - cloudDensity * 0.35);

      vec3 dayCloudShadow = mix(vec3(0.48, 0.52, 0.66), uHorizonTint * 0.62, 0.30);
      vec3 dayCloudWarm = mix(vec3(0.96, 0.88, 0.82), uSunGlow, 0.44);
      vec3 goldCloudShadow = mix(vec3(0.28, 0.20, 0.44), vec3(0.56, 0.28, 0.46), azGlow);
      vec3 goldCloudWarm = mix(vec3(1.12, 0.56, 0.56), vec3(1.36, 0.72, 0.44), azGlow);

      vec3 cloudShadow = mix(dayCloudShadow, goldCloudShadow, goldenAmt);
      vec3 cloudWarm = mix(dayCloudWarm, goldCloudWarm, goldenAmt);
      float altWarm = 1.0 - smoothstep(0.08, 0.32, hUp);
      vec3 dayCloudCol = mix(cloudShadow, cloudWarm, clamp(cloudLit * 0.90 + altWarm * 0.14, 0.0, 1.0));
      vec3 rimCol = mix(uSunGlow, vec3(1.48, 0.82, 0.40), goldenAmt);
      dayCloudCol += rimCol * silverLining * 0.34 * uSunIntensity;
      daySky = mix(daySky, clamp(dayCloudCol, vec3(0.0), vec3(mix(1.9, 3.4, isBake))), clamp(cloudDensity * mix(0.58, 0.86, goldenAmt), 0.0, 1.0));
    }
  }

  vec3 nightSky = vec3(0.0);
  if (nightMix > 0.001) {
    vec3 zenithCol = vec3(0.009, 0.019, 0.068);
    vec3 midCol = vec3(0.022, 0.044, 0.125);
    vec3 horizonBase = mix(vec3(0.052, 0.095, 0.215), uHorizonTint, 0.42);
    nightSky = mix(midCol, zenithCol, clamp(smoothstep(0.0, 0.48, hUp), 0.0, 1.0));
    nightSky = mix(nightSky, horizonBase, clamp(horizonBand * 0.72, 0.0, 1.0));

    float moonHalo = pow(max(0.0001, moonDot), 12.0) * 0.10 + pow(max(0.0001, moonDot), 48.0) * 0.22;
    float moonDisk = smoothstep(0.9986, 0.9994, moonDot) * mix(0.95, 4.5, isBake);
    nightSky += (vec3(0.45, 0.66, 1.0) * moonHalo + vec3(0.92, 0.96, 1.0) * moonDisk) * uMoonIntensity;

    if (cloudDensity > 0.001) {
      float moonLitSample = skyFbm(cloudScale + moonDir.xz * 0.14);
      float moonCloudLit = clamp(0.5 + (baseShape - moonLitSample) * 2.8, 0.0, 1.0);
      float moonScatter = pow(max(0.0001, moonDot), 6.0) * (1.0 - cloudDensity * 0.55) * cloudHorizon;
      vec3 nightCloudCol = mix(vec3(0.016, 0.030, 0.078), vec3(0.088, 0.155, 0.310), moonCloudLit);
      nightCloudCol += vec3(0.28, 0.44, 0.78) * moonScatter * 0.22 * uMoonIntensity;
      nightSky = mix(nightSky, nightCloudCol, clamp(cloudDensity * 0.34, 0.0, 1.0));
    }
  }

  vec3 sky = mix(daySky, nightSky, nightMix);
  if (elev < 0.0) {
    float g = 1.0 - smoothstep(-0.35, 0.0, elev);
    if (isBake > 0.5) {
      float depth = clamp(-elev * 1.4, 0.0, 1.0);
      vec3 asphaltDark = uGroundTint * vec3(0.28, 0.26, 0.27);
      vec3 warmBounce = mix(uHorizonTint * 0.42, uGroundTint * vec3(0.95, 0.82, 0.72), 0.55);
      vec3 bounceGrad = mix(warmBounce, asphaltDark, smoothstep(0.0, 0.85, depth));
      sky = mix(sky, bounceGrad, clamp(1.0 - smoothstep(-0.18, 0.0, elev), 0.0, 1.0));
    } else {
      sky = mix(sky, uGroundTint, clamp(g, 0.0, 1.0));
    }
  }

  float outCap = mix(3.2, 24.0, isBake);
  gl_FragColor = vec4(clamp(sky, vec3(0.0), vec3(outCap)), 1.0);
}
`

export interface SkyUniforms {
  uSunsetTex: { value: THREE.Texture }
  uSunDir: { value: THREE.Vector3 }
  uMoonDir: { value: THREE.Vector3 }
  uHorizonTint: { value: THREE.Color }
  uSunGlow: { value: THREE.Color }
  uGroundTint: { value: THREE.Color }
  uSunIntensity: { value: number }
  uMoonIntensity: { value: number }
  uNightMix: { value: number }
  uHdrYaw: { value: number }
  uBakeMode: { value: number }
  uTime: { value: number }
}

const STAR_VERT = /* glsl */ `
attribute float aSize;
attribute vec3 aColor;
varying vec3 vColor;
varying float vElev;
void main() {
  vec3 dir = normalize(position + vec3(1e-5));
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
  float hFade = smoothstep(0.02, 0.14, vElev);
  float r = length(gl_PointCoord - 0.5);
  float alpha = (1.0 - smoothstep(0.0, 0.42, r)) * hFade * uOpacity;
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
    const bright = hero ? 1.35 + rnd() * 0.45 : 0.65 + Math.pow(rnd(), 1.6) * 0.60
    size[i] = hero ? 2.6 + rnd() * 0.8 : 1.4 + Math.pow(rnd(), 1.8) * 1.4
    const tint = rnd()
    const [cr, cg, cb] = tint < 0.25 ? [0.72, 0.84, 1.0] : tint > 0.84 ? [1.0, 0.88, 0.72] : [0.92, 0.95, 1.0]
    col[i * 3 + 0] = cr * bright; col[i * 3 + 1] = cg * bright; col[i * 3 + 2] = cb * bright
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geo.setAttribute('aColor', new THREE.BufferAttribute(col, 3))
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1))
  const opacityUniform = { value: 0.0 }
  const mat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: opacityUniform }, vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
    transparent: true, depthWrite: false, fog: false,
  })
  const points = new THREE.Points(geo, mat)
  points.frustumCulled = false; points.renderOrder = -99
  return { points, opacityUniform }
}

/** Synthesizes a warm-neutral interior PMREM environment texture for garages/interiors. */
export function createInteriorEnvTexture(renderer: THREE.WebGLRenderer): {
  texture: THREE.Texture; vramBytes: number; dispose: () => void
} {
  const envScene = new THREE.Scene()
  const roomGeo = new THREE.BoxGeometry(10, 6, 10)
  const wallMat = new THREE.MeshBasicMaterial({ color: 0x3a3028, side: THREE.BackSide })
  envScene.add(new THREE.Mesh(roomGeo, wallMat))
  const floorGeo = new THREE.PlaneGeometry(10, 10)
  const floorMat = new THREE.MeshBasicMaterial({ color: 0x262422, side: THREE.DoubleSide })
  const floor = new THREE.Mesh(floorGeo, floorMat)
  floor.rotation.x = -Math.PI / 2; floor.position.y = -2.98; envScene.add(floor)
  const panelGeo = new THREE.PlaneGeometry(3.2, 1.4)
  const panelMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4, 2.0, 1.55) })
  for (const [px, pz] of [[-2.2, -2.0], [2.2, -2.0], [-2.2, 2.0], [2.2, 2.0]]) {
    const p = new THREE.Mesh(panelGeo, panelMat)
    p.rotation.x = Math.PI / 2; p.position.set(px, 2.95, pz); envScene.add(p)
  }
  const warmStripGeo = new THREE.PlaneGeometry(6.0, 0.35)
  const warmStripMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.4, 1.1, 0.85) })
  const strip = new THREE.Mesh(warmStripGeo, warmStripMat)
  strip.position.set(0, 1.6, -4.95); envScene.add(strip)
  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileCubemapShader()
  const rt = pmrem.fromScene(envScene, 0.0)
  pmrem.dispose()
  roomGeo.dispose(); wallMat.dispose(); floorGeo.dispose(); floorMat.dispose()
  panelGeo.dispose(); panelMat.dispose(); warmStripGeo.dispose(); warmStripMat.dispose()
  return { texture: rt.texture, vramBytes: 6 * 256 * 256 * 8, dispose: () => rt.dispose() }
}

export interface SkySystemHandle {
  uniforms: SkyUniforms; skyDome: THREE.Mesh; stars: THREE.Points
  starOpacityUniform: { value: number }
  envTextures: { day: THREE.Texture; golden: THREE.Texture; night: THREE.Texture }
  sunDirs: { day: THREE.Vector3; golden: THREE.Vector3; moon: THREE.Vector3 }
  trackedTextures: THREE.Texture[]; pmremVramBytes: number
  applyGolden: () => void; applyDay: () => void; applyNight: () => void; dispose: () => void
}

export async function createSkySystem(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  sunsetUrl: string,
  starCount = 1200,
  loadingManager?: THREE.LoadingManager,
): Promise<SkySystemHandle> {
  const rgbeLoader = new RGBELoader(loadingManager)
  const sunsetHdr = await rgbeLoader.loadAsync(sunsetUrl)
  sunsetHdr.mapping = THREE.EquirectangularReflectionMapping
  sunsetHdr.generateMipmaps = false
  sunsetHdr.minFilter = THREE.LinearFilter

  const uniforms: SkyUniforms = {
    uSunsetTex: { value: sunsetHdr },
    uSunDir: { value: new THREE.Vector3(0.76, 0.26, -0.58).normalize() },
    uMoonDir: { value: new THREE.Vector3(-0.48, 0.56, -0.67).normalize() },
    uHorizonTint: { value: new THREE.Color('#ff8248') },
    uSunGlow: { value: new THREE.Color('#ff9e56') },
    uGroundTint: { value: new THREE.Color('#745e62') },
    uSunIntensity: { value: 0.92 },
    uMoonIntensity: { value: 0.0 },
    uNightMix: { value: 0.0 },
    uHdrYaw: { value: 1.15 },
    uBakeMode: { value: 0.0 },
    uTime: { value: 0.0 },
  }

  const skyGeo = new THREE.SphereGeometry(18, 64, 32)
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
  skyDome.frustumCulled = false; skyDome.renderOrder = -100; skyDome.userData.isSky = true
  scene.add(skyDome)

  const sunDirs = {
    day: new THREE.Vector3(0.36, 0.84, 0.42).normalize(),
    golden: new THREE.Vector3(0.76, 0.26, -0.58).normalize(),
    moon: new THREE.Vector3(-0.48, 0.56, -0.67).normalize(),
  }

  const applyGolden = () => {
    uniforms.uSunDir.value.copy(sunDirs.golden)
    uniforms.uHorizonTint.value.set('#f48256')
    uniforms.uSunGlow.value.set('#ff9e52')
    uniforms.uGroundTint.value.set('#5a4652')
    uniforms.uSunIntensity.value = 0.90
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
    uniforms.uHorizonTint.value.set('#142a56')
    uniforms.uSunGlow.value.set('#284680')
    uniforms.uGroundTint.value.set('#0b1020')
    uniforms.uSunIntensity.value = 0.0
    uniforms.uMoonIntensity.value = 1.0
    uniforms.uNightMix.value = 1.0
    uniforms.uHdrYaw.value = 0.4
  }

  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileCubemapShader()
  const bakeScene = new THREE.Scene()
  const bakeMesh = new THREE.Mesh(new THREE.SphereGeometry(10, 64, 32), skyMat)
  bakeMesh.frustumCulled = false
  bakeScene.add(bakeMesh)

  uniforms.uBakeMode.value = 1.0
  applyDay()
  const dayEnvRT = pmrem.fromScene(bakeScene, 0.0)
  applyNight()
  const nightEnvRT = pmrem.fromScene(bakeScene, 0.0)
  applyGolden()
  const sunsetEnvRT = pmrem.fromScene(bakeScene, 0.0)
  uniforms.uBakeMode.value = 0.0
  bakeMesh.geometry.dispose()
  pmrem.dispose()

  scene.background = null
  const { points: stars, opacityUniform: starOpacityUniform } = createPinpointStars(starCount)
  stars.userData.isSky = true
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
    trackedTextures: [sunsetHdr],
    pmremVramBytes: 3 * 6 * 256 * 256 * 8,
    applyGolden,
    applyDay,
    applyNight,
    dispose: () => {
      scene.remove(skyDome)
      scene.remove(stars)
      dayEnvRT.dispose()
      sunsetEnvRT.dispose()
      nightEnvRT.dispose()
      skyGeo.dispose()
      skyMat.dispose()
      stars.geometry.dispose()
      ;(stars.material as THREE.Material).dispose()
      sunsetHdr.dispose()
    },
  }
}
