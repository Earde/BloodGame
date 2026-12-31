import fs from 'node:fs'
import path from 'node:path'
import {
  ARTIFACTS_DIR,
  DIST_DIR,
  WEB_ROOT,
  assert,
  assertBoxInFrame,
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
import { computeCalibrationSphereStats, computeRoughnessAovStats, computeZoneHistogram } from './lib/image-tools.mjs'

const OUT_DIR = path.join(ARTIFACTS_DIR, 'lookdev')
const REFS_DIR = path.resolve(WEB_ROOT, '..', 'docs', 'references')
const REF_HERO_PATH = path.join(REFS_DIR, 'ref-01-hero-3quarter.jpg')
const REF_CHASE_PATH = path.join(REFS_DIR, 'ref-02-chase-action.jpg')
const REF_OVERVIEW_PATH = path.join(REFS_DIR, 'ref-03-street-overview.jpg')

function assertBudget(tier, tel, budget) {
  assert(tel.drawCalls <= budget.maxDrawCalls, `Preset '${tier}' drawCalls ${tel.drawCalls} > ${budget.maxDrawCalls}`)
  assert(tel.triangles <= budget.maxTriangles, `Preset '${tier}' triangles ${tel.triangles} > ${budget.maxTriangles}`)
  assert(tel.textureVramMB <= budget.maxTextureVramMB, `Preset '${tier}' textureVramMB ${tel.textureVramMB} > ${budget.maxTextureVramMB}`)
}

function shotDist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

function shotYawDiff(posA, tgtA, posB, tgtB) {
  let d = Math.abs(Math.atan2(tgtA[0] - posA[0], tgtA[2] - posA[2]) - Math.atan2(tgtB[0] - posB[0], tgtB[2] - posB[2]))
  return d > Math.PI ? 2 * Math.PI - d : d
}

async function runShot(page, key, timeOfDay, tickSteps, fallbackFn) {
  return page.evaluate(({ k, tod, steps, fb }) => {
    const dbg = window.__GAME_DEBUG__
    dbg.reset(42)
    dbg.setQuality('medium')
    dbg.setTimeOfDay(tod)
    dbg.setRenderMode?.('beauty')
    dbg.setCalibrationRig?.(false)
    let t = dbg.getTelemetry()
    for (const [bits, count, dt] of steps) t = dbg.stepTicks(bits, count, dt)
    const shot = typeof dbg.getLookDevShots === 'function' ? dbg.getLookDevShots()[k] : null
    if (shot?.timeOfDay !== undefined) dbg.setTimeOfDay(shot.timeOfDay)
    const v = t.vehicle
    const fwdX = -Math.sin(v.yaw), fwdZ = -Math.cos(v.yaw)
    const rightX = Math.cos(v.yaw), rightZ = -Math.sin(v.yaw)
    const auto = new Function('v', 'fwdX', 'fwdZ', 'rightX', 'rightZ', fb)(v, fwdX, fwdZ, rightX, rightZ)
    const camPos = shot?.pos || auto.pos
    const camTarget = shot?.target || auto.target
    return { tel: dbg.setCamera(camPos, camTarget, shot?.fov), camPos, camTarget, car: v, fwdX, fwdZ, rightX, rightZ }
  }, { k: key, tod: timeOfDay, steps: tickSteps, fb: fallbackFn })
}

async function main() {
  assert(fs.existsSync(path.join(DIST_DIR, 'index.html')), `Missing built dist at ${DIST_DIR}. Run npm --prefix web run build first.`)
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

    // 0. Sample & assert low, medium, high, lowTwoCar, and mediumTwoCar budgets.
    const presetBudgets = {}
    for (const tier of ['low', 'medium', 'high']) {
      const tel = await page.evaluate((q) => {
        const dbg = window.__GAME_DEBUG__
        dbg.setPaused(true)
        dbg.reset(42)
        dbg.setTimeOfDay(17.6)
        dbg.setRenderMode?.('beauty')
        dbg.setCalibrationRig?.(false)
        return dbg.setQuality(q)
      }, tier)
      assertBudget(tier, tel, getActiveBudget(budgets, tier))
      presetBudgets[tier] = { drawCalls: tel.drawCalls, triangles: tel.triangles, textureVramMB: tel.textureVramMB }
    }
    const lowTwoCarTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setQuality('low')
      dbg.addPlayer(1)
      const tel = dbg.getTelemetry()
      dbg.removePlayer(1)
      return tel
    })
    assertBudget('lowTwoCar', lowTwoCarTel, getActiveBudget(budgets, 'low'))
    presetBudgets.lowTwoCar = { drawCalls: lowTwoCarTel.drawCalls, triangles: lowTwoCarTel.triangles, textureVramMB: lowTwoCarTel.textureVramMB }
    const twoCarTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setQuality('medium')
      dbg.addPlayer(1)
      const tel = dbg.getTelemetry()
      dbg.removePlayer(1)
      return tel
    })
    assertBudget('mediumTwoCar', twoCarTel, getActiveBudget(budgets, 'medium'))
    presetBudgets.mediumTwoCar = { drawCalls: twoCarTel.drawCalls, triangles: twoCarTel.triangles, textureVramMB: twoCarTel.textureVramMB }

    // 1. Golden Hour hero beauty shot (medium preset, settled idle pose).
    const heroState = await runShot(
      page, 'hero', 17.6, [[0, 4, 16]],
      'return { pos: [v.x + fwdX*4.8 + rightX*3.1, 1.42, v.z + fwdZ*4.8 + rightZ*3.1], target: [v.x + fwdX*1.1 + rightX*0.25, 0.85, v.z + fwdZ*1.1 + rightZ*0.25] }',
    )
    const readSubjectBox = async (fallbackCar) => page.evaluate((car) => {
      const dbg = window.__GAME_DEBUG__
      const s = typeof dbg.getLookDevSubject === 'function' ? dbg.getLookDevSubject() : null
      return {
        label: s?.label || 'vehicle',
        center: s?.center || [car.x, 0.72, car.z],
        halfExtents: s?.halfExtents || [0.95, 0.65, 2.25],
      }
    }, fallbackCar)
    const heroBox = await readSubjectBox(heroState.car)
    const heroFrame = await assertBoxInFrame(page, heroBox.center, heroBox.halfExtents, '01-golden-hero', 0.98, heroState.car.yaw)
    const heroLightingRects = await page.evaluate((car) => {
      const dbg = window.__GAME_DEBUG__
      const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
      const projectRect = (pts) => {
        let x0 = 1, y0 = 1, x1 = 0, y1 = 0
        for (const [x, y, z] of pts) {
          const p = dbg.projectWorldPoint(x, y, z)
          if (!p.inFront) continue
          const u = clamp01((p.ndcX + 1) * 0.5), v = clamp01((1 - p.ndcY) * 0.5)
          if (u < x0) x0 = u; if (u > x1) x1 = u; if (v < y0) y0 = v; if (v > y1) y1 = v
        }
        return x1 <= x0 || y1 <= y0 ? [0.35, 0.4, 0.65, 0.7] : [x0, y0, x1, y1]
      }
      const subject = typeof dbg.getLookDevSubject === 'function' ? dbg.getLookDevSubject() : null
      const [cx, cy, cz] = subject?.center || [car.x, 0.75, car.z]
      const [hx, hy, hz] = subject?.halfExtents || [0.85, 0.40, 1.85]
      const ge = subject?.groundExtent
      const gx = Array.isArray(ge) ? ge[0] : (ge ?? 6.0)
      const gz = Array.isArray(ge) ? ge[1] : (ge ?? 6.0)
      const heroPts = [], roadPts = [], groundY = Math.max(0.02, cy - hy)
      for (const sx of [-hx, hx]) for (const sy of [-hy, hy]) for (const sz of [-hz, hz]) heroPts.push([cx + sx, cy + sy, cz + sz])
      for (const sx of [-gx, gx]) for (const sz of [-gz, gz]) roadPts.push([cx + sx, groundY, cz + sz])
      const minClayLuma = typeof subject?.minClayLuma === 'number' && Number.isFinite(subject.minClayLuma)
        ? Math.max(0.25, subject.minClayLuma)
        : 0.40
      const minRoughnessStdDev = typeof subject?.minRoughnessStdDev === 'number' && Number.isFinite(subject.minRoughnessStdDev)
        ? Math.max(0.08, subject.minRoughnessStdDev)
        : 0.12
      return { label: subject?.label || 'vehicle', hero: projectRect(heroPts), road: projectRect(roadPts), minClayLuma, minRoughnessStdDev }
    }, heroState.car)
    const goldenPath = path.join(OUT_DIR, '01-golden-hero.png')
    const beautyBuf = await page.screenshot({ path: goldenPath })

    // AOV diagnostic passes at the exact hero camera angle.
    const hasAov = await page.evaluate(() => typeof window.__GAME_DEBUG__?.setRenderMode === 'function')
    let aovSheetWritten = false, clayBuf = null, roughnessBuf = null, aoBuf = null, albedoWritten = false, aoWritten = false
    if (hasAov) {
      const captureMode = async (mode, outFile = null) => {
        await page.evaluate((m) => window.__GAME_DEBUG__.setRenderMode(m), mode)
        await page.waitForTimeout(40)
        return page.screenshot(outFile ? { path: outFile } : undefined)
      }
      clayBuf = await captureMode('clay')
      const valueBuf = await captureMode('value')
      roughnessBuf = await captureMode('roughness')
      const normalBuf = await captureMode('normal', path.join(OUT_DIR, '07-normal-aov.png'))
      try { await captureMode('albedo', path.join(OUT_DIR, '08-albedo-aov.png')); albedoWritten = true } catch { /* pending 1A */ }
      try { aoBuf = await captureMode('ao', path.join(OUT_DIR, '09-ao-aov.png')); aoWritten = true } catch { /* pending 1A */ }
      await page.evaluate(() => window.__GAME_DEBUG__.setRenderMode('beauty'))
      await createAovContactSheet(browser, {
        referencePath: REF_HERO_PATH, beautyBuf, clayBuf, valueBuf, roughnessBuf, normalBuf,
        outPath: path.join(OUT_DIR, 'aov-contact-sheet.png'),
        title: 'BLOODGAME LOOKDEV — AOV DIAGNOSTICS (GOLDEN HOUR 17.6h)',
      })
      aovSheetWritten = true
    }

    // 2. Chase shot (slightly further right/back so VICE LOCKUP 04 signage isn't left-clipped).
    const chaseState = await runShot(
      page, 'chase', 17.6, [[16, 2, 16], [0, 2, 16], [1, 45, 16], [1 | 4, 32, 16]],
      'return { pos: [v.x - fwdX*7.6 + rightX*3.4, 2.0, v.z - fwdZ*7.6 + rightZ*3.4], target: [v.x + fwdX*2.0 - rightX*1.3, 0.90, v.z + fwdZ*2.0 - rightZ*1.3] }',
    )
    const chaseBox = await readSubjectBox(chaseState.tel.vehicle)
    const chaseFrame = await assertBoxInFrame(page, chaseBox.center, chaseBox.halfExtents, '02-chase-action', 0.98, chaseState.tel.vehicle.yaw)
    const chasePath = path.join(OUT_DIR, '02-chase-action.png')
    const chaseBuf = await page.screenshot({ path: chasePath })

    const overviewState = await runShot(
      page, 'overview', 17.6, [[0, 4, 16]],
      'return { pos: [v.x + 12.0, 10.5, v.z + 20.0], target: [v.x, 0.9, v.z - 6.0] }',
    )
    const overviewBox = await readSubjectBox(overviewState.tel.vehicle)
    const overviewFrame = await assertBoxInFrame(page, overviewBox.center, overviewBox.halfExtents, '03-street-overview', 0.98, overviewState.tel.vehicle.yaw)
    const overviewPath = path.join(OUT_DIR, '03-street-overview.png')
    const overviewBuf = await page.screenshot({ path: overviewPath })

    const nightState = await runShot(
      page, 'night', 21.5, [[0, 4, 16]],
      'return { pos: [-14.5, 11.5, 34.0], target: [6.5, 1.2, -10.0] }',
    )
    const nightPath = path.join(OUT_DIR, '04-night-street.png')
    await page.screenshot({ path: nightPath })

    const closeupState = await runShot(
      page, 'closeup', 17.6, [[0, 4, 16]],
      'return { pos: [v.x - fwdX*3.8 + rightX*3.0, 0.95, v.z - fwdZ*3.8 + rightZ*3.0], target: [v.x - fwdX*0.2, 0.65, v.z - fwdZ*0.2] }',
    )
    const closeupFrame = await assertInFrame(page, [closeupState.tel.vehicle.x, 0.7, closeupState.tel.vehicle.z], '05-closeup-car')
    const closeupPath = path.join(OUT_DIR, '05-closeup-car.png')
    await page.screenshot({ path: closeupPath })

    // 6. Calibration spheres on open flat asphalt clear of curb (-9.2m), hydrant & Ferrari.
    const hasCalib = await page.evaluate(() => typeof window.__GAME_DEBUG__?.setCalibrationRig === 'function')
    let calibrationStats = null
    if (hasCalib) {
      const calibRects = await page.evaluate(() => {
        const dbg = window.__GAME_DEBUG__
        dbg.reset(42); dbg.setQuality('medium'); dbg.setTimeOfDay(17.6); dbg.setRenderMode?.('beauty')
        const rigX = -5.2, rigZ = 16.5
        dbg.setCalibrationRig(true, rigX, 0.0, rigZ)
        dbg.setCamera([rigX + 0.2, 1.48, rigZ + 5.8], [rigX, 0.72, rigZ], 48)
        const projSphere = (ox, oy, oz, r) => {
          const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v)
          let x0 = 1, y0 = 1, x1 = 0, y1 = 0
          for (const dx of [-r, r]) for (const dy of [-r, r]) {
            const p = dbg.projectWorldPoint(rigX + ox + dx, oy + dy, rigZ + oz)
            if (!p.inFront) continue
            const u = clamp01((p.ndcX + 1) * 0.5), v = clamp01((1 - p.ndcY) * 0.5)
            if (u < x0) x0 = u; if (u > x1) x1 = u; if (v < y0) y0 = v; if (v > y1) y1 = v
          }
          return x1 <= x0 || y1 <= y0 ? [0.4, 0.4, 0.6, 0.6] : [x0, y0, x1, y1]
        }
        return { grey: projSphere(-0.45, 0.87, 0.0, 0.14), chrome: projSphere(-1.35, 0.87, 0.0, 0.28) }
      })
      await page.waitForTimeout(40)
      const calibBuf = await page.screenshot({ path: path.join(OUT_DIR, '06-calibration.png') })
      calibrationStats = await computeCalibrationSphereStats(browser, calibBuf, calibRects.grey, calibRects.chrome)
      await page.evaluate(() => window.__GAME_DEBUG__.setCalibrationRig(false))
    }

    await createReferenceTriptychCompare(browser, {
      refPaths: [REF_HERO_PATH, REF_CHASE_PATH, REF_OVERVIEW_PATH],
      liveBufs: [beautyBuf, chaseBuf, overviewBuf],
      labels: ['01-golden-hero', '02-chase-action', '03-street-overview'],
      outPath: path.join(OUT_DIR, 'ref-triptych-compare.png'),
      title: 'BLOODGAME LOOKDEV — 3×2 REFERENCE VS LIVE TRIPTYCH (17.6h MEDIUM)',
    })

    await page.evaluate(() => { window.__GAME_DEBUG__?.setRenderMode?.('beauty'); window.__GAME_DEBUG__?.setCalibrationRig?.(false) })

    const shotPaths = { hero: goldenPath, chase: chasePath, overview: overviewPath, closeup: closeupPath, night: nightPath }
    const shotMetrics = {}
    for (const [k, p] of Object.entries(shotPaths)) {
      const m = await computeImageMetrics(browser, p)
      shotMetrics[k] = {
        meanLuminance: m.meanLuminance, luminanceContrast: m.luminanceContrast, edgeDensity: m.edgeDensity,
        colorEntropyBits: m.colorEntropyBits, dominantColorShare: m.dominantColorShare,
        zoneHistogram: await computeZoneHistogram(browser, p),
      }
    }

    const imageMetrics = await computeImageMetrics(browser, goldenPath)
    const referenceMetrics = fs.existsSync(REF_HERO_PATH) ? await computeImageMetrics(browser, REF_HERO_PATH) : null
    const edgeDensityRatio = referenceMetrics && referenceMetrics.edgeDensity > 0
      ? Number((imageMetrics.edgeDensity / referenceMetrics.edgeDensity).toFixed(4))
      : null
    const roughnessAov = roughnessBuf ? await computeRoughnessAovStats(browser, roughnessBuf) : null
    const aoAov = aoBuf ? await computeZoneHistogram(browser, aoBuf) : null
    const aoMetrics = aoBuf ? await computeImageMetrics(browser, path.join(OUT_DIR, '09-ao-aov.png')) : null
    const aoAovStats = aoAov && aoMetrics
      ? {
          meanLuminance: aoMetrics.meanLuminance,
          luminanceContrast: aoMetrics.luminanceContrast,
          p10: aoAov.p10,
          occludedRatio: Number((1.0 - aoAov.clippedWhiteRatio).toFixed(4)),
          clippedWhiteRatio: aoAov.clippedWhiteRatio,
        }
      : null
    const budgetHeadroom = {}
    for (const [tierKey, val] of Object.entries(presetBudgets)) {
      const baseTier = tierKey.startsWith('low') ? 'low' : tierKey.startsWith('medium') ? 'medium' : 'high'
      const cap = getActiveBudget(budgets, baseTier)
      budgetHeadroom[tierKey] = {
        drawPct: Number(((val.drawCalls / cap.maxDrawCalls) * 100).toFixed(1)),
        triPct: Number(((val.triangles / cap.maxTriangles) * 100).toFixed(1)),
        vramPct: Number(((val.textureVramMB / cap.maxTextureVramMB) * 100).toFixed(1)),
      }
    }
    const beautyHero = await computeRegionLightingMetrics(browser, goldenPath, heroLightingRects.hero)
    const beautyRoad = await computeRegionLightingMetrics(browser, goldenPath, heroLightingRects.road)
    const clayHero = clayBuf ? await computeRegionLightingMetrics(browser, clayBuf, heroLightingRects.hero) : null
    const clayRoad = clayBuf ? await computeRegionLightingMetrics(browser, clayBuf, heroLightingRects.road) : null
    const heroShadowBuried = clayHero
      ? clayHero.meanLuminance < heroLightingRects.minClayLuma ||
        (clayHero.warmCoolDelta < -0.04 &&
          (!clayRoad || clayHero.warmCoolDelta - clayRoad.warmCoolDelta < 0.01))
      : beautyHero.meanLuminance < 0.14 && beautyHero.highlightRatio < 0.02

    const camDist = shotDist(heroState.camPos, chaseState.camPos)
    const camYawDelta = shotYawDiff(heroState.camPos, heroState.camTarget, chaseState.camPos, chaseState.camTarget)
    const cameraDistinctness = {
      distanceMeters: Number(camDist.toFixed(3)),
      yawDeltaRad: Number(camYawDelta.toFixed(4)),
      passed: camDist >= 2.0 || camYawDelta >= 0.35,
    }
    const gates = {
      heroShadowNotBuried: heroShadowBuried === false,
      roughnessStdDev: roughnessAov ? roughnessAov.stdDev >= heroLightingRects.minRoughnessStdDev : false,
      aoAovValid: aoAovStats ? aoAovStats.meanLuminance >= 0.45 && aoAovStats.meanLuminance <= 0.96 && aoAovStats.occludedRatio >= 0.12 && aoAovStats.p10 <= 0.88 : true,
      heroCrushedBlack: shotMetrics.hero.zoneHistogram.crushedBlackRatio < 0.08,
      heroClippedWhite: shotMetrics.hero.zoneHistogram.clippedWhiteRatio < 0.10,
      cameraDistinctness: cameraDistinctness.passed,
      calibGreyRange: calibrationStats ? calibrationStats.grey.meanLuma >= 0.16 && calibrationStats.grey.meanLuma <= 0.70 : true,
      calibChromeContrast: calibrationStats ? calibrationStats.chrome.chromeContrast >= 0.20 : true,
    }
    const failedGates = Object.entries(gates).filter(([, pass]) => !pass).map(([name]) => name)
    const ok = errors.consoleErrors.length === 0 && errors.pageErrors.length === 0 && errors.failedRequests.length === 0 && failedGates.length === 0
    const metrics = {
      ok, gates, failedGates, presetBudgets, budgetHeadroom, aoAovStats,
      golden: { drawCalls: heroState.tel.drawCalls, triangles: heroState.tel.triangles, textureVramMB: heroState.tel.textureVramMB },
      chase: { drawCalls: chaseState.tel.drawCalls, triangles: chaseState.tel.triangles, activeSmoke: chaseState.tel.fx?.activeSmoke ?? 0, activeSkids: chaseState.tel.fx?.activeSkids ?? 0, tireSlip: chaseState.tel.fx?.tireSlip ?? 0 },
      overview: { drawCalls: overviewState.tel.drawCalls, triangles: overviewState.tel.triangles },
      night: { drawCalls: nightState.tel.drawCalls, triangles: nightState.tel.triangles, headlightIntensity: nightState.tel.fx?.headlightIntensity ?? 0 },
      closeup: { drawCalls: closeupState.tel.drawCalls, triangles: closeupState.tel.triangles, braking: closeupState.tel.fx?.braking ?? false },
      framing: { hero: heroFrame, chase: chaseFrame, overview: overviewFrame, closeup: closeupFrame },
      cameraDistinctness, roughnessAov, calibrationStats, shotMetrics,
      heroLighting: { subject: heroLightingRects.label, beautyHero, beautyRoad, clayHero, clayRoad, heroShadowBuried },
      referenceMetrics,
      edgeDensityRatio,
      imageMetrics, errors,
    }
    const artifacts = [
      'web/test-artifacts/lookdev/01-golden-hero.png', 'web/test-artifacts/lookdev/02-chase-action.png',
      'web/test-artifacts/lookdev/03-street-overview.png', 'web/test-artifacts/lookdev/04-night-street.png',
      'web/test-artifacts/lookdev/05-closeup-car.png',
      ...(hasCalib ? ['web/test-artifacts/lookdev/06-calibration.png'] : []),
      ...(aovSheetWritten ? ['web/test-artifacts/lookdev/07-normal-aov.png'] : []),
      ...(albedoWritten ? ['web/test-artifacts/lookdev/08-albedo-aov.png'] : []),
      ...(aoWritten ? ['web/test-artifacts/lookdev/09-ao-aov.png'] : []),
      ...(aovSheetWritten ? ['web/test-artifacts/lookdev/aov-contact-sheet.png'] : []),
      'web/test-artifacts/lookdev/ref-triptych-compare.png',
    ]
    fs.writeFileSync(path.join(OUT_DIR, 'metrics.json'), JSON.stringify(metrics, null, 2))
    console.log(JSON.stringify({ ...metrics, artifacts }, null, 2))
    assert(errors.consoleErrors.length === 0 && errors.pageErrors.length === 0 && errors.failedRequests.length === 0, `Lookdev encountered errors: ${JSON.stringify(errors)}`)
    assert(failedGates.length === 0, `Lookdev quantitative gates failed: ${failedGates.join(', ')}`)
    await context.close()
  } finally {
    if (browser) await browser.close()
    server.close()
  }
}

main().catch((err) => { console.error(err); process.exit(1) })
