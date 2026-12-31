import { inflateSync } from 'node:zlib'

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

function toUint8Array(raw) {
  if (!raw) return null
  if (raw instanceof Uint8Array) return raw
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
  return raw instanceof ArrayBuffer ? new Uint8Array(raw) : null
}

function isPngBytes(bytes) {
  if (!bytes || bytes.length < 8) return false
  for (let i = 0; i < PNG_SIG.length; i++) if (bytes[i] !== PNG_SIG[i]) return false
  return true
}

function paethPredictor(a, b, c) {
  const p = a + b - c
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  return pb <= pc ? b : c
}

function warn(warnings, msg) {
  if (Array.isArray(warnings)) warnings.push(msg)
  else console.warn(msg)
}

/**
 * Pure Node PNG decoder for 8-bit non-interlaced RGB (colorType 2) and RGBA (colorType 6) PNGs.
 * Returns { width, height, meanR, meanG, meanB, stdR, stdG, stdB } or null if unsupported.
 */
export function decodePngStats(rawBytes, warnings = null) {
  const bytes = toUint8Array(rawBytes)
  if (!isPngBytes(bytes)) return null

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let offset = 8
  let ihdr = null
  const idatChunks = []

  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false)
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7])
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > bytes.length) {
      warn(warnings, `PNG truncated inside chunk '${type}'`)
      return null
    }
    const data = bytes.subarray(dataStart, dataEnd)
    if (type === 'IHDR') {
      if (length < 13) {
        warn(warnings, 'PNG IHDR chunk shorter than 13 bytes')
        return null
      }
      ihdr = {
        width: view.getUint32(dataStart, false),
        height: view.getUint32(dataStart + 4, false),
        bitDepth: data[8], colorType: data[9],
        compression: data[10], filter: data[11], interlace: data[12],
      }
    } else if (type === 'IDAT') idatChunks.push(data)
    else if (type === 'IEND') break
    offset = dataEnd + 4
  }

  if (!ihdr || idatChunks.length === 0) {
    warn(warnings, 'PNG missing IHDR or IDAT chunks')
    return null
  }
  const { width, height, bitDepth, colorType, compression, filter, interlace } = ihdr
  if (width <= 0 || height <= 0) {
    warn(warnings, `PNG invalid dimensions ${width}x${height}`)
    return null
  }
  if (compression !== 0 || filter !== 0 || interlace !== 0 || bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    warn(warnings, `PNG format unsupported for QA stats (bitDepth=${bitDepth}, colorType=${colorType}, interlace=${interlace})`)
    return null
  }

  let inflated
  try {
    inflated = inflateSync(Buffer.concat(idatChunks))
  } catch (err) {
    warn(warnings, `PNG inflate failed: ${err?.message || err}`)
    return null
  }

  const bpp = colorType === 6 ? 4 : 3
  const stride = width * bpp
  if (inflated.length < height * (1 + stride)) {
    warn(warnings, `PNG inflated payload too short (${inflated.length} < ${height * (1 + stride)})`)
    return null
  }

  let prev = new Uint8Array(stride)
  let curr = new Uint8Array(stride)
  let sumR = 0, sumG = 0, sumB = 0, sumR2 = 0, sumG2 = 0, sumB2 = 0
  let srcOff = 0

  for (let y = 0; y < height; y++) {
    const fType = inflated[srcOff++]
    for (let x = 0; x < stride; x++) {
      const raw = inflated[srcOff + x]
      const a = x >= bpp ? curr[x - bpp] : 0
      const b = prev[x]
      const c = x >= bpp ? prev[x - bpp] : 0
      if (fType === 0) curr[x] = raw
      else if (fType === 1) curr[x] = (raw + a) & 0xff
      else if (fType === 2) curr[x] = (raw + b) & 0xff
      else if (fType === 3) curr[x] = (raw + ((a + b) >> 1)) & 0xff
      else if (fType === 4) curr[x] = (raw + paethPredictor(a, b, c)) & 0xff
      else {
        warn(warnings, `PNG unknown filter type ${fType} on row ${y}`)
        return null
      }
    }
    srcOff += stride
    for (let x = 0; x < stride; x += bpp) {
      const r = curr[x], g = curr[x + 1], b = curr[x + 2]
      sumR += r; sumG += g; sumB += b
      sumR2 += r * r; sumG2 += g * g; sumB2 += b * b
    }
    const tmp = prev; prev = curr; curr = tmp
  }

  const n = width * height
  const meanR = sumR / n, meanG = sumG / n, meanB = sumB / n
  return {
    width, height, meanR, meanG, meanB,
    stdR: Math.sqrt(Math.max(0, sumR2 / n - meanR * meanR)),
    stdG: Math.sqrt(Math.max(0, sumG2 / n - meanG * meanG)),
    stdB: Math.sqrt(Math.max(0, sumB2 / n - meanB * meanB)),
  }
}

