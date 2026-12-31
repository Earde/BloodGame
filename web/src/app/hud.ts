import type { NetMode, NetStatus } from '../engine/net'
import type { QualityTier } from '../engine/renderer-core'

function formatClock(hours: number): string {
  const w = ((hours % 24) + 24) % 24
  const hh = Math.floor(w)
  const mm = Math.floor((w - hh) * 60)
  const phase = w >= 19.0 || w < 5.5 ? 'NIGHT' : w >= 18.2 ? 'DUSK' : w >= 17.0 ? 'GOLDEN' : w < 6.3 ? 'DAWN' : 'DAY'
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} · ${phase}`
}

export interface HudCallbacks {
  onCycleTime: () => void
  onToggleMute: () => void
  onSelectQuality: (tier: QualityTier) => void
}

export interface HudHandle {
  setQualityActive: (tier: QualityTier) => void
  setMutedDisplay: (muted: boolean) => void
  update: (
    mode: NetMode,
    netStatus: NetStatus,
    timeOfDay: number,
    activePlayers: number,
    drawCalls: number,
    fps: number,
    speedMs: number,
    fpsSampleSeq?: number,
  ) => void
}

export function isQualityTier(v: string | null | undefined): v is QualityTier {
  return v === 'low' || v === 'medium' || v === 'high'
}

export function createHud(callbacks: HudCallbacks): HudHandle {
  const hudNet = document.getElementById('hud-net')!
  const hudTime = document.getElementById('hud-time')!
  const hudPlayers = document.getElementById('hud-players')!
  const hudPerfPill = document.getElementById('perf-pill')!
  const hudSpeedNum = document.getElementById('hud-speed-num')!
  const btnTime = document.getElementById('btn-time') as HTMLButtonElement
  const btnMute = document.getElementById('btn-mute') as HTMLButtonElement
  const qualityButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#quality-bar button[data-quality]'))

  btnMute.classList.add('active')
  btnTime.addEventListener('click', callbacks.onCycleTime)
  btnMute.addEventListener('click', callbacks.onToggleMute)
  for (const btn of qualityButtons) {
    btn.addEventListener('click', () => {
      const nextTier = btn.dataset.quality
      if (isQualityTier(nextTier)) callbacks.onSelectQuality(nextTier)
    })
  }

  // Cache raw scalar HUD state BEFORE formatting display strings (zero idle string allocs).
  let lastMode: NetMode | null = null
  let lastPeerCount = -1
  let lastLocalPlayerId = -999
  let lastTimeMin = -1
  let lastPlayersNum = -1
  let lastDrawCalls = -1
  let lastFps = -1
  let lastFpsSampleSeq = -1
  let skippedSamples = 0
  let emaWarmed = false
  let emaFps = 0
  let lastSpeedKmh = -1

  return {
    setQualityActive(tier: QualityTier) {
      for (const btn of qualityButtons) {
        btn.classList.toggle('active', btn.dataset.quality === tier)
      }
    },
    setMutedDisplay(muted: boolean) {
      btnMute.textContent = muted ? 'SFX OFF' : 'SFX ON'
      btnMute.classList.toggle('active', !muted)
    },
    update(mode, netStatus, timeOfDay, activePlayers, drawCalls, fps, speedMs, fpsSampleSeq = -1) {
      if (mode !== lastMode || netStatus.peerCount !== lastPeerCount || netStatus.localPlayerId !== lastLocalPlayerId) {
        lastMode = mode
        lastPeerCount = netStatus.peerCount
        lastLocalPlayerId = netStatus.localPlayerId
        hudNet.textContent = mode === 'solo'
          ? 'SOLO'
          : mode === 'host'
            ? `HOST (${netStatus.peerCount})`
            : `CLIENT #${netStatus.localPlayerId >= 0 ? netStatus.localPlayerId : '?'}`
      }
      const timeMin = Math.floor((((timeOfDay % 24) + 24) % 24) * 60)
      if (timeMin !== lastTimeMin) {
        lastTimeMin = timeMin
        hudTime.textContent = formatClock(timeOfDay)
      }
      if (activePlayers !== lastPlayersNum) {
        lastPlayersNum = activePlayers
        hudPlayers.textContent = String(activePlayers)
      }
      if (fpsSampleSeq > lastFpsSampleSeq && fps > 0) {
        lastFpsSampleSeq = fpsSampleSeq
        if (skippedSamples < 2) {
          skippedSamples++
        } else if (!emaWarmed) {
          emaWarmed = true
          emaFps = fps
        } else {
          emaFps = emaFps * 0.72 + fps * 0.28
        }
      }
      const displayFps = emaWarmed ? Math.round(emaFps) : -1
      if (drawCalls !== lastDrawCalls || displayFps !== lastFps) {
        lastDrawCalls = drawCalls
        lastFps = displayFps
        hudPerfPill.textContent = `${drawCalls} draws · ${displayFps > 0 ? displayFps : '--'} fps`
      }
      const speedKmh = Math.round(Math.abs(speedMs) * 3.6)
      if (speedKmh !== lastSpeedKmh) {
        lastSpeedKmh = speedKmh
        hudSpeedNum.textContent = String(speedKmh)
      }
    },
  }
}
