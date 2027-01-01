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
const WT_APT_DOOR_OPEN = 78
const WT_APT_MAILBOX_CD = 79
const WT_APT_INTERCOM_ACTIVE = 80
const WT_APT_SCONCE_BROKEN = 81
const WT_SFX_APT_DOOR = 82
const WT_SFX_APT_INTERCOM = 83
const WT_SFX_APT_MAILBOX = 84
const WT_SFX_APT_SCONCE = 85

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
  name: '09-art-deco-residential-apartments',
  description:
    '4-story Streamline Moderne Coastal Apartments ("CORAL PALMS"): open courtyard gap, hinged brass/glass double doors, walk-in marble lobby, resident intercom buzz, mailbox bank loot (+$140), exterior globe sconce shatter & 20s repair',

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

    // 1. Shot 1: Unobstructed hero 3/4 view framing FULL 18.04m Coral Palms incl. rooftop cedar water tower & clearing billboard.
    const heroTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setCamera([-14.8, 4.3, 12.6], [-33.6, 8.2, -4.0], 66)
      return dbg.getTelemetry()
    })
    await assertBoxInFrame(page, [-34.05, 9.02, -4.0], [4.2, 9.02, 5.6], '01-hero-coral-palms', 0.98)
    const heroBuf = await page.screenshot({ path: path.join(outDir, '01-hero-3quarter.png') })

    // Strict daytime (12:00h) WorldClock check vs 02:00h night.
    const dayHour = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(12.0)
      dbg.setCamera([-14.8, 4.3, 12.6], [-33.6, 8.2, -4.0], 66)
      return dbg.getTelemetry().world.timeOfDay
    })
    assert(Math.abs(dayHour - 12.0) < 0.1, `Expected day timeOfDay=12.0, got ${dayHour}`)
    const noonBuf = await page.screenshot()

    const highHeroTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(17.6)
      dbg.setQuality('high')
      dbg.setCamera([-14.8, 4.3, 12.6], [-33.6, 8.2, -4.0], 66)
      return dbg.getTelemetry()
    })

    // 2. Shot 5: Night hero view (02:00h) proving coral/teal sign, warm varied apartment windows & globe sconces.
    const highNightTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(2.0)
      dbg.setCamera([-14.8, 4.3, 12.6], [-33.6, 8.2, -4.0], 66)
      return dbg.getTelemetry()
    })
    const nightTel = await page.evaluate((tier) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setQuality(tier)
      dbg.setTimeOfDay(2.0)
      dbg.setCamera([-14.8, 4.3, 12.6], [-33.6, 8.2, -4.0], 66)
      return dbg.getTelemetry()
    }, budget.tier)
    const nightBuf = await page.screenshot({ path: path.join(outDir, '05-night-hero.png') })

    // 3. Shot 3: Elevated Ocean Drive overview proving varied 2/3/4-story rhythm & strict budget.
    const highOverviewTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setQuality('high')
      dbg.setTimeOfDay(17.6)
      dbg.setCamera([34.0, 20.5, 42.0], [-10.0, 2.5, -2.0], 60)
      return dbg.getTelemetry()
    })
    const overviewTel = await page.evaluate((tier) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setQuality(tier)
      dbg.setTimeOfDay(17.6)
      dbg.setCamera([34.0, 20.5, 42.0], [-10.0, 2.5, -2.0], 60)
      return dbg.getTelemetry()
    }, budget.tier)
    await assertBoxInFrame(page, [-34.05, 6.2, -4.0], [4.2, 6.2, 5.6], '03-overview-coral-palms', 0.98)
    const overviewBuf = await page.screenshot({ path: path.join(outDir, '03-overview.png') })

    // 4. Filmstrip 1..8: closed doors -> swing -> marble lobby -> intercom -> mailbox (+$140) -> sconce shatter -> dark broken night -> repaired.
    const frames = []
    const f1Tel = await page.evaluate(({ fnWalk, fnAim }) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(17.6)
      eval(`(${fnWalk})(-11.0, -4.0, 0.55, 420, true)`)
      eval(`(${fnWalk})(-25.8, -4.0, 0.55, 420, true)`)
      eval(`(${fnWalk})(-28.9, -4.0, 0.45, 220, true)`)
      const t = eval(`(${fnAim})(-29.85, -4.0, 120)`)
      dbg.setCamera([-23.8, 2.2, -7.2], [-30.6, 1.85, -4.0], 48)
      return t
    }, { fnWalk: steerWalkTo.toString(), fnAim: faceAimAt.toString() })
    const f1Buf = await page.screenshot()
    frames.push({ label: '01: Closed lobby doors (E)', buffer: f1Buf })

    const f2Tel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(16, 2, 16)
      dbg.stepTicks(0, 14, 16)
      dbg.setCamera([-23.8, 2.2, -7.2], [-30.6, 1.85, -4.0], 48)
      return dbg.getTelemetry()
    })
    const f2Buf = await page.screenshot()
    frames.push({ label: '02: Double doors swinging open', buffer: f2Buf })

    await page.evaluate(() => {
      window.__GAME_DEBUG__.stepTicks(0, 26, 16)
      window.__GAME_DEBUG__.setCamera([-23.8, 2.0, -4.0], [-34.0, 2.2, -4.0], 56)
    })
    await assertBoxInFrame(page, [-29.85, 2.0, -4.0], [1.2, 2.0, 3.4], '02-closeup-coral-palms', 0.98)
    const closeupBuf = await page.screenshot({ path: path.join(outDir, '02-closeup-detail.png') })

    const f3Tel = await page.evaluate(({ fnWalk, fnAim }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-32.2, -4.0, 0.35, 280, false)`)
      const t = eval(`(${fnAim})(-32.65, -9.24, 120)`)
      dbg.setCamera([-31.2, 2.15, -0.4], [-33.2, 1.35, -7.2], 58)
      return t
    }, { fnWalk: steerWalkTo.toString(), fnAim: faceAimAt.toString() })
    const f3Buf = await page.screenshot()
    frames.push({ label: '03: Inside marble lobby', buffer: f3Buf })

    const f4Tel = await page.evaluate(({ fnWalk, fnAim }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-31.1, -2.80, 0.45, 240, false)`)
      const pre = eval(`(${fnAim})(-30.14, -2.80, 100)`)
      const prePrompt = Math.round(pre.worldTelemetry[17])
      dbg.stepTicks(16, 1, 16)
      const t = dbg.stepTicks(0, 1, 16)
      dbg.setCamera([-33.4, 1.75, -5.2], [-30.14, 1.42, -2.80], 50)
      return { tel: t, prePrompt }
    }, { fnWalk: steerWalkTo.toString(), fnAim: faceAimAt.toString() })
    assert(f4Tel.prePrompt === 17, `Expected PROMPT_APT_INTERCOM=17 before pressing [E], got ${f4Tel.prePrompt}`)
    const f4Buf = await page.screenshot()
    frames.push({ label: '04: Resident intercom buzz', buffer: f4Buf })

    const f5Tel = await page.evaluate(({ fnWalk, fnAim }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-32.4, -4.5, 0.45, 220, false)`)
      eval(`(${fnWalk})(-32.65, -7.85, 0.45, 240, false)`)
      const pre = eval(`(${fnAim})(-32.65, -9.24, 100)`)
      const prePrompt = Math.round(pre.worldTelemetry[17])
      dbg.stepTicks(16, 1, 16)
      const t = dbg.stepTicks(0, 1, 16)
      dbg.setCamera([-34.8, 1.85, -5.8], [-32.65, 1.38, -9.24], 52)
      return { tel: t, prePrompt }
    }, { fnWalk: steerWalkTo.toString(), fnAim: faceAimAt.toString() })
    assert(f5Tel.prePrompt === 18, `Expected PROMPT_APT_MAILBOX=18 before pressing [E], got ${f5Tel.prePrompt}`)
    const f5Buf = await page.screenshot()
    frames.push({ label: '05: Mailbox bank (+$140)', buffer: f5Buf })

    const f6Tel = await page.evaluate(({ fnWalk, fnAim }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-32.2, -4.0, 0.45, 260, false)`)
      eval(`(${fnWalk})(-25.6, -2.68, 0.45, 320, true)`)
      eval(`(${fnAim})(-29.75, -2.68, 120)`)
      dbg.stepTicks(4096, 2, 16)
      dbg.stepTicks(0, 4, 16)
      for (let i = 0; i < 4; i++) {
        dbg.stepTicks(32, 1, 16)
        if ((dbg.getTelemetry().worldTelemetry[81] ?? 0) > 0.5) break
        dbg.stepTicks(0, 10, 16)
      }
      dbg.setCamera([-23.8, 2.25, -0.2], [-29.8, 2.05, -2.8], 48)
      return dbg.getTelemetry()
    }, { fnWalk: steerWalkTo.toString(), fnAim: faceAimAt.toString() })
    const f6Buf = await page.screenshot()
    frames.push({ label: '06: Sconce shatter & sparks', buffer: f6Buf })

    const f7Tel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(0, 45, 16)
      dbg.setTimeOfDay(2.0)
      dbg.setCamera([-23.2, 2.45, -1.8], [-30.0, 2.2, -4.0], 54)
      return dbg.getTelemetry()
    })
    const f7Buf = await page.screenshot()
    frames.push({ label: '07: Broken sconce at night', buffer: f7Buf })

    const f8Tel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(0, 410, 60)
      dbg.setCamera([-23.2, 2.45, -1.8], [-30.0, 2.2, -4.0], 54)
      return dbg.getTelemetry()
    })
    const f8Buf = await page.screenshot()
    frames.push({ label: '08: Auto-repaired after 20s', buffer: f8Buf })

    // Re-close door check.
    const closeTel = await page.evaluate(({ fnWalk }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(-28.9, -4.0, 0.45, 240, true)`)
      dbg.stepTicks(16, 2, 16)
      return dbg.stepTicks(0, 38, 16)
    }, { fnWalk: steerWalkTo.toString() })
    assert(Math.round(closeTel.worldTelemetry[WT_APT_DOOR_OPEN]) === 0, `Expected apt doors closed=0 after toggle, got ${closeTel.worldTelemetry[WT_APT_DOOR_OPEN]}`)
    const audioTel = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().skyline)
    assert(audioTel && audioTel.aptDoor >= 2 && audioTel.aptDoorOpen >= 1 && audioTel.aptDoorClose >= 1 && audioTel.aptIntercom >= 1 && audioTel.aptMailbox >= 1 && audioTel.aptSconce >= 1, `Unexpected apt audio telemetry: ${JSON.stringify(audioTel)}`)
    assert(Number.isFinite(audioTel.lastPan) && Number.isFinite(audioTel.lastDistGain), `Expected finite spatial audio params: ${JSON.stringify(audioTel)}`)

    await createFilmstrip(browser, frames, path.join(outDir, '04-filmstrip.png'), 4)

    // Assertions
    assert(!noonBuf.equals(nightBuf), 'Noon (12:00h) and night (02:00h) hero captures must differ')
    assert(!heroBuf.equals(nightBuf), 'Day and night hero captures must differ')
    assert(!f1Buf.equals(f2Buf), 'Opening apt lobby doors must visually change frame')
    assert(!f6Buf.equals(f7Buf), 'Day vs night broken sconce must visually differ')
    assert(!f7Buf.equals(f8Buf), 'Night broken sconce must visually differ from auto-repaired sconce')
    assert(Math.round(f1Tel.worldTelemetry[WT_PROMPT_KIND]) === 16, `Expected PROMPT_APT_DOOR=16, got ${f1Tel.worldTelemetry[WT_PROMPT_KIND]}`)
    assertDeltaGreater(Math.round(f2Tel.worldTelemetry[WT_APT_DOOR_OPEN]), 0, 1, 'apt_door_open')
    assertDeltaGreater(Math.round(f2Tel.worldTelemetry[WT_SFX_APT_DOOR]), 0, 1, 'apt_door_sfx')
    assert(f3Tel.vehicle.x < -31.5, `Expected protagonist inside lobby x < -31.5, got ${f3Tel.vehicle.x}`)
    assert(f3Tel.vehicle.y >= 0.03, `Expected marble floor height >= 0.03, got ${f3Tel.vehicle.y}`)
    assert(Math.round(f3Tel.worldTelemetry[WT_PROMPT_KIND]) !== 16, `Expected door prompt cleared deep inside lobby, got ${f3Tel.worldTelemetry[WT_PROMPT_KIND]}`)
    assertDeltaGreater(Math.round(f4Tel.tel.worldTelemetry[WT_APT_INTERCOM_ACTIVE]), 0, 1, 'apt_intercom_active')
    assertDeltaGreater(Math.round(f4Tel.tel.worldTelemetry[WT_SFX_APT_INTERCOM]), 0, 1, 'apt_intercom_sfx')
    assertDeltaGreater(Math.round(f5Tel.tel.worldTelemetry[WT_APT_MAILBOX_CD]), 0, 1, 'apt_mailbox_cd')
    assertDeltaGreater(Math.round(f5Tel.tel.worldTelemetry[WT_FUEL_CASH]), 0, 140, 'apt_mailbox_cash')
    assert(Math.round(f5Tel.tel.worldTelemetry[WT_FUEL_WANTED]) >= 1, `Expected wanted >= 1 after mailbox loot, got ${f5Tel.tel.worldTelemetry[WT_FUEL_WANTED]}`)
    assertDeltaGreater(Math.round(f5Tel.tel.worldTelemetry[WT_SFX_APT_MAILBOX]), 0, 1, 'apt_mailbox_sfx')
    assertDeltaGreater(Math.round(f6Tel.worldTelemetry[WT_APT_SCONCE_BROKEN]), 0, 1, 'apt_sconce_broken')
    assertDeltaGreater(Math.round(f6Tel.worldTelemetry[WT_SFX_APT_SCONCE]), 0, 1, 'apt_sconce_sfx')
    assert(Math.round(f8Tel.worldTelemetry[WT_APT_SCONCE_BROKEN]) === 0, `Expected apt sconce repaired=0, got ${f8Tel.worldTelemetry[WT_APT_SCONCE_BROKEN]}`)
    assertDeltaGreater(Math.round(f8Tel.worldTelemetry[WT_SFX_SKYLINE_REPAIR]), 0, 1, 'apt_sconce_repair_sfx')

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
        doorOpen: f2Tel.worldTelemetry[WT_APT_DOOR_OPEN],
        insidePos: [Number(f3Tel.vehicle.x.toFixed(2)), Number(f3Tel.vehicle.y.toFixed(3)), Number(f3Tel.vehicle.z.toFixed(2))],
        intercomActive: f4Tel.tel.worldTelemetry[WT_APT_INTERCOM_ACTIVE],
        mailboxCd: f5Tel.tel.worldTelemetry[WT_APT_MAILBOX_CD],
        cashAfterMailbox: Math.round(f5Tel.tel.worldTelemetry[WT_FUEL_CASH]),
        sconceBroken: f6Tel.worldTelemetry[WT_APT_SCONCE_BROKEN],
        sconceRepaired: f8Tel.worldTelemetry[WT_APT_SCONCE_BROKEN],
      },
      audio: audioTel,
      artifacts: [
        'web/test-artifacts/scenarios/09-art-deco-residential-apartments/01-hero-3quarter.png',
        'web/test-artifacts/scenarios/09-art-deco-residential-apartments/02-closeup-detail.png',
        'web/test-artifacts/scenarios/09-art-deco-residential-apartments/03-overview.png',
        'web/test-artifacts/scenarios/09-art-deco-residential-apartments/04-filmstrip.png',
        'web/test-artifacts/scenarios/09-art-deco-residential-apartments/05-night-hero.png',
      ],
    }
  },
}
