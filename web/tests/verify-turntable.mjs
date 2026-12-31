import fs from 'node:fs'
import path from 'node:path'
import {
  ARTIFACTS_DIR,
  DIST_DIR,
  WEB_ROOT,
  assert,
  attachErrorListeners,
  createFilmstrip,
  launchBrowser,
  startStaticServer,
} from './lib/harness.mjs'
import { computeZoneHistogram } from './lib/image-tools.mjs'

const REPO_ROOT = path.resolve(WEB_ROOT, '..')
const BUDGETS_PATH = path.join(REPO_ROOT, 'assets', 'asset-budgets.json')
const DEFAULT_ENV = './assets/env/qwantani_sunset_puresky_1k.hdr'
const VIEWS = [
  { key: 'front34', label: 'Front 3/4' },
  { key: 'side', label: 'Side Profile (+1.8m Bar)' },
  { key: 'rear34', label: 'Rear 3/4' },
  { key: 'closeup', label: 'Close-Up Detail' },
  { key: 'night', label: 'Night / Emissive & Reflection' },
  { key: 'top34', label: 'Elevated Top 3/4' },
  { key: 'clay', label: 'Clay (Form + N8AO)' },
  { key: 'roughness', label: 'Roughness / Metal AOV' },
]

function parseAssetFilter(argv) {
  const idx = argv.indexOf('--asset')
  if (idx === -1 || !argv[idx + 1]) return null
  return new Set(
    argv[idx + 1]
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
}

async function main() {
  assert(fs.existsSync(path.join(DIST_DIR, 'turntable.html')), `Missing built turntable.html at ${DIST_DIR}`)
  assert(fs.existsSync(BUDGETS_PATH), `Missing asset budgets config at ${BUDGETS_PATH}`)

  const budgetCfg = JSON.parse(fs.readFileSync(BUDGETS_PATH, 'utf8'))
  const allAssets = budgetCfg.assets || []
  assert(allAssets.length > 0, 'No assets registered in assets/asset-budgets.json')
  const assetFilter = parseAssetFilter(process.argv.slice(2))
  const assets = assetFilter ? allAssets.filter((a) => assetFilter.has(a.file)) : allAssets
  assert(assets.length > 0, 'No matching assets for --asset filter')

  const outRoot = path.join(ARTIFACTS_DIR, 'turntables')
  fs.mkdirSync(outRoot, { recursive: true })

  const { server, url } = await startStaticServer(DIST_DIR)
  let browser
  const results = []
  let hadFailure = false

  try {
    browser = await launchBrowser()

    for (const asset of assets) {
      const baseName = path.basename(asset.file, path.extname(asset.file))
      const assetRel = `./assets/${asset.file}`
      const errors = { consoleErrors: [], pageErrors: [], failedRequests: [] }
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
      const page = await context.newPage()
      attachErrorListeners(page, `turntable:${baseName}`, errors)

      try {
        const tt = asset.turntable || {}
        const envPath = tt.env || DEFAULT_ENV
        const envName = path.basename(envPath)
        const qs = new URLSearchParams({ asset: assetRel, env: envPath })
        if (tt.closeup) qs.set('closeup', tt.closeup)
        if (tt.tintMesh) qs.set('tintMesh', tt.tintMesh)
        if (tt.tint) qs.set('tint', tt.tint)
        if (tt.frontYaw !== undefined) qs.set('frontYaw', String(tt.frontYaw))
        if (tt.poseClip) qs.set('poseClip', String(tt.poseClip))
        if (tt.poseTime !== undefined) qs.set('poseTime', String(tt.poseTime))
        if (tt.nightEmissives) qs.set('nightEmissives', JSON.stringify(tt.nightEmissives))
        const targetUrl = `${url}turntable.html?${qs.toString()}`
        await page.goto(targetUrl, { waitUntil: 'networkidle' })
        await page.waitForFunction(() => Boolean(window.__TURNTABLE__?.ready), undefined, { timeout: 20000 })

        const frames = []
        let stats = null
        let front34Stats = null
        let front34Buf = null
        for (const v of VIEWS) {
          stats = await page.evaluate((viewName) => window.__TURNTABLE__.setView(viewName), v.key)
          const canvasStats = await page.evaluate(() => window.__TURNTABLE__.sampleCanvasStats())
          assert(
            canvasStats.nonZeroRatio > 0.9 && canvasStats.uniqueSampleColors >= 5,
            `Turntable view '${v.key}' for ${asset.file} looks blank/flat: ${JSON.stringify(canvasStats)}`,
          )
          const buf = await page.screenshot()
          if (v.key === 'front34') {
            front34Stats = stats
            front34Buf = buf
          }
          frames.push({
            buffer: buf,
            label: v.label,
            sublabel: `${stats.width}×${stats.height}×${stats.depth} m | minY=${stats.minY} | ${stats.triangles} tris`,
          })
        }

        // Quantitative daylight front34 checks (subject occupancy + exposure clipping/crushing).
        assert(front34Stats && front34Buf, `Missing front34 capture for ${asset.file}`)
        const occupancy = front34Stats.screenOccupancy
        const front34Zone = await computeZoneHistogram(browser, front34Buf)
        assert(
          occupancy >= 0.06 && occupancy <= 0.90,
          `${asset.file} front34 subject occupancy=${occupancy} outside [0.06, 0.90]`,
        )
        assert(
          front34Zone.clippedWhiteRatio < 0.12,
          `${asset.file} front34 clippedWhiteRatio=${front34Zone.clippedWhiteRatio} >= 0.12`,
        )
        assert(
          front34Zone.crushedBlackRatio < 0.18,
          `${asset.file} front34 crushedBlackRatio=${front34Zone.crushedBlackRatio} >= 0.18`,
        )

        assert(errors.consoleErrors.length === 0, `Console errors: ${errors.consoleErrors.join(' | ')}`)
        assert(errors.pageErrors.length === 0, `Page errors: ${errors.pageErrors.join(' | ')}`)
        assert(errors.failedRequests.length === 0, `Failed requests: ${errors.failedRequests.join(' | ')}`)
        assert(stats.hasEnvMap === true, `HDRI environment map did not load for ${asset.file}`)
        assert(stats.meshCount > 0 && stats.triangles > 0, `Asset ${asset.file} rendered empty geometry`)

        const sheetPath = path.join(outRoot, `${baseName}.png`)
        await createFilmstrip(browser, frames, sheetPath, {
          cols: 4,
          tileWidth: 480,
          tileHeight: 270,
          title: `AgX Studio Turntable (8-Tile) · ${asset.file} (${stats.triangles} tris, env: ${envName})`,
        })

        results.push({
          ok: true,
          file: asset.file,
          sheetPath: `web/test-artifacts/turntables/${baseName}.png`,
          front34: { occupancy, zoneHistogram: front34Zone },
          stats,
          errors,
        })
      } catch (err) {
        hadFailure = true
        results.push({
          ok: false,
          file: asset.file,
          error: String(err?.stack || err),
          errors,
        })
        console.error(`Turntable FAILED: ${asset.file}`, err)
      } finally {
        await context.close()
      }
    }
  } finally {
    if (browser) await browser.close()
    server.close()
  }

  const summary = {
    ok: !hadFailure,
    env: DEFAULT_ENV,
    filtered: Boolean(assetFilter),
    assetCount: results.length,
    passed: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    results,
  }
  if (!assetFilter) {
    fs.writeFileSync(path.join(outRoot, 'turntable-summary.json'), JSON.stringify(summary, null, 2))
  }
  console.log(JSON.stringify(summary, null, 2))

  if (hadFailure) {
    process.exit(1)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
