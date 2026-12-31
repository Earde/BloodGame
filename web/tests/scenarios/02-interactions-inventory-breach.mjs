import path from 'node:path'
import {
  assert,
  assertBoxInFrame,
  assertDeltaGreater,
  createFilmstrip,
  getActiveBudget,
} from '../lib/harness.mjs'

const INPUT_W = 1
const INPUT_LEFT = 4
const INPUT_RIGHT = 8
const INPUT_INTERACT = 16
const INPUT_FIRE = 32
const INPUT_SPRINT = 64
const INPUT_RELOAD = 512
const INPUT_SLOT_1 = 2048
const INPUT_SLOT_2 = 4096
const INPUT_SLOT_3 = 8192
const INPUT_SLOT_4 = 16384

function steerAndWalkTo(targetX, targetZ, stopDist = 0.6, maxTicks = 280, sprint = false) {
  const dbg = window.__GAME_DEBUG__
  let t = dbg.getTelemetry()
  for (let i = 0; i < maxTicks; i++) {
    const dx = targetX - t.vehicle.x
    const dz = targetZ - t.vehicle.z
    const dist = Math.hypot(dx, dz)
    if (dist <= stopDist) break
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

function faceAngle(targetYaw, maxTicks = 120) {
  const dbg = window.__GAME_DEBUG__
  let t = dbg.getTelemetry()
  for (let i = 0; i < maxTicks; i++) {
    let err = targetYaw - t.vehicle.yaw
    while (err > Math.PI) err -= Math.PI * 2
    while (err < -Math.PI) err += Math.PI * 2
    if (Math.abs(err) <= 0.05) break
    t = dbg.stepTicks(err > 0 ? 4 : 8, 1, 16)
  }
  return dbg.stepTicks(0, 2, 16)
}

export default {
  name: '02-interactions-inventory-breach',
  description:
    'GTA-style weapons inventory, padlock breach/lockpicking, 100% enterable stash lockup, weapon crate looting, interior lamp switch & WorldClock, and Ferrari boarding with auto-holster',

  async run({ page, browser, outDir, budgets }) {
    const budget = getActiveBudget(budgets, budgets.currentBaselineTier)

    // 1. Check low, medium, and high presets within budgets.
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
      presetStats[tier] = { drawCalls: t.drawCalls, triangles: t.triangles, textureVramMB: t.textureVramMB }
    }
    await page.evaluate((tier) => window.__GAME_DEBUG__.setQuality(tier), budget.tier)

    // 2. Establishing hero 3/4 shot framing lockup + protagonist + Ferrari.
    const heroTelemetry = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setTimeOfDay(17.6)
      const t = dbg.stepTicks(0, 2, 16)
      const s = dbg.getLookDevShots().hero
      dbg.setCamera(s.pos, s.target, s.fov)
      return t
    })
    const heroFrame = await assertBoxInFrame(
      page,
      [heroTelemetry.vehicle.x, heroTelemetry.vehicle.y + 0.86, heroTelemetry.vehicle.z],
      [0.44, 0.86, 0.40],
      '02-interactions hero protagonist',
      0.98,
      heroTelemetry.vehicle.yaw,
    )
    const lockupFrame = await assertBoxInFrame(
      page,
      [-15.5, 1.77, 18.0],
      [2.55, 1.77, 2.66],
      '02-interactions hero lockup',
      0.99,
      0,
    )
    const heroStats = await page.evaluate(() => window.__GAME_DEBUG__.sampleCanvasStats())
    await page.screenshot({ path: path.join(outDir, '01-hero-3quarter.png') })

    // 3. Close-up of the Stash Lockup security door, brass padlock, keypad LED & VICE LOCKUP 04 sign.
    // Step protagonist well clear of Ferrari enter radius (> 4.5 m) so '[E] ENTER FERRARI 458' is hidden.
    await page.evaluate((fnWalk) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-10.2, 23.0, 0.5, 160, true)`)
      dbg.setCamera([-8.1, 2.02, 20.3], [-13.25, 1.52, 18.0], 48)
    }, steerAndWalkTo.toString())
    await page.screenshot({ path: path.join(outDir, '02-closeup-detail.png') })

    // 4. Elevated overview showing lockup, protagonist, Ferrari, and track.
    await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const s = dbg.getLookDevShots().overview
      dbg.setCamera(s.pos, s.target, s.fov)
    })
    await page.screenshot({ path: path.join(outDir, '03-overview.png') })

    // 5. 6-frame filmstrip proving full inventory, lockpicking, breach, interior looting, rifle & boarding lifecycle.
    const frames = []
    const baseAudio = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setTimeOfDay(17.6)
      dbg.useChaseCamera()
      return dbg.getAudioTelemetry().interactions || {
        pistolShot: 0, rifleShot: 0, meleeSwing: 0, reload: 0, lockTick: 0, doorBreach: 0, pickup: 0,
      }
    })

    // Frame 1: Equip 9mm Pistol & fire a shot.
    const f1 = await page.evaluate(({ slot2, fire }) => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(slot2, 2, 16)
      dbg.stepTicks(0, 12, 16)
      const t = dbg.stepTicks(fire, 2, 16)
      dbg.setCamera([t.vehicle.x - 1.6, 1.48, t.vehicle.z - 2.3], [t.vehicle.x + 0.1, 1.18, t.vehicle.z - 0.1], 44)
      return t
    }, { slot2: INPUT_SLOT_2, fire: INPUT_FIRE })
    const a1 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().interactions)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 1 · 9mm Pistol Equip & Fire',
      sublabel: `slot=${Math.round(f1.worldTelemetry[12])} | ammo=${Math.round(f1.worldTelemetry[14])}/${Math.round(f1.worldTelemetry[15])} | shots=${a1.pistolShot - baseAudio.pistolShot}`,
    })

    // Reload test while walking toward lockup.
    await page.evaluate((rel) => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(0, 18, 16)
      dbg.stepTicks(rel, 2, 16)
      dbg.stepTicks(0, 62, 16)
    }, INPUT_RELOAD)

    // Frame 2: Equip Crowbar, walk to Stash Lockup doorway, do a quick melee swing on padlock, then hold [E] cracking lock (~57%).
    const f2 = await page.evaluate(({ slot3, fire, e, fnWalk, fnFace }) => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(slot3, 2, 16)
      dbg.stepTicks(0, 2, 16)
      eval(`(${fnWalk})(-11.8, 18.0, 0.45, 320, true)`)
      eval(`(${fnFace})(${Math.PI / 2}, 140)`)
      dbg.stepTicks(fire, 2, 16)
      dbg.stepTicks(0, 28, 16)
      const t = dbg.stepTicks(e, 34, 16)
      dbg.setCamera([-9.0, 1.95, 20.8], [-13.25, 1.65, 18.0], 56)
      return t
    }, { slot3: INPUT_SLOT_3, fire: INPUT_FIRE, e: INPUT_INTERACT, fnWalk: steerAndWalkTo.toString(), fnFace: faceAngle.toString() })
    const a2 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().interactions)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 2 · Crowbar Door Cracking',
      sublabel: `crack=${Math.round(f2.worldTelemetry[18] * 100)}% | door=${Math.round(f2.worldTelemetry[19])} | ticks=${a2.lockTick - baseAudio.lockTick}`,
    })

    // Frame 3: Finish cracking door -> stop immediately on breach to capture live spark burst.
    const f3 = await page.evaluate((e) => {
      const dbg = window.__GAME_DEBUG__
      for (let i = 0; i < 30; i++) {
        const stepTel = dbg.stepTicks(e, 2, 16)
        if (Math.round(stepTel.worldTelemetry[19]) >= 2) break
      }
      const t = dbg.stepTicks(0, 2, 16)
      dbg.setCamera([-8.8, 1.95, 20.6], [-13.3, 1.65, 18.0], 56)
      return t
    }, INPUT_INTERACT)
    const a3 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().interactions)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 3 · Security Door Breached Open',
      sublabel: `door=${Math.round(f3.worldTelemetry[19])} | breach=${a3.doorBreach - baseAudio.doorBreach} | sparks=${Math.round(f3.worldTelemetry[22])}`,
    })

    // Frame 4: Walk inside enterable lockup & loot weapon crate for 7.62 Rifle + flip wall light switch.
    const f4 = await page.evaluate(({ e, fnWalk, fnFace }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-15.25, 18.0, 0.40, 220, false)`)
      eval(`(${fnFace})(${Math.PI / 2}, 90)`)
      dbg.stepTicks(0, 2, 16)
      dbg.stepTicks(e, 2, 16)
      const t = dbg.stepTicks(0, 24, 16)
      dbg.setCamera([-13.5, 1.72, 16.5], [-16.3, 0.72, 18.0], 56)
      return t
    }, { e: INPUT_INTERACT, fnWalk: steerAndWalkTo.toString(), fnFace: faceAngle.toString() })
    const a4 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().interactions)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 4 · Inside Lockup & Crate Looted',
      sublabel: `ownedMask=${Math.round(f4.worldTelemetry[13])} | crateLooted=${Math.round(f4.worldTelemetry[20])} | pickups=${a4.pickup - baseAudio.pickup}`,
    })

    // Frame 5: Night clock check (interior lamp AUTO-ON at 21.5h), equip 7.62 Rifle & fire.
    const f5 = await page.evaluate(({ slot4, fire }) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(21.5)
      dbg.stepTicks(slot4, 2, 16)
      dbg.stepTicks(0, 12, 16)
      const t = dbg.stepTicks(fire, 2, 16)
      dbg.setCamera([-13.4, 1.56, 19.6], [-15.8, 1.05, 18.0], 52)
      return t
    }, { slot4: INPUT_SLOT_4, fire: INPUT_FIRE })
    const a5 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().interactions)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 5 · Night Lamp & 7.62 Rifle',
      sublabel: `light=${Math.round(f5.worldTelemetry[21])} | slot=${Math.round(f5.worldTelemetry[12])} | rifleShots=${a5.rifleShot - baseAudio.rifleShot}`,
    })

    // Test manual wall light switch toggle inside lockup (holster rifle -> fists so barrel never clips window).
    const swOn = await page.evaluate(({ e, slot1, fnWalk }) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(17.6)
      dbg.stepTicks(slot1, 2, 16)
      dbg.stepTicks(0, 2, 16)
      eval(`(${fnWalk})(-13.85, 17.12, 0.45, 180, false)`)
      const before = Math.round(dbg.getTelemetry().worldTelemetry[21])
      dbg.stepTicks(0, 2, 16)
      dbg.stepTicks(e, 2, 16)
      const afterOn = Math.round(dbg.stepTicks(0, 4, 16).worldTelemetry[21])
      return { before, afterOn }
    }, { e: INPUT_INTERACT, slot1: INPUT_SLOT_1, fnWalk: steerAndWalkTo.toString() })
    assert(swOn.before === 0 && swOn.afterOn === 1, `Expected wall switch toggle 0->1 at 17.6h, got ${JSON.stringify(swOn)}`)
    await page.evaluate(() => {
      window.__GAME_DEBUG__.setCamera([-14.2, 1.65, 20.1], [-15.2, 1.18, 17.5], 60)
    })
    await page.screenshot({ path: path.join(outDir, '05-daylight-switch-on.png') })
    const afterOff = await page.evaluate(({ e, fnWalk }) => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(e, 2, 16)
      const val = Math.round(dbg.stepTicks(0, 4, 16).worldTelemetry[21])
      eval(`(${fnWalk})(-14.2, 18.0, 0.35, 120, false)`)
      return val
    }, { e: INPUT_INTERACT, fnWalk: steerAndWalkTo.toString() })
    const swTest = { before: swOn.before, afterOn: swOn.afterOn, afterOff }

    // Frame 6: Exit lockup, walk back to Ferrari & press [E] to board (auto-holster).
    const f6 = await page.evaluate(({ e, fnWalk }) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(17.6)
      eval(`(${fnWalk})(-12.2, 18.0, 0.45, 220, false)`)
      eval(`(${fnWalk})(-2.5, 24.0, 1.4, 420, true)`)
      dbg.stepTicks(0, 2, 16)
      dbg.stepTicks(e, 2, 16)
      const t = dbg.stepTicks(0, 8, 16)
      dbg.setCamera([t.vehicle.x + 3.8, 2.0, t.vehicle.z + 5.2], [t.vehicle.x, 0.85, t.vehicle.z], 50)
      return t
    }, { e: INPUT_INTERACT, fnWalk: steerAndWalkTo.toString() })
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 6 · Exit Lockup & Board Ferrari',
      sublabel: `mode=${Math.round(f6.worldTelemetry[0])} | near=${f6.worldTelemetry[3] > 0.5}`,
    })

    const filmstripPath = path.join(outDir, '04-filmstrip.png')
    await createFilmstrip(browser, frames, filmstripPath, {
      cols: 3,
      tileWidth: 640,
      tileHeight: 360,
      title: '02-interactions-inventory-breach · Pistol → Crack → Breach → Loot → Night Rifle → Board Car',
    })

    // Hard assertions.
    assert(heroStats.nonZeroRatio > 0.95 && heroStats.uniqueSampleColors >= 6, `Hero canvas blank/flat: ${JSON.stringify(heroStats)}`)
    assert(Math.round(f1.worldTelemetry[12]) === 1, `Expected pistol slot=1 in Frame 1, got ${f1.worldTelemetry[12]}`)
    assert(Math.round(f1.worldTelemetry[14]) === 11, `Expected pistol ammo=11 after 1 shot, got ${f1.worldTelemetry[14]}`)
    assert(f2.worldTelemetry[18] > 0.25, `Expected lockpick crackProgress > 0.25 in Frame 2, got ${f2.worldTelemetry[18]}`)
    assert(Math.round(f3.worldTelemetry[19]) >= 2, `Expected doorState >= 2 after breach/crack, got ${f3.worldTelemetry[19]}`)
    assert(Math.round(f3.worldTelemetry[22]) > 0, `Expected live breach sparks > 0 in Frame 3, got ${f3.worldTelemetry[22]}`)
    assert(Math.round(f4.worldTelemetry[22]) === 0, `Expected breach sparks decayed to 0 by Frame 4, got ${f4.worldTelemetry[22]}`)
    assert(Math.round(f4.worldTelemetry[13]) === 7, `Expected ownedWeaponsMask === 7 after looting crate, got ${f4.worldTelemetry[13]}`)
    assert(Math.round(f4.worldTelemetry[20]) === 1, `Expected crateLooted === 1 after looting`)
    assert(Math.round(f5.worldTelemetry[21]) === 1, `Expected interior lamp ON at 21.5h`)
    assert(swTest.before === 0 && swTest.afterOn === 1 && swTest.afterOff === 0, `Expected wall switch toggle 0->1->0, got ${JSON.stringify(swTest)}`)
    assert(Math.round(f5.worldTelemetry[12]) === 3, `Expected rifle slot=3 equipped in Frame 5, got ${f5.worldTelemetry[12]}`)
    assert(Math.round(f6.worldTelemetry[0]) === 1, `Expected IN_VEHICLE mode=1 after boarding Ferrari, got ${f6.worldTelemetry[0]}`)
    assertDeltaGreater(a1.pistolShot, baseAudio.pistolShot, 1, 'Pistol shot audio count')
    assertDeltaGreater(a2.meleeSwing, baseAudio.meleeSwing, 1, 'Crowbar melee swing audio count')
    assertDeltaGreater(a2.reload, baseAudio.reload, 1, 'Reload audio count')
    assertDeltaGreater(a2.lockTick, baseAudio.lockTick, 1, 'Lock tick audio count')
    assertDeltaGreater(a3.doorBreach, baseAudio.doorBreach, 1, 'Door breach audio count')
    assertDeltaGreater(a4.pickup, baseAudio.pickup, 1, 'Pickup audio count')
    assertDeltaGreater(a5.rifleShot, baseAudio.rifleShot, 1, 'Rifle shot audio count')
    for (let i = 0; i < frames.length - 1; i++) {
      assert(!frames[i].buffer.equals(frames[i + 1].buffer), `Filmstrip frames ${i} and ${i + 1} byte-identical`)
    }

    return {
      ok: true,
      budgetTier: budget.tier,
      presetStats,
      heroFrame,
      lockupFrame,
      heroStats,
      deltas: {
        pistolShot: a1.pistolShot - baseAudio.pistolShot,
        meleeSwing: a2.meleeSwing - baseAudio.meleeSwing,
        reload: a2.reload - baseAudio.reload,
        lockTick: a2.lockTick - baseAudio.lockTick,
        doorBreach: a3.doorBreach - baseAudio.doorBreach,
        pickup: a4.pickup - baseAudio.pickup,
        rifleShot: a5.rifleShot - baseAudio.rifleShot,
        ownedMask: Math.round(f4.worldTelemetry[13]),
        doorState: Math.round(f3.worldTelemetry[19]),
        wallSwitchToggle: swTest,
        interiorLightNight: Math.round(f5.worldTelemetry[21]),
        finalMode: Math.round(f6.worldTelemetry[0]),
      },
      artifacts: [
        'web/test-artifacts/scenarios/02-interactions-inventory-breach/01-hero-3quarter.png',
        'web/test-artifacts/scenarios/02-interactions-inventory-breach/02-closeup-detail.png',
        'web/test-artifacts/scenarios/02-interactions-inventory-breach/03-overview.png',
        'web/test-artifacts/scenarios/02-interactions-inventory-breach/04-filmstrip.png',
        'web/test-artifacts/scenarios/02-interactions-inventory-breach/05-daylight-switch-on.png',
      ],
    }
  },
}
