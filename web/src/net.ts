export type NetMode = 'solo' | 'host' | 'client'
export type SignalKind = 'broadcast' | 'http'

export interface NetStatus {
  mode: NetMode
  room: string
  signal: SignalKind
  peerId: string
  localPlayerId: number
  connected: boolean
  peerCount: number
  iceState: string
  dataChannelState: string
  snapshotsSent: number
  snapshotsReceived: number
  inputsSent: number
  inputsReceived: number
}

interface SignalEnvelope {
  room: string
  from: string
  to: string // '*' for broadcast, or specific peerId
  kind: 'join' | 'offer' | 'answer' | 'ice' | 'leave'
  payload?: unknown
}

interface SignalingTransport {
  send: (msg: SignalEnvelope) => void
  close: () => void
}

class BroadcastSignaling implements SignalingTransport {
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

class HttpSignaling implements SignalingTransport {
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
    }).catch(() => {
      // Relay shutdown during teardown is benign.
    })
  }
  close(): void {
    this.es.close()
  }
}

interface HostPeerSlot {
  peerId: string
  playerId: number
  pc: RTCPeerConnection
  stateDc: RTCDataChannel
  controlDc: RTCDataChannel
  lastInputSeq: number
}

export interface P2PCallbacks {
  onAssignedPlayer?: (playerId: number) => void
  onPeerJoin?: (playerId: number) => void
  onPeerLeave?: (playerId: number) => void
  onPeerInput?: (playerId: number, inputBits: number) => void
  onSnapshot?: (floats: Float32Array) => void
  onStatusChange?: () => void
}

function makePeerId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8)
  return `${prefix}-${rand}`
}

export class P2PNet {
  readonly mode: NetMode
  readonly room: string
  readonly signal: SignalKind
  readonly peerId: string

  private readonly callbacks: P2PCallbacks
  private readonly rtcConfig: RTCConfiguration
  private readonly signaling: SignalingTransport | null = null

  // Host state
  private readonly hostPeers = new Map<string, HostPeerSlot>()
  private readonly usedSlots = new Set<number>([0])

  // Client state
  private clientPc: RTCPeerConnection | null = null
  private clientStateDc: RTCDataChannel | null = null
  private clientControlDc: RTCDataChannel | null = null
  private clientHostId: string | null = null
  private clientInputSeq = 0
  private joinTimer: number | null = null

  // Shared telemetry
  private localPlayerId = 0
  private iceState = 'n/a'
  private dataChannelState = 'n/a'
  private snapshotsSent = 0
  private snapshotsReceived = 0
  private inputsSent = 0
  private inputsReceived = 0
  private disposed = false

  constructor(mode: NetMode, room: string, signal: SignalKind, callbacks: P2PCallbacks) {
    this.mode = mode
    this.room = room
    this.signal = signal
    this.callbacks = callbacks
    this.peerId = makePeerId(mode)

    // Local HTTP loopback signaling runs with zero STUN servers so ICE completes instantly on 127.0.0.1.
    this.rtcConfig =
      signal === 'http'
        ? { iceServers: [] }
        : { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }

    if (mode !== 'solo') {
      const handler = (msg: SignalEnvelope) => {
        void this.handleSignal(msg)
      }
      this.signaling =
        signal === 'http'
          ? new HttpSignaling(room, this.peerId, handler)
          : new BroadcastSignaling(room, this.peerId, handler)

      this.iceState = 'new'
      this.dataChannelState = 'connecting'

      if (mode === 'client') {
        this.localPlayerId = -1
        this.sendJoin()
        this.joinTimer = window.setInterval(() => {
          if (!this.clientHostId && !this.disposed) this.sendJoin()
        }, 400)
      }
    }
  }

  getStatus(): NetStatus {
    const peerCount = this.mode === 'host' ? this.hostPeers.size : this.clientStateDc?.readyState === 'open' ? 1 : 0
    const connected =
      this.mode === 'solo'
        ? true
        : this.mode === 'host'
          ? true
          : this.clientStateDc?.readyState === 'open' && this.localPlayerId >= 0

    return {
      mode: this.mode,
      room: this.room,
      signal: this.signal,
      peerId: this.peerId,
      localPlayerId: this.localPlayerId,
      connected,
      peerCount,
      iceState: this.iceState,
      dataChannelState: this.dataChannelState,
      snapshotsSent: this.snapshotsSent,
      snapshotsReceived: this.snapshotsReceived,
      inputsSent: this.inputsSent,
      inputsReceived: this.inputsReceived,
    }
  }

