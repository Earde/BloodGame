import type * as THREE from 'three'

export interface CanvasStats {
  nonZeroRatio: number
  variance: number
  uniqueSampleColors: number
}

export function sampleCanvasStats(renderer: THREE.WebGLRenderer): CanvasStats {
  const gl = renderer.getContext()
  const w = gl.drawingBufferWidth
  const h = gl.drawingBufferHeight
  const grid = 24
  const px = new Uint8Array(4)
  let nonZero = 0
  let sum = 0
  let sumSq = 0
  let total = 0
  const colors = new Set<number>()

  for (let gy = 0; gy < grid; gy++) {
    const y = Math.floor(((gy + 0.5) / grid) * h)
    for (let gx = 0; gx < grid; gx++) {
      const x = Math.floor(((gx + 0.5) / grid) * w)
      gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
      const r = px[0]
      const g = px[1]
      const b = px[2]
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
      if (r + g + b > 0) nonZero++
      sum += luma
      sumSq += luma * luma
      colors.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3))
      total++
    }
  }

  const mean = sum / total
  return {
    nonZeroRatio: nonZero / total,
    variance: sumSq / total - mean * mean,
    uniqueSampleColors: colors.size,
  }
}
