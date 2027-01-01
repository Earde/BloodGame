import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MIME,
  assert,
  assertDeltaGreater,
  assertInFrame,
  attachErrorListeners,
  getActiveBudget,
  launchBrowser,
  loadPerfBudgets,
} from './lib/harness.mjs'
import { runPhase1C, runPhase1D, runPhase1E, runPhase1F } from './lib/p2p-phases.mjs'
import { runPhase1G } from './lib/p2p-phase1g.mjs'
import { runPhase1H } from './lib/p2p-phase1h.mjs'
import { runPhase1I } from './lib/p2p-phase1i.mjs'
import { runPhase1J } from './lib/p2p-phase1j.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(__dirname, '..')
const distDir = path.join(webRoot, 'dist')
const outDir = path.join(webRoot, 'test-artifacts')

function startServerWithSignaling() {
  const rooms = new Map()
  const sockets = new Set()
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1')
      if (reqUrl.pathname === '/signal/events') {
        const room = reqUrl.searchParams.get('room') || 'default'
        const peer = reqUrl.searchParams.get('peer') || ''
        if (!peer) { res.writeHead(400); res.end('Missing peer'); return }
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' })
        res.write(': connected\n\n')
        let peers = rooms.get(room)
        if (!peers) { peers = new Map(); rooms.set(room, peers) }
        peers.set(peer, res)
        req.on('close', () => { peers?.delete(peer); if (peers && peers.size === 0) rooms.delete(room) })
        return
      }
      if (reqUrl.pathname === '/signal/send' && req.method === 'POST') {
        const chunks = []
        req.on('data', (c) => chunks.push(c))
        req.on('end', () => {
          try {
            const raw = Buffer.concat(chunks).toString('utf8')
            const msg = JSON.parse(raw)
            const peers = rooms.get(msg.room || 'default')
            if (peers) {
              const frame = `data: ${raw}\n\n`
              for (const [id, clientRes] of peers.entries()) {
                if (id === msg.from) continue
                if (msg.to !== '*' && msg.to !== id) continue
                clientRes.write(frame)
              }
            }
            res.writeHead(204); res.end()
          } catch { res.writeHead(400); res.end('Invalid JSON') }
        })
        return
      }
      const rel = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '')
      const fullPath = path.resolve(distDir, rel)
      if (!fullPath.startsWith(distDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return
      }
      const ext = path.extname(fullPath).toLowerCase()
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
      fs.createReadStream(fullPath).pipe(res)
    })
    server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)) })
    server.listen(0, '127.0.0.1', () => {
      resolve({
        url: `http://127.0.0.1:${server.address().port}/`,
        close: () => new Promise((done) => { for (const s of sockets) s.destroy(); server.close(() => done()) }),
      })
    })
  })
}

