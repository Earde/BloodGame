export interface EngineSkidLoop {
  update: (rpm01: number, slip01: number, muted: boolean) => void
  silence: () => void
  dispose: () => void
}

let sharedCtx: AudioContext | null = null
let sharedCtxUsers = 0
let sharedNoiseBuf: AudioBuffer | null = null
let sharedNoiseSeed = 0x51a7c3d9

function nextSharedNoiseSample(): number {
  sharedNoiseSeed = (Math.imul(sharedNoiseSeed, 1664525) + 1013904223) >>> 0
  return (sharedNoiseSeed / 0x80000000) - 1.0
}

function getSharedNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (sharedNoiseBuf && sharedNoiseBuf.sampleRate === ctx.sampleRate) return sharedNoiseBuf
  const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * 2.0))
  const buf = ctx.createBuffer(1, sampleCount, ctx.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < sampleCount; i++) data[i] = nextSharedNoiseSample()
  sharedNoiseBuf = buf
  return buf
}

export class AudioSynthBase {
  protected ctx: AudioContext | null = null
  private ownsSharedUser = false
  private muted = false
  private loops: EngineSkidLoop[] = []
  private noiseSeed = 0x51a7c3d9

  protected nextNoiseSample(): number {
    // Deterministic LCG avoids Math.random() inside slices.
    this.noiseSeed = (Math.imul(this.noiseSeed, 1664525) + 1013904223) >>> 0
    return (this.noiseSeed / 0x80000000) - 1.0
  }

