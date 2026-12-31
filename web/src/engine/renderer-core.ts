import * as THREE from 'three'
import { CSM } from 'three/examples/jsm/csm/CSM.js'
import {
  BlendFunction,
  BloomEffect,
  EffectComposer,
  EffectPass,
  LUT3DEffect,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from 'postprocessing'
import { N8AOPostPass } from 'n8ao'
import {
  createAovOverrideManager,
  createCalibrationRig,
  type RenderMode,
} from './aov-modes'
import {
  clamp01,
  createViceCoastLut3D,
  InterleavedDitherEffect,
  ValueModeEffect,
} from './shader-utils'

export type QualityTier = 'low' | 'medium' | 'high'
export type { RenderMode }

export const DEFAULT_BLOOM_THRESHOLD = 2.10

export interface RenderPipelineOptions {
  renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera
  initialSunDir?: THREE.Vector3; bloomThreshold?: number; bloomIntensity?: number
}

export interface RenderPipelineHandle {
  csm: CSM; composer: EffectComposer
  setupMaterial: (mat: THREE.Material) => void
  updateSunDirection: (dir: THREE.Vector3, color?: THREE.ColorRepresentation, intensity?: number) => void
  setNightMix: (mix01: number) => void; setRenderMode: (mode: RenderMode) => void
  setToneMappingExposure: (exposure: number) => void
  setCalibrationRig: (visible: boolean, x?: number, y?: number, z?: number) => void
  applyQuality: (tier: QualityTier) => void; resize: (width: number, height: number) => void
  render: () => void; getRenderMode: () => RenderMode
  getExtraVramBytes: () => number; dispose: () => void
}

interface N8AOConfiguration {
  halfRes: boolean; aoSamples: number; denoiseSamples: number; aoRadius: number
  intensity: number; distanceFalloff: number; gammaCorrection: boolean
  transparencyAware: boolean; color: THREE.Color; colorMultiply: boolean
  renderMode: 0 | 1 | 2 | 3 | 4
}

interface N8AOPostPassHandle {
  enabled: boolean; configuration: N8AOConfiguration
  setSize: (width: number, height: number) => void
  writeTargetInternal?: THREE.WebGLRenderTarget; readTargetInternal?: THREE.WebGLRenderTarget
  outputTargetInternal?: THREE.WebGLRenderTarget; accumulationRenderTarget?: THREE.WebGLRenderTarget
  depthDownsampleTarget?: { dispose: () => void } | null
  transparencyRenderTargetDWFalse?: THREE.WebGLRenderTarget | null
  transparencyRenderTargetDWTrue?: THREE.WebGLRenderTarget | null
  dispose?: () => void
}

type CompileCallback = THREE.Material['onBeforeCompile']

function setN8aoSrgbColor(cfg: N8AOConfiguration, r: number, g: number, b: number): void {
  // N8AO calls .convertSRGBToLinear() on configuration.color every frame, so
  // store raw sRGB channels under LinearSRGBColorSpace to avoid double conversion.
  cfg.color = new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace)
}

function patchCsmLastActiveCascade(): void {
  const chunk = THREE.ShaderChunk.lights_fragment_begin
  if (!chunk.includes('CSM_CASCADES - 1') || chunk.includes('NUM_DIR_LIGHT_SHADOWS - 1')) return
  THREE.ShaderChunk.lights_fragment_begin = chunk.replaceAll(
    'CSM_CASCADES - 1',
    'NUM_DIR_LIGHT_SHADOWS - 1',
  )
}

