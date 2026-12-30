import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MIME,
  assert,
  assertDeltaGreater,
  attachErrorListeners,
  getActiveBudget,
  launchBrowser,
  loadPerfBudgets,
} from './lib/harness.mjs'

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
      resolve({ url: `http://127.0.0.1:${server.address().port}/`, close: () => new Promise((done) => { for (const s of sockets) s.destroy(); server.close(() => done()) }) })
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

    await hostPage.goto(`${srv.url}?mode=host&room=proof&signal=http`, { waitUntil: 'networkidle' })
    await hostPage.waitForFunction(() => Boolean(window.__GAME_DEBUG__?.ready), { timeout: 15000 })
    await clientPage.goto(`${srv.url}?mode=client&room=proof&signal=http`, { waitUntil: 'networkidle' })
    await clientPage.waitForFunction(() => Boolean(window.__GAME_DEBUG__?.ready), { timeout: 15000 })

    await hostPage.waitForFunction(() => { const s = window.__GAME_DEBUG__.getNetStatus(); return s.peerCount === 1 && s.dataChannelState === 'open' }, { timeout: 15000 })
    await clientPage.waitForFunction(() => { const s = window.__GAME_DEBUG__.getNetStatus(); return s.connected && s.localPlayerId === 1 && s.snapshotsReceived >= 3 }, { timeout: 15000 })

    await hostPage.evaluate(() => { window.__GAME_DEBUG__.reset(42); window.__GAME_DEBUG__.setTimeOfDay(21.5) })
    await clientPage.waitForTimeout(250)
    const clientIdleInstanceCount = await clientPage.evaluate(() => window.__GAME_DEBUG__.getTelemetry().instanceCount)

    const hostStartPng = await hostPage.screenshot({ path: path.join(outDir, 'p2p-01-host-start.png') })
    const clientStartPng = await clientPage.screenshot({ path: path.join(outDir, 'p2p-02-client-start.png') })

    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(1))
    for (let step = 0; step < 64; step++) {
      const state = await hostPage.evaluate(() => {
        const dbg = window.__GAME_DEBUG__
        const t = dbg.getTelemetry()
        let tx = -7.85
        let tz = t.vehicle.z < -2.0 ? -20.0 : 0.0
        if (t.world.benchesBroken < 1) { tx = -8.15; tz = 15.0 }
        else if (t.world.hydrantsBroken < 1) { tx = -7.95; tz = 10.5 }
        else if (t.world.lampsBroken >= 1) { dbg.setInput(1); return { broken: t.world.lampsBroken, hyd: t.world.hydrantsBroken, ben: t.world.benchesBroken, crash: t.sfx.crashSeq } }
        else if (t.vehicle.z > 6.5 && t.vehicle.x < -5.2) { tx = -3.8; tz = 4.0 } // peel off the curb to hit the lamp cleanly at speed
        const dx = tx - t.vehicle.x, dz = tz - t.vehicle.z
        const desiredYaw = Math.atan2(-dx, -dz)
        let diff = desiredYaw - t.vehicle.yaw
        while (diff > Math.PI) diff -= Math.PI * 2
        while (diff < -Math.PI) diff += Math.PI * 2
        let bits = 1
        if (diff > 0.08) bits |= 4
        else if (diff < -0.08) bits |= 8
        // Aim/shoot only bench & hydrant; ram the lamp without firing so crashSeq >= 1 is always exercised over WebRTC!
        if (Math.abs(diff) < 0.22 && (t.world.benchesBroken < 1 || t.world.hydrantsBroken < 1)) bits |= 16
        dbg.setInput(bits)
        return { broken: t.world.lampsBroken, hyd: t.world.hydrantsBroken, ben: t.world.benchesBroken, crash: t.sfx.crashSeq }
      })
      if (step === 3) await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(9))
      if (step === 6) await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(1))
      await hostPage.waitForTimeout(160)
      if (state.broken >= 1 && state.hyd >= 1 && state.ben >= 1 && state.crash >= 1 && step >= 8) break
    }

    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await hostPage.waitForTimeout(550)

    // Pause both peers before reading settled snapshots so Host & Client assertions share the same quiescent state.
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setPaused(true))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setPaused(true))
    await clientPage.waitForTimeout(150)

    const hostAfter = await hostPage.evaluate(() => { const d = window.__GAME_DEBUG__; return { telemetry: d.getTelemetry(), audio: d.getAudioTelemetry(), players: d.getPlayers().filter((p) => p.active), net: d.getNetStatus(), canvas: d.sampleCanvasStats() } })
    const clientAfter = await clientPage.evaluate(() => { const d = window.__GAME_DEBUG__; return { telemetry: d.getTelemetry(), audio: d.getAudioTelemetry(), players: d.getPlayers().filter((p) => p.active), net: d.getNetStatus(), canvas: d.sampleCanvasStats() } })

    const hostAfterPng = await hostPage.screenshot({ path: path.join(outDir, 'p2p-03-host-after.png') })
    const clientAfterPng = await clientPage.screenshot({ path: path.join(outDir, 'p2p-04-client-after.png') })

    await hostPage.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const active = dbg.getPlayers().filter((p) => p.active)
      const cx = active.reduce((s, p) => s + p.x, 0) / active.length
      const cz = active.reduce((s, p) => s + p.z, 0) / active.length
      dbg.setCamera([cx - 6, 12, cz + 17], [cx + 0.5, 0.8, cz - 1])
    })
    await hostPage.screenshot({ path: path.join(outDir, 'p2p-05-host-overview.png') })

    const hostPlayersFinal = await hostPage.evaluate(() => window.__GAME_DEBUG__.getPlayers().filter((p) => p.active))
    const clientPlayersFinal = await clientPage.evaluate(() => window.__GAME_DEBUG__.getPlayers().filter((p) => p.active))
    const hp0 = hostPlayersFinal.find((p) => p.id === 0), hp1 = hostPlayersFinal.find((p) => p.id === 1)
    const cp0 = clientPlayersFinal.find((p) => p.id === 0), cp1 = clientPlayersFinal.find((p) => p.id === 1)
    const p0Error = hp0 && cp0 ? Math.hypot(hp0.x - cp0.x, hp0.z - cp0.z) : Infinity
    const p1Error = hp1 && cp1 ? Math.hypot(hp1.x - cp1.x, hp1.z - cp1.z) : Infinity
    const p1YawError = hp1 && cp1 ? Math.abs(hp1.yaw - cp1.yaw) : Infinity

    const hostFinalTel = await hostPage.evaluate(() => window.__GAME_DEBUG__.getTelemetry())
    const clientFinalTel = await clientPage.evaluate(() => window.__GAME_DEBUG__.getTelemetry())
    const clientFinalAudio = await clientPage.evaluate(() => window.__GAME_DEBUG__.getAudioTelemetry())
    const clientFinalNet = await clientPage.evaluate(() => window.__GAME_DEBUG__.getNetStatus())
    const clockErrorH = Math.abs(hostFinalTel.world.timeOfDay - clientFinalTel.world.timeOfDay)

    assert(errors.consoleErrors.length === 0, `Console errors: ${errors.consoleErrors.join(' | ')}`)
    assert(errors.pageErrors.length === 0, `Page errors: ${errors.pageErrors.join(' | ')}`)
    assert(errors.failedRequests.length === 0, `Failed requests: ${errors.failedRequests.join(' | ')}`)
    assert(hostAfter.net.dataChannelState === 'open' && clientAfter.net.dataChannelState === 'open', 'DataChannel not open')
    assert(hp0 && hp1 && cp0 && cp1, 'Both Host and Client must have active players 0 and 1')
    assert(p0Error < budgets.p2p.maxPosErrorM && p1Error < budgets.p2p.maxPosErrorM, `Position divergence: p0=${p0Error} p1=${p1Error}`)
    assert(p1YawError < budgets.p2p.maxYawErrorRad, `Yaw divergence: ${p1YawError}`)
    assert(clockErrorH < 0.1, `Clock divergence: ${clockErrorH}`)
    assert(hostFinalTel.world.lampsBroken >= 1 && hostFinalTel.world.lampsBroken === clientFinalTel.world.lampsBroken, `Lamp break sync mismatch: host=${hostFinalTel.world.lampsBroken} client=${clientFinalTel.world.lampsBroken} hostCrash=${hostFinalTel.sfx.crashSeq} hp0=(${hp0?.x?.toFixed(2)},${hp0?.z?.toFixed(2)})`)
    assert(hostFinalTel.world.hydrantsBroken >= 1 && hostFinalTel.world.hydrantsBroken === clientFinalTel.world.hydrantsBroken, 'Hydrant sync mismatch')
    assert(hostFinalTel.world.benchesBroken >= 1 && hostFinalTel.world.benchesBroken === clientFinalTel.world.benchesBroken, `Bench sync mismatch: host=${hostFinalTel.world.benchesBroken} client=${clientFinalTel.world.benchesBroken}`)
    assert(clientFinalNet.worldEventsReceived >= 3, `Too few control events: ${clientFinalNet.worldEventsReceived}`)
    assert(clientFinalAudio.firedCounts.shot === hostFinalTel.sfx.shotSeq, `Client shot audio mismatch: ${clientFinalAudio.firedCounts.shot} vs ${hostFinalTel.sfx.shotSeq}`)
    assert(clientFinalAudio.firedCounts.water === hostFinalTel.sfx.waterSeq, `Client water audio mismatch: ${clientFinalAudio.firedCounts.water} vs ${hostFinalTel.sfx.waterSeq}`)
    assert(clientFinalAudio.firedCounts.crash === hostFinalTel.sfx.crashSeq, `Client crash audio mismatch: ${clientFinalAudio.firedCounts.crash} vs ${hostFinalTel.sfx.crashSeq}`)
    assert(clientFinalAudio.firedCounts.spark === hostFinalTel.sfx.sparkSeq, `Client spark audio mismatch: ${clientFinalAudio.firedCounts.spark} vs ${hostFinalTel.sfx.sparkSeq}`)
    assert(clientFinalAudio.firedCounts.lampDamage === hostFinalTel.sfx.lampDamageSeq, `Client lampDamage audio mismatch: ${clientFinalAudio.firedCounts.lampDamage} vs ${hostFinalTel.sfx.lampDamageSeq}`)
    assert(clientFinalAudio.firedCounts.lampBreak === hostFinalTel.sfx.lampBreakSeq, `Client lampBreak audio mismatch: ${clientFinalAudio.firedCounts.lampBreak} vs ${hostFinalTel.sfx.lampBreakSeq}`)
    assert(clientFinalAudio.firedCounts.benchBreak === hostFinalTel.sfx.benchBreakSeq, `Client benchBreak audio mismatch: ${clientFinalAudio.firedCounts.benchBreak} vs ${hostFinalTel.sfx.benchBreakSeq}`)
    assert(clientFinalAudio.firedCounts.curbScrape === hostFinalTel.sfx.curbScrapeSeq, `Client curbScrape audio mismatch: ${clientFinalAudio.firedCounts.curbScrape} vs ${hostFinalTel.sfx.curbScrapeSeq}`)
    assertDeltaGreater(clientAfter.telemetry.instanceCount, clientIdleInstanceCount, 10, 'Client VFX/skid instance delta')
    assert(hostAfter.telemetry.drawCalls <= activeBudget.maxDrawCalls && clientAfter.telemetry.drawCalls <= activeBudget.maxDrawCalls, `drawCalls exceeded '${activeBudget.tier}'`)
    assert(hostAfter.telemetry.triangles <= activeBudget.maxTriangles && clientAfter.telemetry.triangles <= activeBudget.maxTriangles, `triangles exceeded '${activeBudget.tier}': host=${hostAfter.telemetry.triangles} client=${clientAfter.telemetry.triangles}`)
    assert(!hostStartPng.equals(hostAfterPng) && !clientStartPng.equals(clientAfterPng), 'Start/after screenshots byte-identical')

    const report = {
      ok: true,
      budgetTier: activeBudget.tier,
      clientIdleInstanceCount,
      convergence: {
        player0PosErrorM: Number(p0Error.toFixed(4)),
        player1PosErrorM: Number(p1Error.toFixed(4)),
        player1YawErrorRad: Number(p1YawError.toFixed(4)),
        clockErrorH: Number(clockErrorH.toFixed(4)),
        hostLampsLit: hostFinalTel.world.lampsLit,
        clientLampsLit: clientFinalTel.world.lampsLit,
        hostLampsBroken: hostFinalTel.world.lampsBroken,
        clientLampsBroken: clientFinalTel.world.lampsBroken,
        hostHydrantsBroken: hostFinalTel.world.hydrantsBroken,
        clientHydrantsBroken: clientFinalTel.world.hydrantsBroken,
        hostBenchesBroken: hostFinalTel.world.benchesBroken,
        clientBenchesBroken: clientFinalTel.world.benchesBroken,
        worldEventsReceived: clientFinalNet.worldEventsReceived,
        clientAudioShot: clientFinalAudio.firedCounts.shot,
        clientAudioWater: clientFinalAudio.firedCounts.water,
        clientAudioCrash: clientFinalAudio.firedCounts.crash,
        clientAudioSpark: clientFinalAudio.firedCounts.spark,
        clientAudioLampDamage: clientFinalAudio.firedCounts.lampDamage,
        clientAudioLampBreak: clientFinalAudio.firedCounts.lampBreak,
        clientAudioBenchBreak: clientFinalAudio.firedCounts.benchBreak,
        clientAudioCurbScrape: clientFinalAudio.firedCounts.curbScrape,
        clientInstanceDelta: clientAfter.telemetry.instanceCount - clientIdleInstanceCount,
      },
      host: { ...hostAfter, finalPlayers: hostPlayersFinal },
      client: { ...clientAfter, finalPlayers: clientPlayersFinal },
      errors,
      artifacts: ['web/test-artifacts/p2p-01-host-start.png', 'web/test-artifacts/p2p-02-client-start.png', 'web/test-artifacts/p2p-03-host-after.png', 'web/test-artifacts/p2p-04-client-after.png', 'web/test-artifacts/p2p-05-host-overview.png'],
    }
    fs.writeFileSync(path.join(outDir, 'p2p-telemetry.json'), JSON.stringify(report, null, 2))
    console.log(JSON.stringify(report, null, 2))
  } finally {
    if (browser) await browser.close()
    await srv.close()
  }
}

main().catch((err) => { console.error(err); process.exit(1) })
