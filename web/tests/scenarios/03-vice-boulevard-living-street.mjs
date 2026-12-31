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
const INPUT_SLOT_2 = 4096

// World telemetry offsets relative to BASE_TELEMETRY_FLOATS = 24.
const WT_MODE = 0
const WT_BROKEN_LAMPS = 30
const WT_BROKEN_HYDRANTS = 31
const WT_ACTIVE_SPRAY = 32
const WT_BROKEN_FURNITURE = 36

// Boulevard prop coordinates (mirror sim/game/slices/boulevard/{boulevard,furniture}.blood).
const LAMP_4 = [-10.6, 10.0]
const LAMP_2 = [-10.6, -18.0]
const HYDRANT_2 = [-9.65, 25.0]
const HYDRANT_0 = [-9.65, -24.0]
const BOLLARD_0 = [-9.65, 8.2]
const FERRARI_SPAWN = [-2.2, 24.0]

function steerWalkTo(targetX, targetZ, stopDist = 0.45, maxTicks = 320, sprint = true) {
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
  return dbg.stepTicks(0, 6, 16)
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

function steerDriveRam(targetX, targetZ, stopBrokenCount, maxTicks = 280) {
  const dbg = window.__GAME_DEBUG__
  let t = dbg.getTelemetry()
  for (let i = 0; i < maxTicks; i++) {
    if (Math.round(t.worldTelemetry[30]) >= stopBrokenCount) break
    const dx = targetX - t.vehicle.x
    const dz = targetZ - t.vehicle.z
    const desired = Math.atan2(-dx, -dz)
    let err = desired - t.vehicle.yaw
    while (err > Math.PI) err -= Math.PI * 2
    while (err < -Math.PI) err += Math.PI * 2
    let bits = 1
    if (err > 0.05) bits |= 4
    else if (err < -0.05) bits |= 8
    t = dbg.stepTicks(bits, 2, 16)
  }
  // Brake ~0.42 s on impact so Ferrari + clearly tilted mid-fall lamp (~24 deg) stay framed together.
  t = dbg.stepTicks(2, 26, 16)
  return t
}

export default {
  name: '03-vice-boulevard-living-street',
  description:
    'Vice Coast living boulevard: Day/Night auto-lamps, shoot streetlamp & fire hydrant geyser, dynamic Ferrari ram destruction, and full auto-repair lifecycle',

  async run({ page, browser, outDir, budgets }) {
    const budget = getActiveBudget(budgets, budgets.currentBaselineTier)

    // 1. Check low, medium, and high presets stay within budgets.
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

    // 2. Shot 1: Golden-hour Vice Coast boulevard front-3/4 establishing shot.
    const heroTelemetry = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      dbg.reset(42)
      dbg.setTimeOfDay(17.6)
      const t = dbg.stepTicks(0, 2, 16)
      dbg.setCamera([4.6, 2.25, 11.4], [-6.8, 1.48, 22.8], 56)
      return t
    })
    const heroProtagFrame = await assertBoxInFrame(
      page,
      [heroTelemetry.vehicle.x, heroTelemetry.vehicle.y + 0.86, heroTelemetry.vehicle.z],
      [0.44, 0.86, 0.40],
      '03-boulevard hero protagonist',
      0.98,
      heroTelemetry.vehicle.yaw,
    )
    const heroCarFrame = await assertBoxInFrame(
      page,
      [FERRARI_SPAWN[0], 0.6, FERRARI_SPAWN[1]],
      [0.95, 0.55, 2.15],
      '03-boulevard hero Ferrari',
      0.98,
      0,
    )
    const heroLockupFrame = await assertBoxInFrame(
      page,
      [-15.5, 1.77, 18.0],
      [2.55, 1.77, 2.66],
      '03-boulevard hero lockup',
      0.99,
      0,
    )
    const heroStats = await page.evaluate(() => window.__GAME_DEBUG__.sampleCanvasStats())
    await page.screenshot({ path: path.join(outDir, '01-hero-3quarter.png') })

    // 3. Shot 2: Intimate ground-level hero closeup of crimson hydrant 0 + chamfered curb + lamp 2 base (zero column tangent).
    // Walk protagonist well clear of Ferrari (> 6 m) so NO '[E] ENTER FERRARI 458' prompt appears.
    await page.evaluate((fnWalk) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-10.8, 22.0, 0.5, 160, true)`)
      dbg.setCamera([-7.9, 1.05, -26.35], [-10.05, 0.78, -22.8], 46)
    }, steerWalkTo.toString())
    const hydrantFrame = await assertBoxInFrame(
      page,
      [HYDRANT_0[0], 0.42, HYDRANT_0[1]],
      [0.26, 0.42, 0.26],
      '03-boulevard closeup hydrant 0',
      0.96,
      0,
    )
    const hydrantHeightNdc = hydrantFrame.maxNdcY - hydrantFrame.minNdcY
    assert(hydrantHeightNdc >= 0.22, `Shot 2 hydrant too small: ndcHeight=${hydrantHeightNdc.toFixed(4)} < 0.22`)
    await page.screenshot({ path: path.join(outDir, '02-closeup-detail.png') })

    // 4. Shot 3: Elevated coastal overview showing lanes, crosswalk, palms, seawall, ocean surf & ridge.
    await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setCamera([14.0, 18.5, 48.0], [-2.0, 1.0, -24.0], 58)
    })
    await page.screenshot({ path: path.join(outDir, '03-overview.png') })

    // 5. 6-frame filmstrip proving full systemic Vice Coast boulevard lifecycle.
    const frames = []
    const baseAudio = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setTimeOfDay(13.0)
      dbg.stepTicks(0, 2, 16)
      return dbg.getAudioTelemetry().boulevard || { lampBreak: 0, hydrantBurst: 0, propRepair: 0, furnitureBreak: 0 }
    })

    // Frame 1: Day (13:00) — streetlamps OFF.
    const f1 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(13.0)
      const t = dbg.stepTicks(0, 2, 16)
      dbg.setCamera([3.5, 3.2, 34.0], [-7.5, 1.8, 6.0], 54)
      return t
    })
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 1 · Day (13:00) Lamps OFF',
      sublabel: `brokenLamps=${Math.round(f1.worldTelemetry[WT_BROKEN_LAMPS])} | night=${f1.fx.headlightIntensity.toFixed(2)}`,
    })

    // Frame 2: Night (21:30) — streetlamps AUTO-ON illuminating boulevard & lockup frontage.
    const f2 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(21.5)
      const t = dbg.stepTicks(0, 2, 16)
      dbg.setCamera([3.5, 3.2, 34.0], [-7.5, 1.8, 6.0], 54)
      return t
    })
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 2 · Night (21:30) Lamps AUTO-ON',
      sublabel: `brokenLamps=${Math.round(f2.worldTelemetry[WT_BROKEN_LAMPS])} | night=${f2.fx.headlightIntensity.toFixed(2)}`,
    })

    // Frame 3: Walk west toward streetlamp 4 (-10.6, +10.0) & bollard 0 (-9.65, +8.2), shoot both with 9mm.
    const f3 = await page.evaluate(({ slot2, fire, lamp, bollard, fnWalk, fnFace }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-6.8, ${lamp[1]}, 0.4, 340, true)`)
      eval(`(${fnFace})(${Math.PI / 2}, 140)`)
      dbg.stepTicks(slot2, 2, 16)
      dbg.stepTicks(0, 14, 16)
      dbg.stepTicks(fire, 2, 16)
      dbg.stepTicks(0, 14, 16)
      eval(`(${fnWalk})(-6.8, ${bollard[1]}, 0.4, 180, true)`)
      eval(`(${fnFace})(${Math.PI / 2}, 120)`)
      dbg.stepTicks(0, 14, 16)
      dbg.stepTicks(fire, 2, 16)
      const t = dbg.stepTicks(0, 38, 16)
      dbg.setCamera([-2.4, 2.35, 15.8], [-10.6, 1.65, 9.0], 56)
      return t
    }, { slot2: INPUT_SLOT_2, fire: INPUT_FIRE, lamp: LAMP_4, bollard: BOLLARD_0, fnWalk: steerWalkTo.toString(), fnFace: faceYaw.toString() })
    const a3 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().boulevard)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 3 · Shoot Lamp & Bollard',
      sublabel: `brokenLamps=${Math.round(f3.worldTelemetry[WT_BROKEN_LAMPS])} | lampBreak=${a3.lampBreak - baseAudio.lampBreak} | brokenFurn=${Math.round(f3.worldTelemetry[WT_BROKEN_FURNITURE])} | furnBrk=${a3.furnitureBreak - baseAudio.furnitureBreak}`,
    })

    // Frame 4: Walk to fire hydrant 2 (-9.65, +25.0) & shoot dead-center (bonnet shears + geyser erupts).
    const f4 = await page.evaluate(({ fire, hydrant, fnWalk, fnFace }) => {
      const dbg = window.__GAME_DEBUG__
      const cur = eval(`(${fnWalk})(-6.4, ${hydrant[1]}, 0.35, 380, true)`)
      const aimYaw = Math.atan2(-(hydrant[0] - cur.vehicle.x), -(hydrant[1] - cur.vehicle.z))
      eval(`(${fnFace})`)(aimYaw, 140)
      dbg.stepTicks(0, 18, 16)
      dbg.stepTicks(fire, 2, 16)
      const t = dbg.stepTicks(0, 14, 16)
      dbg.setCamera([-3.8, 2.1, 29.2], [-9.8, 1.65, 25.0], 50)
      return t
    }, { fire: INPUT_FIRE, hydrant: HYDRANT_2, fnWalk: steerWalkTo.toString(), fnFace: faceYaw.toString() })
    const a4 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().boulevard)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 4 · Hydrant Geyser Burst',
      sublabel: `brokenHyd=${Math.round(f4.worldTelemetry[WT_BROKEN_HYDRANTS])} | spray=${Math.round(f4.worldTelemetry[WT_ACTIVE_SPRAY])} | burst=${a4.hydrantBurst - baseAudio.hydrantBurst}`,
    })

    // In-browser check: walk protagonist into active hydrant geyser and assert upward push.
    const geyserLift = await page.evaluate(({ hydrant, fnWalk }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(${hydrant[0] + 0.85}, ${hydrant[1]}, 0.55, 220, true)`)
      let maxY = 0
      let sawAirborne = false
      for (let i = 0; i < 20; i++) {
        const t = dbg.stepTicks(0, 2, 16)
        if (t.vehicle.y > maxY) maxY = t.vehicle.y
        if ((t.worldTelemetry[4] ?? 1) < 0.5) sawAirborne = true
      }
      return { maxY, sawAirborne }
    }, { hydrant: HYDRANT_2, fnWalk: steerWalkTo.toString() })
    assert(geyserLift.sawAirborne || geyserLift.maxY > 0.15, `Expected hydrant geyser upward push, got ${JSON.stringify(geyserLift)}`)

    // Frame 5: Board Ferrari & ram streetlamp 2 (-10.6, -18.0) keeping continuous Night clock (21.5h).
    const f5 = await page.evaluate(({ e, car, lamp, fnWalk, fnRam }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(${car[0] - 2.3}, ${car[1]}, 0.75, 260, true)`)
      dbg.stepTicks(0, 2, 16)
      dbg.stepTicks(e, 2, 16)
      dbg.stepTicks(0, 4, 16)
      const t = eval(`(${fnRam})(${lamp[0]}, ${lamp[1]}, 2, 320)`)
      const midX = (t.vehicle.x + lamp[0]) * 0.5
      const midZ = (t.vehicle.z + lamp[1]) * 0.5
      dbg.setCamera([lamp[0] + 7.8, 2.65, lamp[1] - 5.2], [midX - 0.3, 1.85, midZ + 0.4], 58)
      return t
    }, { e: INPUT_INTERACT, car: FERRARI_SPAWN, lamp: LAMP_2, fnWalk: steerWalkTo.toString(), fnRam: steerDriveRam.toString() })
    const a5 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().boulevard)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 5 · Ferrari Rams Streetlamp',
      sublabel: `mode=${Math.round(f5.worldTelemetry[WT_MODE])} | brokenLamps=${Math.round(f5.worldTelemetry[WT_BROKEN_LAMPS])} | lampBreak=${a5.lampBreak - baseAudio.lampBreak}`,
    })

    // Frame 6: Fast-forward repair cycle (~24 s at 100 ms clamped ticks) -> intact lamps & dry hydrant.
    const f6 = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(21.5)
      const t = dbg.stepTicks(0, 240, 100)
      dbg.setCamera([-2.8, 2.6, 30.8], [-10.2, 1.5, 22.8], 52)
      return t
    })
    const a6 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().boulevard)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 6 · Auto-Repair Cycle Complete',
      sublabel: `brokenL=${Math.round(f6.worldTelemetry[WT_BROKEN_LAMPS])} | brokenH=${Math.round(f6.worldTelemetry[WT_BROKEN_HYDRANTS])} | spray=${Math.round(f6.worldTelemetry[WT_ACTIVE_SPRAY])} | repair=${a6.propRepair - baseAudio.propRepair}`,
    })

    const filmstripPath = path.join(outDir, '04-filmstrip.png')
    await createFilmstrip(browser, frames, filmstripPath, {
      cols: 3,
      tileWidth: 640,
      tileHeight: 360,
      title: '03-vice-boulevard-living-street · Day → Night → Shoot Lamp → Hydrant Geyser → Ram → Repair',
    })

    // Hard assertions.
    assert(heroStats.nonZeroRatio > 0.95 && heroStats.uniqueSampleColors >= 6, `Hero canvas blank/flat: ${JSON.stringify(heroStats)}`)
    assert(Math.round(f1.worldTelemetry[WT_BROKEN_LAMPS]) === 0 && f1.fx.headlightIntensity < 0.05, `Frame 1 expected day lamps OFF, got broken=${f1.worldTelemetry[WT_BROKEN_LAMPS]} night=${f1.fx.headlightIntensity}`)
    assert(Math.round(f2.worldTelemetry[WT_BROKEN_LAMPS]) === 0 && f2.fx.headlightIntensity > 0.95, `Frame 2 expected night lamps ON, got broken=${f2.worldTelemetry[WT_BROKEN_LAMPS]} night=${f2.fx.headlightIntensity}`)
    assert(Math.round(f3.worldTelemetry[WT_BROKEN_LAMPS]) === 1, `Frame 3 expected brokenLamps=1 after shooting lamp 4, got ${f3.worldTelemetry[WT_BROKEN_LAMPS]}`)
    assert(Math.round(f3.worldTelemetry[WT_BROKEN_FURNITURE]) >= 1, `Frame 3 expected brokenFurniture >= 1 after shooting bollard 0, got ${f3.worldTelemetry[WT_BROKEN_FURNITURE]}`)
    assert(Math.round(f4.worldTelemetry[WT_BROKEN_HYDRANTS]) === 1, `Frame 4 expected brokenHydrants=1 after shooting hydrant 2, got ${f4.worldTelemetry[WT_BROKEN_HYDRANTS]}`)
    assert(Math.round(f4.worldTelemetry[WT_ACTIVE_SPRAY]) > 0, `Frame 4 expected activeSpray > 0, got ${f4.worldTelemetry[WT_ACTIVE_SPRAY]}`)
    assert(Math.round(f5.worldTelemetry[WT_MODE]) === 1, `Frame 5 expected IN_VEHICLE mode=1, got ${f5.worldTelemetry[WT_MODE]}`)
    assert(Math.round(f5.worldTelemetry[WT_BROKEN_LAMPS]) >= 2, `Frame 5 expected brokenLamps >= 2 after Ferrari ram, got ${f5.worldTelemetry[WT_BROKEN_LAMPS]}`)
    assert(Math.round(f6.worldTelemetry[WT_BROKEN_LAMPS]) === 0, `Frame 6 expected brokenLamps=0 after repair, got ${f6.worldTelemetry[WT_BROKEN_LAMPS]}`)
    assert(Math.round(f6.worldTelemetry[WT_BROKEN_HYDRANTS]) === 0, `Frame 6 expected brokenHydrants=0 after repair, got ${f6.worldTelemetry[WT_BROKEN_HYDRANTS]}`)
    assert(Math.round(f6.worldTelemetry[WT_BROKEN_FURNITURE]) === 0, `Frame 6 expected brokenFurniture=0 after repair, got ${f6.worldTelemetry[WT_BROKEN_FURNITURE]}`)
    assert(Math.round(f6.worldTelemetry[WT_ACTIVE_SPRAY]) === 0, `Frame 6 expected activeSpray=0 after repair, got ${f6.worldTelemetry[WT_ACTIVE_SPRAY]}`)
    assertDeltaGreater(a3.lampBreak, baseAudio.lampBreak, 1, 'Lamp break audio count (shot)')
    assertDeltaGreater(a3.furnitureBreak, baseAudio.furnitureBreak, 1, 'Furniture break audio count (bollard)')
    assertDeltaGreater(a4.hydrantBurst, baseAudio.hydrantBurst, 1, 'Hydrant burst audio count')
    assertDeltaGreater(a5.lampBreak, baseAudio.lampBreak, 2, 'Lamp break audio count (shot + ram)')
    assertDeltaGreater(a6.propRepair, baseAudio.propRepair, 3, 'Prop repair audio count')
    for (let i = 0; i < frames.length - 1; i++) {
      assert(!frames[i].buffer.equals(frames[i + 1].buffer), `Filmstrip frames ${i} and ${i + 1} byte-identical`)
    }

    return {
      ok: true,
      budgetTier: budget.tier,
      presetStats,
      heroProtagFrame,
      heroCarFrame,
      heroLockupFrame,
      hydrantFrame,
      geyserLift,
      heroStats,
      deltas: {
        lampBreak: a5.lampBreak - baseAudio.lampBreak,
        hydrantBurst: a4.hydrantBurst - baseAudio.hydrantBurst,
        furnitureBreak: a3.furnitureBreak - baseAudio.furnitureBreak,
        propRepair: a6.propRepair - baseAudio.propRepair,
        peakSpray: Math.round(f4.worldTelemetry[WT_ACTIVE_SPRAY]),
        repairedSpray: Math.round(f6.worldTelemetry[WT_ACTIVE_SPRAY]),
        ramBrokenLamps: Math.round(f5.worldTelemetry[WT_BROKEN_LAMPS]),
      },
      artifacts: [
        'web/test-artifacts/scenarios/03-vice-boulevard-living-street/01-hero-3quarter.png',
        'web/test-artifacts/scenarios/03-vice-boulevard-living-street/02-closeup-detail.png',
        'web/test-artifacts/scenarios/03-vice-boulevard-living-street/03-overview.png',
        'web/test-artifacts/scenarios/03-vice-boulevard-living-street/04-filmstrip.png',
      ],
    }
  },
}
