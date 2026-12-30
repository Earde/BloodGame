import * as THREE from 'three'
import { chainOnBeforeCompile } from './shader-utils'

type PbrMaterial = THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial

export interface VertexAoWearOptions {
  aoStrength?: number
  aoTint?: THREE.ColorRepresentation
  edgeWearStrength?: number
  heightGrimeStrength?: number
  specOccStrength?: number
  cacheKey?: string
}

export function applyVertexAoWearPatch(mat: PbrMaterial, opts: VertexAoWearOptions = {}): void {
  if (mat.userData.hasBakeVcol === false) return
  if (mat.userData.hasBakeVcol === true) mat.vertexColors = true

  const uAoStrength = { value: opts.aoStrength ?? 0.85 }
  const uAoTint = { value: new THREE.Color(opts.aoTint ?? 0x3b4458) }
  const uEdgeWear = { value: opts.edgeWearStrength ?? 0.22 }
  const uHeightGrime = { value: opts.heightGrimeStrength ?? 0.28 }
  const uSpecOcc = { value: opts.specOccStrength ?? 1.0 }

  chainOnBeforeCompile(mat, opts.cacheKey ?? 'vcol-ao-wear', (shader) => {
    shader.uniforms.uAoStrength = uAoStrength
    shader.uniforms.uAoTint = uAoTint
    shader.uniforms.uEdgeWear = uEdgeWear
    shader.uniforms.uHeightGrime = uHeightGrime
    shader.uniforms.uSpecOcc = uSpecOcc
    shader.vertexShader =
      'varying vec3 vBakeData;\nvarying vec3 vInstTint;\n' +
      shader.vertexShader.replace(
        '#include <color_vertex>',
        `#include <color_vertex>
        #if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR )
          vBakeData = color.rgb;
        #else
          vBakeData = vec3(1.0, 0.0, 1.0);
        #endif
        #ifdef USE_INSTANCING_COLOR
          vInstTint = instanceColor.xyz;
        #else
          vInstTint = vec3(1.0);
        #endif`,
      )
    shader.fragmentShader =
      'uniform float uAoStrength;\nuniform vec3 uAoTint;\nuniform float uEdgeWear;\nuniform float uHeightGrime;\nuniform float uSpecOcc;\nvarying vec3 vBakeData;\nvarying vec3 vInstTint;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `diffuseColor.rgb *= vInstTint;
          float spAo = mix(1.0, clamp(vBakeData.r, 0.05, 1.0), uAoStrength);
          float spEdgeWear = clamp(vBakeData.g, 0.0, 1.0) * uEdgeWear;
          float spHeightGrime = (1.0 - smoothstep(0.0, 0.65, clamp(vBakeData.b, 0.0, 1.0))) * uHeightGrime;
          diffuseColor.rgb = max(diffuseColor.rgb * mix(1.0, 0.72, spHeightGrime) + vec3(spEdgeWear * 0.14), vec3(0.0));`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = clamp(roughnessFactor + spHeightGrime * 0.14 - spEdgeWear * 0.12, 0.04, 1.0);`,
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
          float spNoV = max(dot(normalize(geometryNormal), normalize(geometryViewDir)), 0.0001);
          float spSpecOcc = clamp(pow(max(spNoV + spAo, 0.0001), exp2(-16.0 * roughnessFactor - 1.0)) - 1.0 + spAo, 0.0, 1.0);
          reflectedLight.indirectDiffuse *= mix(uAoTint, vec3(1.0), spAo);
          reflectedLight.indirectSpecular *= mix(1.0, spSpecOcc, uSpecOcc);`,
        )
  })
}

export interface WorldWeatheringOptions {
  grimeHeight?: number
  grimeStrength?: number
  sunBleachStrength?: number
  macroScale?: number
  macroStrength?: number
  cacheKey?: string
}

export function applyWorldWeatheringPatch(mat: PbrMaterial, opts: WorldWeatheringOptions = {}): void {
  const uGrimeHeight = { value: opts.grimeHeight ?? 1.4 }
  const uGrimeStrength = { value: opts.grimeStrength ?? 0.28 }
  const uSunBleach = { value: opts.sunBleachStrength ?? 0.12 }
  const uMacroScale = { value: opts.macroScale ?? 0.11 }
  const uMacroStrength = { value: opts.macroStrength ?? 0.10 }

  chainOnBeforeCompile(mat, opts.cacheKey ?? 'world-weathering', (shader) => {
    shader.uniforms.uGrimeHeight = uGrimeHeight
    shader.uniforms.uGrimeStrength = uGrimeStrength
    shader.uniforms.uSunBleach = uSunBleach
    shader.uniforms.uMacroScale = uMacroScale
    shader.uniforms.uMacroStrength = uMacroStrength
    shader.vertexShader =
      'varying vec3 vWeatherWp;\nvarying vec3 vWeatherWn;\n' +
      shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 spWPos = vec4(transformed, 1.0);
        vec3 spWNorm = objectNormal;
        #ifdef USE_INSTANCING
          spWPos = instanceMatrix * spWPos;
          spWNorm = mat3(instanceMatrix) * spWNorm;
        #endif
        vWeatherWp = (modelMatrix * spWPos).xyz;
        vWeatherWn = normalize(mat3(modelMatrix) * spWNorm);`,
      )
    shader.fragmentShader =
      'uniform float uGrimeHeight;\nuniform float uGrimeStrength;\nuniform float uSunBleach;\nuniform float uMacroScale;\nuniform float uMacroStrength;\nvarying vec3 vWeatherWp;\nvarying vec3 vWeatherWn;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          float spWNoiseA = sin(vWeatherWp.x * uMacroScale + vWeatherWp.z * (uMacroScale * 1.37));
          float spWNoiseB = cos(vWeatherWp.z * (uMacroScale * 0.73) - vWeatherWp.x * (uMacroScale * 0.51) + 1.4);
          float spWMacro = clamp(1.0 + (spWNoiseA * 0.55 + spWNoiseB * 0.45) * uMacroStrength, 0.75, 1.25);
          float spWGrime = (1.0 - smoothstep(0.0, max(uGrimeHeight, 0.05), vWeatherWp.y)) * uGrimeStrength;
          float spWUp = smoothstep(0.65, 0.96, vWeatherWn.y) * uSunBleach;
          diffuseColor.rgb = max(diffuseColor.rgb * spWMacro, vec3(0.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.62, 0.58, 0.52), clamp(spWGrime, 0.0, 0.85));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb + vec3(0.09, 0.085, 0.075), clamp(spWUp, 0.0, 0.5));`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = clamp(roughnessFactor + (1.0 - smoothstep(0.0, max(uGrimeHeight, 0.05), vWeatherWp.y)) * uGrimeStrength * 0.12, 0.04, 1.0);`,
        )
  })
}

