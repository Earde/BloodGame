import { DurableObject } from 'cloudflare:workers'

interface Env {
  SIGNAL_ROOM: DurableObjectNamespace<SignalRoom>
  ASSETS: Fetcher
  ASSET_BASE_URL?: string
  ASSET_CACHE_VER?: string
}

interface WsAttachment {
  peerId: string
  room: string
}

interface SignalEnvelope {
  room: string
  from: string
  to: string
  kind: 'join' | 'offer' | 'answer' | 'ice' | 'leave'
  payload?: unknown
}

const DEFAULT_ASSET_BASE = 'https://github.com/Earde/BloodGame/releases/download/assets-latest'
const ROOM_RE = /^[a-zA-Z0-9_-]{1,32}$/
const PEER_RE = /^[a-zA-Z0-9_-]{1,48}$/
const MAX_ROOM_SOCKETS = 16
const MAX_MSG_BYTES = 16 * 1024
const ASSET_NAME_RE = /^[a-zA-Z0-9._-]+$/

const CONTENT_TYPES: Record<string, string> = {
  wasm: 'application/wasm',
  glb: 'model/gltf-binary',
  hdr: 'application/octet-stream',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  js: 'application/javascript; charset=utf-8',
  mjs: 'application/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8',
}

function getContentType(filename: string): string {
  const idx = filename.lastIndexOf('.')
  const ext = idx >= 0 ? filename.slice(idx + 1).toLowerCase() : ''
  return CONTENT_TYPES[ext] ?? 'application/octet-stream'
}

export class SignalRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'))
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 })
    }
    const url = new URL(request.url)
    const room = url.searchParams.get('room') ?? ''
    const peerId = url.searchParams.get('peer') ?? ''
    if (!ROOM_RE.test(room) || !PEER_RE.test(peerId)) {
      return new Response('Invalid room or peer ID', { status: 400 })
    }
    const existing = this.ctx.getWebSockets()
    if (existing.length >= MAX_ROOM_SOCKETS) {
      return new Response('Room full', { status: 429 })
    }
    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)
    this.ctx.acceptWebSocket(server, [peerId])
    server.serializeAttachment({ peerId, room } satisfies WsAttachment)
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string') return
    if (message.length > MAX_MSG_BYTES) {
      ws.close(1009, 'Message too large')
      return
    }
    const meta = ws.deserializeAttachment() as WsAttachment | null
    if (!meta) return
    let parsed: SignalEnvelope
    try {
      parsed = JSON.parse(message) as SignalEnvelope
    } catch {
      return
    }
    if (!parsed || typeof parsed.to !== 'string' || typeof parsed.kind !== 'string') return
    const safeMsg: SignalEnvelope = {
      room: meta.room,
      from: meta.peerId,
      to: parsed.to,
      kind: parsed.kind,
      payload: parsed.payload,
    }
    const raw = JSON.stringify(safeMsg)
    for (const sock of this.ctx.getWebSockets()) {
      if (sock === ws) continue
      const target = sock.deserializeAttachment() as WsAttachment | null
      if (!target) continue
      if (safeMsg.to !== '*' && target.peerId !== safeMsg.to) continue
      try {
        sock.send(raw)
      } catch {
        try { sock.close(1011, 'Send failed') } catch { /* noop */ }
      }
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    const meta = ws.deserializeAttachment() as WsAttachment | null
    if (!meta) return
    const leaveMsg = JSON.stringify({
      room: meta.room,
      from: meta.peerId,
      to: '*',
      kind: 'leave',
    } satisfies SignalEnvelope)
    for (const sock of this.ctx.getWebSockets()) {
      if (sock === ws) continue
      try {
        sock.send(leaveMsg)
      } catch {
        // Ignore sockets closing concurrently.
      }
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try { ws.close(1011, 'Socket error') } catch { /* noop */ }
  }
}

