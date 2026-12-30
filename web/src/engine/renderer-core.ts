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
  chainOnBeforeCompile,
  clamp01,
  createCalibrationRig,
  createRoughnessAovMaterialCache,
  createViceCoastLut3D,
  ValueModeEffect,
} from './shader-utils'

export type QualityTier = 'low' | 'medium' | 'high'
export type RenderMode = 'beauty' | 'clay' | 'value' | 'roughness' | 'normal'

export interface RenderPipelineOptions {
  renderer: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.PerspectiveCamera
  initialSunDir?: THREE.Vector3
  bloomThreshold?: number
  bloomIntensity?: number
}

export interface RenderPipelineHandle {
  csm: CSM
  composer: EffectComposer
  setupMaterial: (mat: THREE.Material) => void
  updateSunDirection: (
    dir: THREE.Vector3,
    color?: THREE.ColorRepresentation,
    intensity?: number,
  ) => void
  setNightMix: (mix01: number) => void
  setRenderMode: (mode: RenderMode) => void
  setCalibrationRig: (visible: boolean, x?: number, y?: number, z?: number) => void
  applyQuality: (tier: QualityTier) => void
  resize: (width: number, height: number) => void
  render: () => void
  getRenderMode: () => RenderMode
  getExtraVramBytes: () => number
  dispose: () => void
}

interface N8AOConfiguration {
  halfRes: boolean
  aoSamples: number
  denoiseSamples: number
  aoRadius: number
  intensity: number
  distanceFalloff: number
  gammaCorrection: boolean
  transparencyAware: boolean
}

interface N8AOPostPassHandle {
  enabled: boolean
  configuration: N8AOConfiguration
  setSize: (width: number, height: number) => void
  writeTargetInternal?: THREE.WebGLRenderTarget
  readTargetInternal?: THREE.WebGLRenderTarget
  outputTargetInternal?: THREE.WebGLRenderTarget
  accumulationRenderTarget?: THREE.WebGLRenderTarget
  depthDownsampleTarget?: { dispose: () => void } | null
  transparencyRenderTargetDWFalse?: THREE.WebGLRenderTarget | null
  transparencyRenderTargetDWTrue?: THREE.WebGLRenderTarget | null
  dispose?: () => void
}

type CompileCallback = THREE.Material['onBeforeCompile']

