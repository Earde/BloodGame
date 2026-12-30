import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BASELINES_DIR,
  assert,
  assertInFrame,
  attachErrorListeners,
  createBaselineCompare,
  getActiveBudget,
  launchBrowser,
  loadPerfBudgets,
  startStaticServer,
} from './lib/harness.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(__dirname, '..')
const distDir = path.join(webRoot, 'dist')
const outDir = path.join(webRoot, 'test-artifacts')

async function main() {
  assert(fs.existsSync(path.join(distDir, 'index.html')), `Missing build output at ${distDir}`)
  fs.mkdirSync(outDir, { recursive: true })

  const budgets = loadPerfBudgets()
  const activeBudget = getActiveBudget(budgets, budgets.currentBaselineTier)

  const { server, url } = await startStaticServer(distDir)
  let browser
  const errors = { consoleErrors: [], pageErrors: [], failedRequests: [] }

  try {
    browser = await launchBrowser()
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const page = await context.newPage()

    attachErrorListeners(page, '', errors)

    await page.goto(url, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => Boolean(window.__GAME_DEBUG__?.ready), undefined, { timeout: 15000 })

    // 1. Deterministic start state screenshot.
    const before = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      return dbg.reset(42)
    })
    const startStats = await page.evaluate(() => window.__GAME_DEBUG__.sampleCanvasStats())
    const startFrame = await assertInFrame(page, [before.vehicle.x, 0.7, before.vehicle.z], '01-start-chase car')
    const startPngPath = path.join(outDir, '01-start-chase.png')
    const startPng = await page.screenshot({ path: startPngPath })

    // 2. Drive 40 ticks throttle (W = 1), then 30 ticks throttle + left (W+A = 5).
    const after = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(1, 40, 16)
      return dbg.stepTicks(5, 30, 16)
    })
    const afterStats = await page.evaluate(() => window.__GAME_DEBUG__.sampleCanvasStats())
    const afterFrame = await assertInFrame(page, [after.vehicle.x, 0.7, after.vehicle.z], '02-after-chase car')
    const afterChasePath = path.join(outDir, '02-after-chase.png')
    const afterPng = await page.screenshot({ path: afterChasePath })

    // 3. Low side wheel-height close-up to inspect tire contact on y = 0.0 road surface.
    await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.getTelemetry()
      const yaw = t.vehicle.yaw
      // Right vector for heading (-sin(yaw), 0, -cos(yaw)) is (cos(yaw), 0, -sin(yaw)).
      const rightX = Math.cos(yaw)
      const rightZ = -Math.sin(yaw)
      const sideDist = 5.0
      dbg.setCamera(
        [t.vehicle.x + rightX * sideDist, 0.85, t.vehicle.z + rightZ * sideDist],
        [t.vehicle.x, 0.58, t.vehicle.z],
      )
    })
    const sideFrame = await assertInFrame(page, [after.vehicle.x, 0.58, after.vehicle.z], '03-after-side-wheel car')
    const sidePath = path.join(outDir, '03-after-side-wheel.png')
    await page.screenshot({ path: sidePath })

    // 4. Elevated street overview.
    await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.getTelemetry()
      dbg.setCamera(
        [t.vehicle.x + 11, 14, t.vehicle.z + 20],
        [t.vehicle.x, 1.0, t.vehicle.z - 8],
      )
    })
    const overviewFrame = await assertInFrame(page, [after.vehicle.x, 0.7, after.vehicle.z], '04-after-overview car')
    const overviewPath = path.join(outDir, '04-after-overview.png')
    await page.screenshot({ path: overviewPath })

    // Optional baseline comparison for 02-after-chase.png.
    const baselineCompare = await createBaselineCompare(
      browser,
      path.join(BASELINES_DIR, '02-after-chase.png'),
      afterChasePath,
      path.join(outDir, '05-after-chase-compare.png'),
      'solo / 02-after-chase',
    )

    // Hard assertions.
    assert(errors.consoleErrors.length === 0, `Console errors: ${errors.consoleErrors.join(' | ')}`)
    assert(errors.pageErrors.length === 0, `Page errors: ${errors.pageErrors.join(' | ')}`)
    assert(errors.failedRequests.length === 0, `Failed requests: ${errors.failedRequests.join(' | ')}`)
    assert(after.tick === 70, `Expected tick 70, got ${after.tick}`)
    assert(after.vehicle.z < before.vehicle.z - 5.0, `Car did not drive forward along -Z (${before.vehicle.z} -> ${after.vehicle.z})`)
    assert(after.vehicle.x < before.vehicle.x - 0.5, `Car did not steer left along -X (${before.vehicle.x} -> ${after.vehicle.x})`)
    assert(after.vehicle.speed > 5.0, `Expected speed > 5.0, got ${after.vehicle.speed}`)
    assert(after.instanceCount >= 25, `Expected >= 25 instances, got ${after.instanceCount}`)
    assert(
      after.drawCalls <= activeBudget.maxDrawCalls,
      `Expected drawCalls <= ${activeBudget.maxDrawCalls} (tier '${activeBudget.tier}'), got ${after.drawCalls}`,
    )
    assert(
      after.triangles <= activeBudget.maxTriangles,
      `Expected triangles <= ${activeBudget.maxTriangles} (tier '${activeBudget.tier}'), got ${after.triangles}`,
    )
    assert(startStats.nonZeroRatio > 0.95 && startStats.uniqueSampleColors >= 6, `Start canvas looks blank/flat: ${JSON.stringify(startStats)}`)
    assert(afterStats.nonZeroRatio > 0.95 && afterStats.uniqueSampleColors >= 6, `After canvas looks blank/flat: ${JSON.stringify(afterStats)}`)
    assert(!startPng.equals(afterPng), '01-start-chase.png and 02-after-chase.png are byte-identical (no visual movement!)')

    const report = {
      ok: true,
      budgetTier: activeBudget.tier,
      before,
      after,
      framing: { start: startFrame, after: afterFrame, side: sideFrame, overview: overviewFrame },
      canvasStats: { start: startStats, after: afterStats },
      baselineCompare,
      errors,
      artifacts: [
        'web/test-artifacts/01-start-chase.png',
        'web/test-artifacts/02-after-chase.png',
        'web/test-artifacts/03-after-side-wheel.png',
        'web/test-artifacts/04-after-overview.png',
        ...(baselineCompare.hasBaseline ? ['web/test-artifacts/05-after-chase-compare.png'] : []),
      ],
    }
    fs.writeFileSync(path.join(outDir, 'telemetry.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report, null, 2))
  } finally {
    if (browser) await browser.close()
    server.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
