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
  shoreHalfWidthX?: number
  shoreDirection?: 1 | -1
  shoreDepthRange?: number
  shoreMode?: 'peninsula' | 'eastCoast'
  shoreEastX?: number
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
varying float vWaveHeight;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vec2 p = wp.xz;
  float s = uWaveScale;
  float t = uTime;

  // Low-frequency organic domain warp breaks up straight wave fronts across the ocean
  vec2 warp = vec2(
    sin(p.x * 0.031 + p.y * 0.019 + t * 0.22) * 3.8
      + cos(p.x * -0.023 + p.y * 0.041 - t * 0.17) * 2.4,
    cos(p.x * 0.027 - p.y * 0.037 + t * 0.19) * 3.4
      + sin(p.x * -0.017 - p.y * 0.029 - t * 0.24) * 2.2
  );
  vec2 q = p + warp;

  // 6 non-collinear irrational-angle swells (17, 61, 113, 157, 209, 277 deg)
  float h1 = sin(dot(q, vec2( 0.9563,  0.2924)) * 0.15 * s + t * 1.13 + 0.4) * 0.15;
  float h2 = sin(dot(q, vec2( 0.4848,  0.8746)) * 0.21 * s + t * 1.41 + 1.9) * 0.11;
  float h3 = sin(dot(q, vec2(-0.3907,  0.9205)) * 0.28 * s + t * 1.79 + 3.1) * 0.08;
  float h4 = sin(dot(q, vec2(-0.9205,  0.3907)) * 0.34 * s - t * 1.57 + 4.7) * 0.06;
  float h5 = sin(dot(q, vec2(-0.8746, -0.4848)) * 0.43 * s + t * 2.09 + 2.5) * 0.045;
  float h6 = sin(dot(q, vec2( 0.1219, -0.9925)) * 0.56 * s - t * 2.33 + 5.3) * 0.032;

  float hTotal = h1 + h2 + h3 + h4 + h5 + h6;
  wp.y += hTotal;
  vWorldPos = wp.xyz;
  vWaveHeight = hTotal;
  vWaveCrest = clamp(hTotal * 1.95 + 0.5, 0.0, 1.0);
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
uniform float uShoreHalfWidthX;
uniform float uShoreDir;
uniform float uShoreRange;
uniform float uShoreMode;
uniform float uShoreEastX;
uniform float uFogDensity;
uniform float uMaxGlitter;
uniform float uNightMix;

varying vec3 vWorldPos;
varying float vWaveCrest;
varying float vWaveHeight;

// Grid-free domain warp using irrational-angle sinusoids (zero cell hashing).
vec2 waterDomainWarp(vec2 p, float t, float amp) {
  float w1 = sin(dot(p, vec2( 0.8988,  0.4384)) * 0.041 + t * 0.27 + 0.7);
  float w2 = cos(dot(p, vec2(-0.5446,  0.8387)) * 0.059 - t * 0.21 + 2.3);
  float w3 = sin(dot(p, vec2(-0.8090, -0.5878)) * 0.097 + t * 0.34 + 4.1);
  float w4 = cos(dot(p, vec2( 0.2419, -0.9703)) * 0.073 - t * 0.29 + 1.5);
  return vec2(w1 * 0.62 + w3 * 0.38, w2 * 0.58 + w4 * 0.42) * amp;
}

// Grid-free organic pseudo-FBM built from 6 rotated non-collinear waves.
float organicFbm(vec2 p, float t) {
  vec2 q = p + waterDomainWarp(p, t, 3.2);
  float n = 0.0;
  n += sin(dot(q, vec2( 0.9563,  0.2924)) * 0.37 + t * 0.53 + 0.2) * 0.28;
  n += cos(dot(q, vec2( 0.4848,  0.8746)) * 0.61 - t * 0.71 + 1.7) * 0.22;
  n += sin(dot(q, vec2(-0.3907,  0.9205)) * 0.97 + t * 0.89 + 3.4) * 0.18;
  n += cos(dot(q, vec2(-0.9205,  0.3907)) * 1.49 - t * 1.13 + 0.9) * 0.14;
  n += sin(dot(q, vec2(-0.8746, -0.4848)) * 2.23 + t * 1.37 + 4.6) * 0.10;
  n += cos(dot(q, vec2( 0.1219, -0.9925)) * 3.17 - t * 1.61 + 2.8) * 0.08;
  return clamp(n * 0.68 + 0.5, 0.0, 1.0);
}

