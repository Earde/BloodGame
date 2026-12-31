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
          float spNoV = max(dot(normalize(geometryNormal + vec3(1e-5)), normalize(geometryViewDir + vec3(1e-5))), 0.0001);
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
        vWeatherWn = normalize(mat3(modelMatrix) * spWNorm + vec3(1e-5));`,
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
          float spMicroFade = 1.0 - smoothstep(10.0, 36.0, length(vViewPosition));
          float spMicroH = (sin(vWetWp.x * uDetailScale + vWetWp.z * (uDetailScale * 0.83)) * 0.5 + cos(vWetWp.z * (uDetailScale * 1.31) - vWetWp.x * (uDetailScale * 0.67)) * 0.5) * (1.0 - spPuddleCore * 0.92);
          vec3 spSurfDx = dFdx(-vViewPosition); vec3 spSurfDy = dFdy(-vViewPosition);
          vec3 spR1 = cross(spSurfDy, normal); vec3 spR2 = cross(normal, spSurfDx);
          float spDet = dot(spSurfDx, spR1);
          normal = normalize(max(abs(spDet), 0.000001) * normal - sign(spDet) * (dFdx(spMicroH) * spR1 + dFdy(spMicroH) * spR2) * 0.032 * spMicroFade + vec3(1e-5));`,
        )
  })
}

export interface StylizedFoliageOptions {
  canopyCenter?: THREE.Vector3
  domeBlend?: number
  swayAmp?: number
  swayFreq?: number
  swayHeightScale?: number
  translucency?: number
  sssTint?: THREE.ColorRepresentation
  useImpulse?: boolean
  cacheKey?: string
}

export interface StylizedFoliageHandle {
  timeUniform: { value: number }
  swayAmpUniform: { value: number }
  translucencyUniform: { value: number }
}