  private sendJoin(): void {
    this.signaling?.send({
      room: this.room,
      from: this.peerId,
      to: '*',
      kind: 'join',
    })
  }

  private allocatePlayerSlot(): number | null {
    for (let id = 1; id < 8; id++) {
      if (!this.usedSlots.has(id)) {
        this.usedSlots.add(id)
        return id
      }
    }
    return null
  }

  private async handleSignal(msg: SignalEnvelope): Promise<void> {
    if (this.disposed) return

    if (this.mode === 'host') {
      if (msg.kind === 'join') {
        if (this.hostPeers.has(msg.from)) return
        const playerId = this.allocatePlayerSlot()
        if (playerId === null) return
        await this.acceptClientPeer(msg.from, playerId)
      } else if (msg.kind === 'answer') {
        const slot = this.hostPeers.get(msg.from)
        if (!slot) return
        await slot.pc.setRemoteDescription(msg.payload as RTCSessionDescriptionInit)
      } else if (msg.kind === 'ice') {
        const slot = this.hostPeers.get(msg.from)
        if (!slot || !msg.payload) return
        await slot.pc.addIceCandidate(msg.payload as RTCIceCandidateInit)
      } else if (msg.kind === 'leave') {
        this.dropHostPeer(msg.from)
      }
      return
    }

    if (this.mode === 'client') {
      if (msg.kind === 'offer') {
        if (this.clientHostId && this.clientHostId !== msg.from) return
        this.clientHostId = msg.from
        if (this.joinTimer !== null) {
          window.clearInterval(this.joinTimer)
          this.joinTimer = null
        }
        await this.handleHostOffer(msg.from, msg.payload as RTCSessionDescriptionInit)
      } else if (msg.kind === 'ice') {
        if (!this.clientPc || !msg.payload) return
        await this.clientPc.addIceCandidate(msg.payload as RTCIceCandidateInit)
      }
    }
  }

  private async acceptClientPeer(remotePeerId: string, playerId: number): Promise<void> {
    const pc = new RTCPeerConnection(this.rtcConfig)
    const stateDc = pc.createDataChannel('state', { ordered: false, maxRetransmits: 0 })
    stateDc.binaryType = 'arraybuffer'
    const controlDc = pc.createDataChannel('control', { ordered: true })

    const slot: HostPeerSlot = {
      peerId: remotePeerId,
      playerId,
      pc,
      stateDc,
      controlDc,
      lastInputSeq: 0,
    }
    this.hostPeers.set(remotePeerId, slot)

    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return
      this.signaling?.send({
        room: this.room,
        from: this.peerId,
        to: remotePeerId,
        kind: 'ice',
        payload: ev.candidate.toJSON(),
      })
    }

