import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FLAG_BRAKING } from '../../engine/abi'
import { createContactShadowPool } from '../../engine/decals'
import { collectMaterialTextures, composeInstanceMatrix, createMeshPool, disposeGltfScene, extractGltfPools, flushMeshPools } from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import { smoothstep } from '../../engine/shader-utils'
import type { AtmosphereState, InstanceHandler, RenderSlice, SliceContext } from '../../engine/slice'
import { MESH_CAR } from '../world-abi'

const CAP_CAR = 32

function createCarShadowProxyGeometry(): THREE.BufferGeometry {
  // Watertight low-poly Italian spider hull (36 tris) inset inside sports_car.glb [-Z forward].
  const profile: ReadonlyArray<readonly [number, number]> = [
    [-2.14, 0.22], [-2.18, 0.48], [-1.55, 0.72], [-0.98, 1.06], [-0.42, 1.14],
    [0.28, 1.02], [1.22, 0.90], [2.08, 0.84], [2.14, 0.38], [1.75, 0.22],
  ]
  const n = profile.length
  const hw = 0.89
  const positions: number[] = []
  const indices: number[] = []
  for (let i = 0; i < n; i++) positions.push(-hw, profile[i][1], profile[i][0])
  for (let i = 0; i < n; i++) positions.push(hw, profile[i][1], profile[i][0])
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    indices.push(i, j, n + j, i, n + j, n + i)
  }
  for (let i = 1; i < n - 1; i++) {
    indices.push(0, i + 1, i)
    indices.push(n, n + i, n + i + 1)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

function createContactShadowTextureFromAo(aoTex: THREE.Texture): THREE.CanvasTexture {
  const img = aoTex.image as HTMLImageElement | ImageBitmap | HTMLCanvasElement
  const w = 128
  const h = 256
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!
  g.drawImage(img, 0, 0, w, h)
  const id = g.getImageData(0, 0, w, h)
  const d = id.data
  for (let y = 0; y < h; y++) {
    const ny = Math.abs((y / (h - 1)) * 2 - 1)
    const edgeY = 1.0 - smoothstep(0.76, 0.98, ny)
    for (let x = 0; x < w; x++) {
      const nx = Math.abs((x / (w - 1)) * 2 - 1)
      const edgeX = 1.0 - smoothstep(0.76, 0.98, nx)
      const i = (y * w + x) * 4
      const lum = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255
      const rawShadow = Math.max(0, Math.min(1, (0.94 - lum) / 0.80))
      const shaped = Math.pow(rawShadow, 1.55)
      d[i] = 5
      d[i + 1] = 7
      d[i + 2] = 11
      d[i + 3] = Math.round(shaped * edgeX * edgeY * 226)
    }
  }
  g.putImageData(id, 0, 0)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

const HEADLIGHT_CONE_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

const HEADLIGHT_CONE_FRAG = /* glsl */ `
uniform float uOpacity;
varying vec2 vUv;
void main() {
  float fwd = smoothstep(0.0, 0.08, vUv.y) * pow(max(0.0001, 1.0 - vUv.y), 1.45) * (1.0 - smoothstep(0.62, 0.98, vUv.y));
  float sideFade = smoothstep(0.0, 0.18, vUv.x) * (1.0 - smoothstep(0.82, 1.0, vUv.x));
  float cL = mix(0.37, 0.22, vUv.y);
  float cR = mix(0.63, 0.78, vUv.y);
  float w = 0.12 + vUv.y * 0.28;
  float dL = (vUv.x - cL) / w;
  float dR = (vUv.x - cR) / w;
  float dC = (vUv.x - 0.50) / (0.20 + vUv.y * 0.28);
  float bL = exp(-dL * dL);
  float bR = exp(-dR * dR);
  float centerFill = exp(-dC * dC) * 0.22;
  float beam = 1.0 - exp(-(bL * 0.85 + bR * 0.85 + centerFill));
  float centerWarm = smoothstep(0.0, 0.50, beam);
  vec3 col = mix(vec3(1.0, 0.85, 0.62), vec3(1.0, 0.95, 0.84), centerWarm);
  float alpha = beam * fwd * sideFade * uOpacity * 0.36;
  gl_FragColor = vec4(col * alpha, alpha);
}
`

export async function createVehicleSlice(
  ctx: SliceContext,
  texLoader: THREE.TextureLoader,
  gltfLoader: GLTFLoader,
  sharedDiscGeo: THREE.BufferGeometry,
): Promise<RenderSlice> {
  const { scene, setupMaterial } = ctx
  const [ferrariAoTex, carGltf, carLod1Gltf] = await Promise.all([
    texLoader.loadAsync('./assets/textures/ferrari_ao.png'),
    gltfLoader.loadAsync('./assets/sports_car.glb'),
    gltfLoader.loadAsync('./assets/sports_car_lod1.glb'),
  ])

  const carBodyMat = new THREE.MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0.30,
    metalness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.17,
    envMapIntensity: 0.94,
  })
  const carGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#182330',
    roughness: 0.06,
    metalness: 0.25,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    envMapIntensity: 1.45,
    opacity: 0.88,
    transparent: true,
    side: THREE.DoubleSide,
  })
  const carTiresMat = new THREE.MeshStandardMaterial({
    color: '#2a2e36',
    roughness: 0.88,
    metalness: 0.0,
    envMapIntensity: 0.16,
  })
  const carRimsMat = new THREE.MeshStandardMaterial({
    color: '#a2aab8',
    roughness: 0.34,
    metalness: 0.84,
    envMapIntensity: 0.68,
  })
  const carTrimMat = new THREE.MeshStandardMaterial({
    color: '#20242c',
    roughness: 0.62,
    metalness: 0.25,
    envMapIntensity: 0.35,
  })
  const carHeadlightMat = new THREE.MeshStandardMaterial({
    color: '#d8dee8',
    emissive: new THREE.Color('#ffda9e'),
    emissiveIntensity: 0.0,
    roughness: 0.12,
    metalness: 0.28,
    envMapIntensity: 0.9,
    side: THREE.DoubleSide,
    toneMapped: false,
  })
  const carTaillightMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    side: THREE.DoubleSide,
    toneMapped: true,
  })

  setupMaterial(carBodyMat)
  setupMaterial(carGlassMat)
  setupMaterial(carTiresMat)
  setupMaterial(carRimsMat)
  setupMaterial(carTrimMat)
  setupMaterial(carHeadlightMat)

  const poolSpecs = {
    car_body: { material: carBodyMat, castShadow: true, receiveShadow: true },
    car_glass: { material: carGlassMat, castShadow: true, receiveShadow: true },
    car_tires: { material: carTiresMat, castShadow: true, receiveShadow: true },
    car_rims: { material: carRimsMat, receiveShadow: true },
    car_trim: { material: carTrimMat, receiveShadow: true },
    car_headlights: { material: carHeadlightMat },
    car_taillights: { material: carTaillightMat },
  }
  const gltfPools = extractGltfPools(carGltf.scene, poolSpecs, CAP_CAR, scene)
  const lod1Pools = extractGltfPools(carLod1Gltf.scene, poolSpecs, CAP_CAR, scene)
  let carPlatePool: THREE.InstancedMesh | null = null
  let lod1PlatePool: THREE.InstancedMesh | null = null
  const carPlateTextures: THREE.Texture[] = []
  carGltf.scene.traverse((obj) => {
    if (carPlatePool || !(obj instanceof THREE.Mesh) || obj.name !== 'car_plate') return
    const srcMat = Array.isArray(obj.material) ? obj.material[0] : obj.material
    const plateMat = srcMat.clone()
    if (plateMat instanceof THREE.MeshStandardMaterial) {
      setupMaterial(plateMat)
      plateMat.envMapIntensity = 0.55
      collectMaterialTextures(plateMat, ctx.maxAniso, carPlateTextures)
    }
    const geo = obj.geometry.clone(); geo.applyMatrix4(obj.matrixWorld)
    carPlatePool = createMeshPool(geo, plateMat, CAP_CAR, { scene, castShadow: false, receiveShadow: true })
    carPlatePool.name = 'car_plate'
  })
  carLod1Gltf.scene.traverse((obj) => {
    if (lod1PlatePool || !carPlatePool || !(obj instanceof THREE.Mesh) || obj.name !== 'car_plate') return
    const geo = obj.geometry.clone(); geo.applyMatrix4(obj.matrixWorld)
    lod1PlatePool = createMeshPool(geo, Array.isArray(carPlatePool.material) ? carPlatePool.material[0] : carPlatePool.material, CAP_CAR, { scene, castShadow: false, receiveShadow: true })
    lod1PlatePool.name = 'car_plate_lod1'
  })
  const disposeUnusedTextures = (root: THREE.Object3D) => {
    const texSet = new Set<THREE.Texture>()
    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
      for (const raw of mats) {
        const m = raw as THREE.MeshStandardMaterial
        for (const t of [m.map, m.normalMap, m.roughnessMap, m.metalnessMap, m.aoMap, m.emissiveMap, m.alphaMap]) {
          if (t && !carPlateTextures.includes(t)) texSet.add(t)
        }
      }
    })
    for (const t of texSet) t.dispose()
  }
  disposeUnusedTextures(carGltf.scene); disposeUnusedTextures(carLod1Gltf.scene)
  disposeGltfScene(carGltf.scene)
  disposeGltfScene(carLod1Gltf.scene)

  const carBodyPool = gltfPools.get('car_body')!
  const carGlassPool = gltfPools.get('car_glass')!
  const carTiresPool = gltfPools.get('car_tires')!
  const lod1Body = lod1Pools.get('car_body')!, lod1Glass = lod1Pools.get('car_glass')!
  const lod1Tires = lod1Pools.get('car_tires')!, lod1Rims = lod1Pools.get('car_rims')!
  const lod1Trim = lod1Pools.get('car_trim')!, lod1Hl = lod1Pools.get('car_headlights')!
  const lod1Tl = lod1Pools.get('car_taillights')!
  const carRimsPool = gltfPools.get('car_rims')!
  const carTrimPool = gltfPools.get('car_trim')!
  const carHeadlightPool = gltfPools.get('car_headlights')!
  const carTaillightPool = gltfPools.get('car_taillights')!

  const carContactAoTex = createContactShadowTextureFromAo(ferrariAoTex)
  const carBlobMat = new THREE.MeshBasicMaterial({
    map: carContactAoTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.92,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  })
  const carBlobPool = createMeshPool(sharedDiscGeo, carBlobMat, CAP_CAR, { scene })
  const contactShadowPool = createContactShadowPool(CAP_CAR, scene)

  const hlOpacityUniform = { value: 0.0 }
  const hlConeGeo = new THREE.PlaneGeometry(4.8, 14.0)
  hlConeGeo.rotateX(-Math.PI / 2)
  const hlConeMat = new THREE.ShaderMaterial({
    uniforms: { uOpacity: hlOpacityUniform },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: true,
    vertexShader: HEADLIGHT_CONE_VERT,
    fragmentShader: HEADLIGHT_CONE_FRAG,
  })
  const carHeadlightConePool = createMeshPool(hlConeGeo, hlConeMat, CAP_CAR, { scene })

  const carShadowProxyGeo = createCarShadowProxyGeometry()
  const carShadowProxyMat = new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const carShadowProxyPool = createMeshPool(carShadowProxyGeo, carShadowProxyMat, CAP_CAR, {
    castShadow: true,
    receiveShadow: false,
    scene,
  })
  carShadowProxyPool.userData = { skipAov: true }

  const carPools = [
    carBodyPool, carGlassPool, carTiresPool, carRimsPool, carTrimPool,
    carHeadlightPool, carTaillightPool,
  ]
  const carLod1Pools = [lod1Body, lod1Glass, lod1Tires, lod1Rims, lod1Trim, lod1Hl, lod1Tl]
  if (carPlatePool) carPools.push(carPlatePool)
  if (lod1PlatePool) carLod1Pools.push(lod1PlatePool)
  const allPools = [...carPools, ...carLod1Pools, carShadowProxyPool, carBlobPool, carHeadlightConePool]

  const tmpPos = new THREE.Vector3()
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  const tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3()
  const tmpMat = new THREE.Matrix4()
  const tmpColor = new THREE.Color()

  let ccHi = 0, ccLo = 0, cb = 0, cs = 0, hc = 0
  let hlOn = false, useProxyShadow = true, lodDistSq = 45 * 45
  tmpColor.setRGB(1, 1, 1)
  for (const p of [carBodyPool, carTaillightPool, lod1Body, lod1Tl]) p.setColorAt(0, tmpColor)

  const handleCar: InstanceHandler = (buf, o) => {
    const px = buf[o + 1]
    const py = buf[o + 2]
    const pz = buf[o + 3]
    const yaw = buf[o + 4]
    const r = buf[o + 10]
    const g = buf[o + 11]
    const b = buf[o + 12]
    const flags = Math.round(buf[o + 13])

    const dx = px - ctx.camera.position.x, dz = pz - ctx.camera.position.z
    const far = dx * dx + dz * dz > lodDistSq
    const idx = far ? ccLo : ccHi
    if (idx < CAP_CAR) {
      composeInstanceMatrix(buf, o, tmpPos, tmpEuler, tmpQuat, tmpScale, tmpMat)
      const bodyP = far ? lod1Body : carBodyPool
      const tailP = far ? lod1Tl : carTaillightPool
      const setList = far ? carLod1Pools : carPools
      for (const p of setList) p.setMatrixAt(idx, tmpMat)
      tmpColor.setRGB(r, g, b, THREE.SRGBColorSpace)
      bodyP.setColorAt(idx, tmpColor)
      const isBraking = (flags & FLAG_BRAKING) !== 0
      tmpColor.setRGB(isBraking ? 2.45 : 1.15, isBraking ? 0.04 : 0.02, isBraking ? 0.05 : 0.03)
      tailP.setColorAt(idx, tmpColor)
      if (useProxyShadow) carShadowProxyPool.setMatrixAt(ccHi + ccLo, tmpMat)
      if (far) ccLo++; else ccHi++
    }
    if (cb < CAP_CAR) {
      tmpPos.set(px, Math.max(0.022, py + 0.020), pz)
      tmpEuler.set(0, yaw, 0, 'YXZ')
      tmpQuat.setFromEuler(tmpEuler)
      tmpScale.set(3.0, 1.0, 5.4)
      tmpMat.compose(tmpPos, tmpQuat, tmpScale)
      carBlobPool.setMatrixAt(cb++, tmpMat)
    }
    if (cs < CAP_CAR) {
      contactShadowPool.setShadow(cs++, px, Math.max(0.025, py + 0.025), pz, yaw, 2.35, 4.75, 0.72)
    }
    if (hlOn && hc < CAP_CAR) {
      const fx = -Math.sin(yaw)
      const fz = -Math.cos(yaw)
      tmpPos.set(px + fx * 7.8, Math.max(0.032, py + 0.03), pz + fz * 7.8)
      tmpEuler.set(0, yaw, 0, 'YXZ')
      tmpQuat.setFromEuler(tmpEuler)
      tmpScale.set(1, 1, 1)
      tmpMat.compose(tmpPos, tmpQuat, tmpScale)
      carHeadlightConePool.setMatrixAt(hc++, tmpMat)
    }
  }

  return {
    id: 'sandbox-vehicle',
    handlers: [[MESH_CAR, handleCar]],
    trackedTextures: [ferrariAoTex, carContactAoTex, ...carPlateTextures],
    beginFrame(atmosphere: AtmosphereState) {
      ccHi = 0
      ccLo = 0
      cb = 0
      cs = 0
      hc = 0
      const h = ((atmosphere.timeOfDay % 24) + 24) % 24
      const hlNight = Math.max(0, Math.min(1, atmosphere.headlightIntensity))
      const hlHourGate = h >= 18.15 || h < 6.3 ? 1.0 : 0.0
      const hlActive = hlNight > 0.01 && hlHourGate > 0.0 ? hlNight : 0.0
      hlOn = hlActive > 0.01
      hlOpacityUniform.value = hlActive * 0.95
      const hlb = hlOn ? Math.min(4.2, Math.max(0.0, atmosphere.hlBoost)) * hlActive : 0.0
      const goldenDrl = !hlOn && h >= 16.5 && h < 18.15 ? 1.65 : 0.0
      carHeadlightMat.emissiveIntensity = hlOn ? hlb : goldenDrl
    },
    endFrame() {
      for (const p of carPools) p.count = ccHi
      for (const p of carLod1Pools) p.count = ccLo
      carShadowProxyPool.count = useProxyShadow ? ccHi + ccLo : 0
      carBlobPool.count = cb
      contactShadowPool.setCount(cs)
      carHeadlightConePool.count = hc
      flushMeshPools(allPools)
    },
    applyQuality(tier: QualityTier) {
      lodDistSq = tier === 'medium' ? 160 * 160 : 200 * 200
      useProxyShadow = tier === 'medium'
      carBodyPool.castShadow = tier === 'high'
      carGlassPool.castShadow = tier === 'high'
      carTiresPool.castShadow = tier === 'high'
      for (const p of carLod1Pools) p.castShadow = false
      carShadowProxyPool.castShadow = useProxyShadow
      carBodyMat.clearcoat = 1.0
      carBodyMat.clearcoatRoughness = 0.17
      carGlassMat.clearcoat = 1.0
      carGlassMat.clearcoatRoughness = 0.02
    },
    dispose() {
      for (const p of allPools) scene.remove(p)
      for (const p of carPools) p.geometry.dispose()
      for (const p of carLod1Pools) p.geometry.dispose()
      contactShadowPool.dispose()
      carShadowProxyGeo.dispose()
      carShadowProxyMat.dispose()
      hlConeGeo.dispose()
      hlConeMat.dispose()
      carBlobMat.dispose()
      carBodyMat.dispose()
      carGlassMat.dispose()
      carTiresMat.dispose()
      carRimsMat.dispose()
      carTrimMat.dispose()
      carHeadlightMat.dispose()
      carTaillightMat.dispose()
      if (carPlatePool) {
        const pm = (carPlatePool as THREE.InstancedMesh).material
        if (Array.isArray(pm)) for (const m of pm) m.dispose()
        else pm.dispose()
      }
      for (const tex of carPlateTextures) tex.dispose()
      ferrariAoTex.dispose()
      carContactAoTex.dispose()
    },
  }
}
