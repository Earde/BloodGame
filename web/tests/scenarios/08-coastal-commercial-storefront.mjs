import path from 'node:path'
import {
  assert,
  assertBoxInFrame,
  assertDeltaGreater,
  createFilmstrip,
  getActiveBudget,
} from '../lib/harness.mjs'

const WT_PROMPT_KIND = 17
const WT_FUEL_CASH = 40
const WT_FUEL_WANTED = 41
const WT_SFX_SKYLINE_REPAIR = 53
const WT_SHOP_DOOR_OPEN = 70
const WT_SHOP_JUKEBOX_ON = 72
const WT_SHOP_MARQUEE_BROKEN = 73
const WT_SFX_SHOP_DOOR = 74
const WT_SFX_SHOP_REGISTER = 75
const WT_SFX_SHOP_JUKEBOX = 76
const WT_SFX_SHOP_MARQUEE = 77

function steerWalkTo(targetX, targetZ, stopDist = 0.45, maxTicks = 600, sprint = true) {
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

function faceAimAt(tx, tz, maxTicks = 140) {
  const dbg = window.__GAME_DEBUG__
  let t = dbg.getTelemetry()
  const targetYaw = Math.atan2(-(tx - t.vehicle.x), -(tz - t.vehicle.z))
  for (let i = 0; i < maxTicks; i++) {
    let err = targetYaw - t.vehicle.yaw
    while (err > Math.PI) err -= Math.PI * 2
    while (err < -Math.PI) err += Math.PI * 2
    if (Math.abs(err) <= 0.025) break
    t = dbg.stepTicks(err > 0 ? 4 : 8, 1, 16)
  }
  return dbg.stepTicks(0, 2, 16)
}

export default {
  name: '08-coastal-commercial-storefront',
  description:
    '2-story enterable Coastal Commercial Storefront ("PALM SURF & ESPRESSO"): open planter plaza, hinged brass/glass double doors, walk-in terrazzo interior, espresso register rob (+$180), surf jukebox toggle, neon marquee shatter & 22s repair',

  async run({ page, browser, outDir, budgets }) {
    const budget = getActiveBudget(budgets, budgets.currentBaselineTier)
    const highBudget = getActiveBudget(budgets, 'high')
    await page.evaluate((tier) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      dbg.reset(42)
      dbg.setQuality(tier)
      dbg.setTimeOfDay(17.6)
    }, budget.tier)

    // 1. Shot 1: Unobstructed hero 3/4 establishing view across open plaza (clears right planter wall & top-left HUD).
    const heroTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setCamera([-14.8, 2.85, 5.4], [-33.5, 3.85, 10.5], 56)
      return dbg.getTelemetry()
    })
    await assertBoxInFrame(page, [-33.75, 4.4, 10.5], [4.0, 4.4, 5.7], '01-hero-coastal-shop', 0.98)
    const heroBuf = await page.screenshot({ path: path.join(outDir, '01-hero-3quarter.png') })

    // Strict daytime (12:00h) WorldClock check: capture noon frame & compare against 02:00h night.
    const dayHour = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(12.0)
      dbg.setCamera([-14.8, 2.85, 5.4], [-33.5, 3.85, 10.5], 56)
      return dbg.getTelemetry().world.timeOfDay
    })
    assert(Math.abs(dayHour - 12.0) < 0.1, `Expected day timeOfDay=12.0, got ${dayHour}`)
    const noonBuf = await page.screenshot()

    const highHeroTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(17.6)
      dbg.setQuality('high')
      dbg.setCamera([-14.8, 2.85, 5.4], [-33.5, 3.85, 10.5], 56)
      return dbg.getTelemetry()
    })

    // 2. Shot 5: Night hero view (02:00h) proving cyan/coral neon marquee & warm interior pendants/jukebox glow.
    const highNightTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(2.0)
      dbg.setCamera([-14.8, 2.85, 5.4], [-33.5, 3.85, 10.5], 56)
      return dbg.getTelemetry()
    })
    const nightTel = await page.evaluate((tier) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setQuality(tier)
      dbg.setTimeOfDay(2.0)
      dbg.setCamera([-14.8, 2.85, 5.4], [-33.5, 3.85, 10.5], 56)
      return dbg.getTelemetry()
    }, budget.tier)
    const nightBuf = await page.screenshot({ path: path.join(outDir, '05-night-hero.png') })

    // 3. Shot 3: Elevated Ocean Drive overview proving broken alternating 2-story/3-story skyline & strict budget.
    const highOverviewTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setQuality('high')
      dbg.setTimeOfDay(17.6)
      dbg.setCamera([34.0, 18.5, 48.0], [-4.0, 1.0, 2.0], 60)
      return dbg.getTelemetry()
    })
    const overviewTel = await page.evaluate((tier) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setQuality(tier)
      dbg.setTimeOfDay(17.6)
      dbg.setCamera([34.0, 18.5, 48.0], [-4.0, 1.0, 2.0], 60)
      return dbg.getTelemetry()
    }, budget.tier)
    await assertBoxInFrame(page, [-33.75, 4.4, 10.5], [4.0, 4.4, 5.7], '03-overview-coastal-shop', 0.98)
    const overviewBuf = await page.screenshot({ path: path.join(outDir, '03-overview.png') })

    // 4. Filmstrip Frames 1..8: Door closed -> Door open -> Walk inside -> Rob register (burst!) -> Jukebox ON/OFF -> Marquee shatter (sparks!) -> Night dark -> 24s Repair.
    const frames = []
    const f1Tel = await page.evaluate(({ fnWalk, fnAim }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-11.0, 12.0, 0.55, 320, true)`)
      eval(`(${fnWalk})(-25.8, 12.0, 0.55, 420, true)`)
      eval(`(${fnWalk})(-29.0, 10.5, 0.45, 220, true)`)
      const t = eval(`(${fnAim})(-30.31, 10.5, 120)`)
      dbg.setCamera([-24.2, 2.1, 13.8], [-31.0, 1.8, 10.5], 48)
      return t
    }, { fnWalk: steerWalkTo.toString(), fnAim: faceAimAt.toString() })
    const f1Buf = await page.screenshot()
    frames.push({ label: '01: Closed brass doors (E)', buffer: f1Buf })

    const f2Tel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(16, 2, 16)
      dbg.stepTicks(0, 12, 16)
      dbg.setCamera([-24.2, 2.1, 13.8], [-31.0, 1.8, 10.5], 48)
      return dbg.getTelemetry()
    })
    const f2Buf = await page.screenshot()
    frames.push({ label: '02: Double doors swinging open', buffer: f2Buf })

    // Finish door swing fully open before Shot 2 eye-level closeup.
    await page.evaluate(() => {
      window.__GAME_DEBUG__.stepTicks(0, 24, 16)
      window.__GAME_DEBUG__.setCamera([-24.2, 1.88, 10.5], [-34.5, 1.95, 10.5], 56)
    })
    await assertBoxInFrame(page, [-30.31, 2.0, 10.5], [1.2, 2.0, 3.4], '02-closeup-coastal-shop', 0.98)
    const closeupBuf = await page.screenshot({ path: path.join(outDir, '02-closeup-detail.png') })

    const f3Tel = await page.evaluate(({ fnWalk, fnAim }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-32.2, 10.5, 0.35, 280, false)`)
      const t = eval(`(${fnAim})(-35.63, 11.85, 120)`)
      dbg.setCamera([-30.7, 2.15, 8.2], [-35.2, 1.2, 11.8], 56)
      return t
    }, { fnWalk: steerWalkTo.toString(), fnAim: faceAimAt.toString() })
    const f3Buf = await page.screenshot()
    frames.push({ label: '03: Inside terrazzo interior', buffer: f3Buf })

    const f4Tel = await page.evaluate(({ fnWalk, fnAim }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-34.2, 11.85, 0.45, 220, false)`)
      eval(`(${fnAim})(-35.63, 11.85, 100)`)
      dbg.stepTicks(16, 1, 16)
      const t = dbg.stepTicks(0, 1, 16)
      dbg.setCamera([-31.4, 1.92, 9.2], [-35.6, 1.22, 11.9], 56)
      return t
    }, { fnWalk: steerWalkTo.toString(), fnAim: faceAimAt.toString() })
    const f4Buf = await page.screenshot()
    frames.push({ label: '04: Rob register (+$180)', buffer: f4Buf })

    const f5Tel = await page.evaluate(({ fnWalk, fnAim }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-33.8, 10.2, 0.45, 220, false)`)
      eval(`(${fnWalk})(-33.9, 6.25, 0.45, 240, false)`)
      eval(`(${fnAim})(-35.2, 6.05, 100)`)
      dbg.stepTicks(16, 2, 16)
      const t = dbg.stepTicks(0, 6, 16)
      dbg.setCamera([-31.0, 2.0, 9.0], [-35.2, 1.15, 6.05], 54)
      return t
    }, { fnWalk: steerWalkTo.toString(), fnAim: faceAimAt.toString() })
    const f5Buf = await page.screenshot()
    frames.push({ label: '05: Surf jukebox ON', buffer: f5Buf })

    // Verify jukebox loop advances & toggle OFF cleanly before exiting to shoot marquee.
    await page.waitForTimeout(380)
    const jukeOffCheck = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const onAudio = dbg.getAudioTelemetry().skyline
      dbg.stepTicks(0, 2, 16)
      dbg.stepTicks(16, 2, 16)
      const offTel = dbg.stepTicks(0, 2, 16)
      const offAudio = dbg.getAudioTelemetry().skyline
      return { onSteps: onAudio?.jukeLoopSteps ?? 0, offOn: offTel.worldTelemetry[72], offLoop: offAudio?.jukeLoopActive ?? false, sfxJuke: offAudio?.shopJukebox ?? 0 }
    })
    assert(jukeOffCheck.onSteps > 0, `Expected jukebox surf loop to step while ON, got ${jukeOffCheck.onSteps}`)
    assert(Math.round(jukeOffCheck.offOn) === 0 && !jukeOffCheck.offLoop, `Expected jukebox OFF to halt loop: ${JSON.stringify(jukeOffCheck)}`)

    const f6Tel = await page.evaluate(({ fnWalk, fnAim }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-32.2, 10.5, 0.45, 260, false)`)
      eval(`(${fnWalk})(-26.2, 10.5, 0.45, 320, true)`)
      eval(`(${fnAim})(-30.13, 10.5, 120)`)
      dbg.stepTicks(4096, 2, 16)
      dbg.stepTicks(0, 4, 16)
      for (let i = 0; i < 4; i++) {
        dbg.stepTicks(32, 1, 16)
        dbg.stepTicks(0, 1, 16)
        if ((dbg.getTelemetry().worldTelemetry[73] ?? 0) > 0.5) break
        dbg.stepTicks(0, 10, 16)
      }
      dbg.setCamera([-20.5, 3.0, 16.0], [-31.0, 3.6, 10.5], 48)
      return dbg.getTelemetry()
    }, { fnWalk: steerWalkTo.toString(), fnAim: faceAimAt.toString() })
    const f6Buf = await page.screenshot()
    frames.push({ label: '06: Marquee shatter & sparks', buffer: f6Buf })

    const f7Tel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(2.0)
      dbg.setCamera([-14.8, 2.85, 5.4], [-33.5, 3.85, 10.5], 56)
      return dbg.getTelemetry()
    })
    const f7Buf = await page.screenshot()
    frames.push({ label: '07: Broken marquee at night', buffer: f7Buf })

    const f8Tel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(0, 410, 60)
      dbg.setCamera([-14.8, 2.85, 5.4], [-33.5, 3.85, 10.5], 56)
      return dbg.getTelemetry()
    })
    const f8Buf = await page.screenshot()
    frames.push({ label: '08: Auto-repaired after 22s', buffer: f8Buf })

    // Door re-close check after repair.
    const closeTel = await page.evaluate(({ fnWalk }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-29.0, 10.5, 0.45, 240, true)`)
      dbg.stepTicks(16, 2, 16)
      return dbg.stepTicks(0, 36, 16)
    }, { fnWalk: steerWalkTo.toString() })
    assert(Math.round(closeTel.worldTelemetry[WT_SHOP_DOOR_OPEN]) === 0, `Expected doors closed=0 after toggle, got ${closeTel.worldTelemetry[WT_SHOP_DOOR_OPEN]}`)
    const audioTel = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().skyline)
    assert(audioTel && audioTel.shopDoor >= 2 && audioTel.shopRegister >= 1 && audioTel.shopJukebox >= 2 && audioTel.shopMarquee >= 1, `Unexpected skyline audio telemetry: ${JSON.stringify(audioTel)}`)
    assert(Number.isFinite(audioTel.lastPan) && Number.isFinite(audioTel.lastDistGain), `Expected finite spatial audio params: ${JSON.stringify(audioTel)}`)

    await createFilmstrip(browser, frames, path.join(outDir, '04-filmstrip.png'), 4)

    // Assertions
    assert(!noonBuf.equals(nightBuf), 'Noon (12:00h) and night (02:00h) hero captures must differ')
    assert(!heroBuf.equals(nightBuf), 'Day and night hero captures must differ')
    assert(!f1Buf.equals(f2Buf), 'Opening shop doors must visually change frame')
    assert(!f6Buf.equals(f7Buf), 'Day vs night broken marquee must visually differ')
    assert(!f7Buf.equals(f8Buf), 'Repaired marquee at night must visually differ from broken')
    assert(Math.round(f1Tel.worldTelemetry[WT_PROMPT_KIND]) === 13, `Expected PROMPT_SHOP_DOOR=13, got ${f1Tel.worldTelemetry[WT_PROMPT_KIND]}`)
    assertDeltaGreater(Math.round(f2Tel.worldTelemetry[WT_SHOP_DOOR_OPEN]), 0, 1, 'shop_door_open')
    assertDeltaGreater(Math.round(f2Tel.worldTelemetry[WT_SFX_SHOP_DOOR]), 0, 1, 'shop_door_sfx')
    assert(f3Tel.vehicle.x < -31.5, `Expected protagonist inside shop x < -31.5, got ${f3Tel.vehicle.x}`)
    assert(f3Tel.vehicle.y >= 0.03, `Expected terrazzo floor height >= 0.03, got ${f3Tel.vehicle.y}`)
    assert(Math.round(f3Tel.worldTelemetry[WT_PROMPT_KIND]) !== 13, `Expected door prompt cleared deep inside shop, got ${f3Tel.worldTelemetry[WT_PROMPT_KIND]}`)
    assertDeltaGreater(Math.round(f4Tel.worldTelemetry[WT_FUEL_CASH]), 0, 180, 'shop_register_cash')
    assert(Math.round(f4Tel.worldTelemetry[WT_FUEL_WANTED]) >= 1, `Expected wanted >= 1 after register rob, got ${f4Tel.worldTelemetry[WT_FUEL_WANTED]}`)
    assertDeltaGreater(Math.round(f4Tel.worldTelemetry[WT_SFX_SHOP_REGISTER]), 0, 1, 'shop_register_sfx')
    assertDeltaGreater(Math.round(f5Tel.worldTelemetry[WT_SHOP_JUKEBOX_ON]), 0, 1, 'shop_jukebox_on')
    assertDeltaGreater(Math.round(f5Tel.worldTelemetry[WT_SFX_SHOP_JUKEBOX]), 0, 1, 'shop_jukebox_sfx')
    assertDeltaGreater(Math.round(f6Tel.worldTelemetry[WT_SHOP_MARQUEE_BROKEN]), 0, 1, 'shop_marquee_broken')
    assertDeltaGreater(Math.round(f6Tel.worldTelemetry[WT_SFX_SHOP_MARQUEE]), 0, 1, 'shop_marquee_sfx')
    assert(Math.round(f8Tel.worldTelemetry[WT_SHOP_MARQUEE_BROKEN]) === 0, `Expected marquee repaired=0, got ${f8Tel.worldTelemetry[WT_SHOP_MARQUEE_BROKEN]}`)
    assertDeltaGreater(Math.round(f8Tel.worldTelemetry[WT_SFX_SKYLINE_REPAIR]), 0, 1, 'shop_marquee_repair_sfx')

    assert(heroTel.drawCalls <= budget.maxDrawCalls, `hero drawCalls exceeded ${budget.tier}: ${heroTel.drawCalls} > ${budget.maxDrawCalls}`)
    assert(heroTel.triangles <= budget.maxTriangles, `hero triangles exceeded ${budget.tier}: ${heroTel.triangles} > ${budget.maxTriangles}`)
    assert(highHeroTel.drawCalls <= highBudget.maxDrawCalls, `high hero drawCalls exceeded: ${highHeroTel.drawCalls} > ${highBudget.maxDrawCalls}`)
    assert(highHeroTel.triangles <= highBudget.maxTriangles, `high hero triangles exceeded: ${highHeroTel.triangles} > ${highBudget.maxTriangles}`)
    assert(highNightTel.drawCalls <= highBudget.maxDrawCalls, `high night drawCalls exceeded: ${highNightTel.drawCalls} > ${highBudget.maxDrawCalls}`)
    assert(highOverviewTel.drawCalls <= highBudget.maxDrawCalls, `high overview drawCalls exceeded: ${highOverviewTel.drawCalls} > ${highBudget.maxDrawCalls}`)
    assert(highOverviewTel.triangles <= highBudget.maxTriangles, `high overview triangles exceeded: ${highOverviewTel.triangles} > ${highBudget.maxTriangles}`)
    assert(nightTel.drawCalls <= budget.maxDrawCalls, `night drawCalls exceeded ${budget.tier}: ${nightTel.drawCalls} > ${budget.maxDrawCalls}`)
    assert(overviewTel.drawCalls <= budget.maxDrawCalls, `overview drawCalls exceeded ${budget.tier}: ${overviewTel.drawCalls} > ${budget.maxDrawCalls}`)
    assert(overviewTel.triangles <= budget.maxTriangles, `overview triangles exceeded ${budget.tier}: ${overviewTel.triangles} > ${budget.maxTriangles}`)
    assert(heroTel.textureVramMB <= budget.maxTextureVramMB, `VRAM exceeded ${budget.tier}: ${heroTel.textureVramMB} > ${budget.maxTextureVramMB}`)

    return {
      budgets: {
        hero: { drawCalls: heroTel.drawCalls, triangles: heroTel.triangles, vramMB: heroTel.textureVramMB },
        highHero: { drawCalls: highHeroTel.drawCalls, triangles: highHeroTel.triangles, vramMB: highHeroTel.textureVramMB },
        highNight: { drawCalls: highNightTel.drawCalls, triangles: highNightTel.triangles },
        highOverview: { drawCalls: highOverviewTel.drawCalls, triangles: highOverviewTel.triangles },
        night: { drawCalls: nightTel.drawCalls, triangles: nightTel.triangles },
        overview: { drawCalls: overviewTel.drawCalls, triangles: overviewTel.triangles },
      },
      gameplay: {
        doorOpen: f2Tel.worldTelemetry[WT_SHOP_DOOR_OPEN],
        insidePos: [Number(f3Tel.vehicle.x.toFixed(2)), Number(f3Tel.vehicle.y.toFixed(3)), Number(f3Tel.vehicle.z.toFixed(2))],
        cashAfterRob: Math.round(f4Tel.worldTelemetry[WT_FUEL_CASH]),
        wantedAfterRob: Math.round(f4Tel.worldTelemetry[WT_FUEL_WANTED]),
        jukeboxOn: f5Tel.worldTelemetry[WT_SHOP_JUKEBOX_ON],
        jukeLoopSteps: jukeOffCheck.onSteps,
        jukeboxOffVerified: true,
        marqueeBroken: f6Tel.worldTelemetry[WT_SHOP_MARQUEE_BROKEN],
        marqueeRepaired: f8Tel.worldTelemetry[WT_SHOP_MARQUEE_BROKEN],
      },
      audio: audioTel,
      artifacts: [
        'web/test-artifacts/scenarios/08-coastal-commercial-storefront/01-hero-3quarter.png',
        'web/test-artifacts/scenarios/08-coastal-commercial-storefront/02-closeup-detail.png',
        'web/test-artifacts/scenarios/08-coastal-commercial-storefront/03-overview.png',
        'web/test-artifacts/scenarios/08-coastal-commercial-storefront/04-filmstrip.png',
        'web/test-artifacts/scenarios/08-coastal-commercial-storefront/05-night-hero.png',
      ],
    }
  },
}
