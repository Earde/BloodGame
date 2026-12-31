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
    await hostPage.waitForFunction(() => Boolean(window.__GAME_DEBUG__?.ready), undefined, { timeout: 30000 })
    await clientPage.goto(`${srv.url}?mode=client&room=proof&signal=http`, { waitUntil: 'load' })
    await clientPage.waitForFunction(() => Boolean(window.__GAME_DEBUG__?.ready), undefined, { timeout: 30000 })

    await hostPage.waitForFunction(() => { const s = window.__GAME_DEBUG__.getNetStatus(); return s.peerCount === 1 && s.dataChannelState === 'open' }, undefined, { timeout: 30000 })
    await clientPage.waitForFunction(() => { const s = window.__GAME_DEBUG__.getNetStatus(); return s.connected && s.localPlayerId === 1 && s.snapshotsReceived >= 3 }, undefined, { timeout: 30000 })

    await hostPage.evaluate(() => { window.__GAME_DEBUG__.reset(42); window.__GAME_DEBUG__.setTimeOfDay(17.6) })
    await clientPage.waitForTimeout(250)
    const clientIdleInstanceCount = await clientPage.evaluate(() => window.__GAME_DEBUG__.getTelemetry().instanceCount)

    const hostStartPng = await hostPage.screenshot({ path: path.join(outDir, 'p2p-01-host-start.png') })
    const clientStartPng = await clientPage.screenshot({ path: path.join(outDir, 'p2p-02-client-start.png') })

    // Drive forward, then drift steer left/right to generate billowing dual smoke + skid marks over WebRTC!
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(1)) // W
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(1)) // W
    await hostPage.waitForTimeout(900)

    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(5)) // W+A drift left
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(9)) // W+D drift right
    await hostPage.waitForTimeout(700)

    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(2)) // Brake
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(2)) // Brake
    await hostPage.waitForTimeout(350)

    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await hostPage.waitForTimeout(300)

    // Pause both peers before reading settled snapshots.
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
      const spanX = Math.max(...active.map((p) => p.x)) - Math.min(...active.map((p) => p.x))
      const spanZ = Math.max(...active.map((p) => p.z)) - Math.min(...active.map((p) => p.z))
      const span = Math.max(spanX, spanZ)
      const dist = Math.max(20, 14 + span * 1.1)
      const height = Math.max(12.5, 8 + span * 0.45)
      dbg.setCamera([cx - 5, height, cz + dist], [cx, 0.9, cz - 1.5])
    })
    const hp0 = hostAfter.players.find((p) => p.id === 0)
    const hp1 = hostAfter.players.find((p) => p.id === 1)
    const p0Frame = await assertInFrame(hostPage, [hp0.x, 0.7, hp0.z], 'p2p-05-host-overview p0')
    const p1Frame = await assertInFrame(hostPage, [hp1.x, 0.7, hp1.z], 'p2p-05-host-overview p1')
    await hostPage.screenshot({ path: path.join(outDir, 'p2p-05-host-overview.png') })

    const hostPlayersFinal = hostAfter.players
    const clientPlayersFinal = clientAfter.players
    const cp0 = clientPlayersFinal.find((p) => p.id === 0)
    const cp1 = clientPlayersFinal.find((p) => p.id === 1)

    const p0Error = hp0 && cp0 ? Math.hypot(hp0.x - cp0.x, hp0.z - cp0.z) : Infinity
    const p1Error = hp1 && cp1 ? Math.hypot(hp1.x - cp1.x, hp1.z - cp1.z) : Infinity
    const p1YawError = hp1 && cp1 ? Math.abs(hp1.yaw - cp1.yaw) : Infinity
    const clockErrorH = Math.abs(hostAfter.telemetry.world.timeOfDay - clientAfter.telemetry.world.timeOfDay)

    assert(errors.consoleErrors.length === 0, `Console errors: ${errors.consoleErrors.join(' | ')}`)
    assert(errors.pageErrors.length === 0, `Page errors: ${errors.pageErrors.join(' | ')}`)
    assert(errors.failedRequests.length === 0, `Failed requests: ${errors.failedRequests.join(' | ')}`)
    assert(hostAfter.net.dataChannelState === 'open' && clientAfter.net.dataChannelState === 'open', 'DataChannel not open')
    assert(hp0 && hp1 && cp0 && cp1, 'Both Host and Client must have active players 0 and 1')
    assert(p0Error < budgets.p2p.maxPosErrorM && p1Error < budgets.p2p.maxPosErrorM, `Position divergence: p0=${p0Error} p1=${p1Error}`)
    assert(p1YawError < budgets.p2p.maxYawErrorRad, `Yaw divergence: ${p1YawError}`)
    assert(clockErrorH < 0.1, `Clock divergence: ${clockErrorH}`)
    const audioResetMatch = hostAfter.audio.firedCounts.reset === clientAfter.audio.firedCounts.reset
    const simSlipMatch = hostAfter.telemetry.sfx.tireSlipFrames === clientAfter.telemetry.sfx.tireSlipFrames
    assert(audioResetMatch && hostAfter.audio.firedCounts.reset >= 1, `Audio reset parity failed: host=${hostAfter.audio.firedCounts.reset} client=${clientAfter.audio.firedCounts.reset}`)
    assert(simSlipMatch, `Sim tireSlipFrames mismatch: host=${hostAfter.telemetry.sfx.tireSlipFrames} client=${clientAfter.telemetry.sfx.tireSlipFrames}`)
    assertDeltaGreater(clientAfter.telemetry.instanceCount, clientIdleInstanceCount, 4, 'Client drift smoke/skid instance delta')
    assert(hostAfter.telemetry.drawCalls <= activeBudget.maxDrawCalls && clientAfter.telemetry.drawCalls <= activeBudget.maxDrawCalls, `drawCalls exceeded '${activeBudget.tier}': host=${hostAfter.telemetry.drawCalls} client=${clientAfter.telemetry.drawCalls}`)
    assert(hostAfter.telemetry.triangles <= activeBudget.maxTriangles && clientAfter.telemetry.triangles <= activeBudget.maxTriangles, `triangles exceeded '${activeBudget.tier}': host=${hostAfter.telemetry.triangles} client=${clientAfter.telemetry.triangles}`)
    assert(!hostStartPng.equals(hostAfterPng) && !clientStartPng.equals(clientAfterPng), 'Start/after screenshots byte-identical')

    const report = {
      ok: true,
      budgetTier: activeBudget.tier,
      clientIdleInstanceCount,
      framing: { p0: p0Frame, p1: p1Frame },
      convergence: {
        player0PosErrorM: Number(p0Error.toFixed(4)),
        player1PosErrorM: Number(p1Error.toFixed(4)),
        player1YawErrorRad: Number(p1YawError.toFixed(4)),
        clockErrorH: Number(clockErrorH.toFixed(4)),
        clientInstanceDelta: clientAfter.telemetry.instanceCount - clientIdleInstanceCount,
        clientActiveSkids: clientAfter.telemetry.fx.activeSkids,
        clientActiveSmoke: clientAfter.telemetry.fx.activeSmoke,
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
