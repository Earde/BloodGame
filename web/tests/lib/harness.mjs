import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

export {
  createFilmstrip,
  createBaselineCompare,
  computeImageMetrics,
  computeRegionLightingMetrics,
  createAovContactSheet,
  createReferenceTriptychCompare,
} from './image-tools.mjs'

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

export async function assertInFrame(page, point, label, margin = 0.94) {
  assert(Array.isArray(point) && point.length === 3, `${label}: assertInFrame requires [x, y, z]`)
  const res = await page.evaluate(
    ([x, y, z]) => window.__GAME_DEBUG__.projectWorldPoint(x, y, z),
    point,
  )
  assert(
    res.inFront && Math.abs(res.ndcX) <= margin && Math.abs(res.ndcY) <= margin,
    `${label}: point [${point.map((v) => Number(v).toFixed(2)).join(', ')}] out of frame (margin=${margin}) — ndc=(${res.ndcX}, ${res.ndcY}, ${res.ndcZ}) inFront=${res.inFront}`,
  )
  return res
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
