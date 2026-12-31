import * as THREE from 'three'
import { seededUnit } from '../../engine/shader-utils'
import { sampleWestParkHeight } from '../../engine/water'

export interface PromenadeBedDef {
  cx: number
  cz: number
  wx: number
  lz: number
}

// Single compact lush east-promenade Hero garden bed uniting Blood-authoritative flora & boulder 0.
// West edge x=17.4 clears benches (east edge 16.14); north/south plants sit in sculpted coral rings.
export const PROMENADE_BEDS: readonly PromenadeBedDef[] = [
  { cx: 19.85, cz: 21.55, wx: 4.35, lz: 7.35 }, // Hero bed: fern 0/1/2/25, shrub 0/6/7, hedge 0, boulder 0
]

export function isInsidePromenadeBed(x: number, z: number): boolean {
  const r = 0.56
  for (let i = 0; i < PROMENADE_BEDS.length; i++) {
    const b = PROMENADE_BEDS[i]
    const qx = Math.max(0, Math.abs(x - b.cx) - (b.wx * 0.5 - r))
    const qz = Math.max(0, Math.abs(z - b.cz) - (b.lz * 0.5 - r))
    if (qx * qx + qz * qz <= r * r) return true
  }
  return false
}

// Blood-interactive beach flora occupy the inner shoreline (x <= 34.0).
// Non-playable static LOD1 vista mounds sit strictly on the outer dune ridge (x >= 34.7) & west park slopes (x <= -55).
const STATIC_FERNS: readonly [number, number, number, number][] = [
  [34.7, -0.14, 20.3, 1.66], // Cluster A1 (Hero beach backdrop)
  [35.0, -0.22, 6.2, 1.68],  // Cluster C1 (mid-south dune accent)
  [35.1, -0.22, -10.1, 1.64], // Cluster B1 (north beach oasis)
  [36.6, -0.14, 18.1, 1.56], // Cluster A2
  [36.8, -0.22, 4.1, 1.50],  // Cluster C2 (high)
  [36.8, -0.22, -8.2, 1.48], // Cluster B2 (high)
]
const STATIC_SHRUBS: readonly [number, number, number, number][] = [
  [34.8, -0.16, 18.4, 1.76], // Cluster A1
  [34.9, -0.24, 4.2, 1.80],  // Cluster C1
  [35.0, -0.24, -8.3, 1.76], // Cluster B1
  [36.5, -0.16, 20.4, 1.62], // Cluster A2
  [36.7, -0.24, 6.2, 1.56],  // Cluster C2 (high)
  [36.8, -0.24, -10.2, 1.52], // Cluster B2 (high)
]
export const STATIC_BOULDERS: readonly [number, number, number, number][] = [
  [35.6, -0.22, 19.4, 1.24], // Cluster A
  [35.8, -0.30, 5.2, 1.18],  // Cluster C
  [35.8, -0.30, -9.2, 1.16], // Cluster B
]

export function populateStaticScatter(
  pools: THREE.InstancedMesh[], maxCount: number, mode: 'shrub' | 'fern' | 'hedge' | 'boulder',
): void {
  const pos = new THREE.Vector3(), euler = new THREE.Euler(), quat = new THREE.Quaternion()
  const scale = new THREE.Vector3(), mat = new THREE.Matrix4(), color = new THREE.Color()
  for (let i = 0; i < maxCount; i++) {
    let x = 0, y = 0, z = 0, s = 1.0
    if (mode === 'fern' && i < STATIC_FERNS.length) {
      [x, y, z, s] = STATIC_FERNS[i]
    } else if (mode === 'shrub' && i < STATIC_SHRUBS.length) {
      [x, y, z, s] = STATIC_SHRUBS[i]
    } else if (mode === 'boulder' && i < STATIC_BOULDERS.length) {
      [x, y, z, s] = STATIC_BOULDERS[i]
    } else if (mode === 'boulder') {
      z = -88 + seededUnit(i * 4.1 + 1.3) * 184
      x = i % 2 === 0 ? -55.0 - seededUnit(i * 5.3) * 16.0 : 34.7 + seededUnit(i * 6.7) * 4.2
      y = x < 0 ? sampleWestParkHeight(x, z) - 0.22 : -0.34
      s = 0.85 + seededUnit(i * 7.9) * 0.95
    } else {
      x = -55.0 - seededUnit(i * 4.3 + 2.1) * 56.0
      z = -148.0 + seededUnit(i * 6.1 + 0.9) * 282.0
      y = sampleWestParkHeight(x, z) - 0.14
      s = mode === 'hedge' ? 1.85 + seededUnit(i * 7.3) * 1.15 : 1.55 + seededUnit(i * 8.3) * 1.35
    }
    euler.set(0, seededUnit(i * 13.1 + 0.3) * Math.PI * 2, 0); quat.setFromEuler(euler)
    pos.set(x, y, z)
    scale.set(
      s * (0.92 + seededUnit(i * 2.1) * 0.30),
      s * (mode === 'boulder' ? 0.62 + seededUnit(i * 4.3) * 0.34 : 0.84 + seededUnit(i * 4.5) * 0.34),
      s * (0.92 + seededUnit(i * 6.7) * 0.30),
    )
    mat.compose(pos, quat, scale)
    const tint = mode === 'boulder' ? 0.84 + seededUnit(i * 11.7) * 0.20 : 0.56 + seededUnit(i * 11.7) * 0.14
    const hueShift = seededUnit(i * 19.3 + 0.5)
    if (mode === 'boulder') color.setRGB(tint, tint * 0.98, tint * 0.94)
    else color.setRGB(tint * (0.82 + hueShift * 0.12), tint * (0.90 + (1 - hueShift) * 0.08), tint * (0.84 + (1 - hueShift) * 0.14))
    for (let p = 0; p < pools.length; p++) { pools[p].setMatrixAt(i, mat); pools[p].setColorAt(i, color) }
  }
  for (let p = 0; p < pools.length; p++) {
    pools[p].instanceMatrix.needsUpdate = true
    const ic = pools[p].instanceColor
    if (ic) ic.needsUpdate = true
    pools[p].count = maxCount
  }
}