export function createRenderPipeline(options: RenderPipelineOptions): RenderPipelineHandle {
  const { renderer, scene, camera } = options
  const initialSunTowardSky = (options.initialSunDir?.clone() ?? new THREE.Vector3(0.65, 0.34, -0.68)).normalize()
  const csmCascades = 3
  let activeTier: QualityTier = 'high'

  renderer.toneMapping = THREE.AgXToneMapping

  const csm = new CSM({
    maxFar: 160, cascades: csmCascades, mode: 'custom',
    customSplitsCallback: (_c: number, _n: number, _f: number, breaks: number[]) => {
      if (activeTier === 'medium') breaks.push(0.24, 1.0, 1.0)
      else breaks.push(0.14, 0.44, 1.0)
    },
    parent: scene, shadowMapSize: 2048, shadowBias: -0.00018,
    lightDirection: initialSunTowardSky.clone().negate(),
    lightIntensity: 3.0, lightNear: 1, lightFar: 260, lightMargin: 80, camera,
  })
  csm.fade = true
  patchCsmLastActiveCascade()
  for (const light of csm.lights) light.shadow.normalBias = 0.012

  const lowSunLight = new THREE.DirectionalLight(0xffffff, 3.0)
  lowSunLight.castShadow = false
  lowSunLight.visible = false
  lowSunLight.position.copy(initialSunTowardSky).multiplyScalar(80)
  scene.add(lowSunLight)

  const csmMaterials = new Set<THREE.Material>()
  const setupMaterial = (mat: THREE.Material): void => {
    if (csmMaterials.has(mat)) return
    if (!(mat instanceof THREE.MeshStandardMaterial) && !(mat instanceof THREE.MeshPhysicalMaterial)) {
      return
    }
    csmMaterials.add(mat)

    const prevCompile: CompileCallback = mat.onBeforeCompile
    const prevKey = mat.customProgramCacheKey ? mat.customProgramCacheKey() : ''
    csm.setupMaterial(mat)
    const csmCompile: CompileCallback = mat.onBeforeCompile

    mat.onBeforeCompile = (shader, gl) => {
      if (csmCompile) csmCompile.call(mat, shader, gl)
      if (prevCompile) prevCompile.call(mat, shader, gl)
    }
    mat.customProgramCacheKey = () =>
      prevKey ? `${prevKey}|csm${csmCascades}` : `csm${csmCascades}`
    mat.needsUpdate = true
  }

  const initialSize = renderer.getSize(new THREE.Vector2())
  const initW = Math.max(1, Math.floor(initialSize.x))
  const initH = Math.max(1, Math.floor(initialSize.y))

  const composer = new EffectComposer(renderer, {
    frameBufferType: THREE.HalfFloatType,
    multisampling: 0,
  })

  const renderPass = new RenderPass(scene, camera)
  const n8aoPass = new N8AOPostPass(scene, camera, initW, initH) as unknown as N8AOPostPassHandle
  const aoCfg = n8aoPass.configuration
  aoCfg.halfRes = true; aoCfg.aoSamples = 16; aoCfg.denoiseSamples = 8
  aoCfg.aoRadius = 1.85; aoCfg.intensity = 2.95; aoCfg.distanceFalloff = 0.64
  aoCfg.gammaCorrection = false; aoCfg.transparencyAware = true
  aoCfg.colorMultiply = true; aoCfg.renderMode = 0
  setN8aoSrgbColor(aoCfg, 0x14 / 255, 0x22 / 255, 0x44 / 255)

  const lutTex = createViceCoastLut3D(32)
  const bloomEffect = new BloomEffect({
    mipmapBlur: true, luminanceThreshold: options.bloomThreshold ?? DEFAULT_BLOOM_THRESHOLD,
    luminanceSmoothing: 0.18, intensity: options.bloomIntensity ?? 0.36,
    blendFunction: BlendFunction.ADD,
  })
  const toneMappingEffect = new ToneMappingEffect({ mode: ToneMappingMode.AGX })
  const vignetteEffect = new VignetteEffect({ offset: 0.34, darkness: 0.24 })
  const lutEffect = new LUT3DEffect(lutTex, { tetrahedralInterpolation: true, blendFunction: BlendFunction.NORMAL })
  const ditherEffect = new InterleavedDitherEffect()
  const valueEffect = new ValueModeEffect()
  const smaaEffect = new SMAAEffect({ preset: SMAAPreset.MEDIUM })

  // Keep Vignette after AgX ToneMapping, and isolate ValueMode after SMAA.
  const gradePass = new EffectPass(camera, bloomEffect, toneMappingEffect, vignetteEffect, lutEffect, ditherEffect)
  const smaaPass = new EffectPass(camera, smaaEffect)
  const valuePass = new EffectPass(camera, valueEffect)
  valuePass.enabled = false

  composer.addPass(renderPass)
  composer.addPass(n8aoPass as unknown as RenderPass)
  composer.addPass(gradePass)
  composer.addPass(smaaPass)
  composer.addPass(valuePass)

  const aovManager = createAovOverrideManager(scene, setupMaterial)
  const calibrationRig = createCalibrationRig(setupMaterial)
  scene.add(calibrationRig.group)

  let activeMode: RenderMode = 'beauty'
  let baseLutOpacity = 1.0
  let currentNightMix = 0.0
  let viewportW = initW
  let viewportH = initH
  let activeShadowMapSize = 2048
  let lastCameraFov = camera.fov
  const tmpSunDir = new THREE.Vector3()

  const applyCobaltAoTint = (nightMix: number): void => {
    const r = (0x14 + (0x1a - 0x14) * nightMix) / 255
    const g = (0x22 + (0x2d - 0x22) * nightMix) / 255
    const b = (0x44 + (0x5c - 0x44) * nightMix) / 255
    setN8aoSrgbColor(aoCfg, r, g, b)
  }

  const syncPostFxForMode = (mode: RenderMode): void => {
    const useComposer = activeTier !== 'low'
    const isDataAov = mode === 'roughness' || mode === 'normal' || mode === 'albedo'
    const isAo = mode === 'ao'
    const isBeauty = mode === 'beauty'
    const isValue = mode === 'value'

    n8aoPass.enabled = useComposer && !isDataAov
    gradePass.enabled = useComposer && !isDataAov && !isAo
    smaaPass.enabled = useComposer && !isDataAov && !isAo
    valuePass.enabled = useComposer && isValue

    if (isAo) {
      aoCfg.renderMode = 1
      aoCfg.colorMultiply = false
      aoCfg.gammaCorrection = false
      aoCfg.intensity = 9.5
      aoCfg.aoRadius = 2.8
      aoCfg.distanceFalloff = 0.42
      setN8aoSrgbColor(aoCfg, 0, 0, 0)
    } else {
      aoCfg.renderMode = 0
      aoCfg.colorMultiply = true
      aoCfg.gammaCorrection = false
      aoCfg.intensity = 2.95 - currentNightMix * 0.50
      aoCfg.aoRadius = 1.85
      aoCfg.distanceFalloff = 0.64
      applyCobaltAoTint(currentNightMix)
    }

    bloomEffect.blendMode.opacity.value = isBeauty || isValue ? 1.0 : 0.0
    toneMappingEffect.blendMode.opacity.value = isDataAov || isAo ? 0.0 : 1.0
    lutEffect.blendMode.opacity.value = isBeauty ? baseLutOpacity : 0.0
    ditherEffect.blendMode.opacity.value = isBeauty || isValue ? 1.0 : 0.0
    valueEffect.blendMode.opacity.value = isValue ? 1.0 : 0.0
    vignetteEffect.blendMode.opacity.value =
      isBeauty && activeTier === 'high' ? 1.0 : 0.0

    // Ensure EffectComposer writes the last enabled pass to the default framebuffer
    // instead of an offscreen buffer when valuePass is disabled.
    const passes = composer.passes
    let lastEnabledIdx = -1
    for (let i = 0; i < passes.length; i++) {
      passes[i].renderToScreen = false
      if (passes[i].enabled) lastEnabledIdx = i
    }
    if (lastEnabledIdx >= 0) {
      passes[lastEnabledIdx].renderToScreen = true
    }
  }

  const setRenderMode = (mode: RenderMode): void => {
    if (mode === activeMode) return
    activeMode = mode
    aovManager.apply(mode)
    syncPostFxForMode(mode)
  }

  const getActiveCascades = (tier: QualityTier): number =>
    tier === 'high' ? csmCascades : tier === 'medium' ? 2 : 0

  const updateSunDirection = (
    dir: THREE.Vector3,
    color?: THREE.ColorRepresentation,
    intensity?: number,
  ): void => {
    tmpSunDir.copy(dir).normalize()
    csm.lightDirection.copy(tmpSunDir).negate()
    lowSunLight.position.copy(tmpSunDir).multiplyScalar(80)

    const activeCascades = getActiveCascades(activeTier)
    for (let i = 0; i < csm.lights.length; i++) {
      const light = csm.lights[i]
      const lightEnabled = i < activeCascades
      if (color !== undefined) light.color.set(color)
      if (intensity !== undefined) light.intensity = intensity
      light.visible = lightEnabled
      light.castShadow = lightEnabled
    }
    if (color !== undefined) lowSunLight.color.set(color)
    if (intensity !== undefined) lowSunLight.intensity = intensity
    lowSunLight.visible = activeTier === 'low'
  }

  const setNightMix = (mix01: number): void => {
    const m = clamp01(mix01)
    currentNightMix = m
    baseLutOpacity = 1.0 - m * 0.28
    vignetteEffect.darkness = 0.22 + m * 0.02
    if (activeMode !== 'ao') {
      aoCfg.intensity = 2.95 - m * 0.50
      applyCobaltAoTint(m)
    }
    if (activeMode === 'beauty') {
      lutEffect.blendMode.opacity.value = baseLutOpacity
      vignetteEffect.blendMode.opacity.value = activeTier === 'high' ? 1.0 : 0.0
    }
  }

  const setToneMappingExposure = (exposure: number): void => {
    renderer.toneMappingExposure = exposure
  }

  const setCalibrationRig = (visible: boolean, x?: number, y?: number, z?: number): void => {
    calibrationRig.group.visible = visible
    if (x !== undefined || y !== undefined || z !== undefined) {
      calibrationRig.group.position.set(
        x ?? calibrationRig.group.position.x,
        y ?? calibrationRig.group.position.y,
        z ?? calibrationRig.group.position.z,
      )
    }
  }

  const applyQuality = (tier: QualityTier): void => {
    activeTier = tier
    const dprCap = tier === 'low' ? 1.0 : tier === 'medium' ? 1.5 : 2.0
    const rawDpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
    renderer.setPixelRatio(Math.min(rawDpr, dprCap))

    const useComposer = tier !== 'low'
    const activeCascades = getActiveCascades(tier)
    renderer.shadowMap.enabled = useComposer
    lowSunLight.visible = !useComposer

    const targetMapSize = tier === 'high' ? 2048 : 1024
    activeShadowMapSize = useComposer ? targetMapSize : 0
    csm.maxFar = tier === 'high' ? 160 : 120
    csm.shadowMapSize = targetMapSize

    for (let i = 0; i < csm.lights.length; i++) {
      const light = csm.lights[i]
      const lightEnabled = i < activeCascades
      light.visible = lightEnabled
      light.castShadow = lightEnabled
      if (lightEnabled && (light.shadow.mapSize.x !== targetMapSize || light.shadow.mapSize.y !== targetMapSize)) {
        light.shadow.mapSize.set(targetMapSize, targetMapSize)
        if (light.shadow.map) {
          light.shadow.map.dispose()
          light.shadow.map = null
        }
      } else if (!lightEnabled && light.shadow.map) {
        light.shadow.map.dispose()
        light.shadow.map = null
      }
    }

    if (useComposer) {
      aoCfg.aoSamples = tier === 'high' ? 16 : 8
      aoCfg.denoiseSamples = tier === 'high' ? 8 : 4
      aoCfg.transparencyAware = tier === 'high'
      resize(viewportW, viewportH)
    } else {
      csm.updateFrustums()
      lastCameraFov = camera.fov
    }
    syncPostFxForMode(activeMode)
    renderer.shadowMap.type = tier === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap
    renderer.shadowMap.needsUpdate = useComposer
  }

  const resize = (width: number, height: number): void => {
    const w = Math.max(1, Math.floor(width))
    const h = Math.max(1, Math.floor(height))
    viewportW = w
    viewportH = h
    const pr = renderer.getPixelRatio()
    composer.setSize(w, h)
    n8aoPass.setSize(Math.max(1, Math.floor(w * pr)), Math.max(1, Math.floor(h * pr)))
    csm.updateFrustums()
    lastCameraFov = camera.fov
  }

  const render = (): void => {
    if (Math.abs(camera.fov - lastCameraFov) > 0.05) {
      csm.updateFrustums()
      lastCameraFov = camera.fov
    }
    const isDataAov = activeMode === 'roughness' || activeMode === 'normal' || activeMode === 'albedo'
    if (isDataAov) {
      const prevTm = renderer.toneMapping
      const prevAutoClear = renderer.autoClear
      renderer.toneMapping = THREE.NoToneMapping
      renderer.autoClear = true
      renderer.setRenderTarget(null)
      renderer.clear(true, true, false)
      renderer.render(scene, camera)
      renderer.autoClear = prevAutoClear
      renderer.toneMapping = prevTm
      return
    }
    if (activeTier === 'low') {
      const prevAutoClear = renderer.autoClear
      renderer.autoClear = true
      renderer.setRenderTarget(null)
      renderer.clear(true, true, false)
      renderer.render(scene, camera)
      renderer.autoClear = prevAutoClear
      return
    }
    if (activeMode === 'ao') {
      const hidden: THREE.Object3D[] = []
      scene.traverse((obj) => {
        if (obj.visible && obj.userData?.isSky) { obj.visible = false; hidden.push(obj) }
      })
      csm.update()
      try { composer.render() } finally {
        for (const obj of hidden) obj.visible = true
      }
      return
    }
    csm.update()
    composer.render()
  }

  const getExtraVramBytes = (): number => {
    if (activeTier === 'low') return 0
    const pr = renderer.getPixelRatio()
    const pw = Math.max(1, Math.floor(viewportW * pr))
    const ph = Math.max(1, Math.floor(viewportH * pr))
    const fullPx = pw * ph
    const halfPx = Math.max(1, Math.floor(pw / 2)) * Math.max(1, Math.floor(ph / 2))
    const csmBytes = getActiveCascades(activeTier) * activeShadowMapSize * activeShadowMapSize * 4
    const composerBytes = fullPx * (8 * 2 + 4)
    const transparencyBytes = aoCfg.transparencyAware ? fullPx * (4 * 2 + 4) : 0
    const n8aoBytes = halfPx * (4 * 2 + 4 + 8) + fullPx * 8 + transparencyBytes
    return csmBytes + composerBytes + n8aoBytes + 32 * 32 * 32 * 4
  }

  const dispose = (): void => {
    aovManager.dispose()
    lutTex.dispose()
    calibrationRig.dispose()
    scene.remove(calibrationRig.group)
    scene.remove(lowSunLight)
    csm.remove()
    csm.dispose()

    n8aoPass.writeTargetInternal?.dispose()
    n8aoPass.readTargetInternal?.dispose()
    n8aoPass.outputTargetInternal?.dispose()
    n8aoPass.accumulationRenderTarget?.dispose()
    n8aoPass.depthDownsampleTarget?.dispose()
    n8aoPass.transparencyRenderTargetDWFalse?.dispose()
    n8aoPass.transparencyRenderTargetDWTrue?.dispose()
    n8aoPass.dispose?.()

    composer.dispose()
  }

  return {
    csm, composer, setupMaterial, updateSunDirection, setNightMix, setRenderMode,
    setToneMappingExposure, setCalibrationRig, applyQuality, resize, render,
    getRenderMode: () => activeMode, getExtraVramBytes, dispose,
  }
}
