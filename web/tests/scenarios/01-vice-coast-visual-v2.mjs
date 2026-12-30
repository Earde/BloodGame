import path from 'node:path'
import { assert, assertDeltaGreater, createBaselineCompare, createFilmstrip, getActiveBudget } from '../lib/harness.mjs'

export default {
  name: '01-vice-coast-visual-v2',
  description: 'Vice Coast Visual v2.3: Ferrari 458 Spider, graded Vice Coast sky & PMREM, texel-snapped shadows, tiled sidewalks, bark palms, destructible benches/lamps/hydrants with eased recovery, dual lamp pools, 3-car medium budget check, Dusk transition & strict 6-frame filmstrip',

  async run({ page, browser, outDir, baselinesDir, budgets }) {
    const highBudget = getActiveBudget(budgets, 'high')
    const medBudget = getActiveBudget(budgets, 'medium')
    const lowBudget = getActiveBudget(budgets, 'low')

    // 1. HIGH preset Golden Hour (17.6h) front 3/4 Ferrari beauty shot.
    const heroTelemetry = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      dbg.setQuality('high')
      dbg.reset(42)
      dbg.setTimeOfDay(17.6)
      const t = dbg.stepTicks(1, 20, 16)
      const fwdX = -Math.sin(t.vehicle.yaw), fwdZ = -Math.cos(t.vehicle.yaw)
      const rightX = Math.cos(t.vehicle.yaw), rightZ = -Math.sin(t.vehicle.yaw)
      dbg.setCamera(
        [t.vehicle.x + fwdX * 4.8 + rightX * 3.1, 1.42, t.vehicle.z + fwdZ * 4.8 + rightZ * 3.1],
        [t.vehicle.x + 0.4, 0.9, t.vehicle.z - 2.0],
      )
      return t
    })
    const heroStats = await page.evaluate(() => window.__GAME_DEBUG__.sampleCanvasStats())
    const heroPath = path.join(outDir, '01-hero-3quarter.png')
    await page.screenshot({ path: heroPath })

    // 2. Rear-left close-up with braking active (verifies ruby brake lights, DoubleSide windshield, rims & contact AO).
    const closeupTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.stepTicks(2, 6, 16) // INPUT_BRAKE = 2
      return dbg.setCamera(
        [t.vehicle.x - 3.6, 0.92, t.vehicle.z + 3.4],
        [t.vehicle.x - 0.5, 0.65, t.vehicle.z + 0.3],
      )
    })
    const closeupPath = path.join(outDir, '02-closeup-detail.png')
    await page.screenshot({ path: closeupPath })

    // 3. Elevated NIGHT (21:30) overview proving pinpoint stars, ocean sparkle/fog, dual lamp pools, road-clamped headlights, benches & cliffs.
    const nightOverviewTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(21.5)
      return dbg.setCamera([-14.5, 11.5, 34.0], [6.5, 1.2, -10.0])
    })
    const overviewPath = path.join(outDir, '03-overview.png')
    await page.screenshot({ path: overviewPath })

    // 4. Dusk (18:36) transition check (~0.5 lamp/headlight intensity).
    const duskTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(18.6)
      return dbg.getTelemetry()
    })

    // 5. LOW preset floor checks (Day AND Night stats + budgets).
    const lowDayTel = await page.evaluate(() => { const d = window.__GAME_DEBUG__; d.setQuality('low'); d.setTimeOfDay(13.0); return d.useChaseCamera() })
    const lowDayStats = await page.evaluate(() => window.__GAME_DEBUG__.sampleCanvasStats())
    const lowNightTel = await page.evaluate(() => { const d = window.__GAME_DEBUG__; d.setTimeOfDay(21.5); return d.useChaseCamera() })
    const lowNightStats = await page.evaluate(() => window.__GAME_DEBUG__.sampleCanvasStats())

    // 6. 3-car MEDIUM budget stress check (must stay <= 350,000 tris & <= 120 draws!).
    const med3CarTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setQuality('medium')
      dbg.reset(42)
      dbg.setTimeOfDay(21.5)
      dbg.addPlayer(1)
      dbg.addPlayer(2)
      return dbg.useChaseCamera()
    })
    await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.removePlayer(2)
      dbg.removePlayer(1)
    })

    // 7. Switch back to HIGH and capture STRICT 6-frame Living World state-transition filmstrip.
    await page.evaluate(() => { const d = window.__GAME_DEBUG__; d.setQuality('high'); d.reset(42) })
    const idleCount = await page.evaluate(() => window.__GAME_DEBUG__.getTelemetry().instanceCount)
    const frames = [], states = []
    const snap = async (label, tel) => {
      const buffer = await page.screenshot()
      frames.push({
        buffer,
        label,
        sublabel: `${tel.world.timeOfDay.toFixed(1)}h | lit=${tel.world.lampsLit} brk=${tel.world.lampsBroken} rep=${tel.world.lampsRepairing} hy=${tel.world.hydrantsBroken} bn=${tel.world.benchesBroken} | sh=${tel.sfx.shotSeq} cr=${tel.sfx.crashSeq} wt=${tel.sfx.waterSeq}`,
      })
      states.push(tel)
    }

    const f1 = await page.evaluate(() => { const d = window.__GAME_DEBUG__; d.reset(42); d.setTimeOfDay(13.0); d.setCamera([0.8, 3.8, 34.0], [-4.5, 2.2, 12.0]); return d.getTelemetry() })
    await snap('Frame 1 · Day (13:00) Lamps OFF', f1)

    const f2 = await page.evaluate(() => { const d = window.__GAME_DEBUG__; d.setTimeOfDay(21.5); d.setCamera([0.8, 3.8, 34.0], [-4.5, 2.2, 12.0]); return d.getTelemetry() })
    await snap('Frame 2 · Night (21:30) Lamps ON', f2)

    // Frame 3: shoot Lamp 4 (-7.85, 0.0) from the center lane FIRST (clear of Hydrant 0 at (-7.95, 10.5)),
    // then shoot Bench 0 (-8.15, 15.0) cleanly with ZERO accidental hydrant hit!
    const f3 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const driveAimShoot = (tx, tz, stopDist, maxTicks, done) => {
        let t = dbg.getTelemetry()
        for (let i = 0; i < maxTicks; i++) {
          const dx = tx - t.vehicle.x, dz = tz - t.vehicle.z
          const dist = Math.hypot(dx, dz)
          const desiredYaw = Math.atan2(-dx, -dz)
          let diff = desiredYaw - t.vehicle.yaw
          while (diff > Math.PI) diff -= Math.PI * 2
          while (diff < -Math.PI) diff += Math.PI * 2
          let bits = dist > stopDist ? 1 : 0
          if (diff > 0.05) bits |= 4
          else if (diff < -0.05) bits |= 8
          if (Math.abs(diff) < 0.14 && dist < 34.0) bits |= 16
          t = dbg.stepTicks(bits, 1, 16)
          if (done(t)) return t
        }
        return t
      }
      // Shoot left lamp (-7.85, 0.0) twice while still near the road center (passes x ≈ -3..-4 at z=10.5, clear of hydrant)
      let t = driveAimShoot(-7.85, 0.0, 15.5, 260, (c) => c.world.lampsBroken >= 1)
      // Then shoot bench at (-8.15, 15.0)
      t = driveAimShoot(-8.15, 15.0, 10.5, 220, (c) => c.world.benchesBroken >= 1)
      // Frame tilted bench (-8.15, 15.0), downed lamp (-7.85, 0.0), and Ferrari cleanly from road side
      dbg.setCamera([Math.max(0.8, t.vehicle.x + 5.8), 3.6, Math.max(22.0, t.vehicle.z + 7.5)], [-7.2, 1.5, 8.5])
      return t
    })
    await snap(`Frame 3 · Shoot Lamp & Bench (${f3.sfx.shotSeq} Shots)`, f3)

    // Frame 4: burst East Hydrant (7.95, -10.5) using prev delta AND ram East Lamp (7.85, -20.0), framing both cleanly!
    const f4 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const prevBroken = dbg.getTelemetry().world.lampsBroken
      const prevCrash = dbg.getTelemetry().sfx.crashSeq
      const prevHyd = dbg.getTelemetry().world.hydrantsBroken
      const prevWater = dbg.getTelemetry().sfx.waterSeq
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
          if (shoot && Math.abs(diff) < 0.18 && dist < 30.0) bits |= 16
          t = dbg.stepTicks(bits, 1, 16)
          if (done(t)) return t
        }
        return t
      }
      let t = driveTo(7.95, -10.5, 280, true, (c) => c.world.hydrantsBroken > prevHyd && c.sfx.waterSeq > prevWater)
      t = driveTo(7.85, -20.0, 260, false, (c) => c.sfx.crashSeq > prevCrash && c.world.lampsBroken > prevBroken)
      if (t.world.lampsBroken <= prevBroken) t = driveTo(-7.85, -20.0, 280, false, (c) => c.sfx.crashSeq > prevCrash && c.world.lampsBroken > prevBroken)
      t = dbg.stepTicks(0, 34, 16)
      // Frame cleanly on lit east sidewalk showing hydrant geyser (7.95, -10.5) + wet puddle, downed lamp (7.85, -20.0), and Ferrari!
      const midZ = (t.vehicle.z - 14.5) * 0.5
      dbg.setCamera([0.4, 3.6, Math.max(-2.5, midZ + 13.0)], [7.2, 1.3, -14.8])
      return t
    })
    await snap('Frame 4 · Ram Lamp + Hydrant Geyser', f4)

    // Frame 5: step until the EAST lamp (7.85, -20.0) enters REPAIRING (mid-rise cyan pulse),
    // keeping BOTH the entire Ferrari AND the glowing repairing east lamp cleanly framed!
    const f5 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      let t = dbg.getTelemetry()
      for (let k = 0; k < 220 && !(t.world.lampsBroken === 0 && t.world.lampsRepairing >= 1); k++) {
        t = dbg.stepTicks(0, 1, 100)
      }
      if (t.world.lampsRepairing === 0) {
        for (let k = 0; k < 100 && t.world.lampsRepairing === 0; k++) t = dbg.stepTicks(0, 1, 100)
      }
      if (t.world.lampsRepairing > 0) t = dbg.stepTicks(0, 5, 100)
      const lx = 7.85, lz = -20.0
      const cx = (t.vehicle.x + lx) * 0.5
      const cz = (t.vehicle.z + lz) * 0.5
      dbg.setCamera([cx - 6.8, 3.8, cz + 12.2], [cx + 0.8, 1.9, cz - 0.6])
      return t
    })
    await snap('Frame 5 · Repairing (Mid-Rise Pulse)', f5)

    // Frame 6: exact same camera framing on the ENTIRE Ferrari + repaired & re-lit east lamp (7.85, -20.0) + hydrant!
    const f6 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      let t = dbg.getTelemetry()
      for (let k = 0; k < 180 && (t.world.lampsBroken > 0 || t.world.lampsRepairing > 0 || t.world.hydrantsBroken > 0 || t.world.benchesBroken > 0); k++) t = dbg.stepTicks(0, 1, 100)
      const lx = 7.85, lz = -20.0
      const cx = (t.vehicle.x + lx) * 0.5
      const cz = (t.vehicle.z + lz) * 0.5
      dbg.setCamera([cx - 6.8, 3.8, cz + 12.2], [cx + 0.8, 1.9, cz - 0.6])
      return t
    })
    await snap('Frame 6 · All Repaired & Re-lit', f6)

    const filmstripPath = path.join(outDir, '04-filmstrip.png')
    await createFilmstrip(browser, frames, filmstripPath, { cols: 3, tileWidth: 640, tileHeight: 360, title: '01-vice-coast-visual-v2 · Living World State-Transition Filmstrip' })

    const audioTel = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry())
    const baselineCompare = await createBaselineCompare(browser, path.join(baselinesDir, 'scenarios', '01-vice-coast-visual-v2', '01-hero-3quarter.png'), heroPath, path.join(outDir, '05-baseline-compare.png'), '01-vice-coast-visual-v2 / 01-hero-3quarter')

    assert(heroStats.nonZeroRatio > 0.95 && heroStats.uniqueSampleColors >= 10, `Hero looks flat: ${JSON.stringify(heroStats)}`)
    assert(closeupTel.fx.braking === true, 'Closeup shot did not activate braking for taillight verification')
    assert(duskTel.fx.headlightIntensity > 0.35 && duskTel.fx.headlightIntensity < 0.65, `Dusk headlightIntensity out of range: ${duskTel.fx.headlightIntensity}`)
    assert(lowDayStats.nonZeroRatio > 0.95 && lowNightStats.nonZeroRatio > 0.95, 'Low preset Day/Night canvas blank')
    assert(heroTelemetry.drawCalls <= highBudget.maxDrawCalls && heroTelemetry.triangles <= highBudget.maxTriangles, `HIGH budget exceeded: ${heroTelemetry.drawCalls}/${heroTelemetry.triangles}`)
    assert(med3CarTel.drawCalls <= medBudget.maxDrawCalls && med3CarTel.triangles <= medBudget.maxTriangles, `MEDIUM 3-car budget exceeded: draws=${med3CarTel.drawCalls}/${medBudget.maxDrawCalls} tris=${med3CarTel.triangles}/${medBudget.maxTriangles}`)
    assert(lowDayTel.drawCalls <= lowBudget.maxDrawCalls && lowDayTel.triangles <= lowBudget.maxTriangles, `LOW Day budget exceeded: ${lowDayTel.drawCalls}/${lowDayTel.triangles}`)
    assert(lowNightTel.drawCalls <= lowBudget.maxDrawCalls && lowNightTel.triangles <= lowBudget.maxTriangles, `LOW Night budget exceeded: ${lowNightTel.drawCalls}/${lowNightTel.triangles}`)
    assertDeltaGreater(f4.instanceCount, idleCount, 12, 'Frame 4 VFX/skid instance delta')

    assert(heroTelemetry.textureVramMB <= highBudget.maxTextureVramMB, `HIGH VRAM exceeded: ${heroTelemetry.textureVramMB}/${highBudget.maxTextureVramMB}`)
    assert(med3CarTel.textureVramMB <= medBudget.maxTextureVramMB, `MEDIUM VRAM exceeded: ${med3CarTel.textureVramMB}/${medBudget.maxTextureVramMB}`)
    assert(lowDayTel.textureVramMB <= lowBudget.maxTextureVramMB, `LOW VRAM exceeded: ${lowDayTel.textureVramMB}/${lowBudget.maxTextureVramMB}`)
    assert(f1.world.lampsLit === 0 && f2.world.lampsLit === 10, `Clock lamp check failed: f1=${f1.world.lampsLit} f2=${f2.world.lampsLit}`)
    assert(f3.sfx.shotSeq >= 3 && f3.world.lampsBroken >= 1 && f3.world.benchesBroken >= 1 && f3.world.hydrantsBroken === 0, `Frame 3 lamp+bench shoot failed: sh=${f3.sfx.shotSeq} lBrk=${f3.world.lampsBroken} bBrk=${f3.world.benchesBroken} hy=${f3.world.hydrantsBroken}`)
    assert(f4.sfx.crashSeq >= 1 && f4.world.lampsBroken >= 2 && f4.world.hydrantsBroken >= 1 && f4.sfx.waterSeq >= 1, `Frame 4 ram+hydrant failed: cr=${f4.sfx.crashSeq} brk=${f4.world.lampsBroken} hyd=${f4.world.hydrantsBroken} wt=${f4.sfx.waterSeq}`)
    assert(f5.world.lampsRepairing >= 1, `Frame 5 repairing failed: ${f5.world.lampsRepairing}`)
    assert(f6.world.lampsBroken === 0 && f6.world.lampsRepairing === 0 && f6.world.lampsLit === 10 && f6.world.hydrantsBroken === 0 && f6.world.benchesBroken === 0, `Frame 6 repair failed: ${JSON.stringify(f6.world)}`)
    assert(audioTel.firedCounts.shot >= 3 && audioTel.firedCounts.crash >= 1 && audioTel.firedCounts.lampRepair >= 2 && audioTel.firedCounts.benchBreak >= 1 && audioTel.firedCounts.hydrantRepair >= 1 && audioTel.firedCounts.benchRepair >= 1 && audioTel.firedCounts.water >= 1, `Audio missing: ${JSON.stringify(audioTel)}`)

    return {
      ok: true,
      highBudget: { tier: 'high', drawCalls: heroTelemetry.drawCalls, triangles: heroTelemetry.triangles, textureVramMB: heroTelemetry.textureVramMB },
      medium3CarBudget: { tier: 'medium', cars: 3, drawCalls: med3CarTel.drawCalls, triangles: med3CarTel.triangles },
      lowDayBudget: { tier: 'low', drawCalls: lowDayTel.drawCalls, triangles: lowDayTel.triangles },
      lowNightBudget: { tier: 'low', drawCalls: lowNightTel.drawCalls, triangles: lowNightTel.triangles },
      duskTransition: { timeOfDay: duskTel.world.timeOfDay, headlightIntensity: duskTel.fx.headlightIntensity, lampsLit: duskTel.world.lampsLit },
      nightOverview: { lampsLit: nightOverviewTel.world.lampsLit, drawCalls: nightOverviewTel.drawCalls, triangles: nightOverviewTel.triangles },
      audioTelemetry: audioTel,
      filmstrip: states.map((t, i) => ({ frame: i + 1, label: frames[i].label, timeOfDay: t.world.timeOfDay, lampsLit: t.world.lampsLit, lampsBroken: t.world.lampsBroken, lampsRepairing: t.world.lampsRepairing, hydrantsBroken: t.world.hydrantsBroken, benchesBroken: t.world.benchesBroken, sfx: t.sfx })),
      baselineCompare,
      artifacts: ['web/test-artifacts/scenarios/01-vice-coast-visual-v2/01-hero-3quarter.png', 'web/test-artifacts/scenarios/01-vice-coast-visual-v2/02-closeup-detail.png', 'web/test-artifacts/scenarios/01-vice-coast-visual-v2/03-overview.png', 'web/test-artifacts/scenarios/01-vice-coast-visual-v2/04-filmstrip.png'],
    }
  },
}