export function populateHeroBedPebbles(pool: THREE.InstancedMesh, count: number): void {
  const pos = new THREE.Vector3(), euler = new THREE.Euler(), quat = new THREE.Quaternion()
  const scale = new THREE.Vector3(), mat = new THREE.Matrix4(), color = new THREE.Color()
  for (let i = 0; i < count; i++) {
    const isBeachRubble = i >= 48
    const aroundRock = i < 24
    const ang = seededUnit(i * 5.7 + 0.4) * Math.PI * 2
    const rad = isBeachRubble ? 0.95 + seededUnit(i * 3.5 + 0.7) * 1.15 : 0.72 + seededUnit(i * 3.1 + 1.2) * 0.72
    if (isBeachRubble) {
      const sb = STATIC_BOULDERS[(i - 48) % STATIC_BOULDERS.length]
      const s = 1.65 + seededUnit(i * 9.1) * 1.85
      euler.set((seededUnit(i * 2.3) - 0.5) * 0.5, ang, (seededUnit(i * 6.1) - 0.5) * 0.5)
      quat.setFromEuler(euler)
      pos.set(sb[0] + Math.cos(ang) * rad, sb[1] + 0.14, sb[2] + Math.sin(ang) * rad)
      scale.set(s * (0.9 + seededUnit(i * 1.7) * 0.5), s * 0.65, s * (0.9 + seededUnit(i * 3.9) * 0.5))
    } else if (aroundRock) {
      const x = 20.2 + Math.cos(ang) * rad
      const z = 23.0 + Math.sin(ang) * rad
      const s = 0.85 + seededUnit(i * 9.1) * 1.25
      euler.set((seededUnit(i * 2.3) - 0.5) * 0.6, ang, (seededUnit(i * 6.1) - 0.5) * 0.6)
      quat.setFromEuler(euler)
      pos.set(Math.max(18.0, Math.min(21.6, x)), 0.044, Math.max(18.2, Math.min(24.8, z)))
      scale.set(s * (0.85 + seededUnit(i * 1.7) * 0.4), s * 0.72, s * (0.85 + seededUnit(i * 3.9) * 0.4))
    } else {
      const k = i - 24
      const patch = k % 3
      const px = patch === 0 ? 18.70 : patch === 1 ? 19.70 : 20.90
      const pz = patch === 0 ? 21.80 : patch === 1 ? 21.30 : 24.30
      const x = px + (seededUnit(i * 4.9 + 0.8) - 0.5) * 1.15
      const z = pz + (seededUnit(i * 7.3 + 1.7) - 0.5) * 1.35
      const s = 1.15 + seededUnit(i * 9.1) * 1.20
      euler.set((seededUnit(i * 2.3) - 0.5) * 0.6, ang, (seededUnit(i * 6.1) - 0.5) * 0.6)
      quat.setFromEuler(euler)
      pos.set(Math.max(18.0, Math.min(21.6, x)), 0.044, Math.max(18.2, Math.min(24.8, z)))
      scale.set(s * (0.85 + seededUnit(i * 1.7) * 0.4), s * 0.72, s * (0.85 + seededUnit(i * 3.9) * 0.4))
    }
    mat.compose(pos, quat, scale)
    const v = 0.76 + seededUnit(i * 11.3) * 0.28
    if (i >= 40 && i < 48) color.setRGB(0.78, 0.44, 0.42)
    else color.setRGB(v, v * 0.94, v * 0.82)
    pool.setMatrixAt(i, mat)
    pool.setColorAt(i, color)
  }
  pool.instanceMatrix.needsUpdate = true
  if (pool.instanceColor) pool.instanceColor.needsUpdate = true
  pool.count = count
  pool.visible = count > 0
}
