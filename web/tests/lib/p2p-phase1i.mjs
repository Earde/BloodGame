import { assert } from './harness.mjs'
import { aimHostAt, fireShot, steerHostTo } from './p2p-phases.mjs'

const WT_FUEL_CASH = 40
const WT_SHOP_DOOR_OPEN = 70
const WT_SHOP_JUKEBOX_ON = 72
const WT_SHOP_MARQUEE_BROKEN = 73

export async function runPhase1I(hostPage, clientPage) {
  await hostPage.evaluate(() => { window.__GAME_DEBUG__.reset(42); window.__GAME_DEBUG__.setTimeOfDay(17.6) })
  await hostPage.waitForTimeout(300)
  const baseH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const baseC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const bDoorH = baseH.audio.skyline?.shopDoor ?? 0, bDoorC = baseC.audio.skyline?.shopDoor ?? 0
  const bRegH = baseH.audio.skyline?.shopRegister ?? 0, bRegC = baseC.audio.skyline?.shopRegister ?? 0
  const bJukH = baseH.audio.skyline?.shopJukebox ?? 0, bJukC = baseC.audio.skyline?.shopJukebox ?? 0
  const bMarH = baseH.audio.skyline?.shopMarquee ?? 0, bMarC = baseC.audio.skyline?.shopMarquee ?? 0

  const bRepH = baseH.audio.skyline?.skylineRepair ?? 0, bRepC = baseC.audio.skyline?.skylineRepair ?? 0

  // 1. Walk through open planter plaza gap (z=12) to shop doorway, open double doors.
  await steerHostTo(hostPage, -11.0, 12.0, 0.55, 4500, true)
  await steerHostTo(hostPage, -25.8, 12.0, 0.55, 5000, true)
  await steerHostTo(hostPage, -29.0, 10.5, 0.45, 3000, true)
  await aimHostAt(hostPage, -30.31, 10.5, 1800)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(650)

  // 2. Walk inside, rob espresso register (+$180), toggle surf jukebox ON then OFF.
  await steerHostTo(hostPage, -32.2, 10.5, 0.40, 3500, true)
  await steerHostTo(hostPage, -34.2, 11.85, 0.45, 3000, true)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(250)

  await steerHostTo(hostPage, -33.8, 10.2, 0.45, 2500, true)
  await steerHostTo(hostPage, -33.9, 6.25, 0.45, 3200, true)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(300)
  const jukeOnH = await hostPage.evaluate((i) => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[i] ?? 0), WT_SHOP_JUKEBOX_ON)
  const jukeOnC = await clientPage.evaluate((i) => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[i] ?? 0), WT_SHOP_JUKEBOX_ON)
  assert(jukeOnH === 1 && jukeOnC === 1, `Phase 1I jukebox ON parity failed: host=${jukeOnH} client=${jukeOnC}`)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(300)

  // 3. Exit shop to plaza, equip pistol, shoot neon marquee until shattered while polling client sparks.
  await steerHostTo(hostPage, -32.2, 10.5, 0.45, 3200, true)
  await steerHostTo(hostPage, -26.2, 10.5, 0.45, 3800, true)
  await aimHostAt(hostPage, -30.13, 10.5, 2200)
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
    const brk = await hostPage.evaluate((wtIdx) => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[wtIdx] ?? 0), WT_SHOP_MARQUEE_BROKEN)
    if (brk >= 1) break
    await fireShot(hostPage)
    await hostPage.waitForTimeout(260)
  }
  const peakClientSparks = await sparkPromise
  await hostPage.waitForTimeout(600)
  const clientSparksAfter = await clientPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[22] ?? 0))

  const endH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const endC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))

  const doorOpen = { host: Math.round(endH.tel.worldTelemetry?.[WT_SHOP_DOOR_OPEN] ?? 0), client: Math.round(endC.tel.worldTelemetry?.[WT_SHOP_DOOR_OPEN] ?? 0) }
  const cash = { host: Math.round(endH.tel.worldTelemetry?.[WT_FUEL_CASH] ?? 0), client: Math.round(endC.tel.worldTelemetry?.[WT_FUEL_CASH] ?? 0) }
  const jukeboxOff = { host: Math.round(endH.tel.worldTelemetry?.[WT_SHOP_JUKEBOX_ON] ?? 0), client: Math.round(endC.tel.worldTelemetry?.[WT_SHOP_JUKEBOX_ON] ?? 0) }
  const marqueeBroken = { host: Math.round(endH.tel.worldTelemetry?.[WT_SHOP_MARQUEE_BROKEN] ?? 0), client: Math.round(endC.tel.worldTelemetry?.[WT_SHOP_MARQUEE_BROKEN] ?? 0) }
  const sfxDoor = { host: (endH.audio.skyline?.shopDoor ?? 0) - bDoorH, client: (endC.audio.skyline?.shopDoor ?? 0) - bDoorC }
  const sfxReg = { host: (endH.audio.skyline?.shopRegister ?? 0) - bRegH, client: (endC.audio.skyline?.shopRegister ?? 0) - bRegC }
  const sfxJuk = { host: (endH.audio.skyline?.shopJukebox ?? 0) - bJukH, client: (endC.audio.skyline?.shopJukebox ?? 0) - bJukC }
  const sfxMar = { host: (endH.audio.skyline?.shopMarquee ?? 0) - bMarH, client: (endC.audio.skyline?.shopMarquee ?? 0) - bMarC }

  // 4. Advance ~26s clamped ticks on Host to verify marquee auto-repair & skylineRepair audio sync.
  await hostPage.evaluate(() => window.__GAME_DEBUG__.stepTicks(0, 260, 100))
  let repH = null, repC = null
  const deadline = Date.now() + 3500
  while (Date.now() < deadline) {
    await hostPage.waitForTimeout(150)
    repH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    repC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    if (Math.round(repC.tel.worldTelemetry?.[WT_SHOP_MARQUEE_BROKEN] ?? 1) === 0) break
  }
  const marqueeRepaired = { host: Math.round(repH.tel.worldTelemetry?.[WT_SHOP_MARQUEE_BROKEN] ?? -1), client: Math.round(repC.tel.worldTelemetry?.[WT_SHOP_MARQUEE_BROKEN] ?? -1) }
  const skylineRepair = { host: (repH.audio.skyline?.skylineRepair ?? 0) - bRepH, client: (repC.audio.skyline?.skylineRepair ?? 0) - bRepC }

  assert(doorOpen.host === 1 && doorOpen.client === 1, `Phase 1I shop door parity failed: host=${doorOpen.host} client=${doorOpen.client}`)
  assert(cash.host >= 180 && cash.host === cash.client, `Phase 1I shop cash parity failed: host=${cash.host} client=${cash.client}`)
  assert(jukeboxOff.host === 0 && jukeboxOff.client === 0, `Phase 1I jukebox OFF parity failed: host=${jukeboxOff.host} client=${jukeboxOff.client}`)
  assert(marqueeBroken.host === 1 && marqueeBroken.client === 1, `Phase 1I marquee broken parity failed: host=${marqueeBroken.host} client=${marqueeBroken.client}`)
  assert(peakClientSparks >= 8 && clientSparksAfter === 0, `Phase 1I client marquee sparks decay failed: ${peakClientSparks} -> ${clientSparksAfter}`)
  assert(marqueeRepaired.host === 0 && marqueeRepaired.client === 0, `Phase 1I marquee repair parity failed: host=${marqueeRepaired.host} client=${marqueeRepaired.client}`)
  assert(skylineRepair.host >= 1 && skylineRepair.host === skylineRepair.client, `Phase 1I skylineRepair audio parity failed: ${JSON.stringify(skylineRepair)}`)
  assert(sfxDoor.host >= 1 && sfxDoor.host === sfxDoor.client, `Phase 1I shopDoor audio parity failed: ${JSON.stringify(sfxDoor)}`)
  assert(sfxReg.host >= 1 && sfxReg.host === sfxReg.client, `Phase 1I shopRegister audio parity failed: ${JSON.stringify(sfxReg)}`)
  assert(sfxJuk.host >= 2 && sfxJuk.host === sfxJuk.client, `Phase 1I shopJukebox ON/OFF audio parity failed: ${JSON.stringify(sfxJuk)}`)
  assert(sfxMar.host >= 1 && sfxMar.host === sfxMar.client, `Phase 1I shopMarquee audio parity failed: ${JSON.stringify(sfxMar)}`)

  return { doorOpen, cash, jukebox: { on: [jukeOnH, jukeOnC], off: jukeboxOff }, marqueeBroken, peakClientSparks, clientSparksAfter, marqueeRepaired, skylineRepair, sfx: { door: sfxDoor, register: sfxReg, jukebox: sfxJuk, marquee: sfxMar } }
}
