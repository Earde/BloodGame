import path from 'node:path'
import {
  assert,
  assertBoxInFrame,
  assertDeltaGreater,
  createBaselineCompare,
  createFilmstrip,
  getActiveBudget,
} from '../lib/harness.mjs'

const INPUT_W = 1
const INPUT_LEFT = 4
const INPUT_INTERACT = 16
const INPUT_FIRE = 32
const INPUT_SPRINT = 64
const INPUT_JUMP = 128
const INPUT_CROUCH = 256

export default {
  name: '01-playable-character',
  description:
    'GTA 6-style playable protagonist: low/med/high budgets, golden-hour hero & close-up, elevated overview, and 6-frame Idle -> Walk/Jog -> Sprint+Stamina -> Jump/Land -> Enter Car Seated -> Exit Car & Crouch/Emote filmstrip',

  async run({ page, browser, outDir, baselinesDir, budgets }) {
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
      presetStats[tier] = {
        drawCalls: t.drawCalls,
        triangles: t.triangles,
        textureVramMB: t.textureVramMB,
      }
    }
    await page.evaluate((tier) => window.__GAME_DEBUG__.setQuality(tier), budget.tier)

    // 2. Hero 3/4 golden-hour establishing shot (protagonist + Ferrari 458 Spider).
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
      '01-hero-3quarter protagonist',
      0.98,
      heroTelemetry.vehicle.yaw,
    )
    const heroStats = await page.evaluate(() => window.__GAME_DEBUG__.sampleCanvasStats())
    const heroPath = path.join(outDir, '01-hero-3quarter.png')
    await page.screenshot({ path: heroPath })

    // 3. Tight upper-body portrait & material separation close-up.
    await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const s = dbg.getLookDevShots().closeup
      dbg.setCamera(s.pos, s.target, s.fov)
    })
    const closeupPath = path.join(outDir, '02-closeup-detail.png')
    await page.screenshot({ path: closeupPath })

    // 4. Elevated golden-hour overview framing protagonist + Ferrari + ocean horizon.
    await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const s = dbg.getLookDevShots().overview
      dbg.setCamera(s.pos, s.target, s.fov)
    })
    const overviewPath = path.join(outDir, '03-overview.png')
    await page.screenshot({ path: overviewPath })

    // 5. 6-frame filmstrip proving full GTA 6 on-foot <-> vehicle lifecycle.
    const frames = []
    const baseAudio = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setTimeOfDay(17.6)
      dbg.useChaseCamera()
      return dbg.getAudioTelemetry().character || { footstep: 0, jump: 0, land: 0, carDoor: 0 }
    })

    // Frame 1: Idle beside Ferrari (prompt visible).
    const f1 = await page.evaluate(() => window.__GAME_DEBUG__.stepTicks(0, 6, 16))
    assert(Math.round(f1.worldTelemetry[0]) === 0, 'Expected ON_FOOT mode in Frame 1')
    assert(f1.worldTelemetry[3] > 0.5, 'Expected nearVehicle=true beside Ferrari in Frame 1')
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 1 · Idle Beside Ferrari',
      sublabel: `mode=FOOT | near=${f1.worldTelemetry[3] > 0.5} | stam=${f1.worldTelemetry[2].toFixed(2)}`,
    })

    // Frame 2: Walk / Jog forward with footstep SFX.
    const f2 = await page.evaluate((w) => window.__GAME_DEBUG__.stepTicks(w, 38, 16), INPUT_W)
    const a2 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().character)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 2 · Walk/Jog + Footsteps',
      sublabel: `v=${f2.vehicle.speed.toFixed(1)} m/s | steps=${a2.footstep - baseAudio.footstep}`,
    })

    // Frame 3: Sprint + Stamina drain + dust.
    const f3 = await page.evaluate((bits) => window.__GAME_DEBUG__.stepTicks(bits, 45, 16), INPUT_W | INPUT_SPRINT)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 3 · Sprint + Stamina Drain',
      sublabel: `v=${f3.vehicle.speed.toFixed(1)} m/s | stam=${f3.worldTelemetry[2].toFixed(2)} | dust=${f3.fx.activeSmoke}`,
    })

    // Frame 4: Jump airborne peak & land.
    const f4Air = await page.evaluate((bits) => window.__GAME_DEBUG__.stepTicks(bits, 21, 16), INPUT_JUMP)
    const airBuf = await page.screenshot()
    const f4Land = await page.evaluate(() => window.__GAME_DEBUG__.stepTicks(0, 64, 16))
    const a4 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().character)
    frames.push({
      buffer: airBuf,
      label: 'Frame 4 · Jump Arc & Land',
      sublabel: `peakY=${f4Air.vehicle.y.toFixed(2)}m | landY=${f4Land.vehicle.y.toFixed(2)}m | jumps=${a4.jump - baseAudio.jump} | lands=${a4.land - baseAudio.land}`,
    })

    // Crouch toggle & recovery verification (on foot).
    const fCrouch = await page.evaluate(({ c, w }) => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(c, 2, 16)
      dbg.stepTicks(0, 12, 16)
      return dbg.stepTicks(w, 20, 16)
    }, { c: INPUT_CROUCH, w: INPUT_W })
    const fCrouchOff = await page.evaluate((c) => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(c, 2, 16)
      return dbg.stepTicks(0, 16, 16)
    }, INPUT_CROUCH)

    // Frame 5: Reset beside car -> Press [E] to board Ferrari -> Drive seated.
    const f5 = await page.evaluate(({ e, w }) => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setTimeOfDay(17.6)
      dbg.stepTicks(e, 2, 16)
      dbg.stepTicks(0, 2, 16)
      const t = dbg.stepTicks(w, 28, 16)
      dbg.setCamera(
        [t.vehicle.x + 3.2, 2.0, t.vehicle.z + 4.4],
        [t.vehicle.x, 0.85, t.vehicle.z - 0.5],
        52,
      )
      return t
    }, { e: INPUT_INTERACT, w: INPUT_W })
    const a5 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().character)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 5 · Seated In Ferrari (Drive)',
      sublabel: `mode=CAR | v=${f5.vehicle.speed.toFixed(1)} m/s | doors=${a5.carDoor - baseAudio.carDoor}`,
    })

    // Frame 6: Stop -> Press [E] exit car -> Emote beside Ferrari.
    const f6 = await page.evaluate(({ e, l, f }) => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(0, 4, 16)
      dbg.stepTicks(e, 2, 16)
      dbg.stepTicks(0, 2, 16)
      dbg.stepTicks(l, 6, 16)
      const t = dbg.stepTicks(f, 8, 16)
      dbg.setCamera(
        [t.vehicle.x - 1.8, 1.55, t.vehicle.z - 2.9],
        [t.vehicle.x + 0.6, 0.95, t.vehicle.z + 0.1],
        50,
      )
      return t
    }, { e: INPUT_INTERACT, l: INPUT_LEFT, f: INPUT_FIRE })
    const a6 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().character)
    frames.push({
      buffer: await page.screenshot(),
      label: 'Frame 6 · Exit Car & Emote',
      sublabel: `mode=FOOT | anim=${Math.round(f6.worldTelemetry[1])} | doors=${a6.carDoor - baseAudio.carDoor}`,
    })

    // WorldClock night reactivity check (headlights activate at 21:50).
    const nightTel = await page.evaluate(() => window.__GAME_DEBUG__.setTimeOfDay(21.5))
    await page.evaluate(() => window.__GAME_DEBUG__.setTimeOfDay(17.6))

    const filmstripPath = path.join(outDir, '04-filmstrip.png')
    await createFilmstrip(browser, frames, filmstripPath, {
      cols: 3,
      tileWidth: 640,
      tileHeight: 360,
      title: '01-playable-character · Idle → Jog → Sprint → Jump → Drive Seated → Exit & Emote',
    })

    const baselineCompare = await createBaselineCompare(
      browser,
      path.join(baselinesDir, 'scenarios', '01-playable-character', '01-hero-3quarter.png'),
      heroPath,
      path.join(outDir, '05-baseline-compare.png'),
      '01-playable-character / 01-hero-3quarter',
    )

    // Hard assertions on full lifecycle & audio parity.
    assert(heroStats.nonZeroRatio > 0.95 && heroStats.uniqueSampleColors >= 6, `Hero canvas blank/flat: ${JSON.stringify(heroStats)}`)
    assert(f2.vehicle.z < f1.vehicle.z - 1.5, `Character did not jog forward (${f1.vehicle.z} -> ${f2.vehicle.z})`)
    assert(f3.vehicle.speed > f2.vehicle.speed + 1.0, `Sprint did not exceed jog speed (${f2.vehicle.speed} -> ${f3.vehicle.speed})`)
    assert(f3.worldTelemetry[2] < 0.90, `Expected stamina drain < 0.90 during sprint, got ${f3.worldTelemetry[2]}`)
    assert(f3.fx.activeSmoke >= 1, `Expected sprint foot dust activeSmoke >= 1, got ${f3.fx.activeSmoke}`)
    assert(f4Air.vehicle.y > 0.35, `Expected airborne jump y > 0.35m, got ${f4Air.vehicle.y}`)
    assert(f4Land.vehicle.y <= 0.02, `Expected grounded landing y <= 0.02m, got ${f4Land.vehicle.y}`)
    assert(f4Land.worldTelemetry[2] > f3.worldTelemetry[2] + 0.05, `Expected stamina recovery after rest (${f3.worldTelemetry[2]} -> ${f4Land.worldTelemetry[2]})`)
    assert(Math.round(fCrouch.worldTelemetry[5]) === 1 && Math.round(fCrouch.worldTelemetry[1]) === 5, `Expected crouch state (crouch=1, anim=5), got crouch=${fCrouch.worldTelemetry[5]} anim=${fCrouch.worldTelemetry[1]}`)
    assert(fCrouch.vehicle.speed < f2.vehicle.speed, `Expected crouch speed (${fCrouch.vehicle.speed}) < jog speed (${f2.vehicle.speed})`)
    assert(Math.round(fCrouchOff.worldTelemetry[5]) === 0, `Expected crouch untoggled, got ${fCrouchOff.worldTelemetry[5]}`)
    assert(nightTel.fx.headlightIntensity > 0.5, `Expected night headlightIntensity > 0.5 at 21.5h, got ${nightTel.fx.headlightIntensity}`)
    assert(Math.round(f5.worldTelemetry[0]) === 1, 'Expected IN_VEHICLE mode=1 after pressing E')
    assert(Math.round(f6.worldTelemetry[0]) === 0, 'Expected ON_FOOT mode=0 after exiting car')
    assertDeltaGreater(a2.footstep, baseAudio.footstep, 1, 'Footstep audio count')
    assertDeltaGreater(a4.jump, baseAudio.jump, 1, 'Jump audio count')
    assertDeltaGreater(a4.land, baseAudio.land, 1, 'Land audio count')
    assertDeltaGreater(a6.carDoor, baseAudio.carDoor, 2, 'Car door enter+exit audio count')
    assertDeltaGreater(a6.carEnter, baseAudio.carEnter ?? 0, 1, 'Car enter audio count')
    assertDeltaGreater(a6.carExit, baseAudio.carExit ?? 0, 1, 'Car exit audio count')
    assert(!frames[0].buffer.equals(frames[2].buffer), 'Idle and Sprint frames are byte-identical')
    assert(!frames[4].buffer.equals(frames[5].buffer), 'Drive and Exit frames are byte-identical')

    return {
      ok: true,
      budgetTier: budget.tier,
      presetStats,
      heroFrame,
      heroStats,
      deltas: {
        footstep: a2.footstep - baseAudio.footstep,
        jump: a4.jump - baseAudio.jump,
        land: a4.land - baseAudio.land,
        carDoor: a6.carDoor - baseAudio.carDoor,
        carEnter: a6.carEnter - (baseAudio.carEnter ?? 0),
        carExit: a6.carExit - (baseAudio.carExit ?? 0),
        staminaAfterSprint: Number(f3.worldTelemetry[2].toFixed(3)),
        staminaRecovered: Number(f4Land.worldTelemetry[2].toFixed(3)),
        sprintDust: f3.fx.activeSmoke,
        crouchSpeed: Number(fCrouch.vehicle.speed.toFixed(3)),
        nightHeadlightIntensity: Number(nightTel.fx.headlightIntensity.toFixed(3)),
        jumpPeakY: Number(f4Air.vehicle.y.toFixed(3)),
      },
      baselineCompare,
      artifacts: [
        'web/test-artifacts/scenarios/01-playable-character/01-hero-3quarter.png',
        'web/test-artifacts/scenarios/01-playable-character/02-closeup-detail.png',
        'web/test-artifacts/scenarios/01-playable-character/03-overview.png',
        'web/test-artifacts/scenarios/01-playable-character/04-filmstrip.png',
        ...(baselineCompare.hasBaseline
          ? ['web/test-artifacts/scenarios/01-playable-character/05-baseline-compare.png']
          : []),
      ],
    }
  },
}