export interface WetAsphaltOptions {
  puddleScale?: number
  wetness?: number
  dryRoughness?: number
  wetRoughness?: number
  detailScale?: number
  cacheKey?: string
}

export function applyWetAsphaltPatch(mat: PbrMaterial, opts: WetAsphaltOptions = {}): void {
  const uPuddleScale = { value: opts.puddleScale ?? 0.085 }
  const uWetness = { value: opts.wetness ?? 0.55 }
  const uDryRough = { value: opts.dryRoughness ?? 0.86 }
  const uWetRough = { value: opts.wetRoughness ?? 0.06 }
  const uDetailScale = { value: opts.detailScale ?? 2.6 }

  chainOnBeforeCompile(mat, opts.cacheKey ?? 'wet-asphalt', (shader) => {
    shader.uniforms.uPuddleScale = uPuddleScale
    shader.uniforms.uWetness = uWetness
    shader.uniforms.uDryRough = uDryRough
    shader.uniforms.uWetRough = uWetRough
    shader.uniforms.uDetailScale = uDetailScale
    shader.vertexShader =
      'varying vec3 vWetWp;\n' +
      shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vec4 spWetPos = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          spWetPos = instanceMatrix * spWetPos;
        #endif
        vWetWp = (modelMatrix * spWetPos).xyz;`,
      )
    shader.fragmentShader =
      'uniform float uPuddleScale;\nuniform float uWetness;\nuniform float uDryRough;\nuniform float uWetRough;\nuniform float uDetailScale;\nvarying vec3 vWetWp;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          vec2 spWuv = vWetWp.xz * uPuddleScale;
          float spWave1 = sin(spWuv.x * 1.13 + sin(spWuv.y * 0.92 + 0.7)) * 0.5 + 0.5;
          float spWave2 = cos(spWuv.y * 1.47 - cos(spWuv.x * 0.81 - 1.1)) * 0.5 + 0.5;
          float spWave3 = sin((spWuv.x + spWuv.y) * 2.13 + 0.4) * 0.5 + 0.5;
          float spMaskRaw = spWave1 * 0.48 + spWave2 * 0.34 + spWave3 * 0.18;
          float spWetMask = smoothstep(0.52, 0.78, spMaskRaw) * clamp(uWetness, 0.0, 1.0);
          float spPuddleCore = smoothstep(0.68, 0.84, spMaskRaw) * clamp(uWetness, 0.0, 1.0);
          vec3 spBaseC = max(diffuseColor.rgb * (0.92 + 0.14 * (spWave1 * 0.6 + spWave3 * 0.4)), vec3(0.0));
          diffuseColor.rgb = mix(spBaseC, spBaseC * spBaseC * 0.65, spWetMask);`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          float spDampRough = mix(clamp(mix(uDryRough, roughnessFactor, 0.35), 0.12, 1.0), max(uWetRough * 2.4, 0.16), spWetMask);
          roughnessFactor = clamp(mix(spDampRough, uWetRough, spPuddleCore), 0.04, 1.0);`,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          float spMicroH = (sin(vWetWp.x * uDetailScale + vWetWp.z * (uDetailScale * 0.83)) * 0.5 + cos(vWetWp.z * (uDetailScale * 1.31) - vWetWp.x * (uDetailScale * 0.67)) * 0.5) * (1.0 - spPuddleCore * 0.92);
          vec3 spSurfDx = dFdx(-vViewPosition); vec3 spSurfDy = dFdy(-vViewPosition);
          vec3 spR1 = cross(spSurfDy, normal); vec3 spR2 = cross(normal, spSurfDx);
          float spDet = dot(spSurfDx, spR1);
          normal = normalize(max(abs(spDet), 0.000001) * normal - sign(spDet) * (dFdx(spMicroH) * spR1 + dFdy(spMicroH) * spR2) * 0.035);`,
        )
  })
}