export function applyStylizedFoliagePatch(mat: PbrMaterial, opts: StylizedFoliageOptions = {}): StylizedFoliageHandle {
  const timeUniform = { value: 0 }
  const swayAmpUniform = { value: opts.swayAmp ?? 0.14 }
  const uDomeBlend = { value: opts.domeBlend ?? 0.0 }
  const uCanopyCenter = { value: (opts.canopyCenter ?? new THREE.Vector3(0, 3.0, 0)).clone() }
  const uSwayFreq = { value: opts.swayFreq ?? 1.45 }
  const uSwayHeightScale = { value: opts.swayHeightScale ?? 0.25 }
  const uTranslucency = { value: opts.translucency ?? 0.48 }
  const uSssTint = { value: new THREE.Color(opts.sssTint ?? 0xb8e65a) }
  const useImpulse = opts.useImpulse === true
  const impulseDecl = useImpulse ? '#ifdef USE_INSTANCING\nattribute vec3 aFoliageImpulse;\n#endif\n' : ''
  const impulseBody = useImpulse
    ? `#ifdef USE_INSTANCING
          float spImpMask = clamp(position.y * 0.95, 0.0, 1.4);
          transformed.x += aFoliageImpulse.x * spImpMask;
          transformed.z += aFoliageImpulse.y * spImpMask;
          float spFlutter = sin(uFoliageTime * 19.0 + spPhase * 3.1) * aFoliageImpulse.z * spImpMask;
          transformed.x += spFlutter;
          transformed.z += cos(uFoliageTime * 15.0 + spPhase * 2.7) * aFoliageImpulse.z * 0.7 * spImpMask;
          #endif\n`
    : ''

  chainOnBeforeCompile(mat, opts.cacheKey ?? 'stylized-foliage', (shader) => {
    shader.uniforms.uFoliageTime = timeUniform
    shader.uniforms.uSwayAmp = swayAmpUniform
    shader.uniforms.uDomeBlend = uDomeBlend
    shader.uniforms.uCanopyCenter = uCanopyCenter
    shader.uniforms.uSwayFreq = uSwayFreq
    shader.uniforms.uSwayHeightScale = uSwayHeightScale
    shader.uniforms.uTranslucency = uTranslucency
    shader.uniforms.uSssTint = uSssTint
    shader.vertexShader =
      impulseDecl +
      'uniform float uFoliageTime;\nuniform float uDomeBlend;\nuniform vec3 uCanopyCenter;\nuniform float uSwayAmp;\nuniform float uSwayFreq;\nuniform float uSwayHeightScale;\nvarying float vFolTip;\nvarying float vFolUp;\nvarying vec3 vFolDomeViewN;\n' +
      shader.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
          objectNormal = normalize(mix(objectNormal, normalize(position - uCanopyCenter + vec3(0.0, 0.001, 0.0)), clamp(uDomeBlend, 0.0, 1.0)) + vec3(1e-5));
          vec3 spFolWn = objectNormal;
          #ifdef USE_INSTANCING
            spFolWn = mat3(instanceMatrix) * spFolWn;
          #endif
          spFolWn = normalize(mat3(modelMatrix) * spFolWn + vec3(1e-5));
          vFolTip = clamp(length(position - uCanopyCenter) * (uSwayHeightScale * 1.2), 0.0, 1.0);
          vFolUp = clamp(spFolWn.y * 0.5 + 0.5, 0.0, 1.0);
          vFolDomeViewN = normalize((viewMatrix * vec4(spFolWn, 0.0)).xyz + vec3(1e-5));`,
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          vec3 spInstOrigin = vec3(0.0);
          #ifdef USE_INSTANCING
            spInstOrigin = instanceMatrix[3].xyz;
          #endif
          float spPhase = spInstOrigin.x * 0.37 + spInstOrigin.z * 0.43 + position.x * 0.65 + position.z * 0.55;
          float spMask = clamp(position.y * uSwayHeightScale, 0.0, 1.0);
          float spMaskSq = spMask * spMask;
          float spGust = sin(uFoliageTime * uSwayFreq + spPhase) * 0.72 + sin(uFoliageTime * (uSwayFreq * 2.13) + spPhase * 1.9) * 0.28;
          transformed.x += spGust * uSwayAmp * spMaskSq;
          transformed.z += cos(uFoliageTime * (uSwayFreq * 0.81) + spPhase * 1.15) * uSwayAmp * 0.6 * spMaskSq;
          ${impulseBody}`,
        )
    shader.fragmentShader =
      'uniform float uTranslucency;\nuniform vec3 uSssTint;\nvarying float vFolTip;\nvarying float vFolUp;\nvarying vec3 vFolDomeViewN;\n' +
      shader.fragmentShader
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
          #ifdef DOUBLE_SIDED
            if (!gl_FrontFacing) normal = normalize(mix(normal, normalize(vFolDomeViewN + vec3(1e-5)), 0.85) + vec3(1e-5));
          #endif`,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
          roughnessFactor = clamp(max(roughnessFactor, 0.76), 0.76, 1.0);`,
        )
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
        reflectedLight.directSpecular *= 0.35;
        float spFolLift = clamp(vFolTip * 0.68 + vFolUp * 0.38, 0.0, 1.0);
        reflectedLight.indirectDiffuse *= mix(vec3(0.74, 0.84, 0.72), vec3(1.10, 1.15, 0.96), spFolLift);
        #if NUM_DIR_LIGHTS > 0
          float spFolWrap = max(dot(geometryNormal, directionalLights[0].direction) * 0.5 + 0.5, 0.0);
          reflectedLight.directDiffuse += diffuseColor.rgb * directionalLights[0].color * spFolWrap * 0.28;
          vec3 spBackDir = normalize(-directionalLights[0].direction + geometryNormal * 0.35 + vec3(1e-5));
          vec3 spTipTint = mix(uSssTint, vec3(0.78, 0.86, 0.30), spFolLift * 0.45);
          reflectedLight.indirectDiffuse += diffuseColor.rgb * spTipTint * directionalLights[0].color * pow(max(dot(geometryViewDir, spBackDir), 0.0001), 2.4) * uTranslucency * (0.45 + 0.65 * vFolTip);
        #else
          reflectedLight.indirectDiffuse += diffuseColor.rgb * uSssTint * 0.0 * uTranslucency;
        #endif`,
      )
  })
  return { timeUniform, swayAmpUniform, translucencyUniform: uTranslucency }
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
  const uWarmTint = { value: new THREE.Color(opts.warmTint ?? 0xffbe6b) }
  const uGlassRefl = { value: opts.glassReflectivity ?? 0.52 }

  chainOnBeforeCompile(mat, opts.cacheKey ?? 'parallax-window', (shader) => {
    shader.uniforms.uRoomScale = uRoomScale
    shader.uniforms.uRoomDepth = uRoomDepth
    shader.uniforms.uWinNightMix = uNightMix
    shader.uniforms.uWarmTint = uWarmTint
    shader.uniforms.uGlassRefl = uGlassRefl
    shader.vertexShader =
      'varying vec2 vWinUv;\nvarying vec3 vWinWp;\n' +
      shader.vertexShader
        // WebGLProgram declares `attribute vec2 uv` unconditionally even when USE_UV is omitted.
        .replace('#include <uv_vertex>', '#include <uv_vertex>\nvWinUv = uv;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvec4 spWinP = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nspWinP = instanceMatrix * spWinP;\n#endif\nvWinWp = (modelMatrix * spWinP).xyz;')
    shader.fragmentShader =
      'uniform vec2 uRoomScale;\nuniform float uRoomDepth;\nuniform float uWinNightMix;\nuniform vec3 uWarmTint;\nuniform float uGlassRefl;\nvarying vec2 vWinUv;\nvarying vec3 vWinWp;\n' +
      shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        vec3 spDp1 = dFdx(-vViewPosition); vec3 spDp2 = dFdy(-vViewPosition);
        vec2 spDuv1 = dFdx(vWinUv); vec2 spDuv2 = dFdy(vWinUv);
        float spUvDet = spDuv1.x * spDuv2.y - spDuv2.x * spDuv1.y;
        float spUvSign = spUvDet < 0.0 ? -1.0 : 1.0;
        vec3 spN = normalize(geometryNormal + vec3(1e-5));
        vec3 spT = normalize((spDp1 * spDuv2.y - spDp2 * spDuv1.y) * spUvSign + vec3(0.0001));
        vec3 spB = normalize(cross(spN, spT) + vec3(0.0001));
        vec3 spViewT = normalize(vec3(dot(-geometryViewDir, spT), dot(-geometryViewDir, spB), min(-0.08, dot(-geometryViewDir, spN))) + vec3(1e-5));
        vec2 spWinScaled = vWinUv * uRoomScale;
        vec2 spCellUv = fract(spWinScaled);
        vec3 spCellCenterWp = vWinWp;
        if (abs(spUvDet) > 1e-7) {
          vec3 spDw1 = dFdx(vWinWp); vec3 spDw2 = dFdy(vWinWp);
          vec2 spShift = (vec2(0.5) - spCellUv) / max(uRoomScale, vec2(0.001));
          spCellCenterWp += ((spDw1 * spDuv2.y - spDw2 * spDuv1.y) * spShift.x + (spDw2 * spDuv1.x - spDw1 * spDuv2.x) * spShift.y) / spUvDet;
        }
        vec2 spCellId = vec2(floor((spCellCenterWp.x * 1.13 + spCellCenterWp.z * 0.87) * 0.85 + 0.5), floor(spCellCenterWp.y * 0.42 + 0.5));
        vec3 spHp = fract(vec3(spCellId.xyx) * 0.1031); spHp += dot(spHp, spHp.yzx + 33.33);
        float spH1 = fract((spHp.x + spHp.y) * spHp.z); float spH2 = fract((spHp.x + spHp.z) * spHp.y);
        vec3 spPos = vec3(spCellUv * 2.0 - 1.0, 0.0);
        float spEffDepth = max(uRoomDepth, 0.28) * 1.55;
        vec3 spInvDir = 1.0 / (spViewT + sign(spViewT + vec3(0.0001)) * 0.0001);
        vec3 spTMax = (sign(spViewT) - spPos) * spInvDir;
        vec3 spHit = spPos + spViewT * min(min(spTMax.x, spTMax.y), max((-spEffDepth - spPos.z) * spInvDir.z, 0.01));
        float spDepthT = clamp(-spHit.z / spEffDepth, 0.0, 1.0);
        float spCeil = smoothstep(0.50, 0.98, spHit.y); float spFloor = 1.0 - smoothstep(-0.98, -0.48, spHit.y);
        float spCornerAo = (1.0 - smoothstep(0.68, 1.0, abs(spHit.x)) * 0.58) * (1.0 - smoothstep(0.64, 1.0, abs(spHit.y)) * 0.42);
        float spBackWall = smoothstep(0.72, 0.98, spDepthT);
        float spTrim = smoothstep(0.92, 0.99, abs(spHit.y - 0.52)) + smoothstep(0.92, 0.99, abs(spHit.y + 0.48));
        float spFrame = step(0.58, spH1) * step(abs(spHit.x - (spH2 - 0.5) * 0.45), 0.22) * step(abs(spHit.y - 0.06), 0.18) * spBackWall;
        float spShade = (1.0 - spDepthT * 0.48) * spCornerAo;
        float spDrapeW = 0.20 + 0.28 * step(0.42, spH2) * spH2;
        float spDrapeEdge = smoothstep(1.0 - spDrapeW - 0.06, 1.0 - spDrapeW + 0.01, abs(spHit.x + (spH1 - 0.5) * 0.08));
        float spDrapeFold = 0.26 + 0.74 * (0.5 + 0.5 * sin(spHit.x * 44.0));
        float spBlindMask = step(0.45, spH2) * smoothstep(0.16, 0.38, spCellUv.y);
        float spBlindSlat = smoothstep(0.30, 0.70, sin(spCellUv.y * 62.0) * 0.5 + 0.5);
        float spBlinds = spBlindMask * spBlindSlat;
        float spNMix = clamp(uWinNightMix, 0.0, 1.0);
        vec3 spDayRoom = mix(vec3(0.007, 0.013, 0.026), vec3(0.034, 0.048, 0.072), spCeil * 0.65 + spFloor * 0.35 + spTrim * 0.24) * spShade;
        spDayRoom = mix(spDayRoom, vec3(0.005, 0.009, 0.018), spFrame * 0.72);
        vec3 spNightRoom = vec3(0.016, 0.028, 0.068) * (0.52 + 0.48 * spShade);
        vec3 spRoomCol = mix(spDayRoom, spNightRoom, spNMix) * (1.0 - spDrapeEdge * (0.78 - spDrapeFold * 0.22) - spBlinds * 0.74);
        spRoomCol += vec3(0.042, 0.058, 0.082) * spBlindMask * (1.0 - spBlindSlat) * mix(0.36, 0.10, spNMix);
        float spIsAmber = step(0.45, spH1) * (1.0 - step(0.90, spH1));
        float spIsTv = step(0.90, spH1);
        vec3 spAmberCol = mix(uWarmTint, vec3(1.0, 0.690, 0.334), spH2 * 0.72);
        float spLampShape = (0.38 + 0.94 * spCeil + 0.34 * spFloor) * (1.0 - 0.50 * spDepthT) * spCornerAo * (1.0 - spDrapeEdge * (0.90 - spDrapeFold * 0.24)) * (1.0 - spBlinds * 0.84);
        vec3 spTvCol = vec3(0.14, 0.48, 1.0) * (0.44 + 0.56 * (1.0 - smoothstep(0.12, 0.88, length(spHit.xy - vec2(spH2 - 0.5, -0.10)))));
        vec3 spLitCol = spAmberCol * spIsAmber * (0.86 + 0.42 * spH2) * spLampShape + spTvCol * spIsTv * (1.0 - spDrapeEdge * (0.80 - spDrapeFold * 0.20)) * (1.0 - spBlinds * 0.72);
        float spNoV = max(dot(spN, normalize(geometryViewDir + vec3(1e-5))), 0.0);
        float spFresnel = pow(max(1.0 - spNoV, 0.0001), 2.8);
        float spDayRefl = clamp((0.18 + 0.74 * spFresnel) * max(uGlassRefl, 0.72), 0.0, 0.80);
        float spNightRefl = clamp((0.10 + 0.56 * pow(max(1.0 - spNoV, 0.0001), 3.6)) * uGlassRefl, 0.0, 0.50);
        float spReflMix = mix(spDayRefl, spNightRefl, spNMix);
        // Dark cool charcoal-navy (#141f2e linear) glass tint with crisp Fresnel sky reflection by day.
        vec3 spDayReflCol = mix(vec3(0.007, 0.014, 0.027), vec3(0.032, 0.072, 0.135), spFresnel) + reflectedLight.indirectDiffuse * 0.08;
        vec3 spNightReflCol = reflectedLight.indirectDiffuse * 0.28 + vec3(0.02, 0.05, 0.12) * 0.72;
        reflectedLight.directDiffuse *= spReflMix * mix(0.08, 0.14, spNMix);
        reflectedLight.directSpecular *= mix(0.75 + 0.85 * spReflMix, 0.32 + 0.38 * spReflMix, spNMix);
        reflectedLight.indirectDiffuse = mix(spRoomCol, mix(spDayReflCol, spNightReflCol, spNMix), spReflMix);
        reflectedLight.indirectSpecular *= mix(0.68 + 0.92 * spReflMix, 0.42 + 0.52 * spReflMix, spNMix);
        totalEmissiveRadiance += spLitCol * mix(0.025, 2.05, spNMix) * (1.0 - spReflMix * 0.28);`,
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
        float spNoVWrap = max(dot(normalize(geometryNormal + vec3(1e-5)), normalize(geometryViewDir + vec3(1e-5))), 0.0);
        reflectedLight.directDiffuse += diffuseColor.rgb * uWrapAmount * 0.22 * (1.0 - spNoVWrap * 0.5);
        reflectedLight.indirectSpecular += uRimColor * pow(max(1.0 - spNoVWrap, 0.0001), 3.0) * uRimStrength;`,
      )
  })
}
