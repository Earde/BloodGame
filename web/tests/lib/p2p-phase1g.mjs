import { assert } from './harness.mjs'
import { aimHostAt, faceHostYaw, fireShot, steerHostTo } from './p2p-phases.mjs'

export async function runPhase1G(hostPage, clientPage) {
  await hostPage.evaluate(() => { window.__GAME_DEBUG__.reset(42); window.__GAME_DEBUG__.setTimeOfDay(17.6) })
  await hostPage.waitForTimeout(300)
  const baseH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const baseC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const bHornH = baseH.audio.traffic?.horn ?? 0
  const bHornC = baseC.audio.traffic?.horn ?? 0
  const bSirenH = baseH.audio.traffic?.siren ?? 0
  const bSirenC = baseC.audio.traffic?.siren ?? 0
  const bHijH = baseH.audio.traffic?.hijack ?? 0
  const bHijC = baseC.audio.traffic?.hijack ?? 0
  const bDisH = baseH.audio.traffic?.disable ?? 0
  const bDisC = baseC.audio.traffic?.disable ?? 0
  const bCashH = Math.round(baseH.tel.worldTelemetry?.[40] ?? 0)
  const bCashC = Math.round(baseC.tel.worldTelemetry?.[40] ?? 0)
  const bHijCntH = Math.round(baseH.tel.worldTelemetry?.[57] ?? 0)
  const bHijCntC = Math.round(baseC.tel.worldTelemetry?.[57] ?? 0)

  // 1. Step Host into outer SB lane (-6.15, 22.0) and wait for VCPD 06 SB to yield & honk.
  await steerHostTo(hostPage, -6.15, 22.0, 0.45, 3500, false)
  const hornDeadline = Date.now() + 5500
  while (Date.now() < hornDeadline) {
    await hostPage.waitForTimeout(120)
    const [hH, hC] = await Promise.all([
      hostPage.evaluate((b) => (window.__GAME_DEBUG__.getAudioTelemetry().traffic?.horn ?? 0) - b, bHornH),
      clientPage.evaluate((b) => (window.__GAME_DEBUG__.getAudioTelemetry().traffic?.horn ?? 0) - b, bHornC),
    ])
    if (hH >= 1 && hH === hC) break
  }
  await hostPage.waitForTimeout(350)

  // 2. Walk north toward yielded VCPD cruiser until PROMPT_HIJACK_CAR (12), then tap [E].
  await faceHostYaw(hostPage, 0, 2000)
  await hostPage.evaluate(() => new Promise((resolve) => {
    const dbg = window.__GAME_DEBUG__
    const deadline = performance.now() + 6500
    const step = () => {
      const prompt = Math.round(dbg.getTelemetry().worldTelemetry?.[17] ?? 0)
      if (prompt === 12 || performance.now() >= deadline) { dbg.setInput(0); resolve(); return }
      dbg.setInput(1)
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }))
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(450)

  // Brief drive so hijack sync & VCPD pursuit siren propagate to Client.
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(1))
  await hostPage.waitForTimeout(400)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(450)

  const hijH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry(), players: window.__GAME_DEBUG__.getPlayers() }))
  const hijC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry(), players: window.__GAME_DEBUG__.getPlayers() }))
  const hijacks = { host: Math.round(hijH.tel.worldTelemetry?.[57] ?? 0) - bHijCntH, client: Math.round(hijC.tel.worldTelemetry?.[57] ?? 0) - bHijCntC }
  const cashDelta = { host: Math.round(hijH.tel.worldTelemetry?.[40] ?? 0) - bCashH, client: Math.round(hijC.tel.worldTelemetry?.[40] ?? 0) - bCashC }
  const wanted = { host: Math.round(hijH.tel.worldTelemetry?.[41] ?? 0), client: Math.round(hijC.tel.worldTelemetry?.[41] ?? 0) }
  const vcpdPursuit = { host: Math.round(hijH.tel.worldTelemetry?.[55] ?? 0), client: Math.round(hijC.tel.worldTelemetry?.[55] ?? 0) }
  const horn = { host: (hijH.audio.traffic?.horn ?? 0) - bHornH, client: (hijC.audio.traffic?.horn ?? 0) - bHornC }
  const siren = { host: (hijH.audio.traffic?.siren ?? 0) - bSirenH, client: (hijC.audio.traffic?.siren ?? 0) - bSirenC }
  const hijack = { host: (hijH.audio.traffic?.hijack ?? 0) - bHijH, client: (hijC.audio.traffic?.hijack ?? 0) - bHijC }
  const hp0 = hijH.players.find((p) => p.id === 0)
  const cp0 = hijC.players.find((p) => p.id === 0)
  const hijackedPosErrorM = hp0 && cp0 ? Math.hypot(hp0.x - cp0.x, hp0.z - cp0.z) : Infinity

  // 3. Exit cruiser, step ~4.8m clear, equip 9mm pistol, and shoot to verify disable parity.
  const carX = hijH.tel.vehicle.x
  const carZ = hijH.tel.vehicle.z
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(250)
  await steerHostTo(hostPage, Math.max(-20, Math.min(20, carX)), Math.max(-75, Math.min(75, carZ + 4.8)), 0.5, 3500, false)
  await aimHostAt(hostPage, carX, carZ, 2500)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(4096))
  await hostPage.waitForTimeout(220)
  for (let shot = 0; shot < 4; shot++) {
    const dis = await hostPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[56] ?? 0))
    if (dis >= 1) break
    await fireShot(hostPage)
    await hostPage.waitForTimeout(260)
  }
  await hostPage.waitForTimeout(450)
  const disH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const disC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const disabled = { host: Math.round(disH.tel.worldTelemetry?.[56] ?? 0), client: Math.round(disC.tel.worldTelemetry?.[56] ?? 0) }
  const disable = { host: (disH.audio.traffic?.disable ?? 0) - bDisH, client: (disC.audio.traffic?.disable ?? 0) - bDisC }

  assert(hijacks.host >= 1 && hijacks.host === hijacks.client, `Phase 1G hijacks parity failed: host=${hijacks.host} client=${hijacks.client}`)
  assert(cashDelta.host >= 100 && cashDelta.host === cashDelta.client, `Phase 1G cashDelta parity failed: host=${cashDelta.host} client=${cashDelta.client}`)
  assert(wanted.host >= 1 && wanted.host === wanted.client, `Phase 1G wanted parity failed: host=${wanted.host} client=${wanted.client}`)
  assert(vcpdPursuit.host === 1 && vcpdPursuit.client === 1, `Phase 1G vcpdPursuit parity failed: host=${vcpdPursuit.host} client=${vcpdPursuit.client}`)
  assert(horn.host >= 1 && horn.host === horn.client, `Phase 1G horn audio parity failed: host=${horn.host} client=${horn.client}`)
  assert(siren.host >= 1 && siren.host === siren.client, `Phase 1G siren audio parity failed: host=${siren.host} client=${siren.client}`)
  assert(hijack.host >= 1 && hijack.host === hijack.client, `Phase 1G hijack audio parity failed: host=${hijack.host} client=${hijack.client}`)
  assert(hijackedPosErrorM < 0.75, `Phase 1G hijacked driver pos divergence: ${hijackedPosErrorM}`)
  assert(disabled.host >= 1 && disabled.host === disabled.client, `Phase 1G disabled parity failed: host=${disabled.host} client=${disabled.client}`)
  assert(disable.host >= 1 && disable.host === disable.client, `Phase 1G disable audio parity failed: host=${disable.host} client=${disable.client}`)

  return { hijacks, cashDelta, wanted, vcpdPursuit, horn, siren, hijack, hijackedPosErrorM: Number(hijackedPosErrorM.toFixed(4)), disabled, disable }
}
