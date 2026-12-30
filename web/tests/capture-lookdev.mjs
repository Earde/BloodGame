import fs from 'node:fs'
import path from 'node:path'
import {
  ARTIFACTS_DIR,
  DIST_DIR,
  WEB_ROOT,
  assert,
  assertInFrame,
  attachErrorListeners,
  computeImageMetrics,
  computeRegionLightingMetrics,
  createAovContactSheet,
  createReferenceTriptychCompare,
  getActiveBudget,
  launchBrowser,
  loadPerfBudgets,
  startStaticServer,
} from './lib/harness.mjs'

const OUT_DIR = path.join(ARTIFACTS_DIR, 'lookdev')
const REFS_DIR = path.resolve(WEB_ROOT, '..', 'docs', 'references')
const REF_HERO_PATH = path.join(REFS_DIR, 'ref-01-hero-3quarter.jpg')
const REF_CHASE_PATH = path.join(REFS_DIR, 'ref-02-chase-action.jpg')
const REF_OVERVIEW_PATH = path.join(REFS_DIR, 'ref-03-street-overview.jpg')

function assertBudget(tier, tel, budget) {
  assert(tel.drawCalls <= budget.maxDrawCalls, `Preset '${tier}' drawCalls ${tel.drawCalls} > ${budget.maxDrawCalls}`)
  assert(tel.triangles <= budget.maxTriangles, `Preset '${tier}' triangles ${tel.triangles} > ${budget.maxTriangles}`)
  assert(
    tel.textureVramMB <= budget.maxTextureVramMB,
    `Preset '${tier}' textureVramMB ${tel.textureVramMB} > ${budget.maxTextureVramMB}`,
  )
}