/**
 * Inspects a glTF material normalTexture image for valid encoding and tangent-space blue channel.
 */
export function inspectNormalTexture(tex, matName, fileName) {
  const warnings = []
  const bytes = toUint8Array(tex?.getImage?.())
  const mime = (tex?.getMimeType?.() || '').toLowerCase()
  if (!bytes || bytes.length < 4) {
    warnings.push(`${fileName}: material '${matName}' normalTexture has empty or missing image bytes`)
    return { warnings }
  }
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const stats = decodePngStats(bytes, warnings)
    if (stats) {
      if (stats.meanB < 180) {
        throw new Error(
          `ASSET GATE FAILED: ${fileName}: material '${matName}' normalTexture meanB=${stats.meanB.toFixed(1)} < 180 (possible sRGB-corrupted, inverted, or non-normal map)`,
        )
      }
      if (stats.stdR < 0.5 && stats.stdG < 0.5) {
        warnings.push(`${fileName}: material '${matName}' normalTexture is flat (stdR=${stats.stdR.toFixed(2)}, stdG=${stats.stdG.toFixed(2)})`)
      }
    }
  } else if (mime === 'image/jpeg' || (bytes[0] === 0xff && bytes[1] === 0xd8)) {
    if (bytes.length < 2 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
      throw new Error(`ASSET GATE FAILED: ${fileName}: material '${matName}' normalTexture has invalid JPEG SOI marker`)
    }
  }
  return { warnings }
}

/**
 * Checks a primitive's TEXCOORD_0 for collapsed zero-area UVs and COLOR_0 for uniform/broken AO bakes.
 */
export function inspectPrimitiveUvAndVcol(prim, meshName, fileName, spec = {}) {
  const warnings = []
  const uv = prim.getAttribute('TEXCOORD_0')
  if (uv && uv.getCount() >= 3) {
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity
    const elem = [0, 0]
    for (let i = 0; i < uv.getCount(); i++) {
      uv.getElement(i, elem)
      if (elem[0] < minU) minU = elem[0]
      if (elem[0] > maxU) maxU = elem[0]
      if (elem[1] < minV) minV = elem[1]
      if (elem[1] > maxV) maxV = elem[1]
    }
    if (maxU - minU <= 1e-4 && maxV - minV <= 1e-4) {
      throw new Error(
        `ASSET GATE FAILED: ${fileName}: mesh '${meshName}' has collapsed zero-area TEXCOORD_0 (dU=${(maxU - minU).toExponential(2)}, dV=${(maxV - minV).toExponential(2)})`,
      )
    }
  }

  const col = prim.getAttribute('COLOR_0')
  if (col && spec.allowFlatVertexColor !== true && col.getCount() >= 3) {
    let minR = Infinity, maxR = -Infinity, minG = Infinity, maxG = -Infinity, minB = Infinity, maxB = -Infinity
    const elem = new Array(Math.max(3, col.getElementSize())).fill(0)
    for (let i = 0; i < col.getCount(); i++) {
      col.getElement(i, elem)
      if (elem[0] < minR) minR = elem[0]
      if (elem[0] > maxR) maxR = elem[0]
      if (elem[1] < minG) minG = elem[1]
      if (elem[1] > maxG) maxG = elem[1]
      if (elem[2] < minB) minB = elem[2]
      if (elem[2] > maxB) maxB = elem[2]
    }
    if (maxR - minR <= 1e-3 && maxG - minG <= 1e-3 && maxB - minB <= 1e-3) {
      throw new Error(`ASSET GATE FAILED: ${fileName}: mesh '${meshName}' has uniform constant COLOR_0 (broken/flat AO bake)`)
    }
  }
  return { warnings }
}
