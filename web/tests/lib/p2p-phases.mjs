import { assert } from './harness.mjs'

export async function steerHostTo(page, targetX, targetZ, stopDist = 0.5, maxMs = 6000, sprint = false) {
  await page.evaluate(({ tx, tz, sd, ms, sp }) => new Promise((resolve) => {
    const dbg = window.__GAME_DEBUG__
    const deadline = performance.now() + ms
    let prevDist = Infinity
    const finish = () => { dbg.setInput(0); resolve() }
    const step = () => {
      const v = dbg.getTelemetry().vehicle
      const dx = tx - v.x, dz = tz - v.z, dist = Math.hypot(dx, dz)
      if (dist <= sd || (dist < 1.8 && dist > pdSafe(prevDist) + 0.12) || performance.now() >= deadline) {
        finish(); return
      }
      prevDist = dist
      const desired = Math.atan2(-dx, -dz)
      let err = desired - v.yaw
      while (err > Math.PI) err -= Math.PI * 2
      while (err < -Math.PI) err += Math.PI * 2
      let bits = 0
      if (err > 0.08) bits |= 4
      else if (err < -0.08) bits |= 8
      const useSprint = sp && dist > 3.5 && Math.abs(err) < 0.25
      if (Math.abs(err) < 0.55) bits |= useSprint ? (1 | 64) : 1
      dbg.setInput(bits)
      requestAnimationFrame(step)
    }
    const pdSafe = (x) => Number.isFinite(x) ? x : 1e9
    requestAnimationFrame(step)
  }), { tx: targetX, tz: targetZ, sd: stopDist, ms: maxMs, sp: sprint })
  await page.waitForTimeout(140)
}

