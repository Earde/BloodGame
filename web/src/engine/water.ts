import * as THREE from 'three'

export interface StylizedWaterOptions {
  width?: number
  depth?: number
  segmentsX?: number
  segmentsZ?: number
  position?: THREE.Vector3
  shallowColor?: THREE.ColorRepresentation
  deepColor?: THREE.ColorRepresentation
  foamColor?: THREE.ColorRepresentation
  shoreZ?: number
  shoreDirection?: 1 | -1
  shoreDepthRange?: number
  fogDensity?: number
  maxGlitter?: number
  waveScale?: number
  receiveShadow?: boolean
}

export interface StylizedWaterHandle {
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial
  update: (
    timeSec: number,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    horizonColor: THREE.Color,
    nightMix: number,
  ) => void
  dispose: () => void
}

const WATER_VERT = /* glsl */ `
uniform float uTime;
uniform float uWaveScale;
varying vec3 vWorldPos;
varying float vWaveCrest;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float s = uWaveScale;
  float h1 = sin(wp.x * 0.17 * s + wp.z * 0.11 * s + uTime * 1.15) * 0.14;
  float h2 = sin(wp.x * -0.13 * s + wp.z * 0.23 * s + uTime * 1.47 + 1.2) * 0.09;
  float h3 = cos(wp.x * 0.31 * s - wp.z * 0.29 * s + uTime * 1.93) * 0.05;
  wp.y += (h1 + h2 + h3);
  vWorldPos = wp.xyz;
  vWaveCrest = clamp((h1 + h2 + h3) * 2.8 + 0.5, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

const WATER_FRAG = /* glsl */ `
uniform float uTime;
uniform float uWaveScale;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uHorizonColor;
uniform vec3 uShallowColor;
uniform vec3 uDeepColor;
uniform vec3 uFoamColor;
uniform float uShoreZ;
uniform float uShoreDir;
uniform float uShoreRange;
uniform float uFogDensity;
uniform float uMaxGlitter;
uniform float uNightMix;

varying vec3 vWorldPos;
varying float vWaveCrest;

vec3 analyticWaterNormal(vec2 p, float t, float s) {
  float dx = 0.0;
  float dz = 0.0;

  float p1 = (p.x * 0.21 + p.y * 0.14) * s + t * 1.22;
  dx += cos(p1) * 0.21 * 0.13;
  dz += cos(p1) * 0.14 * 0.13;

  float p2 = (p.x * -0.19 + p.y * 0.31) * s + t * 1.61 + 1.4;
  dx += cos(p2) * -0.19 * 0.09;
  dz += cos(p2) * 0.31 * 0.09;

  float p3 = (p.x * 0.43 - p.y * 0.37) * s + t * 2.17 + 2.3;
  dx += -sin(p3) * 0.43 * 0.055;
  dz += sin(p3) * 0.37 * 0.055;

  float p4 = (p.x * 0.87 + p.y * 0.63) * s - t * 2.71 + 0.8;
  dx += cos(p4) * 0.87 * 0.022;
  dz += cos(p4) * 0.63 * 0.022;

  float p5 = (p.x * -1.41 + p.y * 1.19) * s + t * 3.19 + 3.1;
  dx += cos(p5) * -1.41 * 0.011;
  dz += cos(p5) * 1.19 * 0.011;

  return normalize(vec3(-dx, 1.0, -dz));
}

float ggxSunGlitter(vec3 N, vec3 V, vec3 L, float rough) {
  vec3 H = normalize(V + L);
  float NoH = max(dot(N, H), 0.0);
  float NoL = max(dot(N, L), 0.0);
  float NoV = max(dot(N, V), 0.001);
  float a = max(rough * rough, 0.002);
  float a2 = a * a;
  float denom = NoH * NoH * (a2 - 1.0) + 1.0;
  float D = a2 / max(3.14159265 * denom * denom, 0.0001);
  float k = a * 0.5;
  float G = (NoL / max(NoL * (1.0 - k) + k, 0.001)) * (NoV / max(NoV * (1.0 - k) + k, 0.001));
  return D * G * NoL;
}

