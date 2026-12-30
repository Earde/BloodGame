import fs from 'node:fs'
import path from 'node:path'
import {
  ARTIFACTS_DIR,
  DIST_DIR,
  WEB_ROOT,
  assert,
  attachErrorListeners,
  computeImageMetrics,
  createAovContactSheet,
  launchBrowser,
  startStaticServer,
} from './lib/harness.mjs'

const OUT_DIR = path.join(ARTIFACTS_DIR, 'lookdev')
const REF_HERO_PATH = path.resolve(WEB_ROOT, '..', 'docs', 'references', 'ref-01-hero-3quarter.jpg')

async function main() {
  assert(
    fs.existsSync(path.join(DIST_DIR, 'index.html')),
    `Missing built dist at ${DIST_DIR}. Run npm --prefix web run build first.`,
  )
  fs.mkdirSync(OUT_DIR, { recursive: true })

  const { server, url } = await startStaticServer(DIST_DIR)
  let browser
  const errors = { consoleErrors: [], pageErrors: [], failedRequests: [] }

  try {
    browser = await launchBrowser()
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const page = await context.newPage()
    attachErrorListeners(page, 'lookdev', errors)

    await page.goto(`${url}?mode=solo`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => Boolean(window.__GAME_DEBUG__?.ready), { timeout: 20000 })

    // 1. Golden Hour (17.6h) front 3/4 Ferrari hero beauty shot (ref-01-hero-3quarter.jpg angle).
    const heroState = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      dbg.setQuality('high')
      dbg.reset(42)
      if (typeof dbg.setTimeOfDay === 'function') dbg.setTimeOfDay(17.6)
      if (typeof dbg.setRenderMode === 'function') dbg.setRenderMode('beauty')
      if (typeof dbg.setCalibrationRig === 'function') dbg.setCalibrationRig(false)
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
      const camTarget = [t.vehicle.x + 0.4, 0.9, t.vehicle.z - 2.0]
      const tel = dbg.setCamera(camPos, camTarget)
      return { tel, camPos, camTarget, car: t.vehicle, rightX, rightZ }
    })
    const goldenPath = path.join(OUT_DIR, '01-golden-hero.png')
    const beautyBuf = await page.screenshot({ path: goldenPath })

    // Capture AOV diagnostic passes at the exact hero camera angle.
    const hasAov = await page.evaluate(() => typeof window.__GAME_DEBUG__?.setRenderMode === 'function')
    let aovSheetWritten = false
    if (hasAov) {
      const captureMode = async (mode) => {
        await page.evaluate((m) => {
          window.__GAME_DEBUG__.setRenderMode(m)
        }, mode)
        await page.waitForTimeout(40)
        return page.screenshot()
      }
      const clayBuf = await captureMode('clay')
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

    // 2. Calibration Rig shot beside the hero car (Golden Hour 17.6h).
    const hasCalib = await page.evaluate(() => typeof window.__GAME_DEBUG__?.setCalibrationRig === 'function')
    if (hasCalib) {
      await page.evaluate(({ car, rightX, rightZ, camPos, camTarget }) => {
        const dbg = window.__GAME_DEBUG__
        dbg.setRenderMode?.('beauty')
        dbg.setCalibrationRig(true, car.x + rightX * 3.0, 0.0, car.z + rightZ * 3.0)
        dbg.setCamera(
          [camPos[0] + rightX * 1.4, camPos[1] + 0.25, camPos[2] + rightZ * 1.4],
          [car.x + rightX * 1.45, 0.85, car.z + rightZ * 1.45],
        )
        void camTarget
      }, heroState)
      await page.waitForTimeout(40)
      await page.screenshot({ path: path.join(OUT_DIR, '05-calibration.png') })
      await page.evaluate(() => window.__GAME_DEBUG__.setCalibrationRig(false))
    }

    // 3. Rear-left close-up with braking active to verify taillight glow, rims, fender normals, and ground contact shadow.
    const closeupTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.stepTicks(2, 6, 16) // INPUT_BRAKE = 2
      return dbg.setCamera(
        [t.vehicle.x - 3.6, 0.92, t.vehicle.z + 3.4],
        [t.vehicle.x - 0.5, 0.65, t.vehicle.z + 0.3],
      )
    })
    await page.screenshot({ path: path.join(OUT_DIR, '02-closeup-car.png') })

    // 4. Night (21.5h) streetlamp corridor overview.
    const nightTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      if (typeof dbg.setTimeOfDay === 'function') dbg.setTimeOfDay(21.5)
      dbg.stepTicks(1, 12, 16)
      return dbg.setCamera([-14.5, 11.5, 34.0], [6.5, 1.2, -10.0])
    })
    await page.screenshot({ path: path.join(OUT_DIR, '03-night-street.png') })

    // 5. Golden Hour VFX action shot: drift/brake smoke & skids (plus hydrant burst when world supports hydrants).
    const vfxTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      if (typeof dbg.setTimeOfDay === 'function') dbg.setTimeOfDay(17.6)
      const initial = dbg.getTelemetry()
      const hasHydrants = initial.world?.hydrantsBroken !== undefined

      const driveTo = (tx, tz, maxTicks, shoot, done) => {
        let t = dbg.getTelemetry()
        for (let i = 0; i < maxTicks; i++) {
          const dx = tx - t.vehicle.x
          const dz = tz - t.vehicle.z
          const dist = Math.hypot(dx, dz)
          const desiredYaw = Math.atan2(-dx, -dz)
          let diff = desiredYaw - t.vehicle.yaw
          while (diff > Math.PI) diff -= Math.PI * 2
          while (diff < -Math.PI) diff += Math.PI * 2
          let bits = 1
          if (diff > 0.05) bits |= 4
          else if (diff < -0.05) bits |= 8
          if (shoot && Math.abs(diff) < 0.2 && dist < 30.0) bits |= 16
          t = dbg.stepTicks(bits, 1, 16)
          if (done(t)) return t
        }
        return t
      }

      if (hasHydrants) {
        driveTo(-7.95, 10.5, 220, true, (c) => (c.world?.hydrantsBroken ?? 0) >= 1)
      } else {
        dbg.stepTicks(1, 35, 16)
      }
      dbg.stepTicks(1 | 4, 24, 16)
      const t = dbg.stepTicks(2 | 8, 22, 16)
      if (hasHydrants) {
        return dbg.setCamera([-2.0, 3.6, 20.5], [-8.2, 1.1, 10.5])
      }
      return dbg.setCamera(
        [t.vehicle.x + 6.5, 2.8, t.vehicle.z + 7.2],
        [t.vehicle.x, 0.8, t.vehicle.z - 1.5],
      )
    })
    await page.screenshot({ path: path.join(OUT_DIR, '04-vfx-action.png') })

    // Ensure clean state restoration after capture.
    await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg?.setRenderMode?.('beauty')
      dbg?.setCalibrationRig?.(false)
    })

    const imageMetrics = await computeImageMetrics(browser, goldenPath)
    const artifacts = [
      'web/test-artifacts/lookdev/01-golden-hero.png',
      'web/test-artifacts/lookdev/02-closeup-car.png',
      'web/test-artifacts/lookdev/03-night-street.png',
      'web/test-artifacts/lookdev/04-vfx-action.png',
    ]
    if (hasCalib) artifacts.push('web/test-artifacts/lookdev/05-calibration.png')
    if (aovSheetWritten) artifacts.push('web/test-artifacts/lookdev/aov-contact-sheet.png')

    const summary = {
      ok:
        errors.consoleErrors.length === 0 &&
        errors.pageErrors.length === 0 &&
        errors.failedRequests.length === 0,
      golden: {
        drawCalls: heroState.tel.drawCalls,
        triangles: heroState.tel.triangles,
        textureVramMB: heroState.tel.textureVramMB,
      },
      imageMetrics,
      closeup: {
        drawCalls: closeupTel.drawCalls,
        triangles: closeupTel.triangles,
        braking: closeupTel.fx?.braking ?? false,
      },
      night: {
        drawCalls: nightTel.drawCalls,
        triangles: nightTel.triangles,
        lampsLit: nightTel.world?.lampsLit ?? 0,
      },
      vfx: {
        drawCalls: vfxTel.drawCalls,
        triangles: vfxTel.triangles,
        hydrantsBroken: vfxTel.world?.hydrantsBroken ?? 0,
        benchesBroken: vfxTel.world?.benchesBroken ?? 0,
      },
      errors,
      artifacts,
    }
    const metrics = {
      ok: summary.ok,
      golden: summary.golden,
      closeup: summary.closeup,
      night: summary.night,
      vfx: summary.vfx,
      imageMetrics: summary.imageMetrics,
      errors: summary.errors,
    }
    fs.writeFileSync(path.join(OUT_DIR, 'metrics.json'), JSON.stringify(metrics, null, 2))
    console.log(JSON.stringify(summary, null, 2))
    assert(summary.ok, `Lookdev encountered errors: ${JSON.stringify(errors)}`)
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