  protected scheduleNoise(
    delaySec: number,
    duration: number,
    filterType: BiquadFilterType,
    filterFreq: number,
    gainPeak: number,
    q = 1.6,
  ): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return
    const buf = getSharedNoiseBuffer(this.ctx)
    const offset = ((this.nextNoiseSample() * 0.5 + 0.5) * buf.duration) % buf.duration
    const src = this.ctx.createBufferSource()
    src.buffer = buf
    src.loop = true
    const filter = this.ctx.createBiquadFilter()
    filter.type = filterType
    filter.frequency.value = filterFreq
    filter.Q.value = q
    const g = this.ctx.createGain()
    const start = this.ctx.currentTime + Math.max(0, delaySec)
    g.gain.setValueAtTime(gainPeak, start)
    g.gain.exponentialRampToValueAtTime(0.0001, start + duration)
    src.connect(filter); filter.connect(g); g.connect(this.ctx.destination)
    src.start(start, offset, duration + 0.02); src.stop(start + duration + 0.02)
  }

  protected scheduleTone(
    delaySec: number,
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    gainPeak: number,
  ): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return
    const start = this.ctx.currentTime + Math.max(0, delaySec)
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freqStart, start)
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), start + duration)
    g.gain.setValueAtTime(gainPeak, start)
    g.gain.exponentialRampToValueAtTime(0.0001, start + duration)
    osc.connect(g); g.connect(this.ctx.destination)
    osc.start(start); osc.stop(start + duration + 0.02)
  }

  protected advanceSeqCounter<T extends object, K extends keyof T>(
    last: T,
    fired: T,
    key: K,
    nextVal: number,
    onAdvance: () => void,
  ): void {
    const prev = last[key] as unknown as number
    if (nextVal > prev) {
      const f = fired[key] as unknown as number
      ;(fired[key] as unknown as number) = f + (nextVal - prev)
      ;(last[key] as unknown as number) = nextVal
      onAdvance()
    } else if (nextVal < prev) {
      ;(last[key] as unknown as number) = nextVal
    }
  }

  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {})
      return
    }
    if (!sharedCtx) {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return
      try {
        sharedCtx = new Ctor()
        getSharedNoiseBuffer(sharedCtx)
      } catch {
        sharedCtx = null
        return
      }
    }
    this.ctx = sharedCtx
    if (!this.ownsSharedUser) {
      this.ownsSharedUser = true
      sharedCtxUsers++
    }
    this.onContextCreated(this.ctx)
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {})
  }

  protected onContextCreated(_ctx: AudioContext): void {
    // Subclasses can attach continuous loops here.
  }

  protected createEngineSkidLoop(ctx: AudioContext): EngineSkidLoop {
    const osc = ctx.createOscillator()
    const engineFilter = ctx.createBiquadFilter()
    const engineGain = ctx.createGain()
    osc.type = 'sawtooth'
    osc.frequency.value = 55
    engineFilter.type = 'lowpass'
    engineFilter.frequency.value = 260
    engineGain.gain.value = 0.0
    osc.connect(engineFilter)
    engineFilter.connect(engineGain)
    engineGain.connect(ctx.destination)
    osc.start()

    const skidSrc = ctx.createBufferSource()
    skidSrc.buffer = getSharedNoiseBuffer(ctx)
    skidSrc.loop = true
    const skidFilter = ctx.createBiquadFilter()
    skidFilter.type = 'bandpass'
    skidFilter.frequency.value = 1350
    skidFilter.Q.value = 3.2
    const skidGain = ctx.createGain()
    skidGain.gain.value = 0.0
    skidSrc.connect(skidFilter)
    skidFilter.connect(skidGain)
    skidGain.connect(ctx.destination)
    skidSrc.start()

    const loop: EngineSkidLoop = {
      update(rpm01, slip01, muted) {
        if (muted || ctx.state !== 'running') return
        const now = ctx.currentTime
        osc.frequency.setTargetAtTime(46 + rpm01 * 145, now, 0.05)
        engineGain.gain.setTargetAtTime(0.018 + rpm01 * 0.032, now, 0.06)
        const slipTarget = slip01 > 0.35 ? Math.min(0.08, (slip01 - 0.35) * 0.14) : 0.0
        skidGain.gain.setTargetAtTime(slipTarget, now, 0.04)
      },
      silence() {
        const now = ctx.currentTime
        engineGain.gain.setTargetAtTime(0, now, 0.04)
        skidGain.gain.setTargetAtTime(0, now, 0.04)
      },
      dispose() {
        try { osc.stop() } catch { /* noop */ }
        try { skidSrc.stop() } catch { /* noop */ }
      },
    }
    this.loops.push(loop)
    return loop
  }

  setMuted(next: boolean): void {
    this.muted = next
    if (next) {
      for (const loop of this.loops) loop.silence()
    }
  }

  isMuted(): boolean {
    return this.muted
  }

  isUnlocked(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running')
  }

  protected playToneSweep(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorType,
    gainPeak: number,
  ): void {
    if (!this.ctx || this.muted || this.ctx.state !== 'running') return
    const now = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    const g = this.ctx.createGain()
    osc.type = type
    osc.frequency.setValueAtTime(freqStart, now)
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration)
    g.gain.setValueAtTime(gainPeak, now)
    g.gain.exponentialRampToValueAtTime(0.0001, now + duration)
    osc.connect(g)
    g.connect(this.ctx.destination)
    osc.start(now)
    osc.stop(now + duration + 0.02)
  }

  protected playNoiseBurst(
    duration: number,
    filterFreq: number,
    gainPeak: number,
    q = 1.6,
  ): void {
    this.scheduleNoise(0, duration, 'bandpass', filterFreq, gainPeak, q)
  }

  protected playChime(baseFreq = 520, midFreq = 780, topFreq = 1040): void {
    this.playToneSweep(baseFreq, midFreq, 0.18, 'sine', 0.07)
    this.playToneSweep(midFreq, topFreq, 0.16, 'triangle', 0.04)
  }

  dispose(): void {
    for (const loop of this.loops) loop.dispose()
    this.loops = []
    this.ctx = null
    if (this.ownsSharedUser) {
      this.ownsSharedUser = false
      sharedCtxUsers = Math.max(0, sharedCtxUsers - 1)
      if (sharedCtxUsers === 0 && sharedCtx) {
        const closing = sharedCtx
        sharedCtx = null
        sharedNoiseBuf = null
        void closing.close().catch(() => {})
      }
    }
  }
}
