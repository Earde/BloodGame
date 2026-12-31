import { assert } from './harness.mjs'
import { aimHostAt, fireShot, steerHostTo } from './p2p-phases.mjs'

const WT_FOLIAGE_BROKEN = 62
const WT_FOLIAGE_LEAVES = 64

export async function runPhase1H(hostPage, clientPage) {
  await hostPage.evaluate(() => { window.__GAME_DEBUG__.reset(42); window.__GAME_DEBUG__.setTimeOfDay(17.6) })
  await hostPage.waitForTimeout(300)
  const baseH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const baseC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const bRusH = baseH.audio.foliage?.rustle ?? 0
  const bRusC = baseC.audio.foliage?.rustle ?? 0
  const bBrkH = baseH.audio.foliage?.break ?? 0
  const bBrkC = baseC.audio.foliage?.break ?? 0
  const bRckH = baseH.audio.foliage?.rockChip ?? 0
  const bRckC = baseC.audio.foliage?.rockChip ?? 0

  // 1. Walk east to coastal shrub 0 (18.6, 20.5) to trigger rustle audio & leaf burst.
  await steerHostTo(hostPage, 18.4, 20.5, 0.55, 6500, true)
  await hostPage.waitForTimeout(350)

  // 2. Equip pistol, step west to (15.5, 20.5), aim at shrub 0 and shoot until broken.
  await steerHostTo(hostPage, 15.5, 20.5, 0.55, 3000, true)
  await aimHostAt(hostPage, 18.6, 20.5, 2200)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(4096))
  await hostPage.waitForTimeout(180)
  for (let i = 0; i < 4; i++) {
    const brk = await hostPage.evaluate((wtIdx) => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[wtIdx] ?? 0), WT_FOLIAGE_BROKEN)
    if (brk >= 1) break
    await fireShot(hostPage)
    await hostPage.waitForTimeout(260)
  }

  // 3. Shoot limestone boulder 0 (20.2, 23.0) to verify rock_chip audio parity.
  await aimHostAt(hostPage, 20.2, 23.0, 2200)
  await fireShot(hostPage)
  await hostPage.waitForTimeout(350)
  const midC = await clientPage.evaluate((wtIdx) => ({ leaves: Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[wtIdx] ?? 0) }), WT_FOLIAGE_LEAVES)

  // Wait for transient leaf particles to fully decay on client.
  await hostPage.waitForTimeout(1800)
  const endH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const endC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))

  const broken = { host: Math.round(endH.tel.worldTelemetry?.[WT_FOLIAGE_BROKEN] ?? 0), client: Math.round(endC.tel.worldTelemetry?.[WT_FOLIAGE_BROKEN] ?? 0) }
  const rustle = { host: (endH.audio.foliage?.rustle ?? 0) - bRusH, client: (endC.audio.foliage?.rustle ?? 0) - bRusC }
  const brk = { host: (endH.audio.foliage?.break ?? 0) - bBrkH, client: (endC.audio.foliage?.break ?? 0) - bBrkC }
  const rockChip = { host: (endH.audio.foliage?.rockChip ?? 0) - bRckH, client: (endC.audio.foliage?.rockChip ?? 0) - bRckC }
  const clientLeavesAfterDecay = Math.round(endC.tel.worldTelemetry?.[WT_FOLIAGE_LEAVES] ?? 0)

  assert(broken.host >= 1 && broken.host === broken.client, `Phase 1H broken foliage parity failed: host=${broken.host} client=${broken.client}`)
  assert(rustle.host >= 1 && rustle.host === rustle.client, `Phase 1H rustle audio parity failed: host=${rustle.host} client=${rustle.client}`)
  assert(brk.host >= 1 && brk.host === brk.client, `Phase 1H break audio parity failed: host=${brk.host} client=${brk.client}`)
  assert(rockChip.host >= 1 && rockChip.host === rockChip.client, `Phase 1H rockChip audio parity failed: host=${rockChip.host} client=${rockChip.client}`)
    assert(midC.leaves >= 1, `Phase 1H expected client transient leaves/chips >= 1, got ${midC.leaves}`)
    assert(clientLeavesAfterDecay === 0, `Phase 1H expected full client leaf decay, got ${clientLeavesAfterDecay}`)

  const cPan = endC.audio.foliage?.lastPan
  const cDistGain = endC.audio.foliage?.lastDistGain
  assert(Number.isFinite(cPan) && Math.abs(cPan) <= 0.86, `Phase 1H expected finite client lastPan in [-0.86, 0.86], got ${cPan}`)
  assert(Number.isFinite(cDistGain) && cDistGain >= 0 && cDistGain <= 1.01, `Phase 1H expected finite client lastDistGain in [0, 1.01], got ${cDistGain}`)

  return { broken, rustle, break: brk, rockChip, clientMidLeaves: midC.leaves, clientLeavesAfterDecay, clientSpatial: { lastPan: cPan, lastDistGain: cDistGain } }
}
