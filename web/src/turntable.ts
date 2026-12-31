import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js'
import { sampleCanvasStats, type CanvasStats } from './engine/canvas-stats'
import { computeSkinnedBounds } from './engine/character-rig'
import { createRenderPipeline, DEFAULT_BLOOM_THRESHOLD, type RenderMode } from './engine/renderer-core'

type TurntableView = 'front34' | 'side' | 'rear34' | 'closeup' | 'night' | 'top34' | 'clay' | 'roughness'

interface TurntableStats {
  asset: string
  env: string
  view: TurntableView
  mode: RenderMode
  width: number
  height: number
  depth: number
  minY: number
  meshCount: number
  triangles: number
  drawCalls: number
  hasEnvMap: boolean
  screenOccupancy: number
  subjectRect: [number, number, number, number]
}

interface TurntableDebugApi {
  ready: boolean
  setView: (viewName: TurntableView) => TurntableStats
  setMode: (mode: RenderMode) => TurntableStats
  getStats: () => TurntableStats
  sampleCanvasStats: () => CanvasStats
}

declare global {
  interface Window {
    __TURNTABLE__?: TurntableDebugApi
  }
}

function createScaleBar(x: number, z: number): THREE.Group {
  const group = new THREE.Group()
  group.name = 'scale_reference_bar_1_8m'
  group.userData = { skipAov: true }
  group.position.set(x, 0, z)
  group.visible = false

  const poleGeo = new THREE.BoxGeometry(0.055, 1.8, 0.055)
  const poleMat = new THREE.MeshStandardMaterial({ color: '#cfd6e2', roughness: 0.48, metalness: 0.35 })
  const pole = new THREE.Mesh(poleGeo, poleMat)
  pole.position.y = 0.9
  pole.userData = { skipAov: true }
  group.add(pole)

  const bandGeo = new THREE.BoxGeometry(0.11, 0.035, 0.11)
  const bandMat = new THREE.MeshStandardMaterial({ color: '#ff8a3d', roughness: 0.45, metalness: 0.1 })
  for (const h of [0.02, 0.9, 1.78]) {
    const band = new THREE.Mesh(bandGeo, bandMat)
    band.position.y = h
    band.userData = { skipAov: true }
    group.add(band)
  }

  // Alternating dark 0.3m segments along the vertical bar for fast visual human-scale read.
  const segGeo = new THREE.BoxGeometry(0.06, 0.3, 0.06)
  const segMat = new THREE.MeshStandardMaterial({ color: '#2b3240', roughness: 0.65, metalness: 0.1 })
  for (const yCenter of [0.45, 1.05, 1.65]) {
    const seg = new THREE.Mesh(segGeo, segMat)
    seg.position.y = yCenter
    seg.userData = { skipAov: true }
    group.add(seg)
  }
  return group
}

