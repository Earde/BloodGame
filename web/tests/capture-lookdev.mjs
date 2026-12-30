import fs from 'node:fs'
import path from 'node:path'
import {
  ARTIFACTS_DIR,
  DIST_DIR,
  assert,
  attachErrorListeners,
  launchBrowser,
  startStaticServer,
} from './lib/harness.mjs'

const OUT_DIR = path.join(ARTIFACTS_DIR, 'lookdev')

async function main() {
  assert(fs.existsSync(path.join(DIST_DIR, 'index.html')), `Missing built dist at ${DIST_DIR}. Run npm --prefix web run build first.`)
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
    const goldenTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      dbg.setQuality('high')
      dbg.reset(42)
      dbg.setTimeOfDay(17.6)
      const t = dbg.stepTicks(1, 20, 16)
      const fwdX = -Math.sin(t.vehicle.yaw), fwdZ = -Math.cos(t.vehicle.yaw)
      const rightX = Math.cos(t.vehicle.yaw), rightZ = -Math.sin(t.vehicle.yaw)
      return dbg.setCamera(
        [t.vehicle.x + fwdX * 4.8 + rightX * 3.1, 1.42, t.vehicle.z + fwdZ * 4.8 + rightZ * 3.1],
        [t.vehicle.x + 0.4, 0.9, t.vehicle.z - 2.0],
      )
    })
    await page.screenshot({ path: path.join(OUT_DIR, '01-golden-hero.png') })

    // 2. Rear-left close-up with braking active to verify taillight glow, rims, fender normals, and ground contact shadow.
    const closeupTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.stepTicks(2, 6, 16) // INPUT_BRAKE = 2
      return dbg.setCamera(
        [t.vehicle.x - 3.6, 0.92, t.vehicle.z + 3.4],
        [t.vehicle.x - 0.5, 0.65, t.vehicle.z + 0.3],
      )
    })
    await page.screenshot({ path: path.join(OUT_DIR, '02-closeup-car.png') })

    // 3. Night (21.5h) streetlamp corridor showing amber bulbs, dual sidewalk+road light pools, headlights, stars, ocean, and cliffs.
    const nightTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setTimeOfDay(21.5)
      dbg.stepTicks(1, 12, 16)
      return dbg.setCamera([-14.5, 11.5, 34.0], [6.5, 1.2, -10.0])
    })
    await page.screenshot({ path: path.join(OUT_DIR, '03-night-street.png') })

    // 4. Golden Hour VFX action shot: burst hydrant + broken bench + drifting/braking skids & smoke.
    const vfxTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setTimeOfDay(17.6)
      const driveTo = (tx, tz, maxTicks, shoot, done) => {
        let t = dbg.getTelemetry()
        for (let i = 0; i < maxTicks; i++) {
          const dx = tx - t.vehicle.x, dz = tz - t.vehicle.z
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
      // Shoot left hydrant (-7.95, 10.5)
      driveTo(-7.95, 10.5, 220, true, (c) => c.world.hydrantsBroken >= 1)
      // Hard brake/drift turn to emit smoke + skids
      dbg.stepTicks(1 | 4, 24, 16)
      const t = dbg.stepTicks(2 | 8, 22, 16)
      return dbg.setCamera([-2.0, 3.6, 20.5], [-8.2, 1.1, 10.5])
    })
    await page.screenshot({ path: path.join(OUT_DIR, '04-vfx-action.png') })

    const summary = {
      ok: errors.consoleErrors.length === 0 && errors.pageErrors.length === 0 && errors.failedRequests.length === 0,
      golden: { drawCalls: goldenTel.drawCalls, triangles: goldenTel.triangles, textureVramMB: goldenTel.textureVramMB },
      closeup: { drawCalls: closeupTel.drawCalls, triangles: closeupTel.triangles, braking: closeupTel.fx.braking },
      night: { drawCalls: nightTel.drawCalls, triangles: nightTel.triangles, lampsLit: nightTel.world.lampsLit },
      vfx: {
        drawCalls: vfxTel.drawCalls,
        triangles: vfxTel.triangles,
        hydrantsBroken: vfxTel.world.hydrantsBroken,
        benchesBroken: vfxTel.world.benchesBroken,
      },
      errors,
      artifacts: [
        'web/test-artifacts/lookdev/01-golden-hero.png',
        'web/test-artifacts/lookdev/02-closeup-car.png',
        'web/test-artifacts/lookdev/03-night-street.png',
        'web/test-artifacts/lookdev/04-vfx-action.png',
      ],
    }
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