async function proxyReleaseAsset(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  filename: string,
): Promise<Response> {
  if (!ASSET_NAME_RE.test(filename) || filename.includes('..')) {
    return new Response('Invalid asset name', { status: 400 })
  }
  const ver = env.ASSET_CACHE_VER ?? 'v1'
  const reqVer = new URL(request.url).searchParams.get('v')
  const cache = caches.default
  const cacheUrl = new URL(request.url)
  cacheUrl.searchParams.set('__v', ver)
  const cacheKey = new Request(cacheUrl.toString(), { method: 'GET' })
  const cached = await cache.match(cacheKey)
  if (cached) return cached

  const base = (env.ASSET_BASE_URL ?? DEFAULT_ASSET_BASE).replace(/\/+$/, '')
  const upstreamUrl = `${base}/${filename}?v=${encodeURIComponent(ver)}`
  const upstream = await fetch(upstreamUrl, {
    redirect: 'follow',
    cf: { cacheTtl: 86400, cacheEverything: true },
  })
  if (!upstream.ok) {
    return new Response(`Asset upstream error: ${upstream.status}`, { status: upstream.status === 404 ? 404 : 502 })
  }
  const isHashedBundle = /\.(js|mjs|css)$/i.test(filename)
  const isVersionedMatch = reqVer === ver
  const headers = new Headers()
  headers.set('Content-Type', getContentType(filename))
  headers.set(
    'Cache-Control',
    isHashedBundle || isVersionedMatch
      ? 'public, max-age=31536000, s-maxage=31536000, immutable'
      : 'public, no-cache, must-revalidate',
  )
  headers.set('Access-Control-Allow-Origin', '*')
  headers.set('X-Asset-Source', 'github-release')
  const response = new Response(upstream.body, { status: 200, headers })
  ctx.waitUntil(cache.put(cacheKey, response.clone()))
  return response
}

const PROXY_EXT_RE = /\.(wasm|glb|hdr|png|jpe?g|js|mjs|css)$/i

function mapAssetPathToReleaseFile(pathname: string): string | null {
  if (pathname === '/sim.wasm') return 'sim.wasm'
  if (!pathname.startsWith('/assets/')) return null
  const rel = pathname.slice('/assets/'.length)
  if (!rel || rel.includes('..') || rel.startsWith('/')) return null
  if (!PROXY_EXT_RE.test(rel)) return null
  // Flatten nested runtime folders (e.g. env/foo.hdr -> foo.hdr, textures/asphalt_02/x.jpg -> asphalt_02__x.jpg).
  const parts = rel.split('/')
  if (parts.length === 1) return parts[0]
  if (parts[0] === 'env' && parts.length === 2) return parts[1]
  if (parts[0] === 'textures' && parts.length === 2) return parts[1]
  if (parts[0] === 'textures' && parts.length === 3) return `${parts[1]}__${parts[2]}`
  return null
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)

    const ver = env.ASSET_CACHE_VER ?? 'v1'

    if (url.pathname === '/health') {
      return Response.json(
        {
          ok: true,
          service: 'bloodgame-vice-coast',
          signaling: 'durable-object-ws-hibernation',
          assets: 'github-release-edge-cache',
          buildVer: ver,
          assetCacheVer: ver,
        },
        {
          headers: {
            'Cache-Control': 'no-store',
          },
        },
      )
    }

    if (url.pathname === '/signal/ws') {
      const room = url.searchParams.get('room') ?? ''
      if (!ROOM_RE.test(room)) {
        return new Response('Invalid room code', { status: 400 })
      }
      const id = env.SIGNAL_ROOM.idFromName(room)
      return env.SIGNAL_ROOM.get(id).fetch(request)
    }

    const releaseFile = mapAssetPathToReleaseFile(url.pathname)
    if (releaseFile && (request.method === 'GET' || request.method === 'HEAD')) {
      const res = await proxyReleaseAsset(request, env, ctx, releaseFile)
      return request.method === 'HEAD'
        ? new Response(null, { status: res.status, headers: res.headers })
        : res
    }

    const assetRes = await env.ASSETS.fetch(request)
    const contentType = assetRes.headers.get('Content-Type') ?? ''
    if (contentType.includes('text/html') || assetRes.status === 307 || assetRes.status === 308) {
      const headers = new Headers(assetRes.headers)
      headers.set('Cache-Control', 'no-cache, no-store, must-revalidate')
      headers.set('Pragma', 'no-cache')
      headers.set('X-BloodGame-Version', ver)
      return new Response(assetRes.body, {
        status: assetRes.status,
        statusText: assetRes.statusText,
        headers,
      })
    }
    return assetRes
  },
} satisfies ExportedHandler<Env>