    pc.oniceconnectionstatechange = () => {
      this.iceState = pc.iceConnectionState
      if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'closed' || pc.iceConnectionState === 'disconnected') {
        this.dropHostPeer(remotePeerId)
      }
      this.callbacks.onStatusChange?.()
    }

    controlDc.onopen = () => {
      controlDc.send(JSON.stringify({ type: 'assign', playerId }))
      this.updateHostDcState()
      this.callbacks.onPeerJoin?.(playerId)
      this.callbacks.onStatusChange?.()
    }
    controlDc.onclose = () => this.updateHostDcState()

    stateDc.onopen = () => {
      this.updateHostDcState()
      this.callbacks.onStatusChange?.()
    }
    stateDc.onclose = () => this.updateHostDcState()
    stateDc.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
      if (!(ev.data instanceof ArrayBuffer) || ev.data.byteLength < 8) return
      const view = new Uint32Array(ev.data, 0, 2)
      const seq = view[0] >>> 0
      const inputBits = view[1] >>> 0
      if (seq < slot.lastInputSeq) return
      slot.lastInputSeq = seq
      this.inputsReceived++
      this.callbacks.onPeerInput?.(playerId, inputBits)
    }

    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    this.signaling?.send({
      room: this.room,
      from: this.peerId,
      to: remotePeerId,
      kind: 'offer',
      payload: pc.localDescription?.toJSON(),
    })
  }

  private updateHostDcState(): void {
    let anyOpen = false
    for (const slot of this.hostPeers.values()) {
      if (slot.stateDc.readyState === 'open') anyOpen = true
    }
    this.dataChannelState = anyOpen ? 'open' : this.hostPeers.size > 0 ? 'connecting' : 'idle'
  }

  private dropHostPeer(remotePeerId: string): void {
    const slot = this.hostPeers.get(remotePeerId)
    if (!slot) return
    this.hostPeers.delete(remotePeerId)
    this.usedSlots.delete(slot.playerId)
    try { slot.stateDc.close() } catch { /* noop */ }
    try { slot.controlDc.close() } catch { /* noop */ }
    try { slot.pc.close() } catch { /* noop */ }
    this.updateHostDcState()
    this.callbacks.onPeerLeave?.(slot.playerId)
    this.callbacks.onStatusChange?.()
  }

  private async handleHostOffer(hostPeerId: string, offer: RTCSessionDescriptionInit): Promise<void> {
    const pc = new RTCPeerConnection(this.rtcConfig)
    this.clientPc = pc

    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return
      this.signaling?.send({
        room: this.room,
        from: this.peerId,
        to: hostPeerId,
        kind: 'ice',
        payload: ev.candidate.toJSON(),
      })
    }

    pc.oniceconnectionstatechange = () => {
      this.iceState = pc.iceConnectionState
      this.callbacks.onStatusChange?.()
    }

    pc.ondatachannel = (ev) => {
      const dc = ev.channel
      if (dc.label === 'state') {
        dc.binaryType = 'arraybuffer'
        this.clientStateDc = dc
        dc.onopen = () => {
          this.dataChannelState = 'open'
          this.callbacks.onStatusChange?.()
        }
        dc.onclose = () => {
          this.dataChannelState = 'closed'
          this.callbacks.onStatusChange?.()
        }
        dc.onmessage = (msg: MessageEvent<ArrayBuffer>) => {
          if (!(msg.data instanceof ArrayBuffer)) return
          if (msg.data.byteLength % 4 !== 0) return
          const floats = new Float32Array(msg.data)
          this.snapshotsReceived++
          this.callbacks.onSnapshot?.(floats)
        }
      } else if (dc.label === 'control') {
        this.clientControlDc = dc
        dc.onmessage = (msg: MessageEvent<string>) => {
          try {
            const data = JSON.parse(msg.data) as { type: string; playerId?: number }
            if (data.type === 'assign' && typeof data.playerId === 'number') {
              this.localPlayerId = data.playerId
              this.callbacks.onAssignedPlayer?.(data.playerId)
              this.callbacks.onStatusChange?.()
            }
          } catch {
            // Ignore malformed control messages.
          }
        }
      }
    }

    await pc.setRemoteDescription(offer)
    const answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)
    this.signaling?.send({
      room: this.room,
      from: this.peerId,
      to: hostPeerId,
      kind: 'answer',
      payload: pc.localDescription?.toJSON(),
    })
  }

  broadcastSnapshot(bytes: ArrayBuffer): void {
    if (this.mode !== 'host' || this.disposed) return
    for (const slot of this.hostPeers.values()) {
      if (slot.stateDc.readyState === 'open') {
        slot.stateDc.send(bytes)
        this.snapshotsSent++
      }
    }
  }

  sendInput(inputBits: number): void {
    if (this.mode !== 'client' || this.disposed) return
    if (!this.clientStateDc || this.clientStateDc.readyState !== 'open') return
    this.clientInputSeq++
    const pkt = new Uint32Array([this.clientInputSeq >>> 0, inputBits >>> 0])
    this.clientStateDc.send(pkt.buffer)
    this.inputsSent++
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.joinTimer !== null) {
      window.clearInterval(this.joinTimer)
      this.joinTimer = null
    }
    if (this.mode === 'client' && this.clientHostId) {
      this.signaling?.send({
        room: this.room,
        from: this.peerId,
        to: this.clientHostId,
        kind: 'leave',
      })
    }
    for (const key of Array.from(this.hostPeers.keys())) {
      this.dropHostPeer(key)
    }
    try { this.clientStateDc?.close() } catch { /* noop */ }
    try { this.clientControlDc?.close() } catch { /* noop */ }
    try { this.clientPc?.close() } catch { /* noop */ }
    this.signaling?.close()
  }
}