export interface StylizedFoliageOptions {
  canopyCenter?: THREE.Vector3
  domeBlend?: number
  swayAmp?: number
  swayFreq?: number
  translucency?: number
  sssTint?: THREE.ColorRepresentation
  cacheKey?: string
}

export interface StylizedFoliageHandle {
  timeUniform: { value: number }
  swayAmpUniform: { value: number }
}

export function applyStylizedFoliagePatch(mat: PbrMaterial, opts: StylizedFoliageOptions = {}): StylizedFoliageHandle {
  const timeUniform = { value: 0 }
  const swayAmpUniform = { value: opts.swayAmp ?? 0.14 }
  const uDomeBlend = { value: opts.domeBlend ?? 0.0 }
  const uCanopyCenter = { value: (opts.canopyCenter ?? new THREE.Vector3(0, 3.0, 0)).clone() }
  const uSwayFreq = { value: opts.swayFreq ?? 1.45 }
  const uTranslucency = { value: opts.translucency ?? 0.48 }
  const uSssTint = { value: new THREE.Color(opts.sssTint ?? 0xb8e65a) }

  chainOnBeforeCompile(mat, opts.cacheKey ?? 'stylized-foliage', (shader) => {
    shader.uniforms.uFoliageTime = timeUniform
    shader.uniforms.uSwayAmp = swayAmpUniform
    shader.uniforms.uDomeBlend = uDomeBlend
    shader.uniforms.uCanopyCenter = uCanopyCenter
    shader.uniforms.uSwayFreq = uSwayFreq
    shader.uniforms.uTranslucency = uTranslucency
    shader.uniforms.uSssTint = uSssTint
    shader.vertexShader =
      'uniform float uFoliageTime;\nuniform float uDomeBlend;\nuniform vec3 uCanopyCenter;\nuniform float uSwayAmp;\nuniform float uSwayFreq;\n' +
      shader.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
          objectNormal = normalize(mix(objectNormal, normalize(position - uCanopyCenter + vec3(0.0, 0.001, 0.0)), clamp(uDomeBlend, 0.0, 1.0)));`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec3 spInstOrigin = vec3(0.0);
          #ifdef USE_INSTANCING
            spInstOrigin = instanceMatrix[3].xyz;
          #endif
          float spPhase = spInstOrigin.x * 0.37 + spInstOrigin.z * 0.43 + position.x * 0.65 + position.z * 0.55;
          float spMask = clamp(position.y * 0.25, 0.0, 1.0);
          float spMaskSq = spMask * spMask;
          float spGust = sin(uFoliageTime * uSwayFreq + spPhase) * 0.72 + sin(uFoliageTime * (uSwayFreq * 2.13) + spPhase * 1.9) * 0.28;
          transformed.x += spGust * uSwayAmp * spMaskSq;
          transformed.z += cos(uFoliageTime * (uSwayFreq * 0.81) + spPhase * 1.15) * uSwayAmp * 0.6 * spMaskSq;`,
        )
    shader.fragmentShader =
      'uniform float uTranslucency;\nuniform vec3 uSssTint;\n' +
      shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
          vec3 spBackDir = normalize(-directionalLights[0].direction + geometryNormal * 0.35);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uSssTint * directionalLights[0].color * pow(max(dot(geometryViewDir, spBackDir), 0.0), 3.0) * uTranslucency;
        #else
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uSssTint * 0.0 * uTranslucency;
        #endif`,
      )
  })
  return { timeUniform, swayAmpUniform }
}