void main() {
  vec3 toCam = cameraPosition - vWorldPos;
  float camDist = length(toCam);
  vec3 V = toCam / max(camDist, 0.001);
  vec3 L = normalize(uSunDir);

  float distFade = 1.0 - smoothstep(90.0, 420.0, camDist);
  vec3 rawN = analyticWaterNormal(vWorldPos.xz, uTime, uWaveScale);
  vec3 N = normalize(mix(vec3(0.0, 1.0, 0.0), rawN, mix(0.28, 1.0, distFade)));

  float shoreDist = max((vWorldPos.z - uShoreZ) * uShoreDir, 0.0);
  float depthRatio = clamp(shoreDist / max(uShoreRange, 1.0), 0.0, 1.0);
  vec3 absorb = exp(-vec3(0.45, 0.14, 0.06) * (depthRatio * 6.5));
  vec3 waterBody = mix(uDeepColor, uShallowColor, clamp(absorb.g * 0.72 + absorb.b * 0.28, 0.0, 1.0));
  waterBody = mix(waterBody, uShallowColor * 1.12, vWaveCrest * 0.18 * (1.0 - uNightMix * 0.5));

  float NoV = max(dot(N, V), 0.0);
  float fresnel = clamp(0.025 + 0.975 * pow(max(1.0 - NoV, 0.0), 5.0), 0.0, 1.0);
  vec3 skyRefl = mix(uHorizonColor, uHorizonColor * vec3(0.72, 0.85, 1.08), clamp(N.y * 0.5 + 0.2, 0.0, 1.0));
  vec3 color = mix(waterBody * mix(1.0, 0.22, uNightMix), skyRefl, fresnel * 0.82 + 0.12);

  float glitter = min(ggxSunGlitter(N, V, L, 0.11) * mix(1.1, 0.45, uNightMix), uMaxGlitter);
  color += uSunColor * glitter * (0.4 + 0.6 * fresnel);

  float foamNoiseA = sin(vWorldPos.x * 0.55 + uTime * 0.85 + sin(vWorldPos.z * 0.42)) * 0.5 + 0.5;
  float foamNoiseB = cos(vWorldPos.x * 1.37 - vWorldPos.z * 0.91 - uTime * 1.25) * 0.5 + 0.5;
  float foamErode = foamNoiseA * 0.6 + foamNoiseB * 0.4;
  float waveBand = sin(shoreDist * 0.65 - uTime * 1.6 + foamNoiseA * 2.1) * 0.5 + 0.5;
  float shoreMask = (1.0 - smoothstep(0.4, 7.5, shoreDist));
  float foamMask = smoothstep(0.32, 0.72, shoreMask * (0.55 + 0.65 * waveBand) * (0.45 + 0.75 * foamErode));
  float crestFoam = smoothstep(0.78, 0.96, vWaveCrest * foamErode) * 0.28 * distFade;
  vec3 litFoam = uFoamColor * mix(1.0, 0.32, uNightMix);
  color = mix(color, litFoam, clamp(foamMask + crestFoam, 0.0, 0.9));

  float heightFactor = exp(-max(cameraPosition.y, 0.0) * 0.015);
  float fogAmt = 1.0 - exp(-uFogDensity * camDist * (0.75 + 0.45 * heightFactor));
  float horizonFade = smoothstep(180.0, 560.0, camDist);
  color = mix(color, uHorizonColor, clamp(max(fogAmt, horizonFade), 0.0, 1.0));

  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

export function createStylizedWater(
  opts: StylizedWaterOptions = {},
): StylizedWaterHandle {
  const width = opts.width ?? 600
  const depth = opts.depth ?? 600
  const segX = opts.segmentsX ?? 48
  const segZ = opts.segmentsZ ?? 48

  const geo = new THREE.PlaneGeometry(width, depth, segX, segZ)
  geo.rotateX(-Math.PI / 2)

  const material = new THREE.ShaderMaterial({
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    uniforms: {
      uTime: { value: 0 },
      uWaveScale: { value: opts.waveScale ?? 1.0 },
      uSunDir: { value: new THREE.Vector3(0.45, 0.55, -0.7).normalize() },
      uSunColor: { value: new THREE.Color(0xfff0d0) },
      uHorizonColor: { value: new THREE.Color(0xb8dcf0) },
      uShallowColor: { value: new THREE.Color(opts.shallowColor ?? 0x20a4b8) },
      uDeepColor: { value: new THREE.Color(opts.deepColor ?? 0x0a2e5c) },
      uFoamColor: { value: new THREE.Color(opts.foamColor ?? 0xedf7fb) },
      uShoreZ: { value: opts.shoreZ ?? 0.0 },
      uShoreDir: { value: opts.shoreDirection ?? 1.0 },
      uShoreRange: { value: opts.shoreDepthRange ?? 45.0 },
      uFogDensity: { value: opts.fogDensity ?? 0.0022 },
      uMaxGlitter: { value: opts.maxGlitter ?? 4.5 },
      uNightMix: { value: 0.0 },
    },
    fog: false,
    toneMapped: true,
  })

  const mesh = new THREE.Mesh(geo, material)
  mesh.name = 'stylized_water'
  mesh.receiveShadow = opts.receiveShadow ?? false
  mesh.castShadow = false
  mesh.userData.isWater = true
  if (opts.position) {
    mesh.position.copy(opts.position)
  }

  const update = (
    timeSec: number,
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    horizonColor: THREE.Color,
    nightMix: number,
  ): void => {
    material.uniforms.uTime.value = timeSec
    material.uniforms.uSunDir.value.copy(sunDir).normalize()
    material.uniforms.uSunColor.value.copy(sunColor)
    material.uniforms.uHorizonColor.value.copy(horizonColor)
    material.uniforms.uNightMix.value = THREE.MathUtils.clamp(nightMix, 0, 1)
  }

  const dispose = (): void => {
    geo.dispose()
    material.dispose()
  }

  return { mesh, material, update, dispose }
}
