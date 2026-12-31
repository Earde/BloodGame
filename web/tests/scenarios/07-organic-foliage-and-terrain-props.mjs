import path from 'node:path'
import {
  assert,
  assertBoxInFrame,
  assertDeltaGreater,
  createFilmstrip,
  getActiveBudget,
} from '../lib/harness.mjs'

const WT_FOLIAGE_BROKEN = 62
const WT_FOLIAGE_RUSTLED = 63
const WT_FOLIAGE_LEAVES = 64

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
  name: '07-organic-foliage-and-terrain-props',
  description:
    'Organic CC0 3D coastal shrubs, ferns, hedgerows & sculpted limestone boulders: wind sway, on-foot rustle, pistol break/leaf burst, boulder ricochet sparks, 24s regrowth, and zero Canvas cross-cards or dodecahedron rocks',

  async run({ page, browser, outDir, budgets }) {
    const budget = getActiveBudget(budgets, budgets.currentBaselineTier)
    await page.evaluate((tier) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      dbg.reset(42)
      dbg.setQuality(tier)
      dbg.setTimeOfDay(17.6)
    }, budget.tier)

    // 1. Shot 1: Hero 3/4 establishing view of east promenade cluster (shrub 0, fern 0, hedge 0, boulder 0).
    // Walk protagonist behind camera so the establishing hero bed & promenade compose cleanly.
    const heroTel = await page.evaluate(({ fnWalk }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(10.5, 29.0, 0.55, 260, true)`)
      dbg.setTimeOfDay(17.6)
      const t = dbg.stepTicks(0, 12, 16)
      dbg.setCamera([13.8, 2.05, 25.0], [19.9, 0.52, 21.8], 46)
      return t
    }, { fnWalk: steerWalkTo.toString() })
    await assertBoxInFrame(page, [18.6, 0.53, 20.5], [0.75, 0.53, 0.75], '01-hero-shrub', 0.96)
    await assertBoxInFrame(page, [20.2, 0.52, 23.0], [0.95, 0.52, 0.85], '01-hero-boulder', 0.96)
    const heroBuf = await page.screenshot({ path: path.join(outDir, '01-hero-3quarter.png') })

    // Also confirm high-tier live budget & night calm-breeze stay cleanly inside caps with 0 errors.
    const highHeroTel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setQuality('high')
      dbg.setCamera([13.8, 2.05, 25.0], [19.9, 0.52, 21.8], 46)
      return dbg.getTelemetry()
    })
    const highBudget = getActiveBudget(budgets, 'high')
    const nightTel = await page.evaluate((tier) => {
      const dbg = window.__GAME_DEBUG__
      dbg.setQuality(tier)
      dbg.setTimeOfDay(2.0)
      dbg.setCamera([13.8, 2.05, 25.0], [19.9, 0.52, 21.8], 46)
      const t = dbg.stepTicks(0, 6, 16)
      dbg.setCamera([13.8, 2.05, 25.0], [19.9, 0.52, 21.8], 46)
      return t
    }, budget.tier)
    const nightBuf = await page.screenshot({ path: path.join(outDir, '05-night-hero.png') })
    await page.evaluate(() => { window.__GAME_DEBUG__.setTimeOfDay(17.6) })

    // 2. Shot 3: Elevated coastal overview proving organic 3D foliage density across dunes & west park.
    await page.evaluate(() => {
      window.__GAME_DEBUG__.setCamera([34.0, 18.5, 48.0], [-4.0, 1.0, 2.0], 60)
    })
    const overviewBuf = await page.screenshot({ path: path.join(outDir, '03-overview.png') })

    // 3. Filmstrip Frames 1..8: Wind sway -> Walk rustle -> Pistol shots -> Leaf burst -> Boulder chips -> Regrowth.
    const frames = []
    frames.push({ label: '01: Wind sway (golden hour)', buffer: heroBuf })

    // Frame 2: later wind sway phase at exact same camera framing (crystal clear motion delta).
    const f2Tel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setTimeOfDay(17.6)
      const t = dbg.stepTicks(0, 110, 16)
      dbg.setCamera([13.8, 2.05, 25.0], [19.9, 0.52, 21.8], 46)
      return t
    })
    const f2Buf = await page.screenshot()
    frames.push({ label: '02: Breeze phase shift', buffer: f2Buf })

    // Frame 3: Walk protagonist into shrub 0 (18.6, 20.5) -> directional rustle + airborne leaf puff.
    const f3Tel = await page.evaluate(({ fnWalk }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(18.4, 20.5, 0.45, 500, true)`)
      const t = dbg.stepTicks(0, 2, 16)
      dbg.setCamera([15.8, 1.75, 17.8], [18.6, 0.65, 20.5], 44)
      return t
    }, { fnWalk: steerWalkTo.toString() })
    const f3Buf = await page.screenshot()
    frames.push({ label: '03: On-foot rustle + lean', buffer: f3Buf })

    // Frame 4: Step back, equip 9mm pistol, fire shot 1 into shrub 0 -> rustle + tumbling leaves.
    const f4Tel = await page.evaluate(({ fnWalk, fnAim }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(15.4, 20.5, 0.45, 260, true)`)
      eval(`(${fnAim})(18.6, 20.5, 140)`)
      dbg.stepTicks(4096, 4, 16)
      dbg.stepTicks(0, 6, 16)
      dbg.stepTicks(32, 3, 16)
      const t = dbg.stepTicks(0, 3, 16)
      dbg.setCamera([16.4, 1.55, 23.6], [18.6, 0.68, 20.5], 44)
      return t
    }, { fnWalk: steerWalkTo.toString(), fnAim: faceAimAt.toString() })
    const f4Buf = await page.screenshot()
    frames.push({ label: '04: Pistol hit leaf burst', buffer: f4Buf })

    // Frame 5: Fire shot 2 -> step 12 ticks (0.19s) so shrub 0 collapses with visible airborne leaves!
    const f5Tel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.stepTicks(0, 18, 16)
      dbg.stepTicks(32, 3, 16)
      const t = dbg.stepTicks(0, 12, 16)
      dbg.setCamera([16.8, 1.65, 24.2], [18.6, 0.65, 20.5], 46)
      return t
    })
    const f5Buf = await page.screenshot()
    frames.push({ label: '05: Crushed + leaves', buffer: f5Buf })

    // Frame 6 (also Shot 2 closeup detail!): Walk S-SW of boulder 0 (clear of fern 1 at 17.5,25.0), aim at sunlit front face & shoot -> warm dust + flint sparks + tiny coquina chips!
    const rockChipBeforeF6 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().foliage?.rockChip ?? 0)
    const detailTel = await page.evaluate(({ fnWalk, fnAim }) => {
      const dbg = window.__GAME_DEBUG__
      eval(`(${fnWalk})(19.0, 26.2, 0.45, 260, true)`)
      eval(`(${fnAim})(20.2, 23.0, 140)`)
      dbg.stepTicks(0, 18, 16)
      dbg.setCamera([17.2, 1.22, 25.2], [20.1, 0.44, 22.9], 40)
      dbg.stepTicks(32, 3, 16)
      const t = dbg.stepTicks(0, 2, 16)
      dbg.setCamera([17.2, 1.22, 25.2], [20.1, 0.44, 22.9], 40)
      return t
    }, { fnWalk: steerWalkTo.toString(), fnAim: faceAimAt.toString() })
    const rockChipAfterF6 = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry().foliage?.rockChip ?? 0)
    await assertBoxInFrame(page, [20.2, 0.52, 23.0], [0.95, 0.52, 0.85], '02-closeup-boulder', 0.96)
    const detailBuf = await page.screenshot({ path: path.join(outDir, '02-closeup-detail.png') })
    frames.push({ label: '06: Boulder dust + chips', buffer: detailBuf })

    // Frame 7: Mid-recovery (~0.9s into 1.8s repair curve -> true ~50% regrowth at locked golden hour).
    const f7Tel = await page.evaluate(({ f5Tick, curTick }) => {
      const dbg = window.__GAME_DEBUG__
      const remaining = Math.max(1, (f5Tick + 1524) - curTick)
      const t = dbg.stepTicks(0, remaining, 16)
      dbg.setTimeOfDay(17.6)
      dbg.setCamera([16.8, 1.65, 24.2], [18.6, 0.65, 20.5], 46)
      return t
    }, { f5Tick: f5Tel.tick, curTick: detailTel.tick })
    const f7Buf = await page.screenshot()
    frames.push({ label: '07: Regrowing (~50%)', buffer: f7Buf })

    // Frame 8: Full regrowth back to INTACT at locked golden hour.
    const f8Tel = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.stepTicks(0, 220, 16)
      dbg.setTimeOfDay(17.6)
      dbg.setCamera([16.8, 1.65, 24.2], [18.6, 0.65, 20.5], 46)
      return t
    })
    const f8Buf = await page.screenshot()
    frames.push({ label: '08: Fully regrown intact', buffer: f8Buf })

    await createFilmstrip(browser, frames, path.join(outDir, '04-filmstrip.png'), { cols: 4 })

    const audio = await page.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry())

    // Verify live vehicle-ram crush (> 4.5 m/s) breaks an intact shrub in Blood and emits break audio.
    const ramResult = await page.evaluate((wtBrokenIdx) => {
      const dbg = window.__GAME_DEBUG__
      dbg.reset(42)
      dbg.setTimeOfDay(17.6)
      // Board player car (starts at 0, 24 facing north -Z), turn east, accelerate into shrub 0 (18.6, 20.5).
      const beforeRamBreak = dbg.getAudioTelemetry().foliage?.break ?? 0
      dbg.stepTicks(16, 2, 16) // E: enter car
      dbg.stepTicks(0, 2, 16)
      let t = dbg.getTelemetry()
      const targetX = 18.6, targetZ = 20.5
      let ramTicks = 0
      for (let i = 0; i < 240; i++) {
        const dx = targetX - t.vehicle.x, dz = targetZ - t.vehicle.z
        const dist = Math.hypot(dx, dz)
        const desired = Math.atan2(-dx, -dz)
        let err = desired - t.vehicle.yaw
        while (err > Math.PI) err -= Math.PI * 2
        while (err < -Math.PI) err += Math.PI * 2
        let bits = 1 // throttle
        if (err > 0.08) bits |= 4
        else if (err < -0.08) bits |= 8
        t = dbg.stepTicks(bits, 2, 16)
        ramTicks += 2
        if (Math.round(t.worldTelemetry[wtBrokenIdx] ?? 0) >= 1 || dist < 1.2) break
      }
      t = dbg.stepTicks(0, 12, 16)
      const audioRam = dbg.getAudioTelemetry()
      return { broken: Math.round(t.worldTelemetry[wtBrokenIdx] ?? 0), speed: t.vehicle.speed, ramTicks, audioBreakDelta: (audioRam.foliage?.break ?? 0) - beforeRamBreak }
    }, WT_FOLIAGE_BROKEN)

    assert(ramResult.broken >= 1, `Expected vehicle-ram crush broken>=1, got ${JSON.stringify(ramResult)}`)
    assert(ramResult.audioBreakDelta >= 1, `Expected vehicle-ram break audio delta>=1, got ${JSON.stringify(ramResult)}`)
    assert(!heroBuf.equals(overviewBuf), 'Hero and overview screenshots identical')
    assert(!heroBuf.equals(nightBuf), 'Golden-hour hero and 02:00h night hero screenshots identical')
    assert(!heroBuf.equals(f2Buf), 'Golden-hour breeze sway F01 vs F02 frames identical')
    assert(!f4Buf.equals(f5Buf), 'Shot 1 and Shot 2 frames identical')
    assert(!f5Buf.equals(f7Buf), 'Crushed F05 and mid-regrowth F07 frames identical')
    assert(!f7Buf.equals(f8Buf), 'Mid-regrowth F07 and fully regrown F08 frames identical')
    assertDeltaGreater(f3Tel.worldTelemetry[WT_FOLIAGE_RUSTLED], 0, 0, 'rustledFoliage on walk contact')
    assertDeltaGreater(f4Tel.worldTelemetry[WT_FOLIAGE_LEAVES], 0, 0, 'active leaves after shot 1')
    assertDeltaGreater(f5Tel.worldTelemetry[WT_FOLIAGE_BROKEN], 0, 0, 'brokenFoliage after pistol shots')
    assertDeltaGreater(detailTel.worldTelemetry[WT_FOLIAGE_LEAVES], 0, 0, 'detailLeaves active on boulder hit')
    assertDeltaGreater(rockChipAfterF6, rockChipBeforeF6, 0, 'Shot-6 rockChip audio delta')
    assert(Math.round(f7Tel.worldTelemetry[WT_FOLIAGE_BROKEN]) === 1, `Expected mid-regrowth broken=1, got ${f7Tel.worldTelemetry[WT_FOLIAGE_BROKEN]}`)
    assertDeltaGreater(f8Tel.drawCalls, 0, 0, 'positive drawCalls')
    assert(Math.round(f8Tel.worldTelemetry[WT_FOLIAGE_BROKEN]) === 0, `Expected regrowth to broken=0, got ${f8Tel.worldTelemetry[WT_FOLIAGE_BROKEN]}`)
    assert(f8Tel.drawCalls <= budget.maxDrawCalls, `drawCalls ${f8Tel.drawCalls} > ${budget.maxDrawCalls}`)
    assert(f8Tel.triangles <= budget.maxTriangles, `triangles ${f8Tel.triangles} > ${budget.maxTriangles}`)
    assert(f8Tel.textureVramMB <= budget.maxTextureVramMB, `VRAM ${f8Tel.textureVramMB} > ${budget.maxTextureVramMB}`)
    assert(highHeroTel.drawCalls <= highBudget.maxDrawCalls, `high drawCalls ${highHeroTel.drawCalls} > ${highBudget.maxDrawCalls}`)
    assert(highHeroTel.triangles <= highBudget.maxTriangles, `high triangles ${highHeroTel.triangles} > ${highBudget.maxTriangles}`)
    assert(highHeroTel.textureVramMB <= highBudget.maxTextureVramMB, `high VRAM ${highHeroTel.textureVramMB} > ${highBudget.maxTextureVramMB}`)
    assert(nightTel.drawCalls <= budget.maxDrawCalls, `night drawCalls ${nightTel.drawCalls} > ${budget.maxDrawCalls}`)
    assert(nightTel.triangles <= budget.maxTriangles, `night triangles ${nightTel.triangles} > ${budget.maxTriangles}`)
    assert((audio.foliage?.rustle ?? 0) >= 1, `Expected foliage.rustle audio >= 1, got ${JSON.stringify(audio.foliage)}`)
    assert((audio.foliage?.break ?? 0) >= 1, `Expected foliage.break audio >= 1, got ${JSON.stringify(audio.foliage)}`)
    assert((audio.foliage?.rockChip ?? 0) >= 1, `Expected foliage.rockChip audio >= 1, got ${JSON.stringify(audio.foliage)}`)
    assert(Number.isFinite(audio.foliage?.lastPan) && Math.abs(audio.foliage.lastPan) <= 1.0, `Expected finite pan in [-1,1], got ${audio.foliage?.lastPan}`)
    assert(Number.isFinite(audio.foliage?.lastDistGain) && audio.foliage.lastDistGain > 0.0 && audio.foliage.lastDistGain <= 1.0, `Expected distGain in (0,1], got ${audio.foliage?.lastDistGain}`)

    return {
      budgetTier: budget.tier,
      metrics: {
        heroDraws: heroTel.drawCalls,
        heroTris: heroTel.triangles,
        heroVramMB: heroTel.textureVramMB,
        endDraws: f8Tel.drawCalls,
        endTris: f8Tel.triangles,
        highHeroDraws: highHeroTel.drawCalls,
        highHeroTris: highHeroTel.triangles,
        highHeroVramMB: highHeroTel.textureVramMB,
        nightDraws: nightTel.drawCalls,
        nightTris: nightTel.triangles,
        f2Rustled: Math.round(f2Tel.worldTelemetry[WT_FOLIAGE_RUSTLED]),
        f3Rustled: Math.round(f3Tel.worldTelemetry[WT_FOLIAGE_RUSTLED]),
        f4Leaves: Math.round(f4Tel.worldTelemetry[WT_FOLIAGE_LEAVES]),
        f5Broken: Math.round(f5Tel.worldTelemetry[WT_FOLIAGE_BROKEN]),
        f7Broken: Math.round(f7Tel.worldTelemetry[WT_FOLIAGE_BROKEN]),
        f8Broken: Math.round(f8Tel.worldTelemetry[WT_FOLIAGE_BROKEN]),
        detailLeaves: Math.round(detailTel.worldTelemetry[WT_FOLIAGE_LEAVES]),
        vehicleRamBroken: ramResult.broken,
        audio: audio.foliage,
      },
      artifacts: [
        'web/test-artifacts/scenarios/07-organic-foliage-and-terrain-props/01-hero-3quarter.png',
        'web/test-artifacts/scenarios/07-organic-foliage-and-terrain-props/02-closeup-detail.png',
        'web/test-artifacts/scenarios/07-organic-foliage-and-terrain-props/03-overview.png',
        'web/test-artifacts/scenarios/07-organic-foliage-and-terrain-props/04-filmstrip.png',
        'web/test-artifacts/scenarios/07-organic-foliage-and-terrain-props/05-night-hero.png',
      ],
    }
  },
}