export interface ParallaxWindowOptions {
  roomScale?: THREE.Vector2
  roomDepth?: number
  nightMixUniform?: { value: number }
  warmTint?: THREE.ColorRepresentation
  glassReflectivity?: number
  cacheKey?: string
}

export function applyParallaxWindowPatch(mat: PbrMaterial, opts: ParallaxWindowOptions = {}): void {
  const uRoomScale = { value: (opts.roomScale ?? new THREE.Vector2(1.0, 1.0)).clone() }
  const uRoomDepth = { value: opts.roomDepth ?? 0.65 }
  const uNightMix = opts.nightMixUniform ?? { value: 0.0 }
  const uWarmTint = { value: new THREE.Color(opts.warmTint ?? 0xffcb7a) }
  const uGlassRefl = { value: opts.glassReflectivity ?? 0.65 }

  chainOnBeforeCompile(mat, opts.cacheKey ?? 'parallax-window', (shader) => {
    shader.uniforms.uRoomScale = uRoomScale
    shader.uniforms.uRoomDepth = uRoomDepth
    shader.uniforms.uWinNightMix = uNightMix
    shader.uniforms.uWarmTint = uWarmTint
    shader.uniforms.uGlassRefl = uGlassRefl
    shader.vertexShader =
      'varying vec2 vWinUv;\n' +
      shader.vertexShader.replace(
        '#include <uv_vertex>',
        '#include <uv_vertex>\n#ifdef USE_UV\nvWinUv = uv;\n#else\nvWinUv = vec2(0.0);\n#endif',
      )
    shader.fragmentShader =
      'uniform vec2 uRoomScale;\nuniform float uRoomDepth;\nuniform float uWinNightMix;\nuniform vec3 uWarmTint;\nuniform float uGlassRefl;\nvarying vec2 vWinUv;\n' +
      shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        vec3 spDp1 = dFdx(-vViewPosition); vec3 spDp2 = dFdy(-vViewPosition);
        vec2 spDuv1 = dFdx(vWinUv); vec2 spDuv2 = dFdy(vWinUv);
        vec3 spN = normalize(geometryNormal);
        vec3 spT = normalize(spDp1 * spDuv2.y - spDp2 * spDuv1.y + vec3(0.0001));
        vec3 spB = normalize(cross(spN, spT) + vec3(0.0001));
        vec3 spViewT = normalize(vec3(dot(-geometryViewDir, spT), dot(-geometryViewDir, spB), min(-0.08, dot(-geometryViewDir, spN))));
        vec2 spCellUv = fract(vWinUv * uRoomScale); vec2 spCellId = floor(vWinUv * uRoomScale);
        vec3 spPos = vec3(spCellUv * 2.0 - 1.0, 0.0);
        vec3 spInvDir = 1.0 / (spViewT + sign(spViewT + vec3(0.0001)) * 0.0001);
        vec3 spTMax = (sign(spViewT) - spPos) * spInvDir;
        vec3 spHit = spPos + spViewT * min(min(spTMax.x, spTMax.y), max((-max(uRoomDepth, 0.15) - spPos.z) * spInvDir.z, 0.01));
        float spLitSeed = sin(spCellId.x * 12.7 + spCellId.y * 29.3) * 0.5 + 0.5;
        float spCeiling = smoothstep(0.65, 0.98, spHit.y);
        float spFloor = 1.0 - smoothstep(-0.98, -0.55, spHit.y);
        vec3 spRoomCol = mix(vec3(0.09, 0.11, 0.16), vec3(0.22, 0.24, 0.30), spCeiling * 0.6 + spFloor * 0.3);
        vec3 spLampGlow = uWarmTint * (0.35 + 0.85 * spCeiling) * (0.4 + 0.6 * spLitSeed) * step(0.42, spLitSeed) * clamp(uWinNightMix, 0.0, 1.0);
        float spReflMix = clamp(clamp(0.04 + 0.96 * pow(max(1.0 - max(dot(spN, normalize(geometryViewDir)), 0.0), 0.0), 5.0), 0.0, 1.0) * uGlassRefl, 0.0, 0.95);
        reflectedLight.indirectDiffuse = mix(spRoomCol, reflectedLight.indirectDiffuse, spReflMix);
        reflectedLight.indirectSpecular *= (0.45 + 0.85 * spReflMix);
        totalEmissiveRadiance += spLampGlow * (1.0 - spReflMix * 0.5);`,
      )
  })
}

export interface WrapDiffuseOptions {
  wrap?: number
  rimStrength?: number
  rimColor?: THREE.ColorRepresentation
  cacheKey?: string
}

export function applyWrapDiffusePatch(mat: PbrMaterial, opts: WrapDiffuseOptions = {}): void {
  const uWrap = { value: opts.wrap ?? 0.38 }
  const uRimStrength = { value: opts.rimStrength ?? 0.28 }
  const uRimColor = { value: new THREE.Color(opts.rimColor ?? 0xffe4b8) }

  chainOnBeforeCompile(mat, opts.cacheKey ?? 'wrap-diffuse', (shader) => {
    shader.uniforms.uWrapAmount = uWrap
    shader.uniforms.uRimStrength = uRimStrength
    shader.uniforms.uRimColor = uRimColor
    shader.fragmentShader =
      'uniform float uWrapAmount;\nuniform float uRimStrength;\nuniform vec3 uRimColor;\n' +
      shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        float spNoVWrap = max(dot(normalize(geometryNormal), normalize(geometryViewDir)), 0.0);
        reflectedLight.directDiffuse += diffuseColor.rgb * uWrapAmount * 0.22 * (1.0 - spNoVWrap * 0.5);
        reflectedLight.indirectSpecular += uRimColor * pow(max(1.0 - spNoVWrap, 0.0), 3.0) * uRimStrength;`,
      )
  })
}
