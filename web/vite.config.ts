import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import type { ServerResponse } from 'node:http'

function localSignalingPlugin(): Plugin {
  const rooms = new Map<string, Map<string, ServerResponse>>()

  return {
    name: 'bloodgame-local-signaling',
    configureServer(server) {
      server.middlewares.use('/signal/events', (req, res) => {
        const u = new URL(req.url || '/', 'http://127.0.0.1')
        const room = u.searchParams.get('room') || 'default'
        const peer = u.searchParams.get('peer') || ''
        if (!peer) {
          res.statusCode = 400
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
      })

      server.middlewares.use('/signal/send', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405
          res.end()
          return
        }
        const chunks: Buffer[] = []
        req.on('data', (c: Buffer) => chunks.push(c))
        req.on('end', () => {
          try {
            const raw = Buffer.concat(chunks).toString('utf8')
            const msg = JSON.parse(raw) as { room?: string; from?: string; to?: string }
            const peers = rooms.get(msg.room || 'default')
            if (peers) {
              const frame = `data: ${raw}\n\n`
              for (const [id, clientRes] of peers.entries()) {
                if (id === msg.from) continue
                if (msg.to !== '*' && msg.to !== id) continue
                clientRes.write(frame)
              }
            }
            res.statusCode = 204
            res.end()
          } catch {
            res.statusCode = 400
            res.end('Invalid JSON')
          }
        })
      })
    },
  }
}

export default defineConfig({
  plugins: [localSignalingPlugin()],
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        turntable: resolve(__dirname, 'turntable.html'),
      },
    },
  },
})
