import fs from 'node:fs'
import path from 'node:path'

function assertLocal(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`)
}

/**
 * Composites PNG buffers into a dark-studio labeled contact-sheet grid without any native image deps.
 * @param {import('playwright').Browser} browser
 * @param {Array<{ buffer: Buffer, label: string, sublabel?: string }>} frames
 * @param {string} outPath
 * @param {{ cols?: number, tileWidth?: number, tileHeight?: number, title?: string }} [opts]
 */
export async function createFilmstrip(browser, frames, outPath, opts = {}) {
  assertLocal(Array.isArray(frames) && frames.length > 0, 'createFilmstrip requires at least 1 frame')
  const cols = opts.cols ?? 3
  const tileWidth = opts.tileWidth ?? 640
  const tileHeight = opts.tileHeight ?? 360
  const title = opts.title ?? ''

  const payload = frames.map((f) => ({
    dataUrl: `data:image/png;base64,${f.buffer.toString('base64')}`,
    label: String(f.label ?? ''),
    sublabel: String(f.sublabel ?? ''),
  }))

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const page = await ctx.newPage()
  try {
    await page.goto('about:blank')
    const pngBase64 = await page.evaluate(
      async ({ items, cols, tileWidth, tileHeight, title }) => {
        const loadImg = (src) =>
          new Promise((resolve, reject) => {
            const img = new Image()
            img.onload = () => resolve(img)
            img.onerror = () => reject(new Error('Failed to decode PNG frame in canvas'))
            img.src = src
          })

        const images = await Promise.all(items.map((it) => loadImg(it.dataUrl)))
        const rows = Math.ceil(items.length / cols)
        const pad = 16
        const gap = 12
        const headerH = title ? 48 : 0

        const canvas = document.createElement('canvas')
        canvas.width = pad * 2 + cols * tileWidth + (cols - 1) * gap
        canvas.height = headerH + pad * 2 + rows * tileHeight + (rows - 1) * gap
        const g = canvas.getContext('2d')

        g.fillStyle = '#11151d'
        g.fillRect(0, 0, canvas.width, canvas.height)

        if (title) {
          g.fillStyle = '#181e29'
          g.fillRect(0, 0, canvas.width, headerH)
          g.fillStyle = '#2c3547'
          g.fillRect(0, headerH - 1, canvas.width, 1)
          g.font = '600 18px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif'
          g.fillStyle = '#f3f6fb'
          g.textBaseline = 'middle'
          g.fillText(title, pad, headerH / 2)
        }

        const drawRoundedRect = (x, y, w, h, r) => {
          g.beginPath()
          g.moveTo(x + r, y)
          g.arcTo(x + w, y, x + w, y + h, r)
          g.arcTo(x + w, y + h, x, y + h, r)
          g.arcTo(x, y + h, x, y, r)
          g.arcTo(x, y, x + w, y, r)
          g.closePath()
        }

        items.forEach((item, i) => {
          const col = i % cols
          const row = Math.floor(i / cols)
          const x = pad + col * (tileWidth + gap)
          const y = headerH + pad + row * (tileHeight + gap)
          const img = images[i]

          g.fillStyle = '#0b0e14'
          g.fillRect(x, y, tileWidth, tileHeight)
          const scale = Math.min(tileWidth / img.width, tileHeight / img.height)
          const dw = img.width * scale
          const dh = img.height * scale
          g.drawImage(img, x + (tileWidth - dw) / 2, y + (tileHeight - dh) / 2, dw, dh)

          g.strokeStyle = '#333d52'
          g.lineWidth = 2
          g.strokeRect(x + 1, y + 1, tileWidth - 2, tileHeight - 2)

          const labelFont = '600 14px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif'
          const subFont = '500 12px ui-monospace, SFMono-Regular, Consolas, monospace'
          g.font = labelFont
          const lw = g.measureText(item.label).width
          g.font = subFont
          const sw = item.sublabel ? g.measureText(item.sublabel).width : 0
          const pillW = Math.min(tileWidth - 20, Math.max(lw, sw) + 20)
          const pillH = item.sublabel ? 44 : 28
          const px = x + 10
          const py = y + tileHeight - pillH - 10

          drawRoundedRect(px, py, pillW, pillH, 6)
          g.fillStyle = 'rgba(11, 14, 20, 0.80)'
          g.fill()
          g.strokeStyle = 'rgba(255, 210, 157, 0.35)'
          g.lineWidth = 1
          g.stroke()

          g.textBaseline = 'top'
          g.font = labelFont
          g.fillStyle = '#ffd29d'
          g.fillText(item.label, px + 10, py + 7, tileWidth - 40)

          if (item.sublabel) {
            g.font = subFont
            g.fillStyle = '#dbe4f0'
            g.fillText(item.sublabel, px + 10, py + 25, tileWidth - 40)
          }
        })

        return canvas.toDataURL('image/png').split(',')[1]
      },
      { items: payload, cols, tileWidth, tileHeight, title },
    )

    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, Buffer.from(pngBase64, 'base64'))
    return outPath
  } finally {
    await ctx.close()
  }
}

/**
 * Compares baseline vs current PNG side-by-side and returns exact pixel diff metrics.
 * @param {import('playwright').Browser} browser
 * @param {string} baselinePath
 * @param {string} currentPath
 * @param {string} outPath
 * @param {string} label
 */
export async function createBaselineCompare(browser, baselinePath, currentPath, outPath, label = '') {
  if (!fs.existsSync(baselinePath)) return { hasBaseline: false }
  assertLocal(fs.existsSync(currentPath), `Missing current image for baseline compare: ${currentPath}`)

  const baseDataUrl = `data:image/png;base64,${fs.readFileSync(baselinePath).toString('base64')}`
  const currDataUrl = `data:image/png;base64,${fs.readFileSync(currentPath).toString('base64')}`

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const page = await ctx.newPage()
  try {
    await page.goto('about:blank')
    const result = await page.evaluate(
      async ({ baseUrl, currUrl, label }) => {
        const loadImg = (src) =>
          new Promise((resolve, reject) => {
            const img = new Image()
            img.onload = () => resolve(img)
            img.onerror = () => reject(new Error('Failed to decode PNG for baseline comparison'))
            img.src = src
          })

        const [baseImg, currImg] = await Promise.all([loadImg(baseUrl), loadImg(currUrl)])
        const cmpW = Math.min(baseImg.width, currImg.width)
        const cmpH = Math.min(baseImg.height, currImg.height)

        const sampleRgba = (img) => {
          const c = document.createElement('canvas')
          c.width = cmpW
          c.height = cmpH
          const g = c.getContext('2d')
          g.drawImage(img, 0, 0, cmpW, cmpH)
          return g.getImageData(0, 0, cmpW, cmpH).data
        }
        const dataA = sampleRgba(baseImg)
        const dataB = sampleRgba(currImg)

        const totalPixels = cmpW * cmpH
        let channelDiffSum = 0
        let changedPixels = 0
        for (let i = 0; i < dataA.length; i += 4) {
          const dr = Math.abs(dataA[i] - dataB[i])
          const dg = Math.abs(dataA[i + 1] - dataB[i + 1])
          const db = Math.abs(dataA[i + 2] - dataB[i + 2])
          channelDiffSum += dr + dg + db
          if (Math.max(dr, dg, db) > 8) changedPixels++
        }

        const meanChannelDiff = channelDiffSum / (totalPixels * 3)
        const changedPixelRatio = changedPixels / totalPixels
        const sizeMismatch = baseImg.width !== currImg.width || baseImg.height !== currImg.height

        const tileW = 640
        const tileH = Math.round((cmpH / cmpW) * tileW)
        const pad = 16
        const gap = 16
        const headerH = 48

        const canvas = document.createElement('canvas')
        canvas.width = pad * 2 + tileW * 2 + gap
        canvas.height = headerH + pad * 2 + tileH
        const g = canvas.getContext('2d')

        g.fillStyle = '#11151d'
        g.fillRect(0, 0, canvas.width, canvas.height)
        g.fillStyle = '#181e29'
        g.fillRect(0, 0, canvas.width, headerH)
        g.fillStyle = '#2c3547'
        g.fillRect(0, headerH - 1, canvas.width, 1)

        const pct = (changedPixelRatio * 100).toFixed(2)
        const meanStr = meanChannelDiff.toFixed(2)
        const title = `${label ? label + ' — ' : ''}diff: ${pct}% pixels (>8 RGB) | mean channel diff: ${meanStr}${sizeMismatch ? ' | SIZE MISMATCH' : ''}`
        g.font = '600 16px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif'
        g.fillStyle = '#f3f6fb'
        g.textBaseline = 'middle'
        g.fillText(title, pad, headerH / 2)

        const drawPane = (img, x, tag, accent) => {
          const y = headerH + pad
          g.drawImage(img, x, y, tileW, tileH)
          g.strokeStyle = '#333d52'
          g.lineWidth = 2
          g.strokeRect(x + 1, y + 1, tileW - 2, tileH - 2)
          g.fillStyle = 'rgba(11, 14, 20, 0.82)'
          g.fillRect(x + 10, y + 10, 112, 26)
          g.strokeStyle = accent
          g.lineWidth = 1
          g.strokeRect(x + 10, y + 10, 112, 26)
          g.font = '700 13px ui-monospace, SFMono-Regular, Consolas, monospace'
          g.fillStyle = accent
          g.textBaseline = 'middle'
          g.fillText(tag, x + 20, y + 23)
        }

        drawPane(baseImg, pad, 'BASELINE', '#9ec7ec')
        drawPane(currImg, pad + tileW + gap, 'CURRENT', '#ffd29d')

        return {
          meanChannelDiff: Number(meanChannelDiff.toFixed(4)),
          changedPixelRatio: Number(changedPixelRatio.toFixed(6)),
          sizeMismatch,
          pngBase64: canvas.toDataURL('image/png').split(',')[1],
        }
      },
      { baseUrl: baseDataUrl, currUrl: currDataUrl, label },
    )

    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, Buffer.from(result.pngBase64, 'base64'))
    return {
      hasBaseline: true,
      comparePath: outPath,
      meanChannelDiff: result.meanChannelDiff,
      changedPixelRatio: result.changedPixelRatio,
      sizeMismatch: result.sizeMismatch,
    }
  } finally {
    await ctx.close()
  }
}

function extToMime(filePath) {
  const ext = path.extname(filePath).toLowerCase()
  return ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png'
}

/**
 * Computes image diversity, edge density, and luminance statistics on an offscreen canvas (max 640x360).
 * @param {import('playwright').Browser} browser
 * @param {string | Buffer} imgSource
 */
export async function computeImageMetrics(browser, imgSource) {
  const dataUrl = Buffer.isBuffer(imgSource)
    ? `data:image/png;base64,${imgSource.toString('base64')}`
    : (() => {
        assertLocal(fs.existsSync(imgSource), `Missing image for computeImageMetrics: ${imgSource}`)
        return `data:${extToMime(imgSource)};base64,${fs.readFileSync(imgSource).toString('base64')}`
      })()

  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } })
  const page = await ctx.newPage()
  try {
    await page.goto('about:blank')
    return await page.evaluate(async (src) => {
      const img = await new Promise((resolve, reject) => {
        const el = new Image()
        el.onload = () => resolve(el)
        el.onerror = () => reject(new Error('Failed to decode PNG for metrics'))
        el.src = src
      })

      const scale = Math.min(1, 640 / img.width, 360 / img.height)
      const w = Math.max(1, Math.round(img.width * scale))
      const h = Math.max(1, Math.round(img.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const g = canvas.getContext('2d')
      g.drawImage(img, 0, 0, w, h)
      const rgba = g.getImageData(0, 0, w, h).data
      const total = w * h

      const bins = new Uint32Array(4096)
      const luma = new Float32Array(total)
      let lumaSum = 0
      let clippedWhite = 0
      let crushedBlack = 0

      for (let i = 0; i < total; i++) {
        const o = i * 4
        const r = rgba[o], gg = rgba[o + 1], b = rgba[o + 2]
        if (r >= 248 && gg >= 248 && b >= 248) clippedWhite++
        if (r <= 6 && gg <= 6 && b <= 6) crushedBlack++
        bins[((r >> 4) << 8) | ((gg >> 4) << 4) | (b >> 4)]++
        const l = (0.2126 * r + 0.7152 * gg + 0.0722 * b) / 255
        luma[i] = l
        lumaSum += l
      }

      const bandH = Math.floor(h * 0.22)
      const jumpThresh = 25 / 255
      let upperBandJumpCount = 0
      for (let y = 0; y < bandH; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x
          if (x + 1 < w && Math.abs(luma[i + 1] - luma[i]) > jumpThresh) upperBandJumpCount++
          if (y + 1 < bandH && Math.abs(luma[i + w] - luma[i]) > jumpThresh) upperBandJumpCount++
        }
      }

      let entropy = 0, maxBin = 0
      for (let i = 0; i < bins.length; i++) {
        const c = bins[i]
        if (c === 0) continue
        if (c > maxBin) maxBin = c
        const p = c / total
        entropy -= p * Math.log2(p)
      }

      const meanLuminance = lumaSum / total
      let varSum = 0
      for (let i = 0; i < total; i++) {
        const d = luma[i] - meanLuminance
        varSum += d * d
      }
      const luminanceContrast = Math.sqrt(varSum / total)

      let edges = 0, interior = 0
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x
          const gx = -luma[i - w - 1] + luma[i - w + 1] - 2 * luma[i - 1] + 2 * luma[i + 1] - luma[i + w - 1] + luma[i + w + 1]
          const gy = -luma[i - w - 1] - 2 * luma[i - w] - luma[i - w + 1] + luma[i + w - 1] + 2 * luma[i + w] + luma[i + w + 1]
          if (Math.hypot(gx, gy) > 0.14) edges++
          interior++
        }
      }

      return {
        colorEntropyBits: Number(entropy.toFixed(4)),
        dominantColorShare: Number((maxBin / total).toFixed(6)),
        edgeDensity: Number((interior > 0 ? edges / interior : 0).toFixed(6)),
        luminanceContrast: Number(luminanceContrast.toFixed(6)),
        meanLuminance: Number(meanLuminance.toFixed(6)),
        clippedWhiteRatio: Number((clippedWhite / total).toFixed(6)),
        crushedBlackRatio: Number((crushedBlack / total).toFixed(6)),
        upperBandJumpCount,
      }
    }, dataUrl)
  } finally {
    await ctx.close()
  }
}

/**
 * Computes lighting and warm/cool separation stats over a normalized screen rect [x0, y0, x1, y1].
 * @param {import('playwright').Browser} browser
 * @param {string | Buffer} imgSource
 * @param {[number, number, number, number]} rectNorm
 */
export async function computeRegionLightingMetrics(browser, imgSource, rectNorm) {
  assertLocal(Array.isArray(rectNorm) && rectNorm.length === 4, 'computeRegionLightingMetrics requires [x0, y0, x1, y1]')
  const dataUrl = Buffer.isBuffer(imgSource)
    ? `data:image/png;base64,${imgSource.toString('base64')}`
    : (() => {
        assertLocal(fs.existsSync(imgSource), `Missing image for computeRegionLightingMetrics: ${imgSource}`)
        return `data:${extToMime(imgSource)};base64,${fs.readFileSync(imgSource).toString('base64')}`
      })()

  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 } })
  const page = await ctx.newPage()
  try {
    await page.goto('about:blank')
    return await page.evaluate(async ({ src, rect }) => {
      const img = await new Promise((resolve, reject) => {
        const el = new Image()
        el.onload = () => resolve(el)
        el.onerror = () => reject(new Error('Failed to decode PNG for region lighting metrics'))
        el.src = src
      })

      const scale = Math.min(1, 640 / img.width, 360 / img.height)
      const w = Math.max(1, Math.round(img.width * scale))
      const h = Math.max(1, Math.round(img.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const g = canvas.getContext('2d')
      g.drawImage(img, 0, 0, w, h)

      const x0 = Math.max(0, Math.min(w - 1, Math.floor(Math.max(0, Math.min(1, rect[0])) * w)))
      const y0 = Math.max(0, Math.min(h - 1, Math.floor(Math.max(0, Math.min(1, rect[1])) * h)))
      const x1 = Math.max(x0 + 1, Math.min(w, Math.ceil(Math.max(0, Math.min(1, rect[2])) * w)))
      const y1 = Math.max(y0 + 1, Math.min(h, Math.ceil(Math.max(0, Math.min(1, rect[3])) * h)))
      const rw = x1 - x0
      const rh = y1 - y0
      const rgba = g.getImageData(x0, y0, rw, rh).data
      const pixelCount = rw * rh

      let lumaSum = 0
      let highlightCount = 0
      let shadowCount = 0
      let warmCoolSum = 0
      for (let i = 0; i < pixelCount; i++) {
        const o = i * 4
        const r = rgba[o] / 255
        const gg = rgba[o + 1] / 255
        const b = rgba[o + 2] / 255
        const l = 0.2126 * r + 0.7152 * gg + 0.0722 * b
        lumaSum += l
        if (l > 0.72) highlightCount++
        if (l < 0.24) shadowCount++
        warmCoolSum += r - b
      }

      return {
        meanLuminance: Number((lumaSum / pixelCount).toFixed(4)),
        highlightRatio: Number((highlightCount / pixelCount).toFixed(4)),
        shadowRatio: Number((shadowCount / pixelCount).toFixed(4)),
        warmCoolDelta: Number((warmCoolSum / pixelCount).toFixed(4)),
        pixelCount,
      }
    }, { src: dataUrl, rect: rectNorm })
  } finally {
    await ctx.close()
  }
}

export {
  createAovContactSheet,
  createReferenceTriptychCompare,
  computeZoneHistogram,
  computeRoughnessAovStats,
  computeCalibrationSphereStats,
} from './image-compare.mjs'
