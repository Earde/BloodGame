import path from 'node:path'
import {
  assert,
  assertBoxInFrame,
  assertDeltaGreater,
  createFilmstrip,
  getActiveBudget,
} from '../lib/harness.mjs'

const WT_CASH = 40
const WT_WANTED = 41
const WT_BROKEN_BILLBOARD = 48
const WT_ATM_CD = 49
const WT_ATM_HACKS = 50
const WT_SFX_SHATTER = 51
const WT_SFX_ATM_HACK = 52
const WT_SFX_SKYLINE_REPAIR = 53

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

const HERO_CAM = { pos: [6.5, 4.9, 32.0], target: [-27.5, 5.2, 8.0], fov: 58 }

export default {
  name: '05-vice-art-deco-skyline',
  description:
    'Vice Coast Art Deco skyline: pastel boutique hotels & 5-story towers, terraced planters, shootable neon billboards, hackable Hotel ATM (+$250 + ★), dusk/night neon ramp, and 20-25s auto-repair/cooldown decay',

  async run({ page, browser, outDir, budgets }) {
    const budget = getActiveBudget(budgets, budgets.currentBaselineTier)
    await page.evaluate((tier) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      dbg.reset(42)
      dbg.setQuality(tier)
      dbg.setTimeOfDay(17.6)
    }, budget.tier)

    // 1. Shot 1: Golden Hour 3/4 hero from East boulevard looking NW showing Art Deco hotels, towers, planters, billboard, and Ferrari (zero foreground lamp globe).
    const heroTel = await page.evaluate((cam) => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.stepTicks(0, 8, 16)
      dbg.setCamera(cam.pos, cam.target, cam.fov)
      return t
    }, HERO_CAM)
    await assertBoxInFrame(page, [-27.5, 5.2, 22.0], [1.2, 3.0, 3.6], '01-hero-3quarter', 0.99)
    await assertBoxInFrame(page, [-2.2, 0.7, 24.0], [1.2, 0.7, 2.4], '01-hero-3quarter-car', 0.99)
    const heroBuf = await page.screenshot({ path: path.join(outDir, '01-hero-3quarter.png') })

    // 2. Shot 3: Elevated coastal overview framing ocean/seawall + boulevard + Vice Fuel + Vice Lockup + West Art Deco skyline & towers.
    await page.evaluate(() => {
      window.__GAME_DEBUG__.setCamera([20.0, 28.0, 56.0], [-10.0, 2.5, -8.0], 62)
    })
    const overviewBuf = await page.screenshot({ path: path.join(outDir, '03-overview.png') })

    // 3. Shot 2 + Filmstrip Frame 2: Walk to Hotel ATM (-23.2, 16.0), shoot sidewalk close-up, then hack ATM (+$250 + 1★).
    await page.evaluate((fnWalk) => {
      const dbg = window.__GAME_DEBUG__
      // Route south of Lockup (z=22.0) then north to ATM east face (-21.9, 16.0).
      eval(`(${fnWalk})(-21.9, 22.0, 0.55, 420, true)`)
      eval(`(${fnWalk})(-21.9, 16.0, 0.45, 280, false)`)
      // Pull back & tilt slightly up (clear of Lockup wall x=-17.92) so vertical HOTEL PALMS blade sign isn't clipped.
      dbg.setCamera([-18.25, 1.45, 19.15], [-23.7, 1.88, 15.65], 62)
    }, steerWalkTo.toString())
    const detailBuf = await page.screenshot({ path: path.join(outDir, '02-closeup-detail.png') })

    const atmTel = await page.evaluate(({ fnYaw }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnYaw})(Math.PI / 2, 80)`)
      dbg.stepTicks(16, 4, 16) // [E] hack ATM
      const t = dbg.stepTicks(0, 6, 16)
      // Angle front-left of kiosk so the protagonist stands beside (not blocking) the hacked screen.
      dbg.setCamera([-19.8, 1.52, 14.3], [-23.4, 1.25, 16.05], 52)
      return t
    }, { fnYaw: faceYaw.toString() })
    assertDeltaGreater(Math.round(atmTel.worldTelemetry[WT_CASH]), 0, 250, 'atm_cash')
    assert(Math.round(atmTel.worldTelemetry[WT_WANTED]) === 1, `Expected wanted === 1 after ATM hack, got ${atmTel.worldTelemetry[WT_WANTED]}`)
    assert(Math.round(atmTel.worldTelemetry[WT_ATM_HACKS]) === 1, `Expected atmHacks === 1, got ${atmTel.worldTelemetry[WT_ATM_HACKS]}`)
    assert(Math.round(atmTel.worldTelemetry[WT_ATM_CD]) === 1, `Expected atmCd === 1, got ${atmTel.worldTelemetry[WT_ATM_CD]}`)
    assertDeltaGreater(Math.round(atmTel.worldTelemetry[WT_SFX_ATM_HACK]), 0, 1, 'atm_hack_sfx')
    const atmBuf = await page.screenshot()

    // 4. Filmstrip Frame 3: Walk south-west to (-23.2, 22.0), equip 9mm, shoot neon billboard #1 (-27.5, 22.0) floodlight.
    const blastTel = await page.evaluate(({ fnWalk, fnYaw }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-23.2, 22.0, 0.5, 320, true)`)
      const tCur = dbg.getTelemetry()
      const dx = -27.5 - tCur.vehicle.x
      const dz = 22.0 - tCur.vehicle.z
      eval(`(${fnYaw})(${Math.atan2(-dx, -dz)}, 100)`)
      dbg.stepTicks(4096, 4, 16) // Slot 2 9mm pistol
      dbg.stepTicks(32, 3, 16)   // Fire!
      const t = dbg.stepTicks(0, 2, 16) // Catch expanded 22-spark shatter burst across darkened sign.
      dbg.setCamera([-18.8, 4.1, 24.4], [-27.5, 5.2, 22.0], 56)
      return t
    }, { fnWalk: steerWalkTo.toString(), fnYaw: faceYaw.toString() })
    assert(Math.round(blastTel.worldTelemetry[WT_BROKEN_BILLBOARD]) >= 1, `Expected brokenBillboard >= 1, got ${blastTel.worldTelemetry[WT_BROKEN_BILLBOARD]}`)
    assertDeltaGreater(Math.round(blastTel.worldTelemetry[WT_SFX_SHATTER]), 0, 1, 'billboard_shatter_sfx')
    const shatterBuf = await page.screenshot()

    // 5. Filmstrip Frame 4: Dusk neon ramp (18.8h) showing warm hotel windows & neon starting to glow.
    const duskTel = await page.evaluate((cam) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(18.8)
      const t = dbg.stepTicks(0, 8, 16)
      dbg.setCamera(cam.pos, cam.target, cam.fov)
      return t
    }, HERO_CAM)
    const duskBuf = await page.screenshot()

    // 6. Filmstrip Frame 5: Night full Vice Coast skyline bloom (21.5h) — intact north billboard vs darkened shot south billboard.
    const nightTel = await page.evaluate((cam) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(21.5)
      const t = dbg.stepTicks(0, 8, 16)
      dbg.setCamera(cam.pos, cam.target, cam.fov)
      return t
    }, HERO_CAM)
    const nightBuf = await page.screenshot()

    // 7. Filmstrip Frame 6: Auto-repair & ATM/wanted decay (~27s stepped at 100ms clamped ticks).
    const repairTel = await page.evaluate((cam) => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.stepTicks(0, 270, 100)
      dbg.setCamera(cam.pos, cam.target, cam.fov)
      return t
    }, HERO_CAM)
    assert(Math.round(repairTel.worldTelemetry[WT_BROKEN_BILLBOARD]) === 0, `Expected brokenBillboard === 0 after repair, got ${repairTel.worldTelemetry[WT_BROKEN_BILLBOARD]}`)
    assert(Math.round(repairTel.worldTelemetry[WT_ATM_CD]) === 0, `Expected atmCd === 0 after cooldown, got ${repairTel.worldTelemetry[WT_ATM_CD]}`)
    assert(Math.round(repairTel.worldTelemetry[WT_WANTED]) === 0, `Expected wanted === 0 after decay, got ${repairTel.worldTelemetry[WT_WANTED]}`)
    assertDeltaGreater(Math.round(repairTel.worldTelemetry[WT_SFX_SKYLINE_REPAIR]), 0, 1, 'skyline_repair_sfx')
    const skylineAudio = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().skyline)
    assert(
      skylineAudio?.atmHack >= 1 && skylineAudio?.billboardShatter >= 1 && skylineAudio?.skylineRepair >= 1,
      `Skyline audio telemetry mismatch: ${JSON.stringify(skylineAudio)}`,
    )
    const repairBuf = await page.screenshot()

    await createFilmstrip(
      browser,
      [
        { buffer: heroBuf, label: '1. GOLDEN SKYLINE', sublabel: `17:36 · ${heroTel.drawCalls} draws · ${heroTel.triangles} tris` },
        { buffer: atmBuf, label: '2. HOTEL ATM HACK', sublabel: `cash=$${Math.round(atmTel.worldTelemetry[WT_CASH])} wanted=${Math.round(atmTel.worldTelemetry[WT_WANTED])}★ cd=${Math.round(atmTel.worldTelemetry[WT_ATM_CD])}` },
        { buffer: shatterBuf, label: '3. BILLBOARD SHATTER', sublabel: `broken=${Math.round(blastTel.worldTelemetry[WT_BROKEN_BILLBOARD])} sfx=${Math.round(blastTel.worldTelemetry[WT_SFX_SHATTER])}` },
        { buffer: duskBuf, label: '4. DUSK NEON RAMP', sublabel: `18:48 · windows+neon · broken=${Math.round(duskTel.worldTelemetry[WT_BROKEN_BILLBOARD])}` },
        { buffer: nightBuf, label: '5. NIGHT BLOOM', sublabel: `21:30 · intact vs dark · ${nightTel.drawCalls} draws` },
        { buffer: repairBuf, label: '6. REPAIR & DECAY', sublabel: `broken=${Math.round(repairTel.worldTelemetry[WT_BROKEN_BILLBOARD])} cd=${Math.round(repairTel.worldTelemetry[WT_ATM_CD])} heat=${Math.round(repairTel.worldTelemetry[WT_WANTED])}` },
      ],
      path.join(outDir, '04-filmstrip.png'),
      { cols: 3, tileWidth: 640, tileHeight: 360, title: 'SCENARIO 05 — VICE COAST ART DECO SKYLINE' },
    )

    return {
      artifacts: [
        '01-hero-3quarter.png',
        '02-closeup-detail.png',
        '03-overview.png',
        '04-filmstrip.png',
      ],
      cashAfterAtm: Math.round(atmTel.worldTelemetry[WT_CASH]),
      atmHacks: Math.round(atmTel.worldTelemetry[WT_ATM_HACKS]),
      brokenPeak: Math.round(blastTel.worldTelemetry[WT_BROKEN_BILLBOARD]),
      repairedBillboards: Math.max(0, Math.round(blastTel.worldTelemetry[WT_BROKEN_BILLBOARD]) - Math.round(repairTel.worldTelemetry[WT_BROKEN_BILLBOARD])),
      atmCdAfterDecay: Math.round(repairTel.worldTelemetry[WT_ATM_CD]),
      wantedAfterDecay: Math.round(repairTel.worldTelemetry[WT_WANTED]),
      audio: skylineAudio,
    }
  },
}
