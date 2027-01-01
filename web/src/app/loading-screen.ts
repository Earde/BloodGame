import { clearStoredBuildVersion, purgeBrowserCaches } from '../engine/version'

export interface LoadingScreenHandle {
  setProgress: (progress01: number, stageText?: string) => void
  setAssetProgress: (loaded: number, total: number) => void
  setWarmupProgress: (frac01: number, label?: string) => void
  showError: (err: unknown, failedUrl?: string) => void
  dismiss: () => Promise<void>
}

const TIPS: readonly string[] = [
  'Press E near the Ferrari 458 or a passing cruiser to get behind the wheel.',
  'Hold E at the Vice Lockup door to crack the padlock and loot the rifle crate.',
  'Press T anytime in Solo or Host mode to cycle Day, Golden Hour, Dusk, and Night.',
  'Click FRIENDS to host a room code and play P2P right in the browser.',
  'Hit fuel pumps with F/LMB or a ram — watch out for chain-reaction blasts.',
]

export function createLoadingScreen(): LoadingScreenHandle {
  const screen = document.getElementById('loading-screen')
  const barFill = document.getElementById('loading-bar-fill')
  const pctEl = document.getElementById('loading-pct')
  const stageEl = document.getElementById('loading-stage')
  const tipEl = document.getElementById('loading-tip')
  const errBox = document.getElementById('loading-error')
  const errText = document.getElementById('loading-error-text')
  const reloadBtn = document.getElementById('loading-reload')

  reloadBtn?.addEventListener('click', () => {
    clearStoredBuildVersion()
    void purgeBrowserCaches().finally(() => window.location.reload())
  })

  let maxProgress = 0.04
  let dismissed = false
  let tipIdx = 0

  const stopTips = (): void => {
    if (tipTimer !== null) {
      window.clearInterval(tipTimer)
      tipTimer = null
    }
  }

  let tipTimer: number | null = window.setInterval(() => {
    if (!tipEl || dismissed) return
    tipIdx = (tipIdx + 1) % TIPS.length
    tipEl.style.opacity = '0'
    window.setTimeout(() => {
      if (dismissed || !tipEl) return
      tipEl.textContent = TIPS[tipIdx]
      tipEl.style.opacity = '1'
    }, 180)
  }, 3500)

  const setProgress = (progress01: number, stageText?: string): void => {
    if (dismissed) return
    const clamped = Math.max(0, Math.min(1, Number.isFinite(progress01) ? progress01 : 0))
    if (clamped > maxProgress) maxProgress = clamped
    const pct = Math.round(maxProgress * 100)
    if (barFill) barFill.style.width = `${pct}%`
    if (pctEl) pctEl.textContent = `${pct}%`
    if (stageText && stageEl) stageEl.textContent = stageText
  }

  const setAssetProgress = (loaded: number, total: number): void => {
    const safeTotal = Math.max(1, total)
    const frac = Math.max(0, Math.min(1, loaded / safeTotal))
    setProgress(0.12 + frac * 0.60, `STREAMING VICE COAST ASSETS (${loaded} / ${safeTotal})...`)
  }

  const setWarmupProgress = (frac01: number, label = 'WARMING UP SHADERS...'): void => {
    const frac = Math.max(0, Math.min(1, Number.isFinite(frac01) ? frac01 : 0))
    setProgress(0.72 + frac * 0.26, label)
  }

  const formatBootError = (err: unknown, failedUrl?: string): string => {
    if (err instanceof Error && err.message) {
      return failedUrl && !err.message.includes(failedUrl)
        ? `${err.message} (${failedUrl})`
        : err.message
    }
    if (failedUrl) return `Failed to load asset: ${failedUrl}`
    if (typeof Event !== 'undefined' && err instanceof Event) {
      return `Asset load error (${err.type || 'network'})`
    }
    return String(err)
  }

  const showError = (err: unknown, failedUrl?: string): void => {
    stopTips()
    const msg = formatBootError(err, failedUrl)
    if (stageEl) stageEl.textContent = 'BOOT FAILED'
    if (errText) errText.textContent = msg
    errBox?.classList.add('visible')
    screen?.classList.remove('fade-out', 'hidden')
    document.body.classList.add('loading')
  }

  const dismiss = async (): Promise<void> => {
    if (dismissed) return
    setProgress(1.0, 'ENTERING VICE COAST...')
    dismissed = true
    stopTips()
    document.body.classList.remove('loading')
    if (!screen) return
    screen.classList.add('fade-out')
    await new Promise<void>((resolve) => window.setTimeout(resolve, 280))
    screen.classList.add('hidden')
  }

  setProgress(0.06, 'INITIALIZING ENGINE...')
  return { setProgress, setAssetProgress, setWarmupProgress, showError, dismiss }
}