export function createRenderPipeline(options: RenderPipelineOptions): RenderPipelineHandle {
  const { renderer, scene, camera } = options
  const initialSunTowardSky = (options.initialSunDir?.clone() ?? new THREE.Vector3(0.65, 0.34, -0.68)).normalize()
  const csmCascades = 3

  // Fixed 3-cascade CSM so shader defines stay stable across quality switches.
  const csm = new CSM({
    maxFar: 110,
    cascades: csmCascades,
    mode: 'practical',
    parent: scene,
    shadowMapSize: 2048,
    shadowBias: -0.00025,
    lightDirection: initialSunTowardSky.clone().negate(),
    lightIntensity: 3.0,
    lightNear: 1,
    lightFar: 220,
    lightMargin: 80,
    camera,
  })
  for (const light of csm.lights) {
    light.shadow.normalBias = 0.03
  }

  // Fallback non-shadow directional light visible only on tier === 'low'.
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
  n8aoPass.configuration.halfRes = true
  n8aoPass.configuration.aoSamples = 16
  n8aoPass.configuration.denoiseSamples = 8
  n8aoPass.configuration.aoRadius = 1.6
  n8aoPass.configuration.intensity = 2.2
  n8aoPass.configuration.distanceFalloff = 1.0
  n8aoPass.configuration.gammaCorrection = false

  const lutTex = createViceCoastLut3D(32)
  const bloomEffect = new BloomEffect({
    mipmapBlur: true,
    luminanceThreshold: options.bloomThreshold ?? 1.55,
    intensity: options.bloomIntensity ?? 0.45,
    blendFunction: BlendFunction.ADD,
  })
  const vignetteEffect = new VignetteEffect({ offset: 0.34, darkness: 0.24 })
  const toneMappingEffect = new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC })
  const lutEffect = new LUT3DEffect(lutTex, {
    tetrahedralInterpolation: true,
    blendFunction: BlendFunction.NORMAL,
  })
  const valueEffect = new ValueModeEffect()
  const smaaEffect = new SMAAEffect({ preset: SMAAPreset.MEDIUM })

  // Keep SMAA in its own final pass because EffectPass sorts CONVOLUTION|DEPTH effects first.
  const gradePass = new EffectPass(
    camera,
    bloomEffect,
    vignetteEffect,
    toneMappingEffect,
    lutEffect,
    valueEffect,
  )
  const smaaPass = new EffectPass(camera, smaaEffect)

  composer.addPass(renderPass)
  composer.addPass(n8aoPass as unknown as RenderPass)
  composer.addPass(gradePass)
  composer.addPass(smaaPass)

  const clayMat = new THREE.MeshStandardMaterial({
    color: 0xb8b8b8,
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.35,
    vertexColors: false,
  })
  setupMaterial(clayMat)
  chainOnBeforeCompile(clayMat, 'clay-no-instance-color', (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      '/* clay override: ignore vertex/instance color */',
    )
  })
  const normalMat = new THREE.MeshNormalMaterial({ side: THREE.FrontSide })
  const roughnessCache = createRoughnessAovMaterialCache()
  const savedMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>()

  const calibrationRig = createCalibrationRig(setupMaterial)
  scene.add(calibrationRig.group)

  let activeTier: QualityTier = 'high'
  let activeMode: RenderMode = 'beauty'
  let baseLutOpacity = 1.0
  let currentNightMix = 0.0
  let viewportW = initW
  let viewportH = initH
  let activeShadowMapSize = 2048
  const tmpSunDir = new THREE.Vector3()

  const restoreBeautyMaterials = (): void => {
    for (const [mesh, original] of savedMaterials.entries()) {
      mesh.material = original
    }
    savedMaterials.clear()
  }

  const shouldOverrideForAov = (mesh: THREE.Mesh): boolean => {
    if (mesh.userData?.isSky || mesh.userData?.skipAov) return false
    const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material
    if (!mat || mat.transparent) return false
    return (
      mat instanceof THREE.MeshStandardMaterial ||
      mat instanceof THREE.MeshPhysicalMaterial ||
      mat instanceof THREE.MeshBasicMaterial ||
      mat instanceof THREE.MeshLambertMaterial ||
      mat instanceof THREE.MeshPhongMaterial
    )
  }

  const setRenderMode = (mode: RenderMode): void => {
    if (mode === activeMode) return
    if (activeMode !== 'beauty' && activeMode !== 'value') restoreBeautyMaterials()
    activeMode = mode

    if (mode === 'beauty') {
      bloomEffect.blendMode.opacity.value = 1.0
      valueEffect.blendMode.opacity.value = 0.0
      lutEffect.blendMode.opacity.value = baseLutOpacity
      return
    }
    if (mode === 'value') {
      bloomEffect.blendMode.opacity.value = 1.0
      valueEffect.blendMode.opacity.value = 1.0
      lutEffect.blendMode.opacity.value = 0.0
      return
    }

    bloomEffect.blendMode.opacity.value = 0.0
    valueEffect.blendMode.opacity.value = 0.0
    lutEffect.blendMode.opacity.value = 0.0

    scene.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !shouldOverrideForAov(obj)) return
      savedMaterials.set(obj, obj.material)
      if (mode === 'clay') {
        obj.material = clayMat
      } else if (mode === 'normal') {
        obj.material = normalMat
      } else if (mode === 'roughness') {
        obj.material = Array.isArray(obj.material)
          ? obj.material.map((m) => roughnessCache.get(m))
          : roughnessCache.get(obj.material)
      }
    })
  }

  const getActiveCascades = (tier: QualityTier): number =>
    tier === 'high' ? csmCascades : tier === 'medium' ? 2 : 0

  const syncActiveCascadeBreaks = (): void => {
    if (activeTier !== 'medium' || csm.breaks.length < 2) return
    const b0 = csm.breaks[0]
    csm.breaks[1] = 100.0
    if (csm.breaks.length > 2) csm.breaks[2] = 100.0
    csm.shaders.forEach((shader) => {
      const breaksUniform = (shader as { uniforms?: { CSM_cascades?: { value?: THREE.Vector2[] } } } | null)
        ?.uniforms?.CSM_cascades?.value
      if (!breaksUniform || breaksUniform.length < 2) return
      breaksUniform[0].set(0, b0)
      breaksUniform[1].set(b0, 100.0)
      if (breaksUniform.length > 2) breaksUniform[2].set(100.0, 100.0)
    })
  }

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
    baseLutOpacity = 1.0 - m * 0.42
    if (activeMode === 'beauty') lutEffect.blendMode.opacity.value = baseLutOpacity
    if (activeTier === 'high') {
      vignetteEffect.blendMode.opacity.value = 1.0
      vignetteEffect.darkness = 0.24 + m * 0.07
    } else {
      vignetteEffect.blendMode.opacity.value = 0.0
    }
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

    if (tier === 'high') {
      vignetteEffect.blendMode.opacity.value = 1.0
      vignetteEffect.darkness = 0.24 + currentNightMix * 0.07
    } else {
      vignetteEffect.blendMode.opacity.value = 0.0
    }

    n8aoPass.enabled = useComposer
    if (useComposer) {
      n8aoPass.configuration.aoSamples = tier === 'high' ? 16 : 8
      n8aoPass.configuration.denoiseSamples = tier === 'high' ? 8 : 4
      resize(viewportW, viewportH)
    }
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
    syncActiveCascadeBreaks()
  }

  const render = (): void => {
    if (activeTier === 'low') {
      renderer.setRenderTarget(null)
      renderer.render(scene, camera)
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
    const activeCascades = getActiveCascades(activeTier)
    const csmBytes = activeCascades * activeShadowMapSize * activeShadowMapSize * 4
    const composerBytes = fullPx * (8 * 2 + 4)
    const n8aoBytes = halfPx * (4 * 2 + 4 + 8) + fullPx * 8
    const lutBytes = 32 * 32 * 32 * 4
    return csmBytes + composerBytes + n8aoBytes + lutBytes
  }

  const dispose = (): void => {
    restoreBeautyMaterials()
    clayMat.dispose()
    normalMat.dispose()
    roughnessCache.dispose()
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
    csm,
    composer,
    setupMaterial,
    updateSunDirection,
    setNightMix,
    setRenderMode,
    setCalibrationRig,
    applyQuality,
    resize,
    render,
    getRenderMode: () => activeMode,
    getExtraVramBytes,
    dispose,
  }
}