export async function faceHostYaw(page, targetYaw, maxMs = 2500) {
  await page.evaluate(({ ty, ms }) => new Promise((resolve) => {
    const dbg = window.__GAME_DEBUG__
    const deadline = performance.now() + ms
    const step = () => {
      const v = dbg.getTelemetry().vehicle
      let err = ty - v.yaw
      while (err > Math.PI) err -= Math.PI * 2
      while (err < -Math.PI) err += Math.PI * 2
      if (Math.abs(err) <= 0.035 || performance.now() >= deadline) { dbg.setInput(0); resolve(); return }
      dbg.setInput(err > 0 ? 4 : 8)
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }), { ty: targetYaw, ms: maxMs })
}

export async function aimHostAt(page, targetX, targetZ, maxMs = 3000) {
  await page.evaluate(({ tx, tz, ms }) => new Promise((resolve) => {
    const dbg = window.__GAME_DEBUG__
    const deadline = performance.now() + ms
    const step = () => {
      const v = dbg.getTelemetry().vehicle
      const desired = Math.atan2(-(tx - v.x), -(tz - v.z))
      let err = desired - v.yaw
      while (err > Math.PI) err -= Math.PI * 2
      while (err < -Math.PI) err += Math.PI * 2
      if (Math.abs(err) <= 0.03 || performance.now() >= deadline) { dbg.setInput(0); resolve(); return }
      dbg.setInput(err > 0 ? 4 : 8)
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }), { tx: targetX, tz: targetZ, ms: maxMs })
}

export async function fireShot(page, maxMs = 1500) {
  await page.evaluate((ms) => new Promise((resolve) => {
    const dbg = window.__GAME_DEBUG__
    const baseMag = Math.round(dbg.getTelemetry().worldTelemetry?.[14] ?? 0)
    const deadline = performance.now() + ms
    dbg.setInput(32)
    const step = () => {
      const curMag = Math.round(dbg.getTelemetry().worldTelemetry?.[14] ?? 0)
      if (curMag < baseMag || performance.now() >= deadline) { dbg.setInput(0); resolve(); return }
      requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  }), maxMs)
}

export async function runPhase1C(hostPage, clientPage, baseHost, baseClient) {
  const baseLockH = baseHost.audio.interactions?.lockTick ?? 0
  const baseLockC = baseClient.audio.interactions?.lockTick ?? 0
  const baseBreachH = baseHost.audio.interactions?.doorBreach ?? 0
  const baseBreachC = baseClient.audio.interactions?.doorBreach ?? 0
  const basePickupH = baseHost.audio.interactions?.pickup ?? 0
  const basePickupC = baseClient.audio.interactions?.pickup ?? 0

  await steerHostTo(hostPage, -11.8, 18.0, 0.5, 5000, false)
  await faceHostYaw(hostPage, Math.PI / 2, 2500)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(8192)) // Slot 3 Crowbar
  await hostPage.waitForTimeout(120)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16)) // Hold [E] to crack padlock
  let peakClientSparks = 0
  const crackDeadline = Date.now() + 3000
  while (Date.now() < crackDeadline) {
    await hostPage.waitForTimeout(120)
    const [hDoor, cSparks] = await Promise.all([
      hostPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[19] ?? 0)),
      clientPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[22] ?? 0)),
    ])
    if (cSparks > peakClientSparks) peakClientSparks = cSparks
    if (hDoor >= 2) break
  }
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(600)
  const clientSparksAfter = await clientPage.evaluate(
    () => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[22] ?? 0),
  )

  await steerHostTo(hostPage, -15.25, 18.0, 0.45, 5000, false)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16)) // Tap [E] to loot crate
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await steerHostTo(hostPage, -13.85, 17.12, 0.45, 5000, false)
  await hostPage.waitForTimeout(100)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16)) // Tap [E] to flip wall switch ON (17.6h: 0 -> 1)
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(350)

  const h = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const c = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const lockTick = { host: (h.audio.interactions?.lockTick ?? 0) - baseLockH, client: (c.audio.interactions?.lockTick ?? 0) - baseLockC }
  const doorBreach = { host: (h.audio.interactions?.doorBreach ?? 0) - baseBreachH, client: (c.audio.interactions?.doorBreach ?? 0) - baseBreachC }
  const pickup = { host: (h.audio.interactions?.pickup ?? 0) - basePickupH, client: (c.audio.interactions?.pickup ?? 0) - basePickupC }
  const doorState = { host: Math.round(h.tel.worldTelemetry?.[19] ?? 0), client: Math.round(c.tel.worldTelemetry?.[19] ?? 0) }
  const ownedWeaponsMask = { host: Math.round(h.tel.worldTelemetry?.[13] ?? 0), client: Math.round(c.tel.worldTelemetry?.[13] ?? 0) }
  const crateLooted = { host: Math.round(h.tel.worldTelemetry?.[20] ?? 0), client: Math.round(c.tel.worldTelemetry?.[20] ?? 0) }
  const lightOn = { host: Math.round(h.tel.worldTelemetry?.[21] ?? 0), client: Math.round(c.tel.worldTelemetry?.[21] ?? 0) }

  assert(lockTick.host >= 1 && lockTick.host === lockTick.client, `Phase 1C lockTick parity failed: host=${lockTick.host} client=${lockTick.client}`)
  assert(doorBreach.host >= 1 && doorBreach.host === doorBreach.client, `Phase 1C doorBreach parity failed: host=${doorBreach.host} client=${doorBreach.client}`)
  assert(pickup.host >= 1 && pickup.host === pickup.client, `Phase 1C pickup parity failed: host=${pickup.host} client=${pickup.client}`)
  assert(peakClientSparks > 0 && clientSparksAfter === 0, `Phase 1C expected client sparks decay (${peakClientSparks} -> ${clientSparksAfter})`)
  assert(doorState.host >= 2 && doorState.client >= 2, `Phase 1C doorState parity failed: host=${doorState.host} client=${doorState.client}`)
  assert(ownedWeaponsMask.host === 7 && ownedWeaponsMask.client === 3, `Phase 1C local ownedWeaponsMask unexpected: host=${ownedWeaponsMask.host} client=${ownedWeaponsMask.client}`)
  assert(crateLooted.host === 1 && crateLooted.client === 1, `Phase 1C crateLooted parity failed: host=${crateLooted.host} client=${crateLooted.client}`)
  assert(lightOn.host === 1 && lightOn.client === 1, `Phase 1C lightOn expected 1: host=${lightOn.host} client=${lightOn.client}`)

  return {
    host: h,
    client: c,
    metrics: { lockTick, doorBreach, pickup, peakClientSparks, clientSparksAfter, doorState, ownedWeaponsMask, crateLooted, lightOn },
  }
}

