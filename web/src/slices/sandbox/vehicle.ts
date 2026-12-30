import * as THREE from 'three'
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { FLAG_BRAKING } from '../../engine/abi'
import { createMeshPool, disposeGltfScene, extractGltfPools, flushMeshPools } from '../../engine/pool'
import type { QualityTier } from '../../engine/renderer-core'
import type { AtmosphereState, InstanceHandler, RenderSlice, SliceContext } from '../../engine/slice'
import { MESH_CAR } from '../world-abi'

const CAP_CAR = 32

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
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
varying vec3 vWp;
void main() {
  vUv = uv;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  vWp = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`

const HEADLIGHT_CONE_FRAG = /* glsl */ `
uniform float uOpacity;
varying vec2 vUv;
varying vec3 vWp;
void main() {
  float trackMask = smoothstep(24.2, 23.0, abs(vWp.x)) * smoothstep(90.5, 88.5, abs(vWp.z));
  float fwd = smoothstep(0.0, 0.06, vUv.y) * pow(max(0.0, 1.0 - vUv.y), 1.15) * smoothstep(1.0, 0.52, vUv.y);
  float cL = mix(0.33, 0.22, vUv.y);
  float cR = mix(0.67, 0.78, vUv.y);
  float w = 0.105 + vUv.y * 0.28;
  float bL = exp(-pow((vUv.x - cL) / w, 2.0));
  float bR = exp(-pow((vUv.x - cR) / w, 2.0));
  float centerFill = exp(-pow((vUv.x - 0.50) / (0.18 + vUv.y * 0.24), 2.0)) * 0.36;
  float beam = min(1.0, bL + bR + centerFill);
  float centerWarm = smoothstep(0.0, 0.42, beam);
  vec3 col = mix(vec3(1.0, 0.89, 0.68), vec3(1.0, 0.97, 0.90), centerWarm);
  float alpha = beam * fwd * trackMask * uOpacity * 0.58;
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
  const [ferrariAoTex, carGltf] = await Promise.all([
    texLoader.loadAsync('./assets/textures/ferrari_ao.png'),
    gltfLoader.loadAsync('./assets/sports_car.glb'),
  ])

  const carBodyMat = new THREE.MeshPhysicalMaterial({
    color: '#e8d8d8',
    roughness: 0.28,
    metalness: 0.14,
    clearcoat: 1.0,
    clearcoatRoughness: 0.10,
    envMapIntensity: 0.78,
  })
  const carGlassMat = new THREE.MeshPhysicalMaterial({
    color: '#2c4460',
    roughness: 0.06,
    metalness: 0.20,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 1.45,
    side: THREE.DoubleSide,
  })
  const carTiresMat = new THREE.MeshStandardMaterial({
    color: '#23272f',
    roughness: 0.90,
    metalness: 0.0,
    envMapIntensity: 0.14,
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
  const carHeadlightMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.0, 2.65, 1.9),
    side: THREE.DoubleSide,
    toneMapped: false,
  })
  const carTaillightMat = new THREE.MeshBasicMaterial({
    color: '#ffffff',
    side: THREE.DoubleSide,
    toneMapped: false,
  })

  setupMaterial(carBodyMat)
  setupMaterial(carGlassMat)
  setupMaterial(carTiresMat)
  setupMaterial(carRimsMat)
  setupMaterial(carTrimMat)

  const gltfPools = extractGltfPools(
    carGltf.scene,
    {
      car_body: { material: carBodyMat, castShadow: true, receiveShadow: true },
      car_glass: { material: carGlassMat, castShadow: true, receiveShadow: true },
      car_tires: { material: carTiresMat, castShadow: true, receiveShadow: true },
      car_rims: { material: carRimsMat, receiveShadow: true },
      car_trim: { material: carTrimMat, receiveShadow: true },
      car_headlights: { material: carHeadlightMat },
      car_taillights: { material: carTaillightMat },
    },
    CAP_CAR,
    scene,
  )
  disposeGltfScene(carGltf.scene)

  const carBodyPool = gltfPools.get('car_body')!
  const carGlassPool = gltfPools.get('car_glass')!
  const carTiresPool = gltfPools.get('car_tires')!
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

  const carPools = [
    carBodyPool, carGlassPool, carTiresPool, carRimsPool, carTrimPool,
    carHeadlightPool, carTaillightPool,
  ]
  const allPools = [...carPools, carBlobPool, carHeadlightConePool]

  const tmpPos = new THREE.Vector3()
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  const tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3()
  const tmpMat = new THREE.Matrix4()
  const tmpColor = new THREE.Color()

  let cc = 0
  let cb = 0
  let hc = 0
  let hlOn = false
  let tlBaseBoost = 1.6
  let tlBrakeBoost = 3.4

  const handleCar: InstanceHandler = (buf, o) => {
    const px = buf[o + 1]
    const py = buf[o + 2]
    const pz = buf[o + 3]
    const yaw = buf[o + 4]
    const pitch = buf[o + 5]
    const roll = buf[o + 6]
    const sx = buf[o + 7]
    const sy = buf[o + 8]
    const sz = buf[o + 9]
    const r = buf[o + 10]
    const g = buf[o + 11]
    const b = buf[o + 12]
    const flags = Math.round(buf[o + 13])

    if (cc < CAP_CAR) {
      tmpPos.set(px, py, pz)
      tmpEuler.set(pitch, yaw, roll, 'YXZ')
      tmpQuat.setFromEuler(tmpEuler)
      tmpScale.set(sx, sy, sz)
      tmpMat.compose(tmpPos, tmpQuat, tmpScale)
      carBodyPool.setMatrixAt(cc, tmpMat)
      tmpColor.setRGB(r, g, b, THREE.SRGBColorSpace)
      carBodyPool.setColorAt(cc, tmpColor)
      carGlassPool.setMatrixAt(cc, tmpMat)
      carTiresPool.setMatrixAt(cc, tmpMat)
      carRimsPool.setMatrixAt(cc, tmpMat)
      carTrimPool.setMatrixAt(cc, tmpMat)
      carHeadlightPool.setMatrixAt(cc, tmpMat)
      carTaillightPool.setMatrixAt(cc, tmpMat)
      const isBraking = (flags & FLAG_BRAKING) !== 0
      if (isBraking) {
        tmpColor.setRGB(Math.max(tlBrakeBoost, 4.2), 0.04, 0.03)
      } else {
        tmpColor.setRGB(tlBaseBoost, 0.01, 0.01)
      }
      carTaillightPool.setColorAt(cc, tmpColor)
      cc++
    }
    if (cb < CAP_CAR) {
      tmpPos.set(px, Math.max(0.022, py + 0.020), pz)
      tmpEuler.set(0, yaw, 0, 'YXZ')
      tmpQuat.setFromEuler(tmpEuler)
      tmpScale.set(3.0, 1.0, 5.4)
      tmpMat.compose(tmpPos, tmpQuat, tmpScale)
      carBlobPool.setMatrixAt(cb++, tmpMat)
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
    trackedTextures: [ferrariAoTex, carContactAoTex],
    beginFrame(atmosphere: AtmosphereState) {
      cc = 0
      cb = 0
      hc = 0
      hlOn = atmosphere.headlightIntensity > 0.1
      tlBaseBoost = atmosphere.tlBaseBoost
      tlBrakeBoost = atmosphere.tlBrakeBoost
      hlOpacityUniform.value = atmosphere.headlightIntensity * 0.95
      const hlb = atmosphere.hlBoost
      carHeadlightMat.color.setRGB(1.0 * hlb, 0.88 * hlb, 0.62 * hlb)
    },
    endFrame() {
      for (const p of carPools) p.count = cc
      carBlobPool.count = cb
      carHeadlightConePool.count = hc
      flushMeshPools(allPools)
    },
    applyQuality(tier: QualityTier) {
      const castShadow = tier !== 'low'
      carBodyPool.castShadow = castShadow
      carGlassPool.castShadow = castShadow
      carTiresPool.castShadow = castShadow
      if (tier === 'low') {
        carBodyMat.clearcoat = 0.0
        carGlassMat.clearcoat = 0.0
      } else {
        carBodyMat.clearcoat = 1.0
        carBodyMat.clearcoatRoughness = 0.10
        carGlassMat.clearcoat = 1.0
      }
    },
    dispose() {
      for (const p of carPools) p.geometry.dispose()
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
      ferrariAoTex.dispose()
      carContactAoTex.dispose()
    },
  }
}