// Grid-free dual-layer analytic directional derivatives (6 swells + 6 cross-chop).
// Non-collinear irrational angles + domain warping eliminate diagonal tiling.
vec3 analyticWaterNormal(vec2 p, float t, float s, float detailFade) {
  vec2 q = p + waterDomainWarp(p, t, 4.6);

  // Layer 1: Broad coastal swells at 17, 61, 113, 157, 209, 277 deg
  const vec2 d1 = vec2( 0.9563,  0.2924);
  const vec2 d2 = vec2( 0.4848,  0.8746);
  const vec2 d3 = vec2(-0.3907,  0.9205);
  const vec2 d4 = vec2(-0.9205,  0.3907);
  const vec2 d5 = vec2(-0.8746, -0.4848);
  const vec2 d6 = vec2( 0.1219, -0.9925);

  float p1 = dot(q, d1) * 0.15 * s + t * 1.13 + 0.4;
  float p2 = dot(q, d2) * 0.21 * s + t * 1.41 + 1.9;
  float p3 = dot(q, d3) * 0.28 * s + t * 1.79 + 3.1;
  float p4 = dot(q, d4) * 0.34 * s - t * 1.57 + 4.7;
  float p5 = dot(q, d5) * 0.43 * s + t * 2.09 + 2.5;
  float p6 = dot(q, d6) * 0.56 * s - t * 2.33 + 5.3;

  // Sharpened trochoid-like slopes make troughs rounder and crests crisper
  float w1 = cos(p1) * (1.0 + 0.34 * sin(p1)) * 0.30 * 0.15;
  float w2 = cos(p2) * (1.0 + 0.30 * sin(p2)) * 0.25 * 0.21;
  float w3 = cos(p3) * (1.0 + 0.26 * sin(p3)) * 0.20 * 0.28;
  float w4 = cos(p4) * (1.0 + 0.22 * sin(p4)) * 0.17 * 0.34;
  float w5 = cos(p5) * 0.14 * 0.43;
  float w6 = cos(p6) * 0.11 * 0.56;

  vec2 grad = d1 * w1 + d2 * w2 + d3 * w3 + d4 * w4 + d5 * w5 + d6 * w6;

  // Layer 2: Organic cross-chop capillary ripples (37, 89, 139, 193, 241, 317 deg)
  vec2 qc = p * 1.0 + waterDomainWarp(p * 1.35 + vec2(17.3, -9.1), t * 1.25, 1.85);
  const vec2 c1 = vec2( 0.7986,  0.6018);
  const vec2 c2 = vec2( 0.0175,  0.9998);
  const vec2 c3 = vec2(-0.7547,  0.6561);
  const vec2 c4 = vec2(-0.9744, -0.2250);
  const vec2 c5 = vec2(-0.4848, -0.8746);
  const vec2 c6 = vec2( 0.7314, -0.6820);

  float cp1 = dot(qc, c1) * 0.71 * s - t * 2.17 + 0.8;
  float cp2 = dot(qc, c2) * 0.97 * s + t * 2.53 + 2.7;
  float cp3 = dot(qc, c3) * 1.31 * s - t * 2.89 + 1.5;
  float cp4 = dot(qc, c4) * 1.73 * s + t * 2.39 + 4.9;
  float cp5 = dot(qc, c5) * 2.27 * s - t * 3.19 + 3.3;
  float cp6 = dot(qc, c6) * 2.89 * s + t * 3.47 + 5.7;

  float r1 = cos(cp1) * 0.068 * 0.71;
  float r2 = cos(cp2) * 0.056 * 0.97;
  float r3 = cos(cp3) * 0.044 * 1.31;
  float r4 = cos(cp4) * 0.036 * 1.73;
  float r5 = cos(cp5) * 0.028 * 2.27;
  float r6 = cos(cp6) * 0.022 * 2.89;

  vec2 cgrad = c1 * r1 + c2 * r2 + c3 * r3 + c4 * r4 + c5 * r5 + c6 * r6;
  grad += cgrad * detailFade;

  return normalize(vec3(-grad.x, 1.0, -grad.y));
}

