import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js'
import { sampleCanvasStats, type CanvasStats } from './engine/canvas-stats'

type TurntableView = 'front34' | 'side' | 'rear34' | 'closeup' | 'night' | 'top34'

interface TurntableStats {
  asset: string
  env: string
  width: number
  height: number
  depth: number
  minY: number
  meshCount: number
  triangles: number
  drawCalls: number
  hasEnvMap: boolean
}

interface TurntableDebugApi {
  ready: boolean
  setView: (viewName: TurntableView) => TurntableStats
  getStats: () => TurntableStats
  sampleCanvasStats: () => CanvasStats
}

declare global {
  interface Window {
    __TURNTABLE__?: TurntableDebugApi
  }
}

async function boot(): Promise<void> {
  const params = new URLSearchParams(window.location.search)
  const assetUrl = params.get('asset') || './assets/sports_car.glb'
  const envUrl = params.get('env') || './assets/env/qwantani_sunset_puresky_1k.hdr'
  const closeupPreset = (params.get('closeup') || 'front').toLowerCase()
  const tintMesh = params.get('tintMesh') || ''
  const tintColor = params.get('tint') || ''

  const labelEl = document.getElementById('label')
  if (labelEl) {
    labelEl.textContent = `HDRI TURNTABLE · ${assetUrl.split('/').pop() || assetUrl}`
  }

  const canvas = document.getElementById('turntable-canvas') as HTMLCanvasElement | null
  if (!canvas) throw new Error('Missing #turntable-canvas element')

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setSize(window.innerWidth, window.innerHeight, false)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#1d2432')

  const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.05, 500)

  // Load real golden-hour HDRI and prefilter via PMREMGenerator for authentic reflections.
  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileEquirectangularShader()
  const rgbeLoader = new RGBELoader()
  const hdrTex = await rgbeLoader.loadAsync(envUrl)
  hdrTex.mapping = THREE.EquirectangularReflectionMapping
  const envRT = pmrem.fromEquirectangular(hdrTex)
  scene.environment = envRT.texture
  scene.environmentIntensity = 1.0
  scene.background = hdrTex
  scene.backgroundBlurriness = 0.06
  scene.backgroundIntensity = 0.9
  pmrem.dispose()

  const defaultBg = hdrTex
  const defaultEnvIntensity = 1.0
  const defaultKeyColor = new THREE.Color('#ffd6a5')
  const defaultKeyIntensity = 2.4
  const defaultRimColor = new THREE.Color('#7ea6d8')
  const defaultRimIntensity = 0.85
  const nightBg = new THREE.Color('#0f1a33')

  window.addEventListener('beforeunload', () => {
    hdrTex.dispose()
    envRT.dispose()
  })

  // Warm golden-hour key light + cool cobalt rim fill matching Vice Coast Golden Hour.
  const keyLight = new THREE.DirectionalLight(defaultKeyColor, defaultKeyIntensity)
  keyLight.position.set(10, 14, 10)
  keyLight.castShadow = true
  keyLight.shadow.mapSize.set(2048, 2048)
  keyLight.shadow.bias = -0.0003
  keyLight.shadow.normalBias = 0.02
  scene.add(keyLight)

  const rimFill = new THREE.DirectionalLight(defaultRimColor, defaultRimIntensity)
  rimFill.position.set(-10, 6, -8)
  scene.add(rimFill)

  // Load target GLB asset.
  const gltfLoader = new GLTFLoader()
  const gltf = await gltfLoader.loadAsync(assetUrl)
  const root = gltf.scene
  let meshCount = 0
  let triangles = 0

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      meshCount++
      obj.castShadow = true
      obj.receiveShadow = true
      const geom = obj.geometry
      if (geom.index) {
        triangles += geom.index.count / 3
      } else if (geom.attributes.position) {
        triangles += geom.attributes.position.count / 3
      }
      // Apply optional manifest-driven preview tint (or legacy fallback for manual sports_car preview).
      if (obj.material instanceof THREE.MeshStandardMaterial) {
        if (tintMesh && tintColor && obj.name === tintMesh) {
          const cloned = obj.material.clone()
          cloned.color.set(tintColor)
          obj.material = cloned
        } else if (!tintMesh && assetUrl.includes('sports_car') && obj.name === 'car_body') {
          const cloned = obj.material.clone()
          cloned.color.set('#e02f36')
          cloned.roughness = 0.2
          cloned.metalness = 0.35
          obj.material = cloned
        }
      }
    }
  })

  scene.add(root)
  root.updateMatrixWorld(true)

  const box = new THREE.Box3().setFromObject(root)
  const size = new THREE.Vector3()
  const center = new THREE.Vector3()
  box.getSize(size)
  box.getCenter(center)

  const sphere = new THREE.Sphere()
  box.getBoundingSphere(sphere)
  const radius = Math.max(sphere.radius, 0.5)

  // Fit directional shadow frustum tightly around asset radius for crisp contact shadows.
  const shadowSpan = Math.max(radius * 2.2, 4)
  keyLight.shadow.camera.left = -shadowSpan
  keyLight.shadow.camera.right = shadowSpan
  keyLight.shadow.camera.top = shadowSpan
  keyLight.shadow.camera.bottom = -shadowSpan
  keyLight.shadow.camera.near = 0.5
  keyLight.shadow.camera.far = shadowSpan * 10
  keyLight.shadow.camera.updateProjectionMatrix()
  keyLight.target.position.copy(center)
  scene.add(keyLight.target)

  // Matte studio floor disc at y = 0.0 + subtle metric reference grid.
  const floorRadius = Math.max(radius * 5, 10)
  const floorGeo = new THREE.CircleGeometry(floorRadius, 64)
  floorGeo.rotateX(-Math.PI / 2)
  const floorMat = new THREE.MeshStandardMaterial({
    color: '#2a2f3a',
    roughness: 0.9,
    metalness: 0.04,
  })
  const floor = new THREE.Mesh(floorGeo, floorMat)
  floor.receiveShadow = true
  scene.add(floor)

  const gridSize = Math.ceil(radius * 6)
  const grid = new THREE.GridHelper(gridSize, Math.max(6, gridSize), '#5b667c', '#3b4354')
  grid.position.y = 0.002
  scene.add(grid)

  const setView = (viewName: TurntableView): TurntableStats => {
    if (viewName === 'night') {
      scene.background = nightBg
      scene.environmentIntensity = 0.32
      keyLight.color.set('#8fb4ff')
      keyLight.intensity = 0.55
      rimFill.color.set('#2c4470')
      rimFill.intensity = 0.45
    } else {
      scene.background = defaultBg
      scene.environmentIntensity = defaultEnvIntensity
      keyLight.color.copy(defaultKeyColor)
      keyLight.intensity = defaultKeyIntensity
      rimFill.color.copy(defaultRimColor)
      rimFill.intensity = defaultRimIntensity
    }

    const fovRad = THREE.MathUtils.degToRad(camera.fov)
    const baseDist = (radius / Math.sin(fovRad / 2)) * 1.18
    const dist = viewName === 'closeup' ? baseDist * 0.58 : baseDist
    const target =
      viewName === 'closeup'
        ? closeupPreset === 'head'
          ? new THREE.Vector3(center.x, box.min.y + size.y * 0.78, center.z)
          : new THREE.Vector3(center.x, center.y, center.z)
        : new THREE.Vector3(center.x, Math.max(center.y, size.y * 0.45), center.z)

    // Note: game forward is -Z, so front34 looks from (-Z, +X) back toward the asset nose.
    const dir = new THREE.Vector3()
    switch (viewName) {
      case 'front34':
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
        else if (closeupPreset === 'center') dir.set(0.0, 0.10, -1.0)
        else dir.set(0.62, 0.22, -0.78)
        break
      case 'night':
        dir.set(-0.66, 0.24, 0.78)
        break
      case 'top34':
        dir.set(0.62, 0.78, -0.62)
        break
    }
    dir.normalize()
    camera.position.copy(target).addScaledVector(dir, dist)
    camera.lookAt(target)
    renderer.render(scene, camera)
    return getStats()
  }

  const getStats = (): TurntableStats => ({
    asset: assetUrl,
    env: envUrl,
    width: Number(size.x.toFixed(3)),
    height: Number(size.y.toFixed(3)),
    depth: Number(size.z.toFixed(3)),
    minY: Number(box.min.y.toFixed(4)),
    meshCount,
    triangles: Math.round(triangles),
    drawCalls: renderer.info.render.calls,
    hasEnvMap: Boolean(scene.environment),
  })

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(window.innerWidth, window.innerHeight, false)
    setView('front34')
  })

  setView('front34')

  window.__TURNTABLE__ = {
    ready: true,
    setView,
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
