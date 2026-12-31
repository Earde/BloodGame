import path from 'node:path'
import {
  assert,
  assertBoxInFrame,
  assertDeltaGreater,
  createFilmstrip,
  getActiveBudget,
} from '../lib/harness.mjs'

const INPUT_INTERACT = 16
const INPUT_FIRE = 32
const INPUT_RELOAD = 512
const INPUT_SLOT_2 = 4096

const WT_BROKEN_LAMPS = 30
const WT_BROKEN_HYDRANTS = 31
const WT_BROKEN_PUMPS = 38
const WT_FIREBALLS = 39
const WT_CASH = 40
const WT_WANTED = 41
const WT_DOOR_OPEN = 42
const WT_SFX_EXPLODE = 44
const WT_SFX_REFUEL = 45
const WT_SFX_ROB = 46

function steerWalkTo(targetX, targetZ, stopDist = 0.45, maxTicks = 500, sprint = true) {
  const dbg = window.__GAME_DEBUG__
  let t = dbg.getTelemetry()
  for (let i = 0; i < maxTicks; i++) {
    const dx = targetX - t.vehicle.x
    const dz = targetZ - t.vehicle.z
    if (Math.hypot(dx, dz) <= stopDist) break
    const desired = Math.atan2(-dx, -dz)
    let err = desired - t.vehicle.yaw
    while (err > Math.PI) err -= Math.PI * 2
    while (err < -Math.PI) err += Math.PI * 2
    let bits = 0
    if (err > 0.08) bits |= 4
    else if (err < -0.08) bits |= 8
    if (Math.abs(err) < 0.75) bits |= sprint ? (1 | 64) : 1
    t = dbg.stepTicks(bits, 2, 16)
  }
  return dbg.stepTicks(0, 4, 16)
}

function faceYaw(targetYaw, maxTicks = 120) {
  const dbg = window.__GAME_DEBUG__
  let t = dbg.getTelemetry()
  for (let i = 0; i < maxTicks; i++) {
    let err = targetYaw - t.vehicle.yaw
    while (err > Math.PI) err -= Math.PI * 2
    while (err < -Math.PI) err += Math.PI * 2
    if (Math.abs(err) <= 0.025) break
    t = dbg.stepTicks(err > 0 ? 4 : 8, 1, 16)
  }
  return dbg.stepTicks(0, 3, 16)
}