async function boot(): Promise<void> {
  const params = new URLSearchParams(window.location.search)
  const assetUrl = params.get('asset') || './assets/sports_car.glb'
  const envUrl = params.get('env') || './assets/env/qwantani_sunset_puresky_1k.hdr'
  const closeupPreset = (params.get('closeup') || 'front').toLowerCase()
  const tintMesh = params.get('tintMesh') || ''
  const tintColor = params.get('tint') || ''
  const frontYawDeg = Number(params.get('frontYaw') || '0')
  const frontYawRad = Number.isFinite(frontYawDeg) ? (frontYawDeg * Math.PI) / 180 : 0
  const poseClip = params.get('poseClip') || ''
  const rawPoseTime = Number(params.get('poseTime') || '0.5')
  const poseTime = Number.isFinite(rawPoseTime) && rawPoseTime >= 0 ? rawPoseTime : 0.5

  const labelEl = document.getElementById('label')
  if (labelEl) {
    labelEl.textContent = `HDRI TURNTABLE · ${assetUrl.split('/').pop() || assetUrl}`
  }

  const canvas = document.getElementById('turntable-canvas') as HTMLCanvasElement | null
  if (!canvas) throw new Error('Missing #turntable-canvas element')

  // antialias: false because SMAAEffect handles anti-aliasing in createRenderPipeline.
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  })
  renderer.info.autoReset = false
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.AgXToneMapping
  renderer.toneMappingExposure = 0.92
  renderer.setSize(window.innerWidth, window.innerHeight, false)

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#1d2432')

  const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.05, 500)
  const defaultSunDir = new THREE.Vector3(0.68, 0.36, -0.64).normalize()
  const nightSunDir = new THREE.Vector3(-0.55, 0.45, 0.70).normalize()
  const pipeline = createRenderPipeline({
    renderer,
    scene,
    camera,
    initialSunDir: defaultSunDir,
    bloomThreshold: DEFAULT_BLOOM_THRESHOLD,
    bloomIntensity: 0.36,
  })

  // Load real golden-hour HDRI and prefilter via PMREMGenerator for authentic reflections.
  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileEquirectangularShader()
  const rgbeLoader = new RGBELoader()
  const hdrTex = await rgbeLoader.loadAsync(envUrl)
  hdrTex.mapping = THREE.EquirectangularReflectionMapping
  const envRT = pmrem.fromEquirectangular(hdrTex)
  scene.environment = envRT.texture
  scene.environmentIntensity = 0.65
  scene.background = hdrTex
  scene.backgroundBlurriness = 0.06
  scene.backgroundIntensity = 0.68
  pmrem.dispose()

  const defaultBg = hdrTex
  const nightBg = new THREE.Color('#0f1a33')
  const defaultSunColor = new THREE.Color('#ffd6a5')
  const nightSunColor = new THREE.Color('#8fb4ff')

  const hemi = new THREE.HemisphereLight('#88beff', '#5f4d50', 0.45)
  scene.add(hemi)
  const rimFill = new THREE.DirectionalLight('#7ea6d8', 0.35)
  rimFill.position.set(-10, 6, -8)
  scene.add(rimFill)
  pipeline.updateSunDirection(defaultSunDir, defaultSunColor, 1.95)

  interface NightEmissiveSpec { color?: string; intensity: number; base?: string }
  let nightEmissives: Record<string, NightEmissiveSpec> = {}
  const nightEmissivesParam = params.get('nightEmissives')
  if (nightEmissivesParam) {
    try {
      const parsed: unknown = JSON.parse(nightEmissivesParam)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        nightEmissives = parsed as Record<string, NightEmissiveSpec>
      }
    } catch (err) {
      console.warn('Invalid nightEmissives query param:', err)
    }
  }
  interface EmissiveSlot {
    mat: THREE.MeshStandardMaterial | THREE.MeshPhysicalMaterial | THREE.MeshBasicMaterial
    nightColor: THREE.Color; nightIntensity: number; nightBase?: THREE.Color
    dayEmissive?: THREE.Color; dayIntensity: number; dayBase: THREE.Color; dayToneMapped: boolean
  }
  const emissiveSlots: EmissiveSlot[] = []

  // Load target GLB asset.
  const gltf = await new GLTFLoader().loadAsync(assetUrl)
  const root = gltf.scene
  let meshCount = 0
  let triangles = 0
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return
    meshCount++
    obj.castShadow = true
    obj.receiveShadow = true
    const geom = obj.geometry
    triangles += geom.index ? geom.index.count / 3 : (geom.attributes.position?.count ?? 0) / 3
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    const updatedMats = mats.map((orig) => {
      const isStd = orig instanceof THREE.MeshStandardMaterial || orig instanceof THREE.MeshPhysicalMaterial
      const isBasic = orig instanceof THREE.MeshBasicMaterial
      if (!isStd && !isBasic) return orig
      let mat = orig
      const hasBakeVcol = Boolean(geom.attributes.color)
      const emSpec = Object.prototype.hasOwnProperty.call(nightEmissives, obj.name) ? nightEmissives[obj.name] : undefined
      const autoEmissive = !emSpec && isStd && (
        orig.emissive.r + orig.emissive.g + orig.emissive.b > 0.05 || orig.emissiveMap !== null
      )
      if (isStd && tintMesh && tintColor && obj.name === tintMesh) {
        mat = orig.clone(); mat.color.set(tintColor)
      } else if (emSpec || autoEmissive || (hasBakeVcol && mat.vertexColors)) {
        mat = orig.clone()
      }
      if (emSpec) {
        const stdMat = mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial ? mat : null
        const nightColor = emSpec.color
          ? new THREE.Color(emSpec.color)
          : stdMat && stdMat.emissive.r + stdMat.emissive.g + stdMat.emissive.b > 0.05
            ? stdMat.emissive.clone() : mat.color.clone()
        emissiveSlots.push({
          mat, nightColor, nightIntensity: emSpec.intensity,
          nightBase: emSpec.base ? new THREE.Color(emSpec.base) : undefined,
          dayEmissive: stdMat ? stdMat.emissive.clone() : undefined,
          dayIntensity: stdMat ? stdMat.emissiveIntensity : 0,
          dayBase: mat.color.clone(), dayToneMapped: mat.toneMapped,
        })
      } else if (autoEmissive && (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial)) {
        emissiveSlots.push({
          mat, nightColor: mat.emissive.clone(),
          nightIntensity: Math.max(mat.emissiveIntensity, 3.6),
          dayEmissive: mat.emissive.clone(), dayIntensity: mat.emissiveIntensity,
          dayBase: mat.color.clone(), dayToneMapped: mat.toneMapped,
        })
      }
      if (hasBakeVcol) {
        // COLOR_0 stores packed (R=AO, G=curvature, B=height) masks, not RGB albedo.
        mat.vertexColors = false
        mat.userData.hasBakeVcol = true
      }
      pipeline.setupMaterial(mat)
      return mat
    })
    obj.material = Array.isArray(obj.material) ? updatedMats : updatedMats[0]
  })

  scene.add(root)
  if (Math.abs(frontYawRad) > 0.0001) {
    root.rotation.y = frontYawRad
  }

  let posedMixer: THREE.AnimationMixer | null = null
  if (poseClip && gltf.animations && gltf.animations.length > 0) {
    const clip = gltf.animations.find((a) => a.name === poseClip) ?? gltf.animations[0]
    if (clip) {
      posedMixer = new THREE.AnimationMixer(root)
      const action = posedMixer.clipAction(clip)
      action.play()
      posedMixer.setTime(Math.min(Math.max(0, poseTime), Math.max(0, clip.duration - 0.01)))
    }
  }
  root.updateMatrixWorld(true)

  const box = posedMixer ? computeSkinnedBounds(root) : new THREE.Box3().setFromObject(root)
  const size = new THREE.Vector3()
  const center = new THREE.Vector3()
  box.getSize(size)
  box.getCenter(center)

  const sphere = new THREE.Sphere()
  box.getBoundingSphere(sphere)
  const radius = Math.max(sphere.radius, 0.08)
  camera.near = Math.min(camera.near, Math.max(0.01, radius * 0.25))
  camera.updateProjectionMatrix()

  // Auto-lift grip-centered floating props (weapons) so full silhouette clears the studio floor.
  if (box.min.y < -0.025 && sphere.radius < 0.75) {
    const liftY = -box.min.y + 0.025
    root.position.y += liftY
    root.updateMatrixWorld(true)
    box.translate(new THREE.Vector3(0, liftY, 0))
    box.getCenter(center)
  }

  // Matte studio floor disc at y = 0.0 + subtle metric reference grid.
  const floorRadius = Math.max(radius * 5, 1.5)
  const floorGeo = new THREE.CircleGeometry(floorRadius, 64)
  floorGeo.rotateX(-Math.PI / 2)
  const floorMat = new THREE.MeshStandardMaterial({
    color: '#2a2f3a',
    roughness: 0.90,
    metalness: 0.04,
    envMapIntensity: 0.25,
  })
  pipeline.setupMaterial(floorMat)
  const floor = new THREE.Mesh(floorGeo, floorMat)
  floor.name = 'turntable_floor'
  floor.position.y = Math.min(0.0, box.min.y - 0.01)
  floor.receiveShadow = true
  scene.add(floor)

  const gridSize = Math.max(2, Math.ceil(radius * 6))
  const grid = new THREE.GridHelper(gridSize, Math.max(6, gridSize), '#5b667c', '#3b4354')
  grid.position.y = floor.position.y + 0.002
  grid.userData = { skipAov: true }
  scene.add(grid)

  // 1.8m vertical scale reference bar visible on the 'side' tile only.
  const scaleBar = createScaleBar(center.x, box.max.z + Math.max(0.45, size.z * 0.16))
  scene.add(scaleBar)

  pipeline.applyQuality('high')
  pipeline.resize(window.innerWidth, window.innerHeight)

  const corners: THREE.Vector3[] = []
  for (const sx of [box.min.x, box.max.x]) {
    for (const sy of [box.min.y, box.max.y]) {
      for (const sz of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(sx, sy, sz))
    }
  }
  const tmpProj = new THREE.Vector3()
  let activeView: TurntableView = 'front34'

  const computeSubjectScreen = (): { rect: [number, number, number, number]; occupancy: number } => {
    camera.updateMatrixWorld()
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0
    for (const c of corners) {
      tmpProj.copy(c).project(camera)
      if (tmpProj.z < -1 || tmpProj.z > 1) continue
      const u = Math.max(0, Math.min(1, (tmpProj.x + 1) * 0.5))
      const v = Math.max(0, Math.min(1, (1 - tmpProj.y) * 0.5))
      if (u < x0) x0 = u
      if (u > x1) x1 = u
      if (v < y0) y0 = v
      if (v > y1) y1 = v
    }
    if (x1 <= x0 || y1 <= y0) return { rect: [0, 0, 0, 0], occupancy: 0 }
    return {
      rect: [Number(x0.toFixed(4)), Number(y0.toFixed(4)), Number(x1.toFixed(4)), Number(y1.toFixed(4))],
      occupancy: Number(((x1 - x0) * (y1 - y0)).toFixed(4)),
    }
  }

  const getStats = (): TurntableStats => {
    const subj = computeSubjectScreen()
    return {
      asset: assetUrl,
      env: envUrl,
      view: activeView,
      mode: pipeline.getRenderMode(),
      width: Number(size.x.toFixed(3)),
      height: Number(size.y.toFixed(3)),
      depth: Number(size.z.toFixed(3)),
      minY: Number(box.min.y.toFixed(4)),
      meshCount,
      triangles: Math.round(triangles),
      drawCalls: renderer.info.render.calls,
      hasEnvMap: Boolean(scene.environment),
      screenOccupancy: subj.occupancy,
      subjectRect: subj.rect,
    }
  }

  const renderNow = (): TurntableStats => {
    renderer.info.reset()
    pipeline.render()
    return getStats()
  }

  const applyLighting = (isNight: boolean): void => {
    if (isNight) {
      scene.background = nightBg
      scene.environmentIntensity = 0.36
      hemi.intensity = 0.42
      hemi.color.set('#4a6ea8')
      hemi.groundColor.set('#202838')
      rimFill.color.set('#2c4470')
      rimFill.intensity = 0.52
      renderer.toneMappingExposure = 1.04
      pipeline.updateSunDirection(nightSunDir, nightSunColor, 0.72)
      pipeline.setNightMix(1.0)
    } else {
      scene.background = defaultBg
      scene.environmentIntensity = 0.95
      hemi.intensity = 0.85
      hemi.color.set('#88beff')
      hemi.groundColor.set('#5f4d50')
      rimFill.color.set('#7ea6d8')
      rimFill.intensity = 0.82
      renderer.toneMappingExposure = 0.98
      pipeline.updateSunDirection(defaultSunDir, defaultSunColor, 2.35)
      pipeline.setNightMix(0.0)
    }
    for (const slot of emissiveSlots) {
      const m = slot.mat
      const nextTm = isNight ? false : slot.dayToneMapped
      if (m.toneMapped !== nextTm) { m.toneMapped = nextTm; m.needsUpdate = true }
      if (m instanceof THREE.MeshBasicMaterial) {
        if (isNight) m.color.copy(slot.nightColor).multiplyScalar(slot.nightIntensity)
        else m.color.copy(slot.dayBase)
      } else {
        m.emissive.copy(isNight ? slot.nightColor : slot.dayEmissive!)
        m.emissiveIntensity = isNight ? slot.nightIntensity : slot.dayIntensity
        if (slot.nightBase) m.color.copy(isNight ? slot.nightBase : slot.dayBase)
      }
    }
  }

  const positionCamera = (viewName: TurntableView): void => {
    const fovRad = THREE.MathUtils.degToRad(camera.fov)
    const baseDist = (radius / Math.sin(fovRad / 2)) * 1.18
    const dist = viewName === 'closeup' ? baseDist * 0.58 : viewName === 'side' ? baseDist * 1.10 : baseDist
    const target =
      viewName === 'closeup'
        ? closeupPreset === 'head'
          ? new THREE.Vector3(center.x, box.min.y + size.y * 0.78, center.z)
          : new THREE.Vector3(center.x, center.y, center.z)
        : new THREE.Vector3(center.x, sphere.radius < 0.4 ? center.y : Math.max(center.y, size.y * 0.45), center.z)

    // Game forward is -Z, so front34 looks from (-Z, +X) toward the asset nose.
    const dir = new THREE.Vector3()
    switch (viewName) {
      case 'front34':
      case 'clay':
      case 'roughness':
        dir.set(0.68, 0.24, -0.78)
        break
      case 'side':
        dir.set(1.0, 0.14, 0.02)
        break
      case 'rear34':
        dir.set(-0.68, 0.28, 0.78)
        break
      case 'closeup':
        if (closeupPreset === 'rear') dir.set(-0.62, 0.22, 0.78)
        else if (closeupPreset === 'head') dir.set(0.50, 0.16, -0.85)
        else if (closeupPreset === 'top') dir.set(0.45, 0.75, -0.55)
        else if (closeupPreset === 'center') dir.set(0.55, 0.22, -0.82)
        else dir.set(0.62, 0.22, -0.78)
        break
      case 'night':
        // Show front 3/4 for head/character closeups (shades + watch); rear 3/4 for vehicles (taillights).
        if (closeupPreset === 'head' || closeupPreset === 'front') dir.set(0.62, 0.20, -0.80)
        else dir.set(-0.66, 0.24, 0.78)
        break
      case 'top34':
        dir.set(0.62, 0.78, -0.62)
        break
    }
    dir.normalize()
    camera.position.copy(target).addScaledVector(dir, dist)
    camera.lookAt(target)
  }

  const setView = (viewName: TurntableView): TurntableStats => {
    activeView = viewName
    scaleBar.visible = viewName === 'side' && sphere.radius >= 0.4
    applyLighting(viewName === 'night')
    positionCamera(viewName)
    if (viewName === 'clay') pipeline.setRenderMode('clay')
    else if (viewName === 'roughness') pipeline.setRenderMode('roughness')
    else pipeline.setRenderMode('beauty')
    return renderNow()
  }

  const setMode = (mode: RenderMode): TurntableStats => {
    pipeline.setRenderMode(mode)
    return renderNow()
  }

  window.addEventListener('beforeunload', () => {
    posedMixer?.stopAllAction()
    if (posedMixer) posedMixer.uncacheRoot(root)
    pipeline.dispose()
    hdrTex.dispose()
    envRT.dispose()
    floorGeo.dispose()
    floorMat.dispose()
  })

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(window.innerWidth, window.innerHeight, false)
    pipeline.resize(window.innerWidth, window.innerHeight)
    setView(activeView)
  })

  setView('front34')

  window.__TURNTABLE__ = {
    ready: true,
    setView,
    setMode,
    getStats,
    sampleCanvasStats: () => sampleCanvasStats(renderer),
  }
}

boot().catch((err) => {
  console.error(err)
  const labelEl = document.getElementById('label')
  if (labelEl) {
    labelEl.textContent = `TURNTABLE ERROR: ${String(err)}`
  }
})
