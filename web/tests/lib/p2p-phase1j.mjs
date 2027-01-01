import { assert } from './harness.mjs'
import { aimHostAt, fireShot, steerHostTo } from './p2p-phases.mjs'

const WT_FUEL_CASH = 40
const WT_APT_DOOR_OPEN = 78
const WT_APT_MAILBOX_CD = 79
const WT_APT_INTERCOM_ACTIVE = 80
const WT_APT_SCONCE_BROKEN = 81

export async function runPhase1J(hostPage, clientPage) {
  await hostPage.evaluate(() => { window.__GAME_DEBUG__.reset(42); window.__GAME_DEBUG__.setTimeOfDay(17.6) })
  await hostPage.waitForTimeout(300)
  const baseH = await hostPage.evaluate(() => ({ audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const baseC = await clientPage.evaluate(() => ({ audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const bDoorH = baseH.audio.skyline?.aptDoor ?? 0, bDoorC = baseC.audio.skyline?.aptDoor ?? 0
  const bOpenH = baseH.audio.skyline?.aptDoorOpen ?? 0, bOpenC = baseC.audio.skyline?.aptDoorOpen ?? 0
  const bCloseH = baseH.audio.skyline?.aptDoorClose ?? 0, bCloseC = baseC.audio.skyline?.aptDoorClose ?? 0
  const bIntH = baseH.audio.skyline?.aptIntercom ?? 0, bIntC = baseC.audio.skyline?.aptIntercom ?? 0
  const bMailH = baseH.audio.skyline?.aptMailbox ?? 0, bMailC = baseC.audio.skyline?.aptMailbox ?? 0
  const bScoH = baseH.audio.skyline?.aptSconce ?? 0, bScoC = baseC.audio.skyline?.aptSconce ?? 0
  const bRepH = baseH.audio.skyline?.skylineRepair ?? 0, bRepC = baseC.audio.skyline?.skylineRepair ?? 0

  // 1. Walk through courtyard planter gap (z=-4) to lobby doors, open double doors.
  await steerHostTo(hostPage, -11.0, -4.0, 0.55, 5000, true)
  await steerHostTo(hostPage, -25.8, -4.0, 0.55, 5000, true)
  await steerHostTo(hostPage, -28.9, -4.0, 0.45, 3000, true)
  await aimHostAt(hostPage, -29.85, -4.0, 1800)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(650)

  // 2. Walk inside marble lobby, buzz resident intercom, loot mailbox bank (+$140).
  await steerHostTo(hostPage, -32.2, -4.0, 0.40, 3500, true)
  await steerHostTo(hostPage, -31.1, -2.80, 0.45, 3000, true)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(250)
  // Sample intercom active state immediately because APT_INTERCOM_COOLDOWN_S is 6.0s.
  const intercomActive = {
    host: await hostPage.evaluate((i) => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[i] ?? 0), WT_APT_INTERCOM_ACTIVE),
    client: await clientPage.evaluate((i) => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[i] ?? 0), WT_APT_INTERCOM_ACTIVE),
  }
  assert(intercomActive.host === 1 && intercomActive.client === 1, `Phase 1J apt intercom parity failed: ${JSON.stringify(intercomActive)}`)

  await steerHostTo(hostPage, -32.4, -4.5, 0.45, 2500, true)
  await steerHostTo(hostPage, -32.65, -7.85, 0.45, 3200, true)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(300)

  // 3. Exit lobby, shoot exterior globe sconce until shattered while polling client sparks.
  await steerHostTo(hostPage, -32.2, -4.0, 0.45, 3200, true)
  await steerHostTo(hostPage, -26.2, -2.68, 0.45, 3800, true)
  await aimHostAt(hostPage, -29.75, -2.68, 2200)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(4096))
  await hostPage.waitForTimeout(180)
  const sparkPromise = clientPage.evaluate(() => new Promise((resolve) => {
    let peak = 0
    const end = performance.now() + 2000
    const poll = () => {
      const c = Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[22] ?? 0)
      if (c > peak) peak = c
      if (performance.now() >= end) resolve(peak)
      else setTimeout(poll, 16)
    }
    poll()
  }))
  for (let i = 0; i < 4; i++) {
    const brk = await hostPage.evaluate((wtIdx) => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[wtIdx] ?? 0), WT_APT_SCONCE_BROKEN)
    if (brk >= 1) break
    await fireShot(hostPage)
    await hostPage.waitForTimeout(260)
  }
  const peakClientSparks = await sparkPromise
  await hostPage.waitForTimeout(600)
  const clientSparksAfter = await clientPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[22] ?? 0))

  // 4. Re-close lobby door for full open+close SFX parity check.
  await steerHostTo(hostPage, -28.9, -4.0, 0.45, 3000, true)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(450)

  const endH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const endC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))

  const doorClosed = { host: Math.round(endH.tel.worldTelemetry?.[WT_APT_DOOR_OPEN] ?? -1), client: Math.round(endC.tel.worldTelemetry?.[WT_APT_DOOR_OPEN] ?? -1) }
  const mailboxCd = { host: Math.round(endH.tel.worldTelemetry?.[WT_APT_MAILBOX_CD] ?? 0), client: Math.round(endC.tel.worldTelemetry?.[WT_APT_MAILBOX_CD] ?? 0) }
  const cash = { host: Math.round(endH.tel.worldTelemetry?.[WT_FUEL_CASH] ?? 0), client: Math.round(endC.tel.worldTelemetry?.[WT_FUEL_CASH] ?? 0) }
  const sconceBroken = { host: Math.round(endH.tel.worldTelemetry?.[WT_APT_SCONCE_BROKEN] ?? 0), client: Math.round(endC.tel.worldTelemetry?.[WT_APT_SCONCE_BROKEN] ?? 0) }
  const sfxDoor = { host: (endH.audio.skyline?.aptDoor ?? 0) - bDoorH, client: (endC.audio.skyline?.aptDoor ?? 0) - bDoorC }
  const sfxDoorOpen = { host: (endH.audio.skyline?.aptDoorOpen ?? 0) - bOpenH, client: (endC.audio.skyline?.aptDoorOpen ?? 0) - bOpenC }
  const sfxDoorClose = { host: (endH.audio.skyline?.aptDoorClose ?? 0) - bCloseH, client: (endC.audio.skyline?.aptDoorClose ?? 0) - bCloseC }
  const sfxInt = { host: (endH.audio.skyline?.aptIntercom ?? 0) - bIntH, client: (endC.audio.skyline?.aptIntercom ?? 0) - bIntC }
  const sfxMail = { host: (endH.audio.skyline?.aptMailbox ?? 0) - bMailH, client: (endC.audio.skyline?.aptMailbox ?? 0) - bMailC }
  const sfxSco = { host: (endH.audio.skyline?.aptSconce ?? 0) - bScoH, client: (endC.audio.skyline?.aptSconce ?? 0) - bScoC }

  // 5. Advance ~25s clamped ticks on Host to verify sconce auto-repair & skylineRepair audio parity.
  await hostPage.evaluate(() => window.__GAME_DEBUG__.stepTicks(0, 250, 100))
  let repH = null, repC = null
  const deadline = Date.now() + 3500
  while (Date.now() < deadline) {
    await hostPage.waitForTimeout(150)
    repH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    repC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    if (Math.round(repC.tel.worldTelemetry?.[WT_APT_SCONCE_BROKEN] ?? 1) === 0) break
  }
  const sconceRepaired = { host: Math.round(repH.tel.worldTelemetry?.[WT_APT_SCONCE_BROKEN] ?? -1), client: Math.round(repC.tel.worldTelemetry?.[WT_APT_SCONCE_BROKEN] ?? -1) }
  const skylineRepair = { host: (repH.audio.skyline?.skylineRepair ?? 0) - bRepH, client: (repC.audio.skyline?.skylineRepair ?? 0) - bRepC }

  assert(doorClosed.host === 0 && doorClosed.client === 0, `Phase 1J apt door re-close parity failed: ${JSON.stringify(doorClosed)}`)
  assert(mailboxCd.host === 1 && mailboxCd.client === 1, `Phase 1J apt mailbox cd parity failed: ${JSON.stringify(mailboxCd)}`)
  assert(cash.host >= 140 && cash.host === cash.client, `Phase 1J apt cash parity failed: ${JSON.stringify(cash)}`)
  assert(sconceBroken.host === 1 && sconceBroken.client === 1, `Phase 1J apt sconce broken parity failed: ${JSON.stringify(sconceBroken)}`)
  assert(peakClientSparks >= 6 && clientSparksAfter === 0, `Phase 1J client sconce sparks decay failed: ${peakClientSparks} -> ${clientSparksAfter}`)
  assert(sconceRepaired.host === 0 && sconceRepaired.client === 0, `Phase 1J apt sconce repair parity failed: ${JSON.stringify(sconceRepaired)}`)
  assert(skylineRepair.host >= 1 && skylineRepair.host === skylineRepair.client, `Phase 1J skylineRepair audio parity failed: ${JSON.stringify(skylineRepair)}`)
  assert(sfxDoor.host >= 2 && sfxDoor.host === sfxDoor.client, `Phase 1J aptDoor open+close audio parity failed: ${JSON.stringify(sfxDoor)}`)
  assert(sfxDoorOpen.host >= 1 && sfxDoorOpen.host === sfxDoorOpen.client, `Phase 1J aptDoorOpen audio parity failed: ${JSON.stringify(sfxDoorOpen)}`)
  assert(sfxDoorClose.host >= 1 && sfxDoorClose.host === sfxDoorClose.client, `Phase 1J aptDoorClose audio parity failed: ${JSON.stringify(sfxDoorClose)}`)
  assert(sfxInt.host >= 1 && sfxInt.host === sfxInt.client, `Phase 1J aptIntercom audio parity failed: ${JSON.stringify(sfxInt)}`)
  assert(sfxMail.host >= 1 && sfxMail.host === sfxMail.client, `Phase 1J aptMailbox audio parity failed: ${JSON.stringify(sfxMail)}`)
  assert(sfxSco.host >= 1 && sfxSco.host === sfxSco.client, `Phase 1J aptSconce audio parity failed: ${JSON.stringify(sfxSco)}`)

  return { doorClosed, intercomActive, mailboxCd, cash, sconceBroken, peakClientSparks, clientSparksAfter, sconceRepaired, skylineRepair, sfx: { door: sfxDoor, doorOpen: sfxDoorOpen, doorClose: sfxDoorClose, intercom: sfxInt, mailbox: sfxMail, sconce: sfxSco } }
}
