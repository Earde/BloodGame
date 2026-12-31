export type SignalKind = 'broadcast' | 'http' | 'ws'

export interface SignalEnvelope {
  room: string
  from: string
  to: string
  kind: 'join' | 'offer' | 'answer' | 'ice' | 'leave'
  payload?: unknown
}

export interface SignalingTransport {
  send: (msg: SignalEnvelope) => void
  close: () => void
}

export class BroadcastSignaling implements SignalingTransport {
  private readonly ch: BroadcastChannel
  constructor(room: string, peerId: string, onMessage: (msg: SignalEnvelope) => void) {
    this.ch = new BroadcastChannel(`bloodgame-signal-${room}`)
    this.ch.onmessage = (ev: MessageEvent<SignalEnvelope>) => {
      const msg = ev.data
      if (!msg || msg.from === peerId) return
      if (msg.to !== '*' && msg.to !== peerId) return
      onMessage(msg)
    }
  }
  send(msg: SignalEnvelope): void {
    this.ch.postMessage(msg)
  }
  close(): void {
    this.ch.close()
  }
}

export class HttpSignaling implements SignalingTransport {
  private readonly es: EventSource
  private readonly sendUrl = '/signal/send'
  constructor(room: string, peerId: string, onMessage: (msg: SignalEnvelope) => void) {
    const url = `/signal/events?room=${encodeURIComponent(room)}&peer=${encodeURIComponent(peerId)}`
    this.es = new EventSource(url)
    this.es.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as SignalEnvelope
        if (!msg || msg.from === peerId) return
        if (msg.to !== '*' && msg.to !== peerId) return
        onMessage(msg)
      } catch {
        // Ignore malformed relay frames.
      }
    }
  }
  send(msg: SignalEnvelope): void {
    void fetch(this.sendUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msg),
    }).catch(() => {})
  }
  close(): void {
    this.es.close()
  }
}

export class WebSocketSignaling implements SignalingTransport {
  private readonly wsUrl: string
  private readonly peerId: string
  private readonly onMessage: (msg: SignalEnvelope) => void
  private readonly queue: string[] = []
  private ws: WebSocket | null = null
  private pingTimer: number | null = null
  private retryTimer: number | null = null
  private retryMs = 500
  private closed = false

  constructor(room: string, peerId: string, onMessage: (msg: SignalEnvelope) => void) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    this.wsUrl = `${proto}//${window.location.host}/signal/ws?room=${encodeURIComponent(room)}&peer=${encodeURIComponent(peerId)}`
    this.peerId = peerId
    this.onMessage = onMessage
    this.connect()
  }

  private connect(): void {
    if (this.closed) return
    const ws = new WebSocket(this.wsUrl)
    this.ws = ws
    ws.onopen = () => {
      this.retryMs = 500
      while (this.queue.length > 0 && ws.readyState === WebSocket.OPEN) {
        const raw = this.queue.shift()
        if (raw) ws.send(raw)
      }
      this.startPing()
    }
    ws.onmessage = (ev: MessageEvent) => {
      if (typeof ev.data !== 'string' || ev.data === 'pong') return
      try {
        const msg = JSON.parse(ev.data) as SignalEnvelope
        if (!msg || msg.from === this.peerId) return
        if (msg.to !== '*' && msg.to !== this.peerId) return
        this.onMessage(msg)
      } catch {
        // Ignore malformed relay frames.
      }
    }
    ws.onclose = () => {
      this.stopPing()
      this.ws = null
      if (!this.closed) {
        const delay = this.retryMs
        this.retryMs = Math.min(8000, this.retryMs * 2)
        this.retryTimer = window.setTimeout(() => this.connect(), delay)
      }
    }
    ws.onerror = () => {
      try { ws.close() } catch { /* noop */ }
    }
  }

  private startPing(): void {
    this.stopPing()
    this.pingTimer = window.setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN) this.ws.send('ping')
    }, 25000)
  }

  private stopPing(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer)
      this.pingTimer = null
    }
  }

  send(msg: SignalEnvelope): void {
    if (this.closed) return
    const raw = JSON.stringify(msg)
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(raw)
    } else if (this.queue.length < 64) {
      this.queue.push(raw)
    }
  }

  close(): void {
    this.closed = true
    this.stopPing()
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer)
      this.retryTimer = null
    }
    try { this.ws?.close() } catch { /* noop */ }
    this.ws = null
    this.queue.length = 0
  }
}

export function createSignaling(
  kind: SignalKind,
  room: string,
  peerId: string,
  onMessage: (msg: SignalEnvelope) => void,
): SignalingTransport {
  if (kind === 'ws') return new WebSocketSignaling(room, peerId, onMessage)
  if (kind === 'http') return new HttpSignaling(room, peerId, onMessage)
  return new BroadcastSignaling(room, peerId, onMessage)
}