export async function runPhase1D(hostPage, clientPage, baseHost, baseClient) {
  const baseLampH = baseHost.audio.boulevard?.lampBreak ?? 0
  const baseLampC = baseClient.audio.boulevard?.lampBreak ?? 0
  const baseHydH = baseHost.audio.boulevard?.hydrantBurst ?? 0
  const baseHydC = baseClient.audio.boulevard?.hydrantBurst ?? 0
  const baseFurnH = baseHost.audio.boulevard?.furnitureBreak ?? 0
  const baseFurnC = baseClient.audio.boulevard?.furnitureBreak ?? 0
  const baseRepH = baseHost.audio.boulevard?.propRepair ?? 0
  const baseRepC = baseClient.audio.boulevard?.propRepair ?? 0

  // Exit lockup along doorway centerline, equip 9mm pistol, aim dead-center at lamp 4 (-10.6, +10.0), and fire.
  await steerHostTo(hostPage, -14.3, 18.0, 0.45, 3500, false)
  await steerHostTo(hostPage, -11.4, 18.0, 0.5, 4000, false)
  await steerHostTo(hostPage, -6.8, 10.0, 0.55, 6500, true)
  await aimHostAt(hostPage, -10.6, 10.0, 2500)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(4096)) // Slot 2 Pistol
  await hostPage.waitForTimeout(180)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(32)) // Fire at lamp 4
  let peakClientLampSparks = 0
  const lampSparkDeadline = Date.now() + 900
  while (Date.now() < lampSparkDeadline) {
    await hostPage.waitForTimeout(45)
    const cSparks = await clientPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[22] ?? 0))
    if (cSparks > peakClientLampSparks) peakClientLampSparks = cSparks
    if (peakClientLampSparks > 0 && Date.now() + 500 < lampSparkDeadline) break
  }
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(260)
  const hLampAfter = await hostPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[30] ?? 0))
  if (hLampAfter < 1) {
    await aimHostAt(hostPage, -10.6, 10.0, 2000)
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(32))
    await hostPage.waitForTimeout(150)
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  }
  await hostPage.waitForTimeout(300)
  const clientLampSparksAfter = await clientPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[22] ?? 0))
  const lampH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const lampC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const brokenLamps = { host: Math.round(lampH.tel.worldTelemetry?.[30] ?? 0), client: Math.round(lampC.tel.worldTelemetry?.[30] ?? 0) }
  const lampBreak = { host: (lampH.audio.boulevard?.lampBreak ?? 0) - baseLampH, client: (lampC.audio.boulevard?.lampBreak ?? 0) - baseLampC }
  const lampDiag = `pos=(${lampH.tel.vehicle.x.toFixed(2)},${lampH.tel.vehicle.z.toFixed(2)}) yaw=${lampH.tel.vehicle.yaw.toFixed(2)} eq=${Math.round(lampH.tel.worldTelemetry?.[12] ?? -1)} mag=${Math.round(lampH.tel.worldTelemetry?.[14] ?? -1)}`
  assert(brokenLamps.host >= 1 && brokenLamps.host === brokenLamps.client, `Phase 1D brokenLamps parity failed: host=${brokenLamps.host} client=${brokenLamps.client} (${lampDiag})`)
  assert(peakClientLampSparks > 0 && clientLampSparksAfter === 0, `Phase 1D expected client lamp sparks decay (${peakClientLampSparks} -> ${clientLampSparksAfter})`)
  assert(lampBreak.host >= 1 && lampBreak.host === lampBreak.client, `Phase 1D lampBreak audio parity failed: host=${lampBreak.host} client=${lampBreak.client}`)

  // Shoot bollard 0 (-9.65, +8.2) for explicit P2P furniture sync & break audio check.
  await steerHostTo(hostPage, -6.8, 8.2, 0.45, 4500, true)
  await aimHostAt(hostPage, -9.65, 8.2, 3000)
  await hostPage.waitForTimeout(260)
  await fireShot(hostPage)
  await hostPage.waitForTimeout(260)
  const hFurnAfter = await hostPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[36] ?? 0))
  if (hFurnAfter < 1) {
    await aimHostAt(hostPage, -9.65, 8.2, 2500)
    await hostPage.waitForTimeout(260)
    await fireShot(hostPage)
  }
  await hostPage.waitForTimeout(350)
  const furnH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const furnC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const brokenFurniture = { host: Math.round(furnH.tel.worldTelemetry?.[36] ?? 0), client: Math.round(furnC.tel.worldTelemetry?.[36] ?? 0) }
  const furnitureBreak = { host: (furnH.audio.boulevard?.furnitureBreak ?? 0) - baseFurnH, client: (furnC.audio.boulevard?.furnitureBreak ?? 0) - baseFurnC }
  const furnDiag = `pos=(${furnH.tel.vehicle.x.toFixed(2)},${furnH.tel.vehicle.z.toFixed(2)}) yaw=${furnH.tel.vehicle.yaw.toFixed(2)} eq=${Math.round(furnH.tel.worldTelemetry?.[12] ?? -1)} mag=${Math.round(furnH.tel.worldTelemetry?.[14] ?? -1)}`
  assert(brokenFurniture.host >= 1 && brokenFurniture.host === brokenFurniture.client, `Phase 1D brokenFurniture parity failed: host=${brokenFurniture.host} client=${brokenFurniture.client} (${furnDiag})`)
  assert(furnitureBreak.host >= 1 && furnitureBreak.host === furnitureBreak.client, `Phase 1D furnitureBreak audio parity failed: host=${furnitureBreak.host} client=${furnitureBreak.client}`)

  // Walk to clear shot on fire hydrant 2 (-9.65, +25.0) along west curb outside SB traffic lane (x=-6.15), aim dead-center, and fire.
  await steerHostTo(hostPage, -8.4, 25.0, 0.45, 9000, true)
  await aimHostAt(hostPage, -9.65, 25.0, 3000)
  await hostPage.waitForTimeout(260)
  await fireShot(hostPage)
  await hostPage.waitForTimeout(450)

  const midH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const midC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const brokenHydrants = { host: Math.round(midH.tel.worldTelemetry?.[31] ?? 0), client: Math.round(midC.tel.worldTelemetry?.[31] ?? 0) }
  const peakClientSpray = Math.round(midC.tel.worldTelemetry?.[32] ?? 0)
  const hydrantBurst = { host: (midH.audio.boulevard?.hydrantBurst ?? 0) - baseHydH, client: (midC.audio.boulevard?.hydrantBurst ?? 0) - baseHydC }
  const diag = `pos=(${midH.tel.vehicle.x.toFixed(2)},${midH.tel.vehicle.z.toFixed(2)}) yaw=${midH.tel.vehicle.yaw.toFixed(2)} eq=${Math.round(midH.tel.worldTelemetry?.[12] ?? -1)} mag=${Math.round(midH.tel.worldTelemetry?.[14] ?? -1)}`

  assert(brokenHydrants.host >= 1 && brokenHydrants.host === brokenHydrants.client, `Phase 1D brokenHydrants parity failed: host=${brokenHydrants.host} client=${brokenHydrants.client} (${diag})`)
  assert(peakClientSpray > 0, `Phase 1D expected client activeSpray > 0, got ${peakClientSpray}`)
  assert(hydrantBurst.host >= 1 && hydrantBurst.host === hydrantBurst.client, `Phase 1D hydrantBurst audio parity failed: host=${hydrantBurst.host} client=${hydrantBurst.client}`)

  // Fast-forward repair cycle (~24 s stepped at 100 ms clamped ticks) on Host, then let snapshots decay Client spray to 0.
  await hostPage.evaluate(() => window.__GAME_DEBUG__.stepTicks(0, 240, 100))
  const decayDeadline = Date.now() + 3000
  let afterH = null
  let afterC = null
  while (Date.now() < decayDeadline) {
    await hostPage.waitForTimeout(150)
    afterH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    afterC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    const bl = Math.round(afterC.tel.worldTelemetry?.[30] ?? 1)
    const bh = Math.round(afterC.tel.worldTelemetry?.[31] ?? 1)
    const sp = Math.round(afterC.tel.worldTelemetry?.[32] ?? 1)
    if (bl === 0 && bh === 0 && sp === 0) break
  }

  const repairedLamps = { host: Math.round(afterH.tel.worldTelemetry?.[30] ?? -1), client: Math.round(afterC.tel.worldTelemetry?.[30] ?? -1) }
  const repairedHydrants = { host: Math.round(afterH.tel.worldTelemetry?.[31] ?? -1), client: Math.round(afterC.tel.worldTelemetry?.[31] ?? -1) }
  const repairedFurniture = { host: Math.round(afterH.tel.worldTelemetry?.[36] ?? -1), client: Math.round(afterC.tel.worldTelemetry?.[36] ?? -1) }
  const repairedSpray = { host: Math.round(afterH.tel.worldTelemetry?.[32] ?? -1), client: Math.round(afterC.tel.worldTelemetry?.[32] ?? -1) }
  const propRepair = { host: (afterH.audio.boulevard?.propRepair ?? 0) - baseRepH, client: (afterC.audio.boulevard?.propRepair ?? 0) - baseRepC }

  assert(repairedLamps.host === 0 && repairedLamps.client === 0, `Phase 1D repaired brokenLamps expected 0: host=${repairedLamps.host} client=${repairedLamps.client}`)
  assert(repairedHydrants.host === 0 && repairedHydrants.client === 0, `Phase 1D repaired brokenHydrants expected 0: host=${repairedHydrants.host} client=${repairedHydrants.client}`)
  assert(repairedFurniture.host === 0 && repairedFurniture.client === 0, `Phase 1D repaired brokenFurniture expected 0: host=${repairedFurniture.host} client=${repairedFurniture.client}`)
  assert(repairedSpray.host === 0 && repairedSpray.client === 0, `Phase 1D repaired activeSpray expected 0: host=${repairedSpray.host} client=${repairedSpray.client}`)
  assert(propRepair.host >= 3 && propRepair.host === propRepair.client, `Phase 1D propRepair audio parity failed: host=${propRepair.host} client=${propRepair.client}`)

  return {
    brokenLamps,
    brokenHydrants,
    brokenFurniture,
    peakClientLampSparks,
    clientLampSparksAfter,
    peakClientSpray,
    lampBreak,
    hydrantBurst,
    furnitureBreak,
    repairedLamps,
    repairedHydrants,
    repairedFurniture,
    repairedSpray,
    propRepair,
  }
}