async function main() {
  assert(
    fs.existsSync(path.join(DIST_DIR, 'index.html')),
    `Missing built dist at ${DIST_DIR}. Run npm --prefix web run build first.`,
  )
  fs.mkdirSync(OUT_DIR, { recursive: true })

  const budgets = loadPerfBudgets()
  const { server, url } = await startStaticServer(DIST_DIR)
  let browser
  const errors = { consoleErrors: [], pageErrors: [], failedRequests: [] }

  try {
    browser = await launchBrowser()
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const page = await context.newPage()
    attachErrorListeners(page, 'lookdev', errors)

    await page.goto(`${url}?mode=solo`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => Boolean(window.__GAME_DEBUG__?.ready), undefined, { timeout: 20000 })

    // 0. Sample & assert low, medium, high, and mediumTwoCar budgets.
    const presetBudgets = {}
    for (const tier of ['low', 'medium', 'high']) {
      const budget = getActiveBudget(budgets, tier)
      const tel = await page.evaluate((q) => {
        const dbg = window.__GAME_DEBUG__
        dbg.setPaused(true)
        dbg.reset(42)
        dbg.setTimeOfDay(17.6)
        dbg.setRenderMode?.('beauty')
        dbg.setCalibrationRig?.(false)
        return dbg.setQuality(q)
      }, tier)
      assertBudget(tier, tel, budget)
      presetBudgets[tier] = {
        drawCalls: tel.drawCalls,
        triangles: tel.triangles,
        textureVramMB: tel.textureVramMB,
      }
    }

    const mediumBudget = getActiveBudget(budgets, 'medium')
    const twoCarTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setQuality('medium')
      dbg.addPlayer(1)
      const tel = dbg.getTelemetry()
      dbg.removePlayer(1)
      return tel
    })
    assertBudget('mediumTwoCar', twoCarTel, mediumBudget)
    presetBudgets.mediumTwoCar = {
      drawCalls: twoCarTel.drawCalls,
      triangles: twoCarTel.triangles,
      textureVramMB: twoCarTel.textureVramMB,
    }

    // 1. Golden Hour (17.6h) front-3/4 hero beauty shot (medium default preset).
    const heroState = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      dbg.setQuality('medium')
      dbg.reset(42)
      dbg.setTimeOfDay(17.6)
      dbg.setRenderMode?.('beauty')
      dbg.setCalibrationRig?.(false)
      const t = dbg.stepTicks(1, 20, 16)
      const fwdX = -Math.sin(t.vehicle.yaw)
      const fwdZ = -Math.cos(t.vehicle.yaw)
      const rightX = Math.cos(t.vehicle.yaw)
      const rightZ = -Math.sin(t.vehicle.yaw)
      const camPos = [
        t.vehicle.x + fwdX * 4.8 + rightX * 3.1,
        1.42,
        t.vehicle.z + fwdZ * 4.8 + rightZ * 3.1,
      ]
      const camTarget = [t.vehicle.x + fwdX * 1.1 + rightX * 0.25, 0.85, t.vehicle.z + fwdZ * 1.1 + rightZ * 0.25]
      const tel = dbg.setCamera(camPos, camTarget)
      return { tel, camPos, camTarget, car: t.vehicle, fwdX, fwdZ, rightX, rightZ }
    })
    const heroFrame = await assertInFrame(page, [heroState.car.x, 0.7, heroState.car.z], '01-golden-hero')
    const heroLightingRects = await page.evaluate((car) => {
      const dbg = window.__GAME_DEBUG__
      const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
      const projectRect = (pts) => {
        let x0 = 1, y0 = 1, x1 = 0, y1 = 0
        for (const [x, y, z] of pts) {
          const p = dbg.projectWorldPoint(x, y, z)
          if (!p.inFront) continue
          const u = clamp01((p.ndcX + 1) * 0.5)
          const v = clamp01((1 - p.ndcY) * 0.5)
          if (u < x0) x0 = u
          if (u > x1) x1 = u
          if (v < y0) y0 = v
          if (v > y1) y1 = v
        }
        if (x1 <= x0 || y1 <= y0) return [0.35, 0.4, 0.65, 0.7]
        return [x0, y0, x1, y1]
      }
      const subject = typeof dbg.getLookDevSubject === 'function'
        ? dbg.getLookDevSubject()
        : null
      const label = subject?.label || 'vehicle'
      const [cx, cy, cz] = subject?.center || [car.x, 0.75, car.z]
      const [hx, hy, hz] = subject?.halfExtents || [0.85, 0.40, 1.85]
      const [gx, gz] = subject?.groundExtent || [3.5, 4.5]
      const heroPts = []
      for (const sx of [-hx, hx]) {
        for (const sy of [-hy, hy]) {
          for (const sz of [-hz, hz]) heroPts.push([cx + sx, cy + sy, cz + sz])
        }
      }
      const groundY = Math.max(0.02, cy - hy)
      const roadPts = []
      for (const sx of [-gx, gx]) {
        for (const sz of [-gz, gz]) roadPts.push([cx + sx, groundY, cz + sz])
      }
      return { label, hero: projectRect(heroPts), road: projectRect(roadPts) }
    }, heroState.car)
    const goldenPath = path.join(OUT_DIR, '01-golden-hero.png')
    const beautyBuf = await page.screenshot({ path: goldenPath })

    // AOV diagnostic passes at the exact hero camera angle.
    const hasAov = await page.evaluate(() => typeof window.__GAME_DEBUG__?.setRenderMode === 'function')
    let aovSheetWritten = false
    let clayBuf = null
    if (hasAov) {
      const captureMode = async (mode) => {
        await page.evaluate((m) => window.__GAME_DEBUG__.setRenderMode(m), mode)
        await page.waitForTimeout(40)
        return page.screenshot()
      }
      clayBuf = await captureMode('clay')
      const valueBuf = await captureMode('value')
      const roughnessBuf = await captureMode('roughness')
      await page.evaluate(() => window.__GAME_DEBUG__.setRenderMode('beauty'))
      await createAovContactSheet(browser, {
        referencePath: REF_HERO_PATH,
        beautyBuf,
        clayBuf,
        valueBuf,
        roughnessBuf,
        outPath: path.join(OUT_DIR, 'aov-contact-sheet.png'),
        title: 'BLOODGAME LOOKDEV — AOV DIAGNOSTICS (GOLDEN HOUR 17.6h)',
      })
      aovSheetWritten = true
    }

    // 2. Golden Hour (17.6h) rear-3/4 dynamic chase action with drift, motion & smoke.
    const chaseTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setQuality('medium')
      dbg.setTimeOfDay(17.6)
      dbg.setRenderMode?.('beauty')
      dbg.setCalibrationRig?.(false)
      dbg.stepTicks(1, 35, 16)
      dbg.stepTicks(1 | 4, 28, 16)
      const t = dbg.stepTicks(1 | 4, 12, 16)
      const fwdX = -Math.sin(t.vehicle.yaw)
      const fwdZ = -Math.cos(t.vehicle.yaw)
      const rightX = Math.cos(t.vehicle.yaw)
      const rightZ = -Math.sin(t.vehicle.yaw)
      return dbg.setCamera(
        [t.vehicle.x - fwdX * 6.2 + rightX * 2.1, 1.85, t.vehicle.z - fwdZ * 6.2 + rightZ * 2.1],
        [t.vehicle.x + fwdX * 2.5, 0.85, t.vehicle.z + fwdZ * 2.5],
      )
    })
    const chaseFrame = await assertInFrame(page, [chaseTel.vehicle.x, 0.7, chaseTel.vehicle.z], '02-chase-action')
    const chaseBuf = await page.screenshot({ path: path.join(OUT_DIR, '02-chase-action.png') })

    // 3. Golden Hour (17.6h) elevated street overview.
    const overviewTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setQuality('medium')
      dbg.setTimeOfDay(17.6)
      const t = dbg.stepTicks(1, 18, 16)
      return dbg.setCamera([t.vehicle.x + 12.0, 10.5, t.vehicle.z + 20.0], [t.vehicle.x, 0.9, t.vehicle.z - 6.0])
    })
    const overviewFrame = await assertInFrame(page, [overviewTel.vehicle.x, 0.7, overviewTel.vehicle.z], '03-street-overview')
    const overviewBuf = await page.screenshot({ path: path.join(OUT_DIR, '03-street-overview.png') })

    // 4. Night (21.5h) street view.
    const nightTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setTimeOfDay(21.5)
      dbg.stepTicks(1, 12, 16)
      return dbg.setCamera([-14.5, 11.5, 34.0], [6.5, 1.2, -10.0])
    })
    await page.screenshot({ path: path.join(OUT_DIR, '04-night-street.png') })

    // 5. Golden Hour (17.6h) rear-right 3/4 braking close-up.
    const closeupTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setQuality('medium')
      dbg.setTimeOfDay(17.6)
      dbg.stepTicks(1, 20, 16)
      const t = dbg.stepTicks(2, 6, 16) // INPUT_BRAKE = 2
      const fwdX = -Math.sin(t.vehicle.yaw)
      const fwdZ = -Math.cos(t.vehicle.yaw)
      const rightX = Math.cos(t.vehicle.yaw)
      const rightZ = -Math.sin(t.vehicle.yaw)
      return dbg.setCamera(
        [t.vehicle.x - fwdX * 3.8 + rightX * 3.0, 0.95, t.vehicle.z - fwdZ * 3.8 + rightZ * 3.0],
        [t.vehicle.x - fwdX * 0.2, 0.65, t.vehicle.z - fwdZ * 0.2],
      )
    })
    const closeupFrame = await assertInFrame(page, [closeupTel.vehicle.x, 0.7, closeupTel.vehicle.z], '05-closeup-car')
    await page.screenshot({ path: path.join(OUT_DIR, '05-closeup-car.png') })

    // 6. Calibration spheres beside the hero car (Golden Hour 17.6h).
    const hasCalib = await page.evaluate(() => typeof window.__GAME_DEBUG__?.setCalibrationRig === 'function')
    if (hasCalib) {
      await page.evaluate(({ car, rightX, rightZ, camPos }) => {
        const dbg = window.__GAME_DEBUG__
        dbg.reset(42)
        dbg.setQuality('medium')
        dbg.setTimeOfDay(17.6)
        dbg.setRenderMode?.('beauty')
        const t = dbg.stepTicks(1, 20, 16)
        dbg.setCalibrationRig(true, t.vehicle.x + rightX * 3.0, 0.0, t.vehicle.z + rightZ * 3.0)
        dbg.setCamera(
          [camPos[0] + rightX * 1.4, camPos[1] + 0.25, camPos[2] + rightZ * 1.4],
          [t.vehicle.x + rightX * 1.45, 0.85, t.vehicle.z + rightZ * 1.45],
        )
        void car
      }, heroState)
      await page.waitForTimeout(40)
      await page.screenshot({ path: path.join(OUT_DIR, '06-calibration.png') })
      await page.evaluate(() => window.__GAME_DEBUG__.setCalibrationRig(false))
    }

    // 3x2 Reference vs Live triptych compare.
    await createReferenceTriptychCompare(browser, {
      refPaths: [REF_HERO_PATH, REF_CHASE_PATH, REF_OVERVIEW_PATH],
      liveBufs: [beautyBuf, chaseBuf, overviewBuf],
      labels: ['01-golden-hero', '02-chase-action', '03-street-overview'],
      outPath: path.join(OUT_DIR, 'ref-triptych-compare.png'),
      title: 'BLOODGAME LOOKDEV — 3×2 REFERENCE VS LIVE TRIPTYCH (17.6h MEDIUM)',
    })

    // Ensure clean state restoration after capture.
    await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg?.setRenderMode?.('beauty')
      dbg?.setCalibrationRig?.(false)
    })

    const imageMetrics = await computeImageMetrics(browser, goldenPath)
    const beautyHero = await computeRegionLightingMetrics(browser, goldenPath, heroLightingRects.hero)
    const beautyRoad = await computeRegionLightingMetrics(browser, goldenPath, heroLightingRects.road)
    const clayHero = clayBuf ? await computeRegionLightingMetrics(browser, clayBuf, heroLightingRects.hero) : null
    const clayRoad = clayBuf ? await computeRegionLightingMetrics(browser, clayBuf, heroLightingRects.road) : null
    const heroShadowBuried = clayHero
      ? clayHero.meanLuminance < 0.40 || clayHero.warmCoolDelta < -0.04
      : beautyHero.meanLuminance < 0.14 && beautyHero.highlightRatio < 0.02
    const heroLighting = {
      subject: heroLightingRects.label,
      beautyHero,
      beautyRoad,
      clayHero,
      clayRoad,
      heroShadowBuried,
    }
    const referenceMetrics = fs.existsSync(REF_HERO_PATH)
      ? await computeImageMetrics(browser, REF_HERO_PATH)
      : null

    const artifacts = [
      'web/test-artifacts/lookdev/01-golden-hero.png',
      'web/test-artifacts/lookdev/02-chase-action.png',
      'web/test-artifacts/lookdev/03-street-overview.png',
      'web/test-artifacts/lookdev/04-night-street.png',
      'web/test-artifacts/lookdev/05-closeup-car.png',
      ...(hasCalib ? ['web/test-artifacts/lookdev/06-calibration.png'] : []),
      ...(aovSheetWritten ? ['web/test-artifacts/lookdev/aov-contact-sheet.png'] : []),
      'web/test-artifacts/lookdev/ref-triptych-compare.png',
    ]

    const ok =
      errors.consoleErrors.length === 0 &&
      errors.pageErrors.length === 0 &&
      errors.failedRequests.length === 0

    const metrics = {
      ok,
      presetBudgets,
      golden: {
        drawCalls: heroState.tel.drawCalls,
        triangles: heroState.tel.triangles,
        textureVramMB: heroState.tel.textureVramMB,
      },
      chase: {
        drawCalls: chaseTel.drawCalls,
        triangles: chaseTel.triangles,
        activeSmoke: chaseTel.fx?.activeSmoke ?? 0,
        activeSkids: chaseTel.fx?.activeSkids ?? 0,
        tireSlip: chaseTel.fx?.tireSlip ?? 0,
      },
      overview: {
        drawCalls: overviewTel.drawCalls,
        triangles: overviewTel.triangles,
      },
      night: {
        drawCalls: nightTel.drawCalls,
        triangles: nightTel.triangles,
        headlightIntensity: nightTel.fx?.headlightIntensity ?? 0,
      },
      closeup: {
        drawCalls: closeupTel.drawCalls,
        triangles: closeupTel.triangles,
        braking: closeupTel.fx?.braking ?? false,
      },
      framing: {
        hero: heroFrame,
        chase: chaseFrame,
        overview: overviewFrame,
        closeup: closeupFrame,
      },
      heroLighting,
      referenceMetrics,
      imageMetrics,
      errors,
    }
    fs.writeFileSync(path.join(OUT_DIR, 'metrics.json'), JSON.stringify(metrics, null, 2))
    console.log(JSON.stringify({ ...metrics, artifacts }, null, 2))
    assert(ok, `Lookdev encountered errors: ${JSON.stringify(errors)}`)
    await context.close()
  } finally {
    if (browser) await browser.close()
    server.close()
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
