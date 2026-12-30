import * as THREE from 'three'
import { createMeshPool, flushMeshPools } from '../../engine/pool'
import { chainOnBeforeCompile } from '../../engine/shader-utils'
import type { InstanceHandler, RenderSlice, SliceContext } from '../../engine/slice'
import { createVfxAtlas } from '../../engine/vfx-atlas'
import { MESH_SKID, MESH_SMOKE } from '../world-abi'

const CAP_SMOKE = 64
const CAP_SKID = 128

function createSoftSkidTexture(): THREE.CanvasTexture {
  const w = 64
  const h = 128
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')!

  const gx = g.createLinearGradient(0, 0, w, 0)
  gx.addColorStop(0.00, 'rgba(14,15,18,0)')
  gx.addColorStop(0.14, 'rgba(14,15,18,0.34)')
  gx.addColorStop(0.28, 'rgba(12,13,16,0.72)')
  gx.addColorStop(0.42, 'rgba(15,16,19,0.46)')
  gx.addColorStop(0.50, 'rgba(12,13,16,0.76)')
  gx.addColorStop(0.58, 'rgba(15,16,19,0.46)')
  gx.addColorStop(0.72, 'rgba(12,13,16,0.72)')
  gx.addColorStop(0.86, 'rgba(14,15,18,0.34)')
  gx.addColorStop(1.00, 'rgba(14,15,18,0)')
  g.fillStyle = gx
  g.fillRect(0, 0, w, h)

  g.globalCompositeOperation = 'destination-in'
  const gy = g.createLinearGradient(0, 0, 0, h)
  gy.addColorStop(0.00, 'rgba(255,255,255,0)')
  gy.addColorStop(0.14, 'rgba(255,255,255,0.92)')
  gy.addColorStop(0.50, 'rgba(255,255,255,1)')
  gy.addColorStop(0.86, 'rgba(255,255,255,0.92)')
  gy.addColorStop(1.00, 'rgba(255,255,255,0)')
  g.fillStyle = gy
  g.fillRect(0, 0, w, h)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function attachInstanceOpacityShader(mat: THREE.MeshBasicMaterial, cacheKey: string): void {
  chainOnBeforeCompile(mat, cacheKey, (shader) => {
    shader.vertexShader = 'attribute float aOpacity;\nvarying float vInstOpacity;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\nvInstOpacity = aOpacity;',
    )
    shader.fragmentShader = 'varying float vInstOpacity;\n' + shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      'diffuseColor.a *= vInstOpacity;\n#include <opaque_fragment>',
    )
  })
}

export function createVfxSlice(
  ctx: SliceContext,
  sharedDiscGeo: THREE.BufferGeometry,
): RenderSlice {
  const { scene, camera } = ctx
  const atlas = createVfxAtlas()

  const skidTex = createSoftSkidTexture()
  const skidGeo = sharedDiscGeo.clone()
  const skidOpacityAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAP_SKID), 1)
  skidGeo.setAttribute('aOpacity', skidOpacityAttr)
  const skidMat = new THREE.MeshBasicMaterial({
    map: skidTex,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  })
  attachInstanceOpacityShader(skidMat, 'bloodgame-skid-opacity-v3')
  const skidPool = createMeshPool(skidGeo, skidMat, CAP_SKID, { scene })

  const smokeGeo = new THREE.PlaneGeometry(2.1, 2.1)
  const smokeOpacityAttr = new THREE.InstancedBufferAttribute(new Float32Array(CAP_SMOKE), 1)
  smokeGeo.setAttribute('aOpacity', smokeOpacityAttr)
  const smokeMat = new THREE.MeshBasicMaterial({
    map: atlas.smokePuffTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.68,
    side: THREE.DoubleSide,
  })
  attachInstanceOpacityShader(smokeMat, 'bloodgame-smoke-opacity-v3')
  const smokePool = createMeshPool(smokeGeo, smokeMat, CAP_SMOKE, { scene })

  const pools = [skidPool, smokePool]
  const tmpPos = new THREE.Vector3()
  const tmpEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  const tmpQuat = new THREE.Quaternion()
  const tmpScale = new THREE.Vector3()
  const tmpMat = new THREE.Matrix4()
  const tmpColor = new THREE.Color()

  let sm = 0
  let sk = 0

  const handleSkid: InstanceHandler = (buf, o) => {
    if (sk >= CAP_SKID) return
    tmpPos.set(buf[o + 1], buf[o + 2], buf[o + 3])
    tmpEuler.set(buf[o + 5], buf[o + 4], buf[o + 6], 'YXZ')
    tmpQuat.setFromEuler(tmpEuler)
    tmpScale.set(buf[o + 7], buf[o + 8], buf[o + 9])
    tmpMat.compose(tmpPos, tmpQuat, tmpScale)
    skidPool.setMatrixAt(sk, tmpMat)
    skidOpacityAttr.setX(sk, Math.max(0.05, Math.min(1.0, buf[o + 13])))
    sk++
  }

  const handleSmoke: InstanceHandler = (buf, o) => {
    if (sm >= CAP_SMOKE) return
    tmpPos.set(buf[o + 1], buf[o + 2], buf[o + 3])
    tmpQuat.copy(camera.quaternion)
    tmpScale.set(buf[o + 7], buf[o + 8], buf[o + 9])
    tmpMat.compose(tmpPos, tmpQuat, tmpScale)
    tmpColor.setRGB(buf[o + 10], buf[o + 11], buf[o + 12])
    smokePool.setMatrixAt(sm, tmpMat)
    smokePool.setColorAt(sm, tmpColor)
    smokeOpacityAttr.setX(sm, Math.max(0.0, Math.min(1.0, buf[o + 13])))
    sm++
  }

  return {
    id: 'sandbox-vfx',
    handlers: [
      [MESH_SKID, handleSkid],
      [MESH_SMOKE, handleSmoke],
    ],
    trackedTextures: [skidTex, ...atlas.trackedTextures],
    beginFrame() {
      sm = 0
      sk = 0
    },
    endFrame() {
      skidPool.count = sk
      smokePool.count = sm
      if (sm > 0) smokeOpacityAttr.needsUpdate = true
      if (sk > 0) skidOpacityAttr.needsUpdate = true
      flushMeshPools(pools)
    },
    dispose() {
      skidGeo.dispose()
      skidMat.dispose()
      smokeGeo.dispose()
      smokeMat.dispose()
      skidTex.dispose()
      atlas.dispose()
    },
  }
}