export async function runPhase1E(hostPage, clientPage, baseHost, baseClient) {
  const baseExpH = baseHost.audio.fuel?.pumpExplode ?? 0
  const baseExpC = baseClient.audio.fuel?.pumpExplode ?? 0
  const baseRefH = baseHost.audio.fuel?.refuel ?? 0
  const baseRefC = baseClient.audio.fuel?.refuel ?? 0
  const baseRobH = baseHost.audio.fuel?.registerRob ?? 0
  const baseRobC = baseClient.audio.fuel?.registerRob ?? 0
  const baseAlmH = baseHost.audio.fuel?.alarm ?? 0
  const baseAlmC = baseClient.audio.fuel?.alarm ?? 0

  // 1. Walk to Vice Fuel pump 1 (-12.8, -28.8) -> refuel with [E].
  await steerHostTo(hostPage, -10.8, -28.8, 0.55, 8000, true)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(160)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(250)

  // 2. Walk through twin glass doors (-17.3, -30.0) to register (-21.0, -30.0) -> rob with [E].
  await steerHostTo(hostPage, -16.0, -30.0, 0.45, 5000, true)
  await steerHostTo(hostPage, -19.8, -30.0, 0.55, 5000, false)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(180)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(300)

  // 3. Exit store to clear shot on fuel pump 1 (-12.8, -28.8), equip 9mm, shoot to trigger chain explosion.
  await steerHostTo(hostPage, -15.8, -30.0, 0.5, 5000, true)
  await steerHostTo(hostPage, -7.8, -28.8, 0.55, 5000, true)
  await aimHostAt(hostPage, -12.8, -28.8, 3000)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(4096)) // Slot 2 Pistol
  await hostPage.waitForTimeout(260)
  await fireShot(hostPage)

  let peakClientFireballs = 0
  const fbDeadline = Date.now() + 3600
  while (Date.now() < fbDeadline) {
    await hostPage.waitForTimeout(150)
    const [hBp, cBp, cFb, hAlm, cAlm, hExp, cExp] = await Promise.all([
      hostPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[38] ?? 0)),
      clientPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[38] ?? 0)),
      clientPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[39] ?? 0)),
      hostPage.evaluate((b) => (window.__GAME_DEBUG__.getAudioTelemetry().fuel?.alarm ?? 0) - b, baseAlmH),
      clientPage.evaluate((b) => (window.__GAME_DEBUG__.getAudioTelemetry().fuel?.alarm ?? 0) - b, baseAlmC),
      hostPage.evaluate((b) => (window.__GAME_DEBUG__.getAudioTelemetry().fuel?.pumpExplode ?? 0) - b, baseExpH),
      clientPage.evaluate((b) => (window.__GAME_DEBUG__.getAudioTelemetry().fuel?.pumpExplode ?? 0) - b, baseExpC),
    ])
    if (cFb > peakClientFireballs) peakClientFireballs = cFb
    if (hBp >= 2 && cBp >= 2 && peakClientFireballs > 0 && hExp >= 2 && hExp === cExp && hAlm >= 1 && hAlm === cAlm) break
  }

  const midH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const midC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))

  const brokenPumps = { host: Math.round(midH.tel.worldTelemetry?.[38] ?? 0), client: Math.round(midC.tel.worldTelemetry?.[38] ?? 0) }
  const cash = { host: Math.round(midH.tel.worldTelemetry?.[40] ?? 0), client: Math.round(midC.tel.worldTelemetry?.[40] ?? 0) }
  const wanted = { host: Math.round(midH.tel.worldTelemetry?.[41] ?? 0), client: Math.round(midC.tel.worldTelemetry?.[41] ?? 0) }
  const pumpExplode = { host: (midH.audio.fuel?.pumpExplode ?? 0) - baseExpH, client: (midC.audio.fuel?.pumpExplode ?? 0) - baseExpC }
  const refuel = { host: (midH.audio.fuel?.refuel ?? 0) - baseRefH, client: (midC.audio.fuel?.refuel ?? 0) - baseRefC }
  const registerRob = { host: (midH.audio.fuel?.registerRob ?? 0) - baseRobH, client: (midC.audio.fuel?.registerRob ?? 0) - baseRobC }
  const alarm = { host: (midH.audio.fuel?.alarm ?? 0) - baseAlmH, client: (midC.audio.fuel?.alarm ?? 0) - baseAlmC }

  // Let real WebRTC snapshots advance Client fireball lifetimes cleanly to 0 (~2.2s max_life).
  let fireballsAfter = peakClientFireballs
  const fbDecayDeadline = Date.now() + 4500
  while (Date.now() < fbDecayDeadline) {
    await hostPage.waitForTimeout(180)
    fireballsAfter = await clientPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[39] ?? 0))
    if (fireballsAfter === 0) break
  }

  assert(refuel.host >= 1 && refuel.host === refuel.client, `Phase 1E refuel audio parity failed: host=${refuel.host} client=${refuel.client}`)
  assert(cash.host >= 500 && cash.host === cash.client, `Phase 1E cash parity failed: host=${cash.host} client=${cash.client}`)
  assert(wanted.host >= 1 && wanted.host === wanted.client, `Phase 1E wanted parity failed: host=${wanted.host} client=${wanted.client}`)
  assert(registerRob.host >= 1 && registerRob.host === registerRob.client, `Phase 1E registerRob parity failed: host=${registerRob.host} client=${registerRob.client}`)
  assert(alarm.host >= 1 && alarm.host === alarm.client, `Phase 1E alarm parity failed: host=${alarm.host} client=${alarm.client}`)
  assert(brokenPumps.host === 2 && brokenPumps.client === 2, `Phase 1E chain-detonation parity failed: host=${brokenPumps.host} client=${brokenPumps.client}`)
  assert(pumpExplode.host >= 2 && pumpExplode.host === pumpExplode.client, `Phase 1E pumpExplode audio parity failed: host=${pumpExplode.host} client=${pumpExplode.client}`)
  assert(peakClientFireballs > 0 && fireballsAfter === 0, `Phase 1E client fireball decay failed: ${peakClientFireballs} -> ${fireballsAfter}`)

  // Fast-forward post-detonation auto-repair & wanted heat decay (~26 s stepped at 100 ms clamped ticks) on Host and verify Client sync.
  await hostPage.evaluate(() => window.__GAME_DEBUG__.stepTicks(0, 260, 100))
  let afterH = null
  let afterC = null
  const repairDeadline = Date.now() + 3500
  while (Date.now() < repairDeadline) {
    await hostPage.waitForTimeout(150)
    afterH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry() }))
    afterC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry() }))
    const bp = Math.round(afterC.tel.worldTelemetry?.[38] ?? 1)
    const wt = Math.round(afterC.tel.worldTelemetry?.[41] ?? 1)
    if (bp === 0 && wt === 0) break
  }
  const repairedPumps = { host: Math.round(afterH.tel.worldTelemetry?.[38] ?? -1), client: Math.round(afterC.tel.worldTelemetry?.[38] ?? -1) }
  const decayedWanted = { host: Math.round(afterH.tel.worldTelemetry?.[41] ?? -1), client: Math.round(afterC.tel.worldTelemetry?.[41] ?? -1) }
  assert(repairedPumps.host === 0 && repairedPumps.client === 0, `Phase 1E repaired pumps parity failed: host=${repairedPumps.host} client=${repairedPumps.client}`)
  assert(decayedWanted.host === 0 && decayedWanted.client === 0, `Phase 1E wanted decay parity failed: host=${decayedWanted.host} client=${decayedWanted.client}`)

  return { brokenPumps, cash, wanted, pumpExplode, refuel, registerRob, alarm, peakClientFireballs, fireballsAfter, repairedPumps, decayedWanted }
}

