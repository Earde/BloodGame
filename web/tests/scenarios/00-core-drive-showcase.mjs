import fs from 'node:fs'
import path from 'node:path'
import {
  assert,
  createBaselineCompare,
  createFilmstrip,
  getActiveBudget,
} from '../lib/harness.mjs'

export default {
  name: '00-core-drive-showcase',
  description:
    'Core vehicle hero beauty (front 3/4), wheel-contact close-up, street overview, and 6-frame driving/steering motion filmstrip',

  async run({ page, browser, outDir, baselinesDir, budgets }) {
    const budget = getActiveBudget(budgets, budgets.currentBaselineTier)

    // 1. Hero 3/4 angle: drive 20 ticks forward into open sunlit street space.
    const heroTelemetry = await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      dbg.setPaused(true)
      dbg.reset(42)
      const t = dbg.stepTicks(1, 20, 16)
      const yaw = t.vehicle.yaw
      const fwdX = -Math.sin(yaw)
      const fwdZ = -Math.cos(yaw)
      const rightX = Math.cos(yaw)
      const rightZ = -Math.sin(yaw)
      dbg.setCamera(
        [
          t.vehicle.x + fwdX * 4.2 + rightX * 3.0,
          1.55,
          t.vehicle.z + fwdZ * 4.2 + rightZ * 3.0,
        ],
        [t.vehicle.x, 0.72, t.vehicle.z],
      )
      return t
    })
    const heroStats = await page.evaluate(() => window.__GAME_DEBUG__.sampleCanvasStats())
    const heroPath = path.join(outDir, '01-hero-3quarter.png')
    await page.screenshot({ path: heroPath })

    // 2. Low wheel-contact & material close-up.
    await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.getTelemetry()
      const yaw = t.vehicle.yaw
      const rightX = Math.cos(yaw)
      const rightZ = -Math.sin(yaw)
      const sideDist = 4.6
      dbg.setCamera(
        [t.vehicle.x + rightX * sideDist, 0.72, t.vehicle.z + rightZ * sideDist],
        [t.vehicle.x, 0.55, t.vehicle.z],
      )
    })
    const closeupPath = path.join(outDir, '02-closeup-detail.png')
    await page.screenshot({ path: closeupPath })

    // 3. Elevated street overview.
    await page.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const t = dbg.getTelemetry()
      dbg.setCamera(
        [t.vehicle.x + 12, 13, t.vehicle.z + 18],
        [t.vehicle.x, 1.0, t.vehicle.z - 10],
      )
    })
    const overviewPath = path.join(outDir, '03-overview.png')
    await page.screenshot({ path: overviewPath })

    // 4. Reset & capture 6-frame labeled motion filmstrip in chase camera.
    const steps = [
      { idx: 1, phase: 'Start (idle)', input: null, count: 0 },
      { idx: 2, phase: 'Launch (W)', input: 1, count: 20 },
      { idx: 3, phase: 'Accel (W)', input: 1, count: 20 },
      { idx: 4, phase: 'Turn Left (W+A)', input: 5, count: 20 },
      { idx: 5, phase: 'Counter-Steer Right (W+D)', input: 9, count: 20 },
      { idx: 6, phase: 'Brake (S)', input: 2, count: 20 },
    ]

    const filmstripFrames = []
    const filmstripTelemetries = []

    for (const s of steps) {
      const t = await page.evaluate(
        ({ input, count }) => {
          const dbg = window.__GAME_DEBUG__
          if (input === null) {
            dbg.setPaused(true)
            dbg.reset(42)
            return dbg.useChaseCamera()
          }
          dbg.useChaseCamera()
          return dbg.stepTicks(input, count, 16)
        },
        { input: s.input, count: s.count },
      )
      const buf = await page.screenshot()
      filmstripFrames.push({
        buffer: buf,
        label: `Frame ${s.idx} · ${s.phase}`,
        sublabel: `tick=${t.tick} | v=${t.vehicle.speed.toFixed(1)} m/s | x=${t.vehicle.x.toFixed(1)} z=${t.vehicle.z.toFixed(1)}`,
      })
      filmstripTelemetries.push(t)
    }

    const filmstripPath = path.join(outDir, '04-filmstrip.png')
    await createFilmstrip(browser, filmstripFrames, filmstripPath, {
      cols: 3,
      tileWidth: 640,
      tileHeight: 360,
      title: '00-core-drive-showcase · 6-Frame Motion Filmstrip',
    })

    // 5. Optional baseline comparison against promoted hero shot.
    const baselineHeroPath = path.join(baselinesDir, 'scenarios', '00-core-drive-showcase', '01-hero-3quarter.png')
    const compareOutPath = path.join(outDir, '05-baseline-compare.png')
    const baselineCompare = await createBaselineCompare(
      browser,
      baselineHeroPath,
      heroPath,
      compareOutPath,
      '00-core-drive-showcase / 01-hero-3quarter',
    )

    // Assertions.
    const t0 = filmstripTelemetries[0]
    const tAccel = filmstripTelemetries[2]
    const tLeft = filmstripTelemetries[3]
    const tCounter = filmstripTelemetries[4]
    const tBrake = filmstripTelemetries[5]

    assert(
      heroStats.nonZeroRatio > 0.95 && heroStats.uniqueSampleColors >= 6,
      `Hero 3/4 canvas looks blank/flat: ${JSON.stringify(heroStats)}`,
    )
    assert(
      heroTelemetry.drawCalls <= budget.maxDrawCalls,
      `Hero drawCalls exceeded '${budget.tier}' budget: ${heroTelemetry.drawCalls} > ${budget.maxDrawCalls}`,
    )
    assert(
      heroTelemetry.triangles <= budget.maxTriangles,
      `Hero triangles exceeded '${budget.tier}' budget: ${heroTelemetry.triangles} > ${budget.maxTriangles}`,
    )
    assert(
      tBrake.drawCalls <= budget.maxDrawCalls && tBrake.triangles <= budget.maxTriangles,
      `Motion draw/tri budget exceeded: calls=${tBrake.drawCalls}/${budget.maxDrawCalls}, tris=${tBrake.triangles}/${budget.maxTriangles}`,
    )
    assert(tAccel.vehicle.z < t0.vehicle.z - 3.0, `Car failed to accelerate forward (${t0.vehicle.z} -> ${tAccel.vehicle.z})`)
    assert(tAccel.vehicle.speed > 8.0, `Car speed too low after 40 ticks throttle (${tAccel.vehicle.speed})`)
    assert(tLeft.vehicle.x < tAccel.vehicle.x - 0.5, `Car failed to steer left (${tAccel.vehicle.x} -> ${tLeft.vehicle.x})`)
    assert(tBrake.vehicle.speed < tCounter.vehicle.speed - 4.0, `Car failed to brake (${tCounter.vehicle.speed} -> ${tBrake.vehicle.speed})`)
    assert(tBrake.tick === 100, `Expected final filmstrip tick 100, got ${tBrake.tick}`)

    // Confirm filmstrip frames actually show visual motion.
    assert(!filmstripFrames[0].buffer.equals(filmstripFrames[3].buffer), 'Filmstrip Frame 1 and Frame 4 are byte-identical')
    assert(!filmstripFrames[3].buffer.equals(filmstripFrames[5].buffer), 'Filmstrip Frame 4 and Frame 6 are byte-identical')

    return {
      ok: true,
      budgetTier: budget.tier,
      heroTelemetry,
      heroStats,
      filmstrip: filmstripTelemetries.map((t, idx) => ({
        frame: idx + 1,
        phase: steps[idx].phase,
        tick: t.tick,
        speed: t.vehicle.speed,
        x: t.vehicle.x,
        z: t.vehicle.z,
        yaw: t.vehicle.yaw,
        drawCalls: t.drawCalls,
        triangles: t.triangles,
      })),
      baselineCompare,
      artifacts: [
        'web/test-artifacts/scenarios/00-core-drive-showcase/01-hero-3quarter.png',
        'web/test-artifacts/scenarios/00-core-drive-showcase/02-closeup-detail.png',
        'web/test-artifacts/scenarios/00-core-drive-showcase/03-overview.png',
        'web/test-artifacts/scenarios/00-core-drive-showcase/04-filmstrip.png',
        ...(baselineCompare.hasBaseline
          ? ['web/test-artifacts/scenarios/00-core-drive-showcase/05-baseline-compare.png']
          : []),
      ],
    }
  },
}