async function main() {
  assert(fs.existsSync(path.join(distDir, 'index.html')), `Missing build output at ${distDir}`)
  fs.mkdirSync(outDir, { recursive: true })
  const budgets = loadPerfBudgets()
  const activeBudget = getActiveBudget(budgets, budgets.currentBaselineTier)
  const srv = await startServerWithSignaling()
  let browser
  const errors = { consoleErrors: [], pageErrors: [], failedRequests: [] }

  try {
    browser = await launchBrowser()
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const clientCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
    const hostPage = await hostCtx.newPage()
    const clientPage = await clientCtx.newPage()
    attachErrorListeners(hostPage, 'host', errors)
    attachErrorListeners(clientPage, 'client', errors)

    await hostPage.goto(`${srv.url}?mode=host&room=proof&signal=http`, { waitUntil: 'load' })
    await hostPage.waitForFunction(() => Boolean(window.__GAME_DEBUG__?.ready), undefined, { timeout: 60000 })
    await clientPage.goto(`${srv.url}?mode=client&room=proof&signal=http`, { waitUntil: 'load' })
    await clientPage.waitForFunction(() => Boolean(window.__GAME_DEBUG__?.ready), undefined, { timeout: 60000 })

    await hostPage.waitForFunction(() => { const s = window.__GAME_DEBUG__.getNetStatus(); return s.peerCount === 1 && s.dataChannelState === 'open' }, undefined, { timeout: 30000 })
    await clientPage.waitForFunction(() => { const s = window.__GAME_DEBUG__.getNetStatus(); return s.connected && s.localPlayerId === 1 && s.snapshotsReceived >= 3 }, undefined, { timeout: 30000 })

    await hostPage.evaluate(() => { window.__GAME_DEBUG__.reset(42); window.__GAME_DEBUG__.setTimeOfDay(17.6) })
    await clientPage.waitForTimeout(250)
    const clientIdleInstanceCount = await clientPage.evaluate(() => window.__GAME_DEBUG__.getTelemetry().instanceCount)

    const hostStartPng = await hostPage.screenshot({ path: path.join(outDir, 'p2p-01-host-start.png') })
    const clientStartPng = await clientPage.screenshot({ path: path.join(outDir, 'p2p-02-client-start.png') })

    // PHASE 1: On-foot P2P locomotion convergence (unique jacket tints, jog + jump + land, audio parity).
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(1 | 64))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(1 | 64))
    await hostPage.waitForTimeout(550)
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(1 | 128))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(1 | 128))
    await hostPage.waitForTimeout(200)
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await hostPage.waitForTimeout(850)

    const phase1Host = await hostPage.evaluate(() => ({ players: window.__GAME_DEBUG__.getPlayers().filter((p) => p.active), tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    const phase1Client = await clientPage.evaluate(() => ({ players: window.__GAME_DEBUG__.getPlayers().filter((p) => p.active), tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    const p1h0 = phase1Host.players.find((p) => p.id === 0)
    const p1c0 = phase1Client.players.find((p) => p.id === 0)
    const p1h1 = phase1Host.players.find((p) => p.id === 1)
    const p1c1 = phase1Client.players.find((p) => p.id === 1)
    const onFootErr0 = p1h0 && p1c0 ? Math.hypot(p1h0.x - p1c0.x, p1h0.z - p1c0.z) : Infinity
    const onFootErr1 = p1h1 && p1c1 ? Math.hypot(p1h1.x - p1c1.x, p1h1.z - p1c1.z) : Infinity
    const p1hAudio = phase1Host.audio.character
    const p1cAudio = phase1Client.audio.character
    assert(phase1Client.tel.fx.activeSkids === 0, `Phase 1 expected activeSkids===0 on foot, got ${phase1Client.tel.fx.activeSkids}`)
    assert(onFootErr0 < budgets.p2p.maxPosErrorM && onFootErr1 < budgets.p2p.maxPosErrorM, `Phase 1 on-foot divergence: p0=${onFootErr0} p1=${onFootErr1}`)
    assert(p1hAudio.footstep >= 1 && p1hAudio.footstep === p1cAudio.footstep, `Phase 1 footstep audio parity failed: host=${p1hAudio.footstep} client=${p1cAudio.footstep}`)
    assert(p1hAudio.jump >= 1 && p1hAudio.jump === p1cAudio.jump, `Phase 1 jump audio parity failed: host=${p1hAudio.jump} client=${p1cAudio.jump}`)
    assert(p1hAudio.land >= 1 && p1hAudio.land === p1cAudio.land, `Phase 1 land audio parity failed: host=${p1hAudio.land} client=${p1cAudio.land}`)

    // PHASE 1B: Weapon equip, fire, reload P2P audio parity & transient spark decay.
    const p1bBaseH = phase1Host.audio.interactions?.pistolShot ?? 0
    const p1bBaseC = phase1Client.audio.interactions?.pistolShot ?? 0
    const p1bBaseRelH = phase1Host.audio.interactions?.reload ?? 0
    const p1bBaseRelC = phase1Client.audio.interactions?.reload ?? 0
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(4096))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(4096))
    await hostPage.waitForTimeout(120)
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(32))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(32))
    await hostPage.waitForTimeout(120)
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await hostPage.waitForTimeout(260)
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(512))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(512))
    await hostPage.waitForTimeout(140)
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await hostPage.waitForTimeout(950)
    const p1bHost = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    const p1bClient = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    const p1bShotH = (p1bHost.audio.interactions?.pistolShot ?? 0) - p1bBaseH
    const p1bShotC = (p1bClient.audio.interactions?.pistolShot ?? 0) - p1bBaseC
    const p1bRelH = (p1bHost.audio.interactions?.reload ?? 0) - p1bBaseRelH
    const p1bRelC = (p1bClient.audio.interactions?.reload ?? 0) - p1bBaseRelC
    const clientActiveSparks = Math.round(p1bClient.tel.worldTelemetry?.[22] ?? 0)
    assert(p1bShotH >= 2 && p1bShotH === p1bShotC, `Phase 1B pistolShot parity failed: host=${p1bShotH} client=${p1bShotC}`)
    assert(p1bRelH >= 2 && p1bRelH === p1bRelC, `Phase 1B reload parity failed: host=${p1bRelH} client=${p1bRelC}`)
    assert(clientActiveSparks === 0, `Phase 1B expected client sparks decayed to 0, got ${clientActiveSparks}`)

    // PHASE 1C: Lockup breach, client sparks decay, crate loot & wall light switch P2P sync.
    const p1c = await runPhase1C(hostPage, clientPage, p1bHost, p1bClient)

    // PHASE 1D: Boulevard streetlamp break, hydrant burst geyser, snapshot parity & repair cycle.
    const p1dMetrics = await runPhase1D(hostPage, clientPage, p1c.host, p1c.client)

    // PHASE 1E: Vice Fuel refuel, store register robbery (+$500 + ★), chain detonation & fireball decay.
    const p1eBaseH = await hostPage.evaluate(() => ({ audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    const p1eBaseC = await clientPage.evaluate(() => ({ audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    const p1eMetrics = await runPhase1E(hostPage, clientPage, p1eBaseH, p1eBaseC)

    // PHASE 1F: Vice Art Deco skyline Hotel ATM hack (+$250 + ★), billboard floodlight shatter & repair/decay.
    const p1fBaseH = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    const p1fBaseC = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    const p1fMetrics = await runPhase1F(hostPage, clientPage, p1fBaseH, p1fBaseC)

    // PHASE 1G: Living Boulevard Traffic yield/horn, [E] hijack parity, VCPD pursuit strobe/siren & weapon disable parity.
    const p1gMetrics = await runPhase1G(hostPage, clientPage)

    // PHASE 1H: Organic coastal foliage rustle/break/rockChip audio parity & client leaf decay.
    const p1hMetrics = await runPhase1H(hostPage, clientPage)

    // PHASE 1I: Coastal commercial storefront doors, register rob, jukebox toggle & marquee shatter sync.
    const p1iMetrics = await runPhase1I(hostPage, clientPage)

    // PHASE 1J: Coral Palms apartments lobby doors, intercom buzz, mailbox loot & globe sconce shatter sync.
    const p1jMetrics = await runPhase1J(hostPage, clientPage)

    // PHASE 2: Reset beside cars -> both board Ferraris ([E]) -> drive/drift -> brake -> converge & verify audio parity.
    await hostPage.evaluate(() => { window.__GAME_DEBUG__.reset(42); window.__GAME_DEBUG__.setTimeOfDay(17.6) })
    await clientPage.waitForTimeout(250)
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
    await hostPage.waitForTimeout(160)
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await hostPage.waitForTimeout(200)

    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(1))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(1))
    await hostPage.waitForTimeout(900)

    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(5))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(9))
    await hostPage.waitForTimeout(700)

    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(2))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(2))
    await hostPage.waitForTimeout(350)

    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await hostPage.waitForTimeout(300)

    await hostPage.evaluate(() => window.__GAME_DEBUG__.setPaused(true))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setPaused(true))
    await hostPage.waitForTimeout(150)

    const hostAfter = await hostPage.evaluate(() => { const d = window.__GAME_DEBUG__; return { telemetry: d.getTelemetry(), audio: d.getAudioTelemetry(), players: d.getPlayers().filter((p) => p.active), net: d.getNetStatus(), canvas: d.sampleCanvasStats() } })
    const clientAfter = await clientPage.evaluate(() => { const d = window.__GAME_DEBUG__; return { telemetry: d.getTelemetry(), audio: d.getAudioTelemetry(), players: d.getPlayers().filter((p) => p.active), net: d.getNetStatus(), canvas: d.sampleCanvasStats() } })

    const hostAfterPng = await hostPage.screenshot({ path: path.join(outDir, 'p2p-03-host-after.png') })
    const clientAfterPng = await clientPage.screenshot({ path: path.join(outDir, 'p2p-04-client-after.png') })

    await hostPage.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const active = dbg.getPlayers().filter((p) => p.active)
      const cx = active.reduce((s, p) => s + p.x, 0) / active.length
      const cz = active.reduce((s, p) => s + p.z, 0) / active.length
      const span = Math.max(
        Math.max(...active.map((p) => p.x)) - Math.min(...active.map((p) => p.x)),
        Math.max(...active.map((p) => p.z)) - Math.min(...active.map((p) => p.z)),
      )
      dbg.setCamera([cx - 5, Math.max(12.5, 8 + span * 0.45), cz + Math.max(20, 14 + span * 1.1)], [cx, 0.9, cz - 1.5])
    })
    const hp0 = hostAfter.players.find((p) => p.id === 0)
    const hp1 = hostAfter.players.find((p) => p.id === 1)
    const p0Frame = await assertInFrame(hostPage, [hp0.x, 0.7, hp0.z], 'p2p-05-host-overview p0')
    const p1Frame = await assertInFrame(hostPage, [hp1.x, 0.7, hp1.z], 'p2p-05-host-overview p1')
    const overviewTel = await hostPage.evaluate(() => window.__GAME_DEBUG__.getTelemetry())
    await hostPage.screenshot({ path: path.join(outDir, 'p2p-05-host-overview.png') })

    const cp0 = clientAfter.players.find((p) => p.id === 0)
    const cp1 = clientAfter.players.find((p) => p.id === 1)
    const p0Error = hp0 && cp0 ? Math.hypot(hp0.x - cp0.x, hp0.z - cp0.z) : Infinity
    const p1Error = hp1 && cp1 ? Math.hypot(hp1.x - cp1.x, hp1.z - cp1.z) : Infinity
    const carSeparationM = hp0 && hp1 ? Math.hypot(hp0.x - hp1.x, hp0.z - hp1.z) : 0
    const p0YawError = hp0 && cp0 ? Math.abs(Math.atan2(Math.sin(hp0.yaw - cp0.yaw), Math.cos(hp0.yaw - cp0.yaw))) : Infinity
    const p1YawError = hp1 && cp1 ? Math.abs(Math.atan2(Math.sin(hp1.yaw - cp1.yaw), Math.cos(hp1.yaw - cp1.yaw))) : Infinity
    const clockErrorH = Math.abs(hostAfter.telemetry.world.timeOfDay - clientAfter.telemetry.world.timeOfDay)

    // PHASE 2 EXIT: Unpause, exit cars ([E]), verify mode=0, carEnter/carExit parity & smoke decay.
    const peakClientSmoke = clientAfter.telemetry.fx.activeSmoke
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setPaused(false))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setPaused(false))
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(16))
    await hostPage.waitForTimeout(160)
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await hostPage.waitForTimeout(550)
    const hostAfterExit = await hostPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), players: window.__GAME_DEBUG__.getPlayers().filter((p) => p.active), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    const clientAfterExit = await clientPage.evaluate(() => ({ tel: window.__GAME_DEBUG__.getTelemetry(), players: window.__GAME_DEBUG__.getPlayers().filter((p) => p.active), audio: window.__GAME_DEBUG__.getAudioTelemetry() }))
    const hExitMode = Math.round(hostAfterExit.tel.worldTelemetry[0])
    const cExitMode = Math.round(clientAfterExit.tel.worldTelemetry[0])
    const hp0Ex = hostAfterExit.players.find((p) => p.id === 0)
    const cp0Ex = clientAfterExit.players.find((p) => p.id === 0)
    const hp1Ex = hostAfterExit.players.find((p) => p.id === 1)
    const cp1Ex = clientAfterExit.players.find((p) => p.id === 1)
    const postExitErr0 = hp0Ex && cp0Ex ? Math.hypot(hp0Ex.x - cp0Ex.x, hp0Ex.z - cp0Ex.z) : Infinity
    const postExitErr1 = hp1Ex && cp1Ex ? Math.hypot(hp1Ex.x - cp1Ex.x, hp1Ex.z - cp1Ex.z) : Infinity
    const hDoors = hostAfterExit.audio.character.carDoor - p1hAudio.carDoor
    const cDoors = clientAfterExit.audio.character.carDoor - p1cAudio.carDoor
    const hEnter = hostAfterExit.audio.character.carEnter - p1hAudio.carEnter
    const cEnter = clientAfterExit.audio.character.carEnter - p1cAudio.carEnter
    const hExit = hostAfterExit.audio.character.carExit - p1hAudio.carExit
    const cExit = clientAfterExit.audio.character.carExit - p1cAudio.carExit
    const clientSmokeAfterExit = clientAfterExit.tel.fx.activeSmoke

    assert(errors.consoleErrors.length === 0, `Console errors: ${errors.consoleErrors.join(' | ')}`)
    assert(errors.pageErrors.length === 0, `Page errors: ${errors.pageErrors.join(' | ')}`)
    assert(errors.failedRequests.length === 0, `Failed requests: ${errors.failedRequests.join(' | ')}`)
    assert(hostAfter.net.dataChannelState === 'open' && clientAfter.net.dataChannelState === 'open', 'DataChannel not open')
    assert(hp0 && hp1 && cp0 && cp1, 'Both Host and Client must have active players 0 and 1')
    assert(hp0.z < 12 && hp1.z < 12, `Expected both peers to drive forward z < 12, got p0.z=${hp0.z} p1.z=${hp1.z}`)
    assert(carSeparationM > 2.5, `Expected distinct cars (>2.5m apart), got ${carSeparationM}`)
    assert(p0Error < budgets.p2p.maxPosErrorM && p1Error < budgets.p2p.maxPosErrorM, `Position divergence: p0=${p0Error} p1=${p1Error}`)
    assert(p0YawError < budgets.p2p.maxYawErrorRad && p1YawError < budgets.p2p.maxYawErrorRad, `Yaw divergence: p0=${p0YawError} p1=${p1YawError}`)
    assert(clockErrorH < 0.1, `Clock divergence: ${clockErrorH}`)
    assert(hExitMode === 0 && cExitMode === 0, `Expected ON_FOOT mode=0 after exit, got host=${hExitMode} client=${cExitMode}`)
    assert(postExitErr0 < budgets.p2p.maxPosErrorM && postExitErr1 < budgets.p2p.maxPosErrorM, `Post-exit divergence: p0=${postExitErr0} p1=${postExitErr1}`)
    assert(hDoors >= 2 && hDoors === cDoors, `Car door enter+exit parity failed: host=${hDoors} client=${cDoors}`)
    assert(hEnter >= 2 && hEnter === cEnter && hExit >= 2 && hExit === cExit, `Car enter/exit split parity failed: host=${hEnter}/${hExit} client=${cEnter}/${cExit}`)
    assert(peakClientSmoke > 0 && clientSmokeAfterExit === 0, `Expected full client smoke decay (${peakClientSmoke} -> ${clientSmokeAfterExit})`)
    assert(hostAfter.audio.firedCounts.reset === clientAfter.audio.firedCounts.reset && hostAfter.audio.firedCounts.reset >= 1, `Audio reset parity failed: host=${hostAfter.audio.firedCounts.reset} client=${clientAfter.audio.firedCounts.reset}`)
    assert(hostAfter.telemetry.sfx.tireSlipFrames === clientAfter.telemetry.sfx.tireSlipFrames, `Sim tireSlipFrames mismatch: host=${hostAfter.telemetry.sfx.tireSlipFrames} client=${clientAfter.telemetry.sfx.tireSlipFrames}`)
    assertDeltaGreater(clientAfter.telemetry.instanceCount, clientIdleInstanceCount, 4, 'Client drift smoke/skid instance delta')
    assert(hostAfter.telemetry.drawCalls <= activeBudget.maxDrawCalls && clientAfter.telemetry.drawCalls <= activeBudget.maxDrawCalls, `drawCalls exceeded '${activeBudget.tier}': host=${hostAfter.telemetry.drawCalls} client=${clientAfter.telemetry.drawCalls}`)
    assert(hostAfter.telemetry.triangles <= activeBudget.maxTriangles && clientAfter.telemetry.triangles <= activeBudget.maxTriangles, `triangles exceeded '${activeBudget.tier}': host=${hostAfter.telemetry.triangles} client=${clientAfter.telemetry.triangles}`)
    assert(overviewTel.drawCalls <= activeBudget.maxDrawCalls, `p2p-05 overview drawCalls exceeded '${activeBudget.tier}': ${overviewTel.drawCalls} > ${activeBudget.maxDrawCalls}`)
    assert(overviewTel.triangles <= activeBudget.maxTriangles, `p2p-05 overview triangles exceeded '${activeBudget.tier}': ${overviewTel.triangles} > ${activeBudget.maxTriangles}`)
    assert(overviewTel.textureVramMB <= activeBudget.maxTextureVramMB, `p2p-05 overview VRAM exceeded '${activeBudget.tier}': ${overviewTel.textureVramMB} > ${activeBudget.maxTextureVramMB}`)
    assert(!hostStartPng.equals(hostAfterPng) && !clientStartPng.equals(clientAfterPng), 'Start/after screenshots byte-identical')

    const report = {
      ok: true,
      budgetTier: activeBudget.tier,
      clientIdleInstanceCount,
      framing: { p0: p0Frame, p1: p1Frame },
      overviewBudget: { drawCalls: overviewTel.drawCalls, triangles: overviewTel.triangles, textureVramMB: overviewTel.textureVramMB },
      convergence: {
        phase1OnFootPosError0M: Number(onFootErr0.toFixed(4)),
        phase1OnFootPosError1M: Number(onFootErr1.toFixed(4)),
        phase1ActiveSkids: phase1Client.tel.fx.activeSkids,
        phase1bInteractions: { pistolShot: { host: p1bShotH, client: p1bShotC }, reload: { host: p1bRelH, client: p1bRelC }, clientActiveSparks },
        phase1cLockup: p1c.metrics,
        phase1dBoulevard: p1dMetrics,
        phase1eFuel: p1eMetrics,
        phase1fSkyline: p1fMetrics,
        phase1gTraffic: p1gMetrics,
        phase1hFoliage: p1hMetrics,
        phase1iCoastalShop: p1iMetrics,
        phase1jCoralPalms: p1jMetrics,
        phase1CharAudio: { host: p1hAudio, client: p1cAudio },
        postExitPosError0M: Number(postExitErr0.toFixed(4)),
        postExitPosError1M: Number(postExitErr1.toFixed(4)),
        carSeparationM: Number(carSeparationM.toFixed(4)),
        player0PosErrorM: Number(p0Error.toFixed(4)),
        player1PosErrorM: Number(p1Error.toFixed(4)),
        player0YawErrorRad: Number(p0YawError.toFixed(4)),
        player1YawErrorRad: Number(p1YawError.toFixed(4)),
        clockErrorH: Number(clockErrorH.toFixed(4)),
        exitMode: { host: hExitMode, client: cExitMode },
        carDoorParity: { host: hDoors, client: cDoors },
        carEnterExitParity: { host: { enter: hEnter, exit: hExit }, client: { enter: cEnter, exit: cExit } },
        clientInstanceDelta: clientAfter.telemetry.instanceCount - clientIdleInstanceCount,
        clientActiveSkids: clientAfter.telemetry.fx.activeSkids,
        clientActiveSmoke: clientAfter.telemetry.fx.activeSmoke,
        clientSmokeAfterExit,
      },
      host: hostAfter,
      client: clientAfter,
      errors,
      artifacts: [
        'web/test-artifacts/p2p-01-host-start.png',
        'web/test-artifacts/p2p-02-client-start.png',
        'web/test-artifacts/p2p-03-host-after.png',
        'web/test-artifacts/p2p-04-client-after.png',
        'web/test-artifacts/p2p-05-host-overview.png',
      ],
    }
    fs.writeFileSync(path.join(outDir, 'p2p-telemetry.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report, null, 2))
  } finally {
    if (browser) await browser.close()
    await srv.close()
  }
}

main().catch((err) => { console.error(err); process.exit(1) })