float ggxSunGlitter(vec3 N, vec3 V, vec3 L, float rough) {
  vec3 H = normalize(V + L + vec3(1e-5));
  float NoH = max(dot(N, H), 0.0);
  float NoL = max(dot(N, L), 0.0);
  float NoV = max(dot(N, V), 0.001);
  float a = max(rough * rough, 0.0016);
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
  vec3 L = normalize(uSunDir + vec3(1e-5));

  float detailFade = mix(1.0, 0.28, smoothstep(55.0, 290.0, camDist));
  float swellFade = mix(1.0, 0.48, smoothstep(130.0, 440.0, camDist));
  vec3 rawN = analyticWaterNormal(vWorldPos.xz, uTime, uWaveScale, detailFade);
  vec3 N = normalize(mix(vec3(0.0, 1.0, 0.0), rawN, swellFade));

  // Shore distance: peninsula causeway or curving East coastline (zero water behind West land).
  vec2 penD = max(vec2(abs(vWorldPos.x) - uShoreHalfWidthX, (vWorldPos.z - uShoreZ) * uShoreDir), vec2(0.0));
  float penShoreDist = length(penD);
  float eastCurve = uShoreEastX + sin(vWorldPos.z * 0.022) * 5.5 + cos(vWorldPos.z * 0.053) * 2.4;
  float eastShoreDist = max(vWorldPos.x - eastCurve, 0.0);
  float shoreDist = mix(penShoreDist, eastShoreDist, uShoreMode);
  float depthRatio = clamp(shoreDist / max(uShoreRange, 1.0), 0.0, 1.0);
  vec3 shallowTurq = mix(uShallowColor, vec3(0.045, 0.340, 0.400), 0.42) * mix(1.0, 0.18, uNightMix);
  vec3 midAzure = vec3(0.007, 0.112, 0.295);
  vec3 deepCobalt = mix(uDeepColor * 0.55, vec3(0.004, 0.036, 0.125), 0.60);
  vec3 shallowToMid = mix(shallowTurq, midAzure, smoothstep(0.0, 0.34, depthRatio));
  vec3 baseBody = mix(shallowToMid, deepCobalt, smoothstep(0.28, 0.96, depthRatio));

  // Organic non-repeating open-sea current lanes & deep troughs
  float currentPatch = organicFbm(vWorldPos.xz * 0.048, uTime * 0.32);
  baseBody = mix(baseBody, deepCobalt * 0.72, smoothstep(0.32, 0.78, currentPatch) * 0.45 * smoothstep(14.0, 75.0, shoreDist));

  // Directional wave-facet contrast so swells read clearly from overview & eye level
  float NoL = clamp(dot(N, L), 0.0, 1.0);
  float facingLight = clamp(dot(N.xz, L.xz) * 0.90 + 0.5, 0.0, 1.0);
  float crestMask = clamp(vWaveCrest * 0.62 + smoothstep(-0.20, 0.24, vWaveHeight) * 0.38, 0.0, 1.0);
  float facetShade = mix(0.56, 1.32, facingLight * 0.60 + NoL * 0.40);

  // Turquoise subsurface scatter glowing through sunlit nearshore & wave crests
  vec3 sssDir = normalize(L + N * 0.52 + vec3(1e-5));
  float sss = pow(max(dot(V, -sssDir), 0.0001), 3.2) * crestMask;
  float ridgeGlow = pow(max(crestMask, 0.0001), 2.4) * (0.42 + 0.58 * facingLight);
  vec3 sssTint = mix(shallowTurq * 1.45, vec3(0.025, 0.30, 0.38), 0.45);

  vec3 waterBody = baseBody * facetShade;
  waterBody += sssTint * (sss * 0.52 + ridgeGlow * 0.22) * mix(1.0, 0.26, uNightMix);
  waterBody *= mix(1.0, 0.34, uNightMix);

  // Fresnel sky reflection: deep marine blue zenith warming gently near sunset horizon
  float NoV = max(dot(N, V), 0.0);
  float fresnel = clamp(0.04 + 0.96 * pow(max(1.0 - NoV, 0.0001), 4.0), 0.0, 1.0);
  vec3 reflDir = reflect(-V, N);
  float skyUp = clamp(reflDir.y * 1.75 + 0.10, 0.0, 1.0);
  vec3 skyZenith = mix(vec3(0.024, 0.115, 0.320), vec3(0.006, 0.018, 0.062), uNightMix);
  vec3 skyRim = mix(mix(vec3(0.060, 0.215, 0.400), uHorizonColor, 0.34), uHorizonColor * 0.72, uNightMix);
  vec3 skyRefl = mix(skyRim, skyZenith, smoothstep(0.0, 0.68, skyUp));
  vec3 color = mix(waterBody, skyRefl, mix(0.07, 0.46, fresnel));

  // Crisp sunset specular glitter ribbon along uSunDir with amber-gold glints
  vec2 viewDirXZ = -V.xz / max(length(V.xz), 0.0001);
  vec2 sunDirXZ = L.xz / max(length(L.xz), 0.0001);
  float sunAzim = max(dot(viewDirXZ, sunDirXZ), 0.0);
  float ribbonEnv = pow(max(sunAzim, 0.0001), 5.0) * smoothstep(25.0, 190.0, camDist);

  float specBroad = ggxSunGlitter(N, V, L, 0.20) * 0.58;
  float specTight = ggxSunGlitter(N, V, L, 0.052) * 2.15;
  float specMicro = ggxSunGlitter(N, V, L, 0.026) * 2.40;
  float glintField = organicFbm(vWorldPos.xz * 0.95 + vec2(0.0, uTime * 0.6), uTime * 1.85);
  float glintSpark = smoothstep(0.42, 0.86, glintField);
  float horizonLift = mix(0.65, 1.55, smoothstep(45.0, 280.0, camDist));
  float glitterCore = (specBroad + specTight * (0.55 + 0.95 * glintSpark) + specMicro * glintSpark) * horizonLift;
  float pathRibbon = ribbonEnv * (0.28 + 0.92 * crestMask) * (0.55 + 0.95 * glintSpark);
  float glitter = min((glitterCore * (0.48 + 0.52 * fresnel) + pathRibbon * 1.45) * mix(1.30, 0.22, uNightMix), uMaxGlitter);
  vec3 sunGlintColor = mix(mix(uSunColor, vec3(1.22, 0.78, 0.40), 0.48), vec3(0.58, 0.76, 1.0), uNightMix);
  color += sunGlintColor * glitter * (0.45 + 0.55 * fresnel);

  // Subtle cool facet glint off non-sun-facing crests for depth across the bay
  vec3 skyL = normalize(vec3(-L.x, 0.74, -L.z) + vec3(1e-5));
  float skySpec = ggxSunGlitter(N, V, skyL, 0.26) * 0.16 * (0.4 + 0.6 * crestMask);
  color += mix(vec3(0.24, 0.58, 0.82), vec3(0.14, 0.28, 0.52), uNightMix) * min(skySpec, 0.55);

  // Isotropic rotated world-space organic foam hugging the shoreline (0..3.6m) — zero parallel bands.
  vec2 rotUv = vec2(vWorldPos.x * 0.84 - vWorldPos.z * 0.54, vWorldPos.x * 0.54 + vWorldPos.z * 0.84);
  float pocketBig = organicFbm(rotUv * 0.14, uTime * 0.42);
  float pocketMid = organicFbm(rotUv * 0.31 + vec2(4.7, -2.9), uTime * 0.68);
  float foamLace = organicFbm(vWorldPos.xz * 0.78 + vec2(uTime * 0.22, -uTime * 0.18), uTime * 1.15);
  float foamFine = organicFbm(vWorldPos.xz * 1.95 - vec2(uTime * 0.35, uTime * 0.28), uTime * 1.55);

  float edgeWarp = (pocketBig - 0.5) * 3.8 + (pocketMid - 0.5) * 1.8;
  float warpedDist = max(shoreDist + edgeWarp, 0.0);

  // Broken lacy edge wash immediately against seawall rocks / sand skirt
  float shoreWash = (1.0 - smoothstep(0.2, 3.6, warpedDist))
                  * smoothstep(0.36, 0.76, foamLace * 0.60 + foamFine * 0.40);

  // Sparse wind-driven whitecaps riding highest open-ocean crests in organic gust clusters
  float gustPatch = smoothstep(0.56, 0.88, organicFbm(vWorldPos.xz * 0.065, uTime * 0.38));
  float capBreakup = smoothstep(0.50, 0.88, foamLace * 0.55 + foamFine * 0.45);
  float crestFoam = smoothstep(0.76, 0.97, vWaveCrest) * gustPatch * capBreakup
                  * 0.34 * mix(1.0, 0.30, smoothstep(95.0, 300.0, camDist));

  float foamMask = clamp(shoreWash * 0.78 + crestFoam, 0.0, 0.82) * mix(1.0, 0.16, uNightMix);
  vec3 litFoam = uFoamColor * mix(vec3(1.02, 0.97, 0.93), vec3(0.18, 0.25, 0.36), uNightMix);
  color = mix(color, litFoam, foamMask);

  // Soft horizon haze blending distant ocean seamlessly into uHorizonColor sunset mist
  float heightFactor = exp(-max(cameraPosition.y, 0.0) * 0.012);
  float fogAmt = (1.0 - exp(-uFogDensity * 0.34 * camDist * (0.72 + 0.36 * heightFactor))) * 0.56;
  float horizonFade = smoothstep(130.0, 420.0, camDist) * 0.88;
  vec3 midMist = mix(vec3(0.085, 0.165, 0.305), uHorizonColor, smoothstep(120.0, 360.0, camDist) * 0.88 + 0.12);
  vec3 mistColor = mix(midMist, uHorizonColor, mix(0.62, 0.94, uNightMix));
  float hazeMix = clamp(max(fogAmt * 0.85, horizonFade), 0.0, 0.90);
  color = mix(color, mistColor, hazeMix);

  // Keep brightest sunset glints softly visible through distant horizon mist
  float farGlintKeep = (1.0 - smoothstep(320.0, 490.0, camDist)) * smoothstep(0.35, 1.8, glitter);
  color += sunGlintColor * min(glitter * 0.24, 0.65) * farGlintKeep * hazeMix * mix(1.0, 0.45, uNightMix);

  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`

/** Shared curving East coastline formula matching `backdrop.ts` beach & foam. */
export function sampleEastShoreX(z: number, shoreEastX = 52.0): number {
  return shoreEastX + Math.sin(z * 0.022) * 5.5 + Math.cos(z * 0.053) * 2.4
}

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
      uShallowColor: { value: new THREE.Color(opts.shallowColor ?? 0x1a8f9a) },
      uDeepColor: { value: new THREE.Color(opts.deepColor ?? 0x091f42) },
      uFoamColor: { value: new THREE.Color(opts.foamColor ?? 0xf0f9fc) },
      uShoreZ: { value: opts.shoreZ ?? 0.0 },
      uShoreHalfWidthX: { value: opts.shoreHalfWidthX ?? 25.5 },
      uShoreDir: { value: opts.shoreDirection ?? 1.0 },
      uShoreRange: { value: opts.shoreDepthRange ?? 45.0 },
      uShoreMode: { value: opts.shoreMode === 'eastCoast' ? 1.0 : 0.0 },
      uShoreEastX: { value: opts.shoreEastX ?? 48.0 },
      uFogDensity: { value: opts.fogDensity ?? 0.0022 },
      uMaxGlitter: { value: opts.maxGlitter ?? 4.8 },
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

/** Shared Vice Coast West coastal park & undulating dune elevation (used by backdrop & boulevard). */
export function sampleWestParkHeight(x: number, z: number): number {
  const f = Math.min(1, Math.max(0, (-24.4 - x) / 360.0))
  const s = Math.sqrt(f)
  if (s <= 0.001) return -0.02
  const dune = Math.sin(x * 0.028 + z * 0.022) * 2.4 + Math.cos(x * 0.062 - z * 0.038) * 1.4 + s * 15.0
  return Math.max(0.04, dune * Math.min(1.0, s * 4.2))
}