export async function runPhase1F(hostPage, clientPage, baseHost, baseClient) {
  const bCashH = Math.round(baseHost.tel?.worldTelemetry?.[40] ?? 0)
  const bCashC = Math.round(baseClient.tel?.worldTelemetry?.[40] ?? 0)
  const bHackH = Math.round(baseHost.tel?.worldTelemetry?.[50] ?? 0)
  const bHackC = Math.round(baseClient.tel?.worldTelemetry?.[50] ?? 0)
  const bShatH = baseHost.audio.skyline?.billboardShatter ?? 0
  const bShatC = baseClient.audio.skyline?.billboardShatter ?? 0
  const bAtmH = baseHost.audio.skyline?.atmHack ?? 0
  const bAtmC = baseClient.audio.skyline?.atmHack ?? 0
  const bRepH = baseHost.audio.skyline?.skylineRepair ?? 0
  const bRepC = baseClient.audio.skyline?.skylineRepair ?? 0
  const bAlmH = baseHost.audio.fuel?.alarm ?? 0
  const bAlmC = baseClient.audio.fuel?.alarm ?? 0

  // 1. Travel south clear of Lockup/Fuel to ATM east face (-21.9, 16.0) and hack [E].
  await steerHostTo(hostPage, -7.8, 22.0, 0.55, 10000, true)
  await steerHostTo(hostPage, -21.9, 22.0, 0.55, 6000, true)
  await steerHostTo(hostPage, -21.9, 16.0, 0.45, 4500, false)
  await faceHostYaw(hostPage, Math.PI / 2, 2000)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
  await hostPage.waitForTimeout(180)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
  await hostPage.waitForTimeout(350)

  const atmH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const atmC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const cashDelta = { host: Math.round(atmH.tel.worldTelemetry?.[40] ?? 0) - bCashH, client: Math.round(atmC.tel.worldTelemetry?.[40] ?? 0) - bCashC }
  const wanted = { host: Math.round(atmH.tel.worldTelemetry?.[41] ?? 0), client: Math.round(atmC.tel.worldTelemetry?.[41] ?? 0) }
  const atmHacks = { host: Math.round(atmH.tel.worldTelemetry?.[50] ?? 0) - bHackH, client: Math.round(atmC.tel.worldTelemetry?.[50] ?? 0) - bHackC }
  const atmCd = { host: Math.round(atmH.tel.worldTelemetry?.[49] ?? 0), client: Math.round(atmC.tel.worldTelemetry?.[49] ?? 0) }
  const atmHackAudio = { host: (atmH.audio.skyline?.atmHack ?? 0) - bAtmH, client: (atmC.audio.skyline?.atmHack ?? 0) - bAtmC }
  const alarm = { host: (atmH.audio.fuel?.alarm ?? 0) - bAlmH, client: (atmC.audio.fuel?.alarm ?? 0) - bAlmC }

  assert(cashDelta.host >= 250 && cashDelta.host === cashDelta.client, `Phase 1F cashDelta parity failed: host=${cashDelta.host} client=${cashDelta.client}`)
  assert(wanted.host === 1 && wanted.client === 1, `Phase 1F wanted parity failed: host=${wanted.host} client=${wanted.client}`)
  assert(atmHacks.host >= 1 && atmHacks.host === atmHacks.client, `Phase 1F atmHacks parity failed: host=${atmHacks.host} client=${atmHacks.client}`)
  assert(atmCd.host === 1 && atmCd.client === 1, `Phase 1F atmCd parity failed: host=${atmCd.host} client=${atmCd.client}`)
  assert(atmHackAudio.host >= 1 && atmHackAudio.host === atmHackAudio.client, `Phase 1F atmHack audio parity failed: host=${atmHackAudio.host} client=${atmHackAudio.client}`)
  assert(alarm.host >= 1 && alarm.host === alarm.client, `Phase 1F alarm audio parity failed: host=${alarm.host} client=${alarm.client}`)

  // 2. Move to (-23.2, 22.0), equip 9mm pistol, and shoot billboard #1 floodlight (-27.5, 22.0).
  await steerHostTo(hostPage, -23.2, 22.0, 0.5, 4500, true)
  await aimHostAt(hostPage, -27.5, 22.0, 3000)
  await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(4096))
  await hostPage.waitForTimeout(260)
  const peakPromise = clientPage.evaluate(() => new Promise((resolve) => {
    let peak = 0
    const end = performance.now() + 1100
    const poll = () => {
      const c = Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[22] ?? 0)
      if (c > peak) peak = c
      if (performance.now() >= end) resolve(peak)
      else setTimeout(poll, 16)
    }
    poll()
  }))
  await fireShot(hostPage)
  const peakClientSparks = await peakPromise
  await hostPage.waitForTimeout(550)
  const clientSparksAfter = await clientPage.evaluate(() => Math.round(window.__GAME_DEBUG__.getTelemetry().worldTelemetry?.[22] ?? 0))

  const bbH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const bbC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
  const brokenBillboard = { host: Math.round(bbH.tel.worldTelemetry?.[48] ?? 0), client: Math.round(bbC.tel.worldTelemetry?.[48] ?? 0) }
  const billboardShatter = { host: (bbH.audio.skyline?.billboardShatter ?? 0) - bShatH, client: (bbC.audio.skyline?.billboardShatter ?? 0) - bShatC }

  assert(brokenBillboard.host >= 1 && brokenBillboard.host === brokenBillboard.client, `Phase 1F brokenBillboard parity failed: host=${brokenBillboard.host} client=${brokenBillboard.client}`)
  assert(billboardShatter.host >= 1 && billboardShatter.host === billboardShatter.client, `Phase 1F billboardShatter audio parity failed: host=${billboardShatter.host} client=${billboardShatter.client}`)
  assert(peakClientSparks > 0 && clientSparksAfter === 0, `Phase 1F expected client billboard sparks decay (${peakClientSparks} -> ${clientSparksAfter})`)

  // 3. Advance ~27s clamped ticks for billboard repair, ATM cooldown, and wanted heat decay.
  await hostPage.evaluate(() => window.__GAME_DEBUG__.stepTicks(0, 270, 100))
  let afterH = null, afterC = null
  const deadline = Date.now() + 3500
  while (Date.now() < deadline) {
    await hostPage.waitForTimeout(150)
    afterH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    afterC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    const bb = Math.round(afterC.tel.worldTelemetry?.[48] ?? 1)
    const cd = Math.round(afterC.tel.worldTelemetry?.[49] ?? 1)
    const wt = Math.round(afterC.tel.worldTelemetry?.[41] ?? 1)
    if (bb === 0 && cd === 0 && wt === 0) break
  }
  const repairedBillboard = { host: Math.round(afterH.tel.worldTelemetry?.[48] ?? -1), client: Math.round(afterC.tel.worldTelemetry?.[48] ?? -1) }
  const atmCdAfter = { host: Math.round(afterH.tel.worldTelemetry?.[49] ?? -1), client: Math.round(afterC.tel.worldTelemetry?.[49] ?? -1) }
  const wantedAfter = { host: Math.round(afterH.tel.worldTelemetry?.[41] ?? -1), client: Math.round(afterC.tel.worldTelemetry?.[41] ?? -1) }
  const skylineRepair = { host: (afterH.audio.skyline?.skylineRepair ?? 0) - bRepH, client: (afterC.audio.skyline?.skylineRepair ?? 0) - bRepC }

  assert(repairedBillboard.host === 0 && repairedBillboard.client === 0, `Phase 1F repairedBillboard parity failed: host=${repairedBillboard.host} client=${repairedBillboard.client}`)
  assert(atmCdAfter.host === 0 && atmCdAfter.client === 0, `Phase 1F atmCdAfter parity failed: host=${atmCdAfter.host} client=${atmCdAfter.client}`)
  assert(wantedAfter.host === 0 && wantedAfter.client === 0, `Phase 1F wantedAfter parity failed: host=${wantedAfter.host} client=${wantedAfter.client}`)
  assert(skylineRepair.host >= 1 && skylineRepair.host === skylineRepair.client, `Phase 1F skylineRepair audio parity failed: host=${skylineRepair.host} client=${skylineRepair.client}`)

  return { cashDelta, wanted, atmHacks, atmCd, atmHackAudio, alarm, brokenBillboard, billboardShatter, peakClientSparks, clientSparksAfter, repairedBillboard, atmCdAfter, wantedAfter, skylineRepair }
}
