import path from 'node:path'
import {
  assert,
  assertDeltaGreater,
  createBaselineCompare,
  createFilmstrip,
  getActiveBudget,
} from '../lib/harness.mjs'

export default {
  name: '00-core-sandbox',
  description:
    'Core Sandbox v3.0: hero 3/4, wheel/contact close-up, night overview, low/medium/high budgets, and 6-frame Day→Golden→Drift→Brake→Night→Reset filmstrip',

  async run({ page, browser, outDir, baselinesDir, budgets }) {
    const budget = getActiveBudget(budgets, budgets.currentBaselineTier)

    // Check low, medium, and high presets stay within their draw/tri/VRAM budgets.
    const presetStats = {}
    for (const tier of ['low', 'medium', 'high']) {
      const b = getActiveBudget(budgets, tier)
      const t = await page.evaluate((q) => {
        const dbg = window.__GAME_DEBUG__
        dbg.setPaused(true)
        dbg.reset(42)
        dbg.setTimeOfDay(17.6)
        return dbg.setQuality(q)
      }, tier)
      assert(t.drawCalls <= b.maxDrawCalls, `Preset '${tier}' drawCalls ${t.drawCalls} > ${b.maxDrawCalls}`)
      assert(t.triangles <= b.maxTriangles, `Preset '${tier}' triangles ${t.triangles} > ${b.maxTriangles}`)
      assert(t.textureVramMB <= b.maxTextureVramMB, `Preset '${tier}' VRAM ${t.textureVramMB} MB > ${b.maxTextureVramMB} MB`)
      presetStats[tier] = {
        drawCalls: t.drawCalls,
        triangles: t.triangles,
        textureVramMB: t.textureVramMB,
      }
    }

    // Restore default baseline tier for captures.
    await page.evaluate((tier) => window.__GAME_DEBUG__.setQuality(tier), budget.tier)

    // 1. Hero 3/4 angle at Golden Hour after boarding Ferrari and driving forward 20 ticks.
    const heroTelemetry = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      dbg.reset(42)
      dbg.setTimeOfDay(17.6)
      dbg.stepTicks(16, 2, 16)
      dbg.stepTicks(0, 2, 16)
      const t = dbg.stepTicks(1, 20, 16)
      const yaw = t.vehicle.yaw
      const fwdX = -Math.sin(yaw)
      const fwdZ = -Math.cos(yaw)
      const rightX = Math.cos(yaw)
      const rightZ = -Math.sin(yaw)
      dbg.setCamera(
        [t.vehicle.x + fwdX * 4.2 + rightX * 3.1, 1.52, t.vehicle.z + fwdZ * 4.2 + rightZ * 3.1],
        [t.vehicle.x, 0.72, t.vehicle.z],
      )
      return t
    })
    const heroStats = await page.evaluate(() => window.__GAME_DEBUG__.sampleCanvasStats())
    const heroPath = path.join(outDir, '01-hero-3quarter.png')
    await page.screenshot({ path: heroPath })

    // 2. Low wheel-contact & material close-up.
    await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.getTelemetry()
      const yaw = t.vehicle.yaw
      const rightX = Math.cos(yaw)
      const rightZ = -Math.sin(yaw)
      dbg.setCamera(
        [t.vehicle.x + rightX * 4.4, 0.68, t.vehicle.z + rightZ * 4.4],
        [t.vehicle.x, 0.50, t.vehicle.z],
      )
    })
    const closeupPath = path.join(outDir, '02-closeup-detail.png')
    await page.screenshot({ path: closeupPath })

    // 3. Elevated Night overview (21.5h) showing starry HDR sky & headlight falloff beams.
    const nightTelemetry = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(21.5)
      const t = dbg.getTelemetry()
      dbg.setCamera([t.vehicle.x + 11, 12.5, t.vehicle.z + 18], [t.vehicle.x, 0.6, t.vehicle.z - 8])
      return t
    })
    const overviewPath = path.join(outDir, '03-overview.png')
    await page.screenshot({ path: overviewPath })

    // 4. 6-frame filmstrip: Day -> Golden Hour -> Drift smoke+skids -> Braking taillights -> Night headlights -> Reset.
    const filmstripFrames = []

    const f1 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setTimeOfDay(13.0)
      dbg.stepTicks(16, 2, 16)
      dbg.stepTicks(0, 2, 16)
      return dbg.useChaseCamera()
    })
    filmstripFrames.push({
      buffer: await page.screenshot(),
      label: 'Frame 1 · Day (13:00)',
      sublabel: `inst=${f1.instanceCount} | v=${f1.vehicle.speed.toFixed(1)} m/s`,
    })

    const f2 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(17.6)
      return dbg.stepTicks(1, 45, 16)
    })
    const idleInstances = f2.instanceCount
    filmstripFrames.push({
      buffer: await page.screenshot(),
      label: 'Frame 2 · Golden Hour Launch',
      sublabel: `tick=${f2.tick} | v=${f2.vehicle.speed.toFixed(1)} m/s | inst=${f2.instanceCount}`,
    })

    const f3 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      return dbg.stepTicks(5, 36, 16) // W+A drift -> dual smoke + skids
    })
    filmstripFrames.push({
      buffer: await page.screenshot(),
      label: 'Frame 3 · Drift Smoke + Skids',
      sublabel: `smoke=${f3.fx.activeSmoke} skid=${f3.fx.activeSkids} | slip=${f3.fx.tireSlip.toFixed(2)}`,
    })

    const f4 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      return dbg.stepTicks(2, 12, 16) // Hard brake taillights
    })
    filmstripFrames.push({
      buffer: await page.screenshot(),
      label: 'Frame 4 · Brake Taillights',
      sublabel: `brake=${f4.fx.braking} | v=${f4.vehicle.speed.toFixed(1)} m/s`,
    })

    const f5 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(21.5)
      return dbg.stepTicks(1, 10, 16) // Night headlights
    })
    filmstripFrames.push({
      buffer: await page.screenshot(),
      label: 'Frame 5 · Night Headlights',
      sublabel: `time=21:30 | hl=${f5.fx.headlightIntensity.toFixed(2)}`,
    })

    const f6 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.reset(42)
      dbg.setCamera([t.vehicle.x - 1.2, 2.35, t.vehicle.z + 8.6], [t.vehicle.x + 1.4, 0.9, t.vehicle.z - 0.5], 60)
      return t
    })
    filmstripFrames.push({
      buffer: await page.screenshot(),
      label: 'Frame 6 · Reset Clean',
      sublabel: `tick=${f6.tick} | smoke=${f6.fx.activeSmoke} skid=${f6.fx.activeSkids}`,
    })

    const filmstripPath = path.join(outDir, '04-filmstrip.png')
    await createFilmstrip(browser, filmstripFrames, filmstripPath, {
      cols: 3,
      tileWidth: 640,
      tileHeight: 360,
      title: '00-core-sandbox · Day → Golden → Drift → Brake → Night → Reset',
    })

    // 5. Optional baseline compare.
    const baselineHeroPath = path.join(baselinesDir, 'scenarios', '00-core-sandbox', '01-hero-3quarter.png')
    const compareOutPath = path.join(outDir, '05-baseline-compare.png')
    const baselineCompare = await createBaselineCompare(
      browser,
      baselineHeroPath,
      heroPath,
      compareOutPath,
      '00-core-sandbox / 01-hero-3quarter',
    )

    // Assertions.
    assert(
      heroStats.nonZeroRatio > 0.95 && heroStats.uniqueSampleColors >= 6,
      `Hero 3/4 canvas looks blank/flat: ${JSON.stringify(heroStats)}`,
    )
    assert(nightTelemetry.fx.headlightIntensity >= 0.99, `Expected night headlightIntensity >= 0.99, got ${nightTelemetry.fx.headlightIntensity}`)
    assertDeltaGreater(f3.instanceCount, idleInstances, 4, 'Drift smoke/skid instance delta')
    assert(f3.fx.activeSmoke >= 2, `Expected >= 2 active smoke puffs during drift, got ${f3.fx.activeSmoke}`)
    assert(f3.fx.activeSkids >= 4, `Expected >= 4 active skid marks during drift, got ${f3.fx.activeSkids}`)
    assert(f4.fx.braking === true, 'Expected braking=true in Frame 4')
    assert(f6.tick === 0 && f6.fx.activeSmoke === 0 && f6.fx.activeSkids === 0, 'Reset did not clear tick/FX pools cleanly')
    assert(!filmstripFrames[1].buffer.equals(filmstripFrames[2].buffer), 'Golden Launch and Drift frames are byte-identical')
    assert(!filmstripFrames[2].buffer.equals(filmstripFrames[4].buffer), 'Drift and Night frames are byte-identical')

    return {
      ok: true,
      budgetTier: budget.tier,
      presetStats,
      heroTelemetry,
      heroStats,
      driftDeltaInstances: f3.instanceCount - idleInstances,
      baselineCompare,
      artifacts: [
        'web/test-artifacts/scenarios/00-core-sandbox/01-hero-3quarter.png',
        'web/test-artifacts/scenarios/00-core-sandbox/02-closeup-detail.png',
        'web/test-artifacts/scenarios/00-core-sandbox/03-overview.png',
        'web/test-artifacts/scenarios/00-core-sandbox/04-filmstrip.png',
        ...(baselineCompare.hasBaseline
          ? ['web/test-artifacts/scenarios/00-core-sandbox/05-baseline-compare.png']
          : []),
      ],
    }
  },
}
