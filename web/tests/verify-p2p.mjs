import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MIME,
  assert,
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
        if (!peer) {
          res.writeHead(400)
          res.end('Missing peer')
          return
        }
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
        })
        res.write(': connected\n\n')
        let peers = rooms.get(room)
        if (!peers) {
          peers = new Map()
          rooms.set(room, peers)
        }
        peers.set(peer, res)
        req.on('close', () => {
          peers?.delete(peer)
          if (peers && peers.size === 0) rooms.delete(room)
        })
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
            res.writeHead(204)
            res.end()
          } catch {
            res.writeHead(400)
            res.end('Invalid JSON')
          }
        })
        return
      }

      const rel = reqUrl.pathname === '/' ? 'index.html' : reqUrl.pathname.replace(/^\/+/, '')
      const fullPath = path.resolve(distDir, rel)
      if (!fullPath.startsWith(distDir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        res.writeHead(404)
        res.end('Not found')
        return
      }
      const ext = path.extname(fullPath).toLowerCase()
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
      fs.createReadStream(fullPath).pipe(res)
    })

    server.on('connection', (sock) => {
      sockets.add(sock)
      sock.on('close', () => sockets.delete(sock))
    })

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      resolve({
        url: `http://127.0.0.1:${addr.port}/`,
        close: () =>
          new Promise((done) => {
            for (const s of sockets) s.destroy()
            server.close(() => done())
          }),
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
    // Two isolated BrowserContexts force genuine WebRTC ICE + DTLS + SCTP DataChannel traffic (no shared BroadcastChannel).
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

    // Wait for real WebRTC DataChannel handshake and initial snapshots.
    await hostPage.waitForFunction(
      () => {
        const s = window.__GAME_DEBUG__.getNetStatus()
        return s.peerCount === 1 && s.dataChannelState === 'open'
      },
      { timeout: 15000 },
    )
    await clientPage.waitForFunction(
      () => {
        const s = window.__GAME_DEBUG__.getNetStatus()
        return s.connected && s.localPlayerId === 1 && s.snapshotsReceived >= 3
      },
      { timeout: 15000 },
    )

    // Reset Host cleanly at tick 0 while both peers are connected so both start side-by-side.
    await hostPage.evaluate(() => window.__GAME_DEBUG__.reset(42))
    await clientPage.waitForTimeout(200)

    const hostStartPng = await hostPage.screenshot({ path: path.join(outDir, 'p2p-01-host-start.png') })
    const clientStartPng = await clientPage.screenshot({ path: path.join(outDir, 'p2p-02-client-start.png') })

    // Drive BOTH cars simultaneously: Host (red) straight ahead, Client (blue) forward then gentle right.
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(1)) // W
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(1)) // W
    await hostPage.waitForTimeout(700)
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(9)) // W + D (steer right)
    await hostPage.waitForTimeout(350)
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(1)) // straighten out on right lane
    await hostPage.waitForTimeout(200)

    // Stop inputs and let final authoritative snapshots settle over WebRTC.
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setInput(0))
    await hostPage.waitForTimeout(350)

    // Capture Host & Client state + screenshots before pausing.
    const hostAfter = await hostPage.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      return {
        telemetry: dbg.getTelemetry(),
        players: dbg.getPlayers().filter((p) => p.active),
        net: dbg.getNetStatus(),
        canvas: dbg.sampleCanvasStats(),
      }
    })
    const clientAfter = await clientPage.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      return {
        telemetry: dbg.getTelemetry(),
        players: dbg.getPlayers().filter((p) => p.active),
        net: dbg.getNetStatus(),
        canvas: dbg.sampleCanvasStats(),
      }
    })

    // Pause both so snapshots freeze cleanly for side-by-side screenshot convergence inspection.
    await hostPage.evaluate(() => window.__GAME_DEBUG__.setPaused(true))
    await clientPage.evaluate(() => window.__GAME_DEBUG__.setPaused(true))
    await clientPage.waitForTimeout(100)

    const hostAfterPng = await hostPage.screenshot({ path: path.join(outDir, 'p2p-03-host-after.png') })
    const clientAfterPng = await clientPage.screenshot({ path: path.join(outDir, 'p2p-04-client-after.png') })

    // Capture elevated overview from Host with clear unobstructed view of BOTH red and blue cars.
    await hostPage.evaluate(() => {
      const dbg = window.__GAME_DEBUG__
      const active = dbg.getPlayers().filter((p) => p.active)
      const cx = active.reduce((s, p) => s + p.x, 0) / active.length
      const cz = active.reduce((s, p) => s + p.z, 0) / active.length
      dbg.setCamera([cx - 6, 12, cz + 17], [cx + 0.5, 0.8, cz - 1])
    })
    await hostPage.screenshot({ path: path.join(outDir, 'p2p-05-host-overview.png') })

    // Re-read synchronized positions after pause (latest snapshot may have arrived just before pause).
    const hostPlayersFinal = await hostPage.evaluate(() => window.__GAME_DEBUG__.getPlayers().filter((p) => p.active))
    const clientPlayersFinal = await clientPage.evaluate(() => window.__GAME_DEBUG__.getPlayers().filter((p) => p.active))

    const hp0 = hostPlayersFinal.find((p) => p.id === 0)
    const hp1 = hostPlayersFinal.find((p) => p.id === 1)
    const cp0 = clientPlayersFinal.find((p) => p.id === 0)
    const cp1 = clientPlayersFinal.find((p) => p.id === 1)

    const p0Error = hp0 && cp0 ? Math.hypot(hp0.x - cp0.x, hp0.z - cp0.z) : Infinity
    const p1Error = hp1 && cp1 ? Math.hypot(hp1.x - cp1.x, hp1.z - cp1.z) : Infinity
    const p1YawError = hp1 && cp1 ? Math.abs(hp1.yaw - cp1.yaw) : Infinity

    // Hard assertions.
    assert(errors.consoleErrors.length === 0, `Console errors: ${errors.consoleErrors.join(' | ')}`)
    assert(errors.pageErrors.length === 0, `Page errors: ${errors.pageErrors.join(' | ')}`)
    assert(errors.failedRequests.length === 0, `Failed requests: ${errors.failedRequests.join(' | ')}`)

    assert(hostAfter.net.dataChannelState === 'open', `Host DataChannel not open: ${hostAfter.net.dataChannelState}`)
    assert(clientAfter.net.dataChannelState === 'open', `Client DataChannel not open: ${clientAfter.net.dataChannelState}`)
    assert(hostAfter.net.snapshotsSent >= 15, `Too few snapshots sent: ${hostAfter.net.snapshotsSent}`)
    assert(clientAfter.net.snapshotsReceived >= 15, `Too few snapshots received: ${clientAfter.net.snapshotsReceived}`)
    assert(clientAfter.net.inputsSent >= 10, `Too few client inputs sent: ${clientAfter.net.inputsSent}`)
    assert(hostAfter.net.inputsReceived >= 10, `Too few host inputs received: ${hostAfter.net.inputsReceived}`)

    assert(hp0 && hp1 && cp0 && cp1, 'Both Host and Client must have active players 0 and 1')
    assert(hp0.z < 20.0, `Host car (player 0) did not drive forward along -Z (z=${hp0.z})`)
    assert(hp1.z < 20.0, `Client car (player 1) did not drive forward along -Z (z=${hp1.z})`)
    assert(hp1.x > 3.6, `Client car (player 1) did not steer right along +X (x=${hp1.x})`)

    assert(p0Error < budgets.p2p.maxPosErrorM, `Host/Client divergence too high for player 0: ${p0Error.toFixed(3)}m`)
    assert(p1Error < budgets.p2p.maxPosErrorM, `Host/Client divergence too high for player 1: ${p1Error.toFixed(3)}m`)
    assert(p1YawError < budgets.p2p.maxYawErrorRad, `Host/Client yaw divergence too high for player 1: ${p1YawError.toFixed(4)} rad`)

    assert(
      hostAfter.telemetry.drawCalls <= activeBudget.maxDrawCalls,
      `Host drawCalls exceeded '${activeBudget.tier}' budget: ${hostAfter.telemetry.drawCalls} > ${activeBudget.maxDrawCalls}`,
    )
    assert(
      clientAfter.telemetry.drawCalls <= activeBudget.maxDrawCalls,
      `Client drawCalls exceeded '${activeBudget.tier}' budget: ${clientAfter.telemetry.drawCalls} > ${activeBudget.maxDrawCalls}`,
    )
    assert(
      hostAfter.telemetry.triangles <= activeBudget.maxTriangles,
      `Host triangles exceeded '${activeBudget.tier}' budget: ${hostAfter.telemetry.triangles} > ${activeBudget.maxTriangles}`,
    )
    assert(
      clientAfter.telemetry.triangles <= activeBudget.maxTriangles,
      `Client triangles exceeded '${activeBudget.tier}' budget: ${clientAfter.telemetry.triangles} > ${activeBudget.maxTriangles}`,
    )

    assert(hostAfter.canvas.nonZeroRatio > 0.95 && hostAfter.canvas.uniqueSampleColors >= 6, 'Host canvas looks blank/flat')
    assert(clientAfter.canvas.nonZeroRatio > 0.95 && clientAfter.canvas.uniqueSampleColors >= 6, 'Client canvas looks blank/flat')
    assert(!hostStartPng.equals(hostAfterPng), 'Host start/after screenshots are byte-identical')
    assert(!clientStartPng.equals(clientAfterPng), 'Client start/after screenshots are byte-identical')

    const report = {
      ok: true,
      budgetTier: activeBudget.tier,
      convergence: {
        player0PosErrorM: Number(p0Error.toFixed(4)),
        player1PosErrorM: Number(p1Error.toFixed(4)),
        player1YawErrorRad: Number(p1YawError.toFixed(4)),
      },
      host: { ...hostAfter, finalPlayers: hostPlayersFinal },
      client: { ...clientAfter, finalPlayers: clientPlayersFinal },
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

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
