import * as THREE from 'three'
import { createMeshPool, flushMeshPools } from '../../engine/pool'

const CAP_SPARKS = 48
const SPARK_HDR_SCALE = 3.8

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v))
}

function createSparkStreakTexture(width = 128, height = 32): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.clearRect(0, 0, width, height)

  // Soft glowing elliptical pill bloom halo layered beneath a bright tight inner core.
  ctx.save()
  ctx.translate(width * 0.58, height * 0.5)
  ctx.scale(width * 0.42, height * 0.5)
  const halo = ctx.createRadialGradient(0, 0, 0.05, 0, 0, 1.0)
  halo.addColorStop(0.0, 'rgba(255,255,255,0.58)')
  halo.addColorStop(0.45, 'rgba(255,255,255,0.22)')
  halo.addColorStop(1.0, 'rgba(255,255,255,0.0)')
  ctx.fillStyle = halo
  ctx.beginPath()
  ctx.arc(0, 0, 1.0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.translate(width * 0.62, height * 0.5)
  ctx.scale(width * 0.34, height * 0.22)
  const core = ctx.createRadialGradient(0, 0, 0.0, 0, 0, 1.0)
  core.addColorStop(0.0, 'rgba(255,255,255,1.0)')
  core.addColorStop(0.55, 'rgba(255,255,255,0.86)')
  core.addColorStop(1.0, 'rgba(255,255,255,0.0)')
  ctx.fillStyle = core
  ctx.beginPath()
  ctx.arc(0, 0, 1.0, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  const tex = new THREE.CanvasTexture(canvas)
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  return tex
}

export interface SparkPoolController {
  texture: THREE.CanvasTexture
  beginFrame: () => void
  handleSpark: (buf: Float32Array, o: number) => void
  endFrame: () => void
  dispose: () => void
}

export function createSparkPool(scene: THREE.Scene, camera: THREE.Camera): SparkPoolController {
  const sparkTex = createSparkStreakTexture(128, 32)
  const sparkGeo = new THREE.PlaneGeometry(1, 1)
  const sparkMat = new THREE.MeshBasicMaterial({
    map: sparkTex,
    color: 0xffffff,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  })
  const sparkPool = createMeshPool(sparkGeo, sparkMat, CAP_SPARKS, { scene })
  sparkPool.renderOrder = 3
  sparkPool.userData.skipAov = true
  const pools = [sparkPool]

  let count = 0
  const pos = new THREE.Vector3()
  const dir = new THREE.Vector3()
  const toCam = new THREE.Vector3()
  const normal = new THREE.Vector3()
  const up = new THREE.Vector3()
  const scale = new THREE.Vector3()
  const basis = new THREE.Matrix4()
  const quat = new THREE.Quaternion()
  const mat = new THREE.Matrix4()
  const col = new THREE.Color()

  return {
    texture: sparkTex,
    beginFrame() { count = 0 },
    handleSpark(buf, o) {
      if (count >= CAP_SPARKS) return
      const alpha = clamp(buf[o + 13], 0.0, 1.0)
      if (alpha <= 0.005) return
      pos.set(buf[o + 1], buf[o + 2], buf[o + 3])
      const vx = buf[o + 4], vy = buf[o + 5], vz = buf[o + 6]
      const speedSq = vx * vx + vy * vy + vz * vz
      let speed = 0
      if (speedSq > 1e-6) {
        speed = Math.sqrt(speedSq)
        dir.set(vx / speed, vy / speed, vz / speed)
      } else {
        dir.set(0, 1, 0)
      }
      toCam.subVectors(camera.position, pos)
      normal.copy(toCam).addScaledVector(dir, -toCam.dot(dir))
      if (normal.lengthSq() < 1e-6) {
        normal.set(0, 0, 1)
        if (Math.abs(normal.dot(dir)) > 0.9) normal.set(1, 0, 0)
        normal.addScaledVector(dir, -normal.dot(dir))
      }
      normal.normalize()
      up.crossVectors(normal, dir).normalize()
      basis.makeBasis(dir, up, normal)
      quat.setFromRotationMatrix(basis)
      scale.set(Math.max(0.24, buf[o + 7] * (1.35 + speed * 0.22)), Math.max(0.036, buf[o + 8] * 1.45), 1.0)
      mat.compose(pos, quat, scale)
      sparkPool.setMatrixAt(count, mat)
      const sScale = alpha * (SPARK_HDR_SCALE / 3.8)
      if ((count & 3) === 0) col.setRGB(0.45 * sScale, 2.8 * sScale, 4.2 * sScale)
      else col.setRGB(4.2 * sScale, 2.1 * sScale, 0.38 * sScale)
      sparkPool.setColorAt(count, col)
      count++
    },
    endFrame() {
      sparkPool.count = count
      flushMeshPools(pools)
    },
    dispose() {
      scene.remove(sparkPool)
      sparkGeo.dispose()
      sparkMat.dispose()
    },
  }
}
