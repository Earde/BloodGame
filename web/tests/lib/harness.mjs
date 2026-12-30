import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const TESTS_DIR = path.resolve(__dirname, '..')
export const WEB_ROOT = path.resolve(TESTS_DIR, '..')
export const DIST_DIR = path.join(WEB_ROOT, 'dist')
export const ARTIFACTS_DIR = path.join(WEB_ROOT, 'test-artifacts')
export const BASELINES_DIR = path.join(WEB_ROOT, 'test-baselines')

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.svg': 'image/svg+xml',
  '.ktx2': 'application/octet-stream',
  '.hdr': 'application/octet-stream',
}

export function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERTION FAILED: ${msg}`)
}

export function assertDeltaGreater(after, baseline, minDelta, label) {
  const delta = after - baseline
  assert(
    delta >= minDelta,
    `${label}: expected delta >= ${minDelta} above baseline (${baseline}), got ${after} (delta=${delta})`,
  )
}

export function loadPerfBudgets() {
  const budgetPath = path.join(TESTS_DIR, 'perf-budgets.json')
  assert(fs.existsSync(budgetPath), `Missing perf budgets config at ${budgetPath}`)
  return JSON.parse(fs.readFileSync(budgetPath, 'utf8'))
}

export function getActiveBudget(budgets, tier) {
  const key = tier || budgets.currentBaselineTier || 'low'
  const preset = budgets.presets?.[key]
  assert(Boolean(preset), `Unknown perf budget tier: ${key}`)
  return { tier: key, ...preset }
}

export async function launchBrowser() {
  const args = [
    '--use-gl=angle',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--disable-gpu-sandbox',
    '--no-sandbox',
  ]
  for (const opts of [
    { headless: true, args },
    { headless: true, channel: 'chrome', args },
    { headless: true, channel: 'msedge', args },
  ]) {
    try {
      return await chromium.launch(opts)
    } catch {
      // Try next browser channel fallback.
    }
  }
  throw new Error('Could not launch Chromium, Chrome, or Edge via Playwright')
}

export function startStaticServer(distDir = DIST_DIR) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0]
      const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '')
      const fullPath = path.resolve(distDir, rel)
      if (!fullPath.startsWith(distDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404)
        res.end('Not found')
        return
      }
      const ext = path.extname(fullPath).toLowerCase()
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
      fs.createReadStream(fullPath).pipe(res)
    })
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` })
    })
  })
}

export function attachErrorListeners(page, label, errors) {
  const prefix = label ? `[${label}] ` : ''
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const loc = msg.location()?.url ? ` (${msg.location().url})` : ''
      errors.consoleErrors.push(`${prefix}${msg.text()}${loc}`)
    }
  })
  page.on('pageerror', (err) => errors.pageErrors.push(`${prefix}${String(err)}`))
  page.on('requestfailed', (req) => {
    const errText = req.failure()?.errorText || ''
    if (errText === 'net::ERR_ABORTED' && req.url().includes('/signal/events')) return
    errors.failedRequests.push(`${prefix}${req.url()}: ${errText}`)
  })
}

/**
 * Composites PNG buffers into a dark-studio labeled contact-sheet grid without any native image deps.
 * @param {import('playwright').Browser} browser
 * @param {Array<{ buffer: Buffer, label: string, sublabel?: string }>} frames
 * @param {string} outPath
 * @param {{ cols?: number, tileWidth?: number, tileHeight?: number, title?: string }} [opts]
 */
export async function createFilmstrip(browser, frames, outPath, opts = {}) {
  assert(Array.isArray(frames) && frames.length > 0, 'createFilmstrip requires at least 1 frame')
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

        // Dark studio background.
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

          // Fit image cleanly preserving aspect ratio inside tile.
          g.fillStyle = '#0b0e14'
          g.fillRect(x, y, tileWidth, tileHeight)
          const scale = Math.min(tileWidth / img.width, tileHeight / img.height)
          const dw = img.width * scale
          const dh = img.height * scale
          const dx = x + (tileWidth - dw) / 2
          const dy = y + (tileHeight - dh) / 2
          g.drawImage(img, dx, dy, dw, dh)

          // Crisp tile border.
          g.strokeStyle = '#333d52'
          g.lineWidth = 2
          g.strokeRect(x + 1, y + 1, tileWidth - 2, tileHeight - 2)

          // Bottom-left semi-transparent caption pill.
          const labelFont = '600 14px ui-sans-serif, system-ui, -apple-system, Segoe UI, sans-serif'
          const subFont = '500 12px ui-monospace, SFMono-Regular, Consolas, monospace'
          g.font = labelFont
          const lw = g.measureText(item.label).width
          g.font = subFont
          const sw = item.sublabel ? g.measureText(item.sublabel).width : 0
          const pillPadX = 10
          const pillPadY = 7
          const pillW = Math.min(tileWidth - 20, Math.max(lw, sw) + pillPadX * 2)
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
          g.fillText(item.label, px + pillPadX, py + pillPadY, tileWidth - 40)

          if (item.sublabel) {
            g.font = subFont
            g.fillStyle = '#dbe4f0'
            g.fillText(item.sublabel, px + pillPadX, py + pillPadY + 18, tileWidth - 40)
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
  if (!fs.existsSync(baselinePath)) {
    return { hasBaseline: false }
  }
  assert(fs.existsSync(currentPath), `Missing current image for baseline compare: ${currentPath}`)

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

        const offA = document.createElement('canvas')
        offA.width = cmpW
        offA.height = cmpH
        const ga = offA.getContext('2d')
        ga.drawImage(baseImg, 0, 0, cmpW, cmpH)
        const dataA = ga.getImageData(0, 0, cmpW, cmpH).data

        const offB = document.createElement('canvas')
        offB.width = cmpW
        offB.height = cmpH
        const gb = offB.getContext('2d')
        gb.drawImage(currImg, 0, 0, cmpW, cmpH)
        const dataB = gb.getImageData(0, 0, cmpW, cmpH).data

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

        // Compose side-by-side comparison PNG (scaled to clean tile height if large).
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