export default {
  name: '04-vice-fuel-service-station',
  description:
    'Vice Fuel 24/7 Art Deco service station: Ferrari drive-through & [G] turbo refuel, canopy & marquee, open twin doors & interior hold-up (+$500 + ★), breaker toggle, chain-detonating fireball explosion, and night auto-repair',

  async run({ page, browser, outDir, budgets }) {
    const budget = getActiveBudget(budgets, budgets.currentBaselineTier)
    await page.evaluate((tier) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      dbg.reset(42)
      dbg.setQuality(tier)
      dbg.setTimeOfDay(17.6)
    }, budget.tier)

    // 1. Enter Ferrari 458, drive into the Vice Fuel forecourt pump lane, test [G] in-vehicle refuel & boost, and shoot golden 3/4 hero.
    const heroTel = await page.evaluate(({ fnWalk, fnYaw }) => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(16, 4, 16) // Enter Ferrari 458 at spawn
      dbg.stepTicks(0, 2, 16)
      // Drive north into West forecourt approach, brake gently beside pump 1 (-10.2, -29.2).
      const driveTo = (tx, tz, stopDist, maxTicks, maxSpd = 10.0) => {
        let t = dbg.getTelemetry()
        for (let i = 0; i < maxTicks; i++) {
          const dx = tx - t.vehicle.x, dz = tz - t.vehicle.z
          const d = Math.hypot(dx, dz)
          if (d <= stopDist) break
          const desired = Math.atan2(-dx, -dz)
          let err = desired - t.vehicle.yaw
          while (err > Math.PI) err -= Math.PI * 2
          while (err < -Math.PI) err += Math.PI * 2
          let bits = 0
          if (err > 0.06) bits |= 4
          else if (err < -0.06) bits |= 8
          const spd = Math.abs(t.vehicle.speed)
          const cap = d < 6.0 ? Math.min(maxSpd, 2.8) : maxSpd
          if (spd > cap + 0.8) bits |= 2
          else if (spd < cap) bits |= 1
          t = dbg.stepTicks(bits, 2, 16)
        }
        for (let b = 0; b < 80 && Math.abs(t.vehicle.speed) > 0.25; b++) t = dbg.stepTicks(2, 2, 16)
        return dbg.stepTicks(0, 6, 16)
      }
      // Stay in road lane south of apron, then glide gently into East pump lane inside 3.6m refuel radius (clear of Lamp #0 & Hydrant #0).
      driveTo(-3.0, -22.5, 2.0, 650, 12.0)
      driveTo(-10.2, -28.8, 0.9, 450, 4.5)
      dbg.stepTicks(0, 10, 16)
      // Trigger in-vehicle [G] refuel & boost near pump 1 (INPUT_RELOAD = 512)
      const preSpd = dbg.getTelemetry().vehicle.speed
      dbg.stepTicks(512, 2, 16)
      const postTel = dbg.stepTicks(0, 2, 16)
      eval(`(${fnYaw})(0.0, 20)`)
      dbg.stepTicks(2, 30, 16)
      dbg.setCamera([-3.2, 4.15, -15.6], [-16.0, 2.35, -30.0], 50)
      return { tel: postTel, boostDelta: postTel.vehicle.speed - preSpd }
    }, { fnWalk: steerWalkTo.toString(), fnYaw: faceYaw.toString() })
    await assertBoxInFrame(page, [-16.2, 2.7, -30.0], [6.5, 2.7, 4.2], '01-hero-3quarter', 0.99)
    assert(Math.round(heroTel.tel.worldTelemetry[WT_BROKEN_LAMPS]) === 0, `Expected brokenLamps === 0 after forecourt drive-in, got ${heroTel.tel.worldTelemetry[WT_BROKEN_LAMPS]}`)
    assert(Math.round(heroTel.tel.worldTelemetry[WT_BROKEN_HYDRANTS]) === 0, `Expected brokenHydrants === 0 after forecourt drive-in, got ${heroTel.tel.worldTelemetry[WT_BROKEN_HYDRANTS]}`)
    assertDeltaGreater(Math.round(heroTel.tel.worldTelemetry[WT_SFX_REFUEL]), 0, 1, 'car_refuel_sfx')
    const heroBuf = await page.screenshot({ path: path.join(outDir, '01-hero-3quarter.png') })

    // 2. Frame 2: Exit car, walk toward doorway so twin glass doors open 95° cleanly, capture unobstructed close-up (ZERO left pillar occlusion!).
    const refuelTel = await page.evaluate((fnWalk) => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(16, 4, 16) // Exit car
      dbg.stepTicks(0, 6, 16)
      eval(`(${fnWalk})(-16.0, -29.55, 0.45, 420, true)`)
      const t = dbg.stepTicks(0, 26, 16)
      // Frame tightly under canopy edge: both pumps, open twin doors, and store interior with zero sliced marquee.
      dbg.setCamera([-10.95, 1.32, -30.0], [-18.0, 0.96, -30.0], 50)
      return t
    }, steerWalkTo.toString())
    assert(Math.round(refuelTel.worldTelemetry[WT_DOOR_OPEN]) === 1, `Expected effective door open === 1 in Frame 2, got ${refuelTel.worldTelemetry[WT_DOOR_OPEN]}`)
    const detailBuf = await page.screenshot({ path: path.join(outDir, '02-closeup-detail.png') })

    // 3. Shot 3: Elevated coastal overview showing ocean/seawall closure + Vice Fuel + Vice Lockup.
    await page.evaluate(() => {
      window.__GAME_DEBUG__.setCamera([10.0, 24.0, 48.0], [-3.0, 1.2, -8.0], 62)
    })
    const overviewBuf = await page.screenshot({ path: path.join(outDir, '03-overview.png') })

    // 4. Frame 3: Walk inside store, rob cash register (+$500 + ★), capture hold-up, then toggle interior breaker switch.
    const robTel = await page.evaluate((fnWalk) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-19.8, -30.0, 0.55, 260, false)`)
      dbg.stepTicks(16, 4, 16)
      const t = dbg.stepTicks(0, 4, 16)
      dbg.setCamera([-15.4, 1.55, -29.95], [-20.8, 1.38, -30.0], 62)
      return t
    }, steerWalkTo.toString())
    assertDeltaGreater(Math.round(robTel.worldTelemetry[WT_CASH]), 0, 500, 'register_cash')
    assertDeltaGreater(Math.round(robTel.worldTelemetry[WT_WANTED]), 0, 1, 'wanted_level')
    assertDeltaGreater(Math.round(robTel.worldTelemetry[WT_SFX_ROB]), 0, 1, 'rob_sfx')
    const robBuf = await page.screenshot()
    await page.evaluate((fnWalk) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-18.2, -28.9, 0.65, 200, false)`)
      dbg.stepTicks(16, 4, 16) // Toggle breaker ON
      dbg.stepTicks(0, 2, 16)
      dbg.stepTicks(16, 4, 16) // Toggle breaker OFF (back to auto/night)
    }, steerWalkTo.toString())

    // 5. Frame 4: Exit, shoot pump 1 (-12.8, -28.8) -> ignition + dramatic fireball blast!
    const blastTel = await page.evaluate(({ fnWalk, fnYaw }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-15.6, -30.0, 0.5, 240, true)`)
      eval(`(${fnWalk})(-7.4, -28.8, 0.55, 340, true)`)
      const dx = -12.8 - dbg.getTelemetry().vehicle.x
      const dz = -28.8 - dbg.getTelemetry().vehicle.z
      eval(`(${fnYaw})(${Math.atan2(-dx, -dz)})`)
      dbg.stepTicks(4096, 4, 16) // 9mm pistol
      dbg.stepTicks(32, 3, 16)   // Fire!
      const t = dbg.stepTicks(0, 32, 16)
      dbg.setCamera([-2.6, 2.55, -19.2], [-13.4, 2.1, -30.0], 56)
      return t
    }, { fnWalk: steerWalkTo.toString(), fnYaw: faceYaw.toString() })
    assertDeltaGreater(Math.round(blastTel.worldTelemetry[WT_BROKEN_PUMPS]), 0, 1, 'pump1_exploded')
    assertDeltaGreater(Math.round(blastTel.worldTelemetry[WT_FIREBALLS]), 0, 1, 'active_fireballs')
    const blastBuf = await page.screenshot()

    // 6. Frame 5: Chain detonation wipes out pump 2!
    const chainTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.stepTicks(0, 26, 16)
      dbg.setCamera([-2.6, 2.55, -19.2], [-13.4, 2.1, -30.0], 56)
      return t
    })
    assert(Math.round(chainTel.worldTelemetry[WT_BROKEN_PUMPS]) === 2, `Expected 2 broken pumps after chain detonation, got ${chainTel.worldTelemetry[WT_BROKEN_PUMPS]}`)
    assertDeltaGreater(Math.round(chainTel.worldTelemetry[WT_SFX_EXPLODE]), 0, 2, 'pump_explode_sfx')
    const chainBuf = await page.screenshot()

    // 7. Frame 6: Night neon marquee & canopy downlights after auto-repair cycle.
    const nightTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(21.5)
      const t = dbg.stepTicks(0, 260, 100)
      dbg.setCamera([-3.2, 4.15, -15.6], [-16.0, 2.35, -30.0], 50)
      return t
    })
    assert(Math.round(nightTel.worldTelemetry[WT_BROKEN_PUMPS]) === 0, `Expected auto-repaired pumps === 0, got ${nightTel.worldTelemetry[WT_BROKEN_PUMPS]}`)
    assert(Math.round(nightTel.worldTelemetry[WT_WANTED]) === 0, `Expected decayed wanted === 0, got ${nightTel.worldTelemetry[WT_WANTED]}`)
    const fuelAudio = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().fuel)
    assert(fuelAudio.refuel >= 1 && fuelAudio.registerRob >= 1 && fuelAudio.pumpExplode >= 2 && fuelAudio.alarm >= 1, `Fuel audio telemetry mismatch: ${JSON.stringify(fuelAudio)}`)
    const nightBuf = await page.screenshot()

    await createFilmstrip(
      browser,
      [
        { buffer: heroBuf, label: '1. GOLDEN FORECOURT', sublabel: `Vice Fuel 24/7 · ${heroTel.tel.drawCalls} draws · refuel=${Math.round(heroTel.tel.worldTelemetry[WT_SFX_REFUEL])}` },
        { buffer: detailBuf, label: '2. PUMP & DOORS', sublabel: `door=${Math.round(refuelTel.worldTelemetry[WT_DOOR_OPEN])} hose+interior` },
        { buffer: robBuf, label: '3. STORE HOLD-UP', sublabel: `cash=$${Math.round(robTel.worldTelemetry[WT_CASH])} wanted=${Math.round(robTel.worldTelemetry[WT_WANTED])}★` },
        { buffer: blastBuf, label: '4. PUMP 1 BLAST', sublabel: `broken=${Math.round(blastTel.worldTelemetry[WT_BROKEN_PUMPS])} fireballs=${Math.round(blastTel.worldTelemetry[WT_FIREBALLS])}` },
        { buffer: chainBuf, label: '5. CHAIN DETONATION', sublabel: `broken=${Math.round(chainTel.worldTelemetry[WT_BROKEN_PUMPS])}/2 sfx=${Math.round(chainTel.worldTelemetry[WT_SFX_EXPLODE])}` },
        { buffer: nightBuf, label: '6. NIGHT & REPAIR', sublabel: `21:30 · broken=${Math.round(nightTel.worldTelemetry[WT_BROKEN_PUMPS])} heat=${Math.round(nightTel.worldTelemetry[WT_WANTED])}` },
      ],
      path.join(outDir, '04-filmstrip.png'),
      { cols: 3, tileWidth: 640, tileHeight: 360, title: 'SCENARIO 04 — VICE FUEL 24/7 SERVICE STATION' },
    )

    return {
      artifacts: [
        '01-hero-3quarter.png',
        '02-closeup-detail.png',
        '03-overview.png',
        '04-filmstrip.png',
      ],
      cashAfterRob: Math.round(robTel.worldTelemetry[WT_CASH]),
      brokenLampsAfterDriveIn: Math.round(heroTel.tel.worldTelemetry[WT_BROKEN_LAMPS]),
      brokenHydrantsAfterDriveIn: Math.round(heroTel.tel.worldTelemetry[WT_BROKEN_HYDRANTS]),
      brokenPeak: Math.round(chainTel.worldTelemetry[WT_BROKEN_PUMPS]),
      peakFireballs: Math.round(blastTel.worldTelemetry[WT_FIREBALLS]),
      repairedPumps: Math.max(0, Math.round(chainTel.worldTelemetry[WT_BROKEN_PUMPS]) - Math.round(nightTel.worldTelemetry[WT_BROKEN_PUMPS])),
      wantedAfterDecay: Math.round(nightTel.worldTelemetry[WT_WANTED]),
      carBoostDelta: Number(heroTel.boostDelta.toFixed(2)),
      audio: fuelAudio,
    }
  },
}
