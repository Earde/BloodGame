import path from 'node:path'
import {
  assert,
  assertBoxInFrame,
  assertDeltaGreater,
  createFilmstrip,
  getActiveBudget,
} from '../lib/harness.mjs'

const WT_MODE = 0
const WT_PROMPT_KIND = 17
const WT_CASH = 40
const WT_WANTED = 41
const WT_TRAFFIC_ACTIVE = 54
const WT_VCPD_PURSUIT = 55
const WT_TRAFFIC_DISABLED = 56
const WT_TRAFFIC_HIJACKS = 57
const WT_SFX_HORN = 58
const WT_SFX_SIREN = 59
const WT_SFX_HIJACK = 60
const WT_SFX_DISABLE = 61

const PROMPT_HIJACK_CAR = 12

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
  name: '06-vice-living-boulevard-traffic',
  description:
    'Living Vice Boulevard traffic: 4 pastel Vice Cruisers + 2 VCPD 06 patrol cars, crosswalk yield/braking + horn SFX, [E] GTA hijack (+$100 + wanted), dusk/night VCPD strobe pursuit + siren SFX, weapon disable + HDR sparks, and 20s auto-repair/wanted decay',

  async run({ page, browser, outDir, budgets }) {
    const budget = getActiveBudget(budgets, budgets.currentBaselineTier)
    await page.evaluate((tier) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      dbg.reset(42)
      dbg.setQuality(tier)
      dbg.setTimeOfDay(17.6)
    }, budget.tier)

    // 1. Shot 1 + Filmstrip Frame 1: Golden Hour bidirectional boulevard traffic.
    // Step 170 ticks (2.72s): seafoam mint cruiser NB ~(6.15, 36.2), VCPD 06 SB ~(-6.15, 7.8), Ferrari (-2.2, 24.0).
    const heroTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.stepTicks(0, 170, 16)
      dbg.setCamera([17.5, 5.2, 47.0], [-5.5, 2.2, 10.0], 58)
      return t
    })
    assert(Math.round(heroTel.worldTelemetry[WT_TRAFFIC_ACTIVE]) === 6, `Expected 6 active traffic cars, got ${heroTel.worldTelemetry[WT_TRAFFIC_ACTIVE]}`)
    await assertBoxInFrame(page, [6.15, 0.7, 36.2], [1.1, 0.75, 2.4], '01-hero-mint-cruiser', 0.99)
    await assertBoxInFrame(page, [-2.2, 0.7, 24.0], [1.1, 0.7, 2.4], '01-hero-ferrari', 0.99)
    await assertBoxInFrame(page, [-6.15, 0.85, 7.8], [1.1, 0.85, 2.6], '01-hero-vcpd', 0.99)
    const heroBuf = await page.screenshot({ path: path.join(outDir, '01-hero-3quarter.png') })

    // 2. Shot 3: Elevated coastal overview showing traffic lanes, Art Deco skyline, Vice Fuel, Vice Lockup, ocean.
    await page.evaluate(() => {
      window.__GAME_DEBUG__.setCamera([24.0, 29.0, 58.0], [-8.0, 2.0, -6.0], 62)
    })
    await page.screenshot({ path: path.join(outDir, '03-overview.png') })

    // 3. Filmstrip Frame 2: Step protagonist into outer SB lane (-6.15, 22.0) -> VCPD 06 brakes + honks.
    const yieldTel = await page.evaluate(({ fnWalk, wtHorn }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-6.15, 22.0, 0.45, 200, true)`)
      let t = dbg.getTelemetry()
      for (let i = 0; i < 160; i++) {
        if (Math.round(t.worldTelemetry[wtHorn]) >= 1) break
        t = dbg.stepTicks(0, 4, 16)
      }
      t = dbg.stepTicks(0, 24, 16) // Let cruiser brake right in front of crosswalk
      dbg.setCamera([1.8, 2.4, 24.8], [-6.15, 1.0, 14.5], 54)
      return t
    }, { fnWalk: steerWalkTo.toString(), wtHorn: WT_SFX_HORN })
    assertDeltaGreater(Math.round(yieldTel.worldTelemetry[WT_SFX_HORN]), 0, 1, 'traffic_horn_sfx')
    const yieldBuf = await page.screenshot()

    // 4. Filmstrip Frame 3: Walk north up SB lane until PROMPT_HIJACK_CAR (12), tap [E] to hijack & drive VCPD 06.
    const hijackTel = await page.evaluate(({ fnYaw, promptHijack, wtPrompt }) => {
      const dbg = window.__GAME_DEBUG__
      let t = dbg.getTelemetry()
      // Face north (yaw = 0) and walk toward the yielded cruiser until hijack prompt lights up.
      eval(`(${fnYaw})(0, 80)`)
      for (let i = 0; i < 260; i++) {
        if (Math.round(t.worldTelemetry[wtPrompt]) === promptHijack) break
        t = dbg.stepTicks(1, 2, 16)
      }
      const promptSeen = Math.round(t.worldTelemetry[wtPrompt])
      dbg.stepTicks(16, 4, 16) // Tap [E] to hijack
      // Drive hijacked cruiser forward briefly so Frame 3 shows live driving + wanted heat.
      dbg.stepTicks(1, 42, 16)
      t = dbg.stepTicks(0, 8, 16)
      dbg.setCamera([t.vehicle.x + 6.4, 2.55, t.vehicle.z + 5.8], [t.vehicle.x, 1.05, t.vehicle.z], 54)
      return { t, promptSeen }
    }, { fnYaw: faceYaw.toString(), promptHijack: PROMPT_HIJACK_CAR, wtPrompt: WT_PROMPT_KIND })
    assert(hijackTel.promptSeen === PROMPT_HIJACK_CAR, `Expected PROMPT_HIJACK_CAR (${PROMPT_HIJACK_CAR}), got ${hijackTel.promptSeen}`)
    assert(Math.round(hijackTel.t.worldTelemetry[WT_MODE]) === 1, `Expected IN_VEHICLE mode=1 after hijack, got ${hijackTel.t.worldTelemetry[WT_MODE]}`)
    assertDeltaGreater(Math.round(hijackTel.t.worldTelemetry[WT_TRAFFIC_HIJACKS]), 0, 1, 'traffic_hijacks')
    assertDeltaGreater(Math.round(hijackTel.t.worldTelemetry[WT_CASH]), 0, 100, 'hijack_cash')
    assert(Math.round(hijackTel.t.worldTelemetry[WT_WANTED]) >= 1, `Expected wanted >= 1 after hijack, got ${hijackTel.t.worldTelemetry[WT_WANTED]}`)
    assertDeltaGreater(Math.round(hijackTel.t.worldTelemetry[WT_SFX_HIJACK]), 0, 1, 'traffic_hijack_sfx')
    assertDeltaGreater(Math.round(hijackTel.t.worldTelemetry[WT_SFX_SIREN]), 0, 1, 'traffic_siren_sfx')
    const hijackBuf = await page.screenshot()

    // 5. Shot 2 + Filmstrip Frame 4: Exit cruiser at Dusk/Night (20.8h), stand 4.2m ahead, wait 16.5s so idle_timer expires
    // while wanted >= 1 -> parked VCPD 06 re-arms blazing red/blue roof strobe right in front of camera!
    const pursuitInfo = await page.evaluate(({ fnWalk, fnYaw }) => {
      const dbg = window.__GAME_DEBUG__
      const carTel = dbg.getTelemetry()
      const carX = carTel.vehicle.x
      const carZ = carTel.vehicle.z
      const carYaw = carTel.vehicle.yaw
      // Exit cruiser ([E]) and step clear onto a line ~4.4m in front of its hood.
      dbg.stepTicks(16, 4, 16)
      dbg.stepTicks(0, 6, 16)
      const standX = Math.max(-22.0, Math.min(22.0, carX))
      const standZ = Math.max(-80.0, Math.min(80.0, carZ + 5.0))
      eval(`(${fnWalk})(${standX}, ${standZ}, 0.45, 280, true)`)
      const dx = carX - dbg.getTelemetry().vehicle.x
      const dz = carZ - dbg.getTelemetry().vehicle.z
      eval(`(${fnYaw})(${Math.atan2(-dx, -dz)}, 100)`)
      // Wait 16.4s so hijacked VCPD idle_timer (16s) expires while wanted heat (25s) is still active -> strobe lights ON!
      dbg.setTimeOfDay(20.8)
      const t = dbg.stepTicks(0, 164, 100)
      dbg.setCamera([carX + 4.3, 1.85, carZ + 5.6], [carX, 1.05, carZ], 50)
      return { t, carX, carZ, carYaw }
    }, { fnWalk: steerWalkTo.toString(), fnYaw: faceYaw.toString() })
    assert(Math.round(pursuitInfo.t.worldTelemetry[WT_VCPD_PURSUIT]) === 1, `Expected vcpd_pursuit === 1, got ${pursuitInfo.t.worldTelemetry[WT_VCPD_PURSUIT]}`)
    assert(Math.round(pursuitInfo.t.worldTelemetry[WT_WANTED]) >= 1, `Expected wanted still active during pursuit, got ${pursuitInfo.t.worldTelemetry[WT_WANTED]}`)
    await assertBoxInFrame(page, [pursuitInfo.carX, 0.85, pursuitInfo.carZ], [1.1, 0.85, 2.6], '02-closeup-vcpd', 0.99)
    const pursuitBuf = await page.screenshot({ path: path.join(outDir, '02-closeup-detail.png') })

    // 6. Filmstrip Frame 5: Equip 9mm pistol, shoot the VCPD cruiser until disabled (HDR sparks + disabled state).
    const disableTel = await page.evaluate(({ fnYaw, carX, carZ }) => {
      const dbg = window.__GAME_DEBUG__
      const cur = dbg.getTelemetry()
      const dx = carX - cur.vehicle.x
      const dz = carZ - cur.vehicle.z
      eval(`(${fnYaw})(${Math.atan2(-dx, -dz)}, 100)`)
      dbg.stepTicks(4096, 4, 16) // Slot 2 9mm pistol
      let t = dbg.getTelemetry()
      for (let shot = 0; shot < 4; shot++) {
        if (Math.round(t.worldTelemetry[56]) >= 1) break
        dbg.stepTicks(32, 3, 16) // Fire
        t = dbg.stepTicks(0, 12, 16)
      }
      dbg.setCamera([carX + 5.2, 2.35, carZ + 5.8], [carX, 0.95, carZ], 52)
      return t
    }, { fnYaw: faceYaw.toString(), carX: pursuitInfo.carX, carZ: pursuitInfo.carZ })
    assert(Math.round(disableTel.worldTelemetry[WT_TRAFFIC_DISABLED]) >= 1, `Expected traffic disabled >= 1, got ${disableTel.worldTelemetry[WT_TRAFFIC_DISABLED]}`)
    assertDeltaGreater(Math.round(disableTel.worldTelemetry[WT_SFX_DISABLE]), 0, 1, 'traffic_disable_sfx')
    const disableBuf = await page.screenshot()

    // 7. Filmstrip Frame 6: Advance ~26s -> disabled car auto-repairs (0 disabled) & wanted heat decays to 0.
    const repairTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.stepTicks(0, 260, 100)
      dbg.setTimeOfDay(17.6)
      dbg.setCamera([17.5, 5.2, 47.0], [-5.5, 2.2, 10.0], 58)
      return t
    })
    assert(Math.round(repairTel.worldTelemetry[WT_TRAFFIC_DISABLED]) === 0, `Expected disabled === 0 after repair, got ${repairTel.worldTelemetry[WT_TRAFFIC_DISABLED]}`)
    assert(Math.round(repairTel.worldTelemetry[WT_TRAFFIC_ACTIVE]) === 6, `Expected 6 active cars after repair, got ${repairTel.worldTelemetry[WT_TRAFFIC_ACTIVE]}`)
    assert(Math.round(repairTel.worldTelemetry[WT_WANTED]) === 0, `Expected wanted === 0 after decay, got ${repairTel.worldTelemetry[WT_WANTED]}`)
    const trafficAudio = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().traffic)
    assert(
      trafficAudio?.horn >= 1 && trafficAudio?.siren >= 1 && trafficAudio?.hijack >= 1 && trafficAudio?.disable >= 1,
      `Traffic audio telemetry mismatch: ${JSON.stringify(trafficAudio)}`,
    )
    const repairBuf = await page.screenshot()

    await createFilmstrip(
      browser,
      [
        { buffer: heroBuf, label: '1. LIVING TRAFFIC', sublabel: `17:36 · active=${Math.round(heroTel.worldTelemetry[WT_TRAFFIC_ACTIVE])} · ${heroTel.drawCalls} draws` },
        { buffer: yieldBuf, label: '2. CROSSWALK YIELD', sublabel: `horn=${Math.round(yieldTel.worldTelemetry[WT_SFX_HORN])} · brake-to-stop` },
        { buffer: hijackBuf, label: '3. HIJACK & DRIVE', sublabel: `cash=$${Math.round(hijackTel.t.worldTelemetry[WT_CASH])} wanted=${Math.round(hijackTel.t.worldTelemetry[WT_WANTED])}★ hijacks=${Math.round(hijackTel.t.worldTelemetry[WT_TRAFFIC_HIJACKS])}` },
        { buffer: pursuitBuf, label: '4. VCPD PURSUIT', sublabel: `20:48 · pursuit=${Math.round(pursuitInfo.t.worldTelemetry[WT_VCPD_PURSUIT])} siren=${Math.round(pursuitInfo.t.worldTelemetry[WT_SFX_SIREN])}` },
        { buffer: disableBuf, label: '5. DISABLE TRAFFIC', sublabel: `disabled=${Math.round(disableTel.worldTelemetry[WT_TRAFFIC_DISABLED])} sfx=${Math.round(disableTel.worldTelemetry[WT_SFX_DISABLE])}` },
        { buffer: repairBuf, label: '6. REPAIR & CLEAR', sublabel: `active=${Math.round(repairTel.worldTelemetry[WT_TRAFFIC_ACTIVE])} disabled=${Math.round(repairTel.worldTelemetry[WT_TRAFFIC_DISABLED])} heat=${Math.round(repairTel.worldTelemetry[WT_WANTED])}` },
      ],
      path.join(outDir, '04-filmstrip.png'),
      { cols: 3, tileWidth: 640, tileHeight: 360, title: 'SCENARIO 06 — VICE LIVING BOULEVARD TRAFFIC' },
    )

    return {
      artifacts: [
        '01-hero-3quarter.png',
        '02-closeup-detail.png',
        '03-overview.png',
        '04-filmstrip.png',
      ],
      activeStart: Math.round(heroTel.worldTelemetry[WT_TRAFFIC_ACTIVE]),
      hijacks: Math.round(hijackTel.t.worldTelemetry[WT_TRAFFIC_HIJACKS]),
      cashAfterHijack: Math.round(hijackTel.t.worldTelemetry[WT_CASH]),
      wantedAfterHijack: Math.round(hijackTel.t.worldTelemetry[WT_WANTED]),
      disabledPeak: Math.round(disableTel.worldTelemetry[WT_TRAFFIC_DISABLED]),
      activeAfterRepair: Math.round(repairTel.worldTelemetry[WT_TRAFFIC_ACTIVE]),
      wantedAfterDecay: Math.round(repairTel.worldTelemetry[WT_WANTED]),
      audio: trafficAudio,
    }
  },
}
