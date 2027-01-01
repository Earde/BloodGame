import type { NetMode, NetStatus } from '../engine/net'
import type { QualityTier } from '../engine/renderer-core'

function formatClock(hours: number): string {
  const w = ((hours % 24) + 24) % 24
  const hh = Math.floor(w)
  const mm = Math.floor((w - hh) * 60)
  const phase = w >= 19.0 || w < 5.5 ? 'NIGHT' : w >= 18.2 ? 'DUSK' : w >= 17.0 ? 'GOLDEN' : w < 6.3 ? 'DAWN' : 'DAY'
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} · ${phase}`
}

const PROMPT_LABELS: Record<number, string> = {
  1: 'ENTER FERRARI 458',
  2: 'HOLD · CRACK LOCK',
  3: 'OPEN LOCKUP DOOR',
  4: 'CLOSE LOCKUP DOOR',
  5: 'LOOT WEAPON CRATE',
  6: 'TOGGLE LAMP SWITCH',
  7: 'REFUEL & BOOST',
  8: 'OPEN / CLOSE STORE',
  9: 'ROB CASH REGISTER',
  10: 'TOGGLE STORE LIGHTS',
  11: 'HACK HOTEL ATM (+$250)',
  12: 'HIJACK CRUISER (+$100)',
  13: 'OPEN / CLOSE SHOP DOOR',
  14: 'ROB ESPRESSO REGISTER (+$180)',
  15: 'TOGGLE SURF JUKEBOX',
  16: 'OPEN / CLOSE LOBBY DOOR',
  17: 'RING RESIDENT INTERCOM',
  18: 'CHECK MAILBOX (+$140)',
}

// Owned mask bits match sim/game/slices/interactions/inventory.blood (fists always owned).
const SLOT_OWN_BITS = [0, 1, 2, 4] as const

export interface HudCallbacks {
  onCycleTime: () => void
  onToggleMute: () => void
  onSelectQuality: (tier: QualityTier) => void
}

export interface CharacterHudState {
  mode: number
  stamina: number
  nearVehicle: boolean
  crouching: boolean
}

export interface InteractionHudState {
  equippedWeapon: number
  ownedMask: number
  ammoInMag: number
  ammoReserve: number
  reloadProgress: number
  promptKind: number
  crackProgress: number
  cash?: number
  wanted?: number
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
    charHud?: CharacterHudState,
    interactionHud?: InteractionHudState,
  ) => void
}

export function isQualityTier(v: string | null | undefined): v is QualityTier {
  return v === 'medium' || v === 'high'
}

export function createHud(callbacks: HudCallbacks): HudHandle {
  const hudNet = document.getElementById('hud-net')!
  const hudMode = document.getElementById('hud-mode')!
  const hudStaminaRow = document.getElementById('hud-stamina-row') ?? document.getElementById('hud-stamina-wrap')!
  const hudStaminaFill = document.getElementById('hud-stamina-fill')!
  const hudPrompt = document.getElementById('hud-prompt')!
  const hudPromptKey = document.getElementById('hud-prompt-key')
  const hudPromptText = document.getElementById('hud-prompt-text')!
  const hudCrackWrap = document.getElementById('hud-crack-wrap')!
  const hudCrackFill = document.getElementById('hud-crack-fill')!
  const hudLoadout = document.getElementById('hud-loadout')!
  const hudAmmo = document.getElementById('hud-ammo')!
  const slotEls = Array.from(document.querySelectorAll<HTMLElement>('#hud-loadout .hud-slot[data-slot]'))
  const hudTime = document.getElementById('hud-time')!
  const hudPlayers = document.getElementById('hud-players')!
  const hudCash = document.getElementById('hud-cash')
  const hudWanted = document.getElementById('hud-wanted')
  const hudPerfPill = document.getElementById('perf-pill')!
  const speedPill = document.getElementById('speed-pill')!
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
  let lastCharModeKey = -1
  let lastStaminaPct = -1
  let lastStaminaDim = -1
  let lastSpeedVisible = -1
  let lastShowPrompt = false
  let lastPromptKey = ''
  let lastPromptKind = -1
  let lastCrackVisible = false
  let lastCrackPct = -1
  let lastEquipped = -1
  let lastOwnedMask = -1
  let lastAmmoMag = -1
  let lastAmmoRes = -1
  let lastReloading = -1
  let lastAmmoVisible = -1
  let lastLoadoutDim = -1
  let lastEquippedCarDim = -1
  let lastCash = -1
  let lastWanted = -1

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
    update(mode, netStatus, timeOfDay, activePlayers, drawCalls, fps, speedMs, fpsSampleSeq = -1, charHud, interactionHud) {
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
      if (charHud) {
        const isCar = charHud.mode === 1
        const vis = isCar ? 1 : 0
        if (vis !== lastSpeedVisible) {
          lastSpeedVisible = vis
          speedPill.style.display = isCar ? '' : 'none'
        }
        const charModeKey = isCar ? 2 : charHud.crouching ? 1 : 0
        if (charModeKey !== lastCharModeKey) {
          lastCharModeKey = charModeKey
          hudMode.textContent = charModeKey === 2 ? 'IN CAR' : charModeKey === 1 ? 'CROUCH' : 'ON FOOT'
          hudMode.classList.toggle('in-car', charModeKey === 2)
          hudMode.classList.toggle('crouch', charModeKey === 1)
        }
        const staminaPct = Math.round(Math.max(0, Math.min(1, charHud.stamina)) * 100)
        if (staminaPct !== lastStaminaPct) {
          lastStaminaPct = staminaPct
          hudStaminaFill.style.width = `${staminaPct}%`
        }
        const staminaDim = isCar ? 1 : 0
        if (staminaDim !== lastStaminaDim) {
          lastStaminaDim = staminaDim
          hudStaminaRow.style.opacity = staminaDim ? '0.32' : '1'
        }
        if (staminaDim !== lastLoadoutDim) {
          lastLoadoutDim = staminaDim
          hudLoadout.style.opacity = staminaDim ? '0.42' : '1'
        }
        const promptKind = interactionHud
          ? interactionHud.promptKind
          : charHud.nearVehicle ? 1 : 0
        const allowInCar = charHud.mode === 1 && promptKind === 7
        const showPrompt = (charHud.mode === 0 || allowInCar) && promptKind in PROMPT_LABELS
        if (showPrompt !== lastShowPrompt) {
          lastShowPrompt = showPrompt
          hudPrompt.classList.toggle('visible', showPrompt)
        }
        if (showPrompt && hudPromptKey) {
          const nextKey = allowInCar ? 'G' : 'E'
          if (nextKey !== lastPromptKey) {
            lastPromptKey = nextKey
            hudPromptKey.textContent = nextKey
          }
        }
        if (showPrompt && promptKind !== lastPromptKind) {
          lastPromptKind = promptKind
          hudPromptText.textContent = PROMPT_LABELS[promptKind]
        }
      }
      if (interactionHud) {
        const crackVal = Math.max(0, Math.min(1, interactionHud.crackProgress))
        const showCrack = crackVal > 0.01
        if (showCrack !== lastCrackVisible) {
          lastCrackVisible = showCrack
          hudCrackWrap.style.display = showCrack ? 'block' : 'none'
        }
        if (showCrack) {
          const crackPct = Math.round(crackVal * 100)
          if (crackPct !== lastCrackPct) {
            lastCrackPct = crackPct
            hudCrackFill.style.width = `${crackPct}%`
          }
        }
        const eq = interactionHud.equippedWeapon
        const owned = interactionHud.ownedMask
        if (eq !== lastEquipped || owned !== lastOwnedMask || lastLoadoutDim !== lastEquippedCarDim) {
          lastEquipped = eq
          lastOwnedMask = owned
          lastEquippedCarDim = lastLoadoutDim
          for (const el of slotEls) {
            const idx = Number(el.dataset.slot)
            const bit = SLOT_OWN_BITS[idx] ?? 0
            const has = bit === 0 || (owned & bit) !== 0
            el.classList.toggle('active', lastLoadoutDim === 0 && idx === eq)
            el.classList.toggle('locked', !has)
          }
        }
        const isFirearm = eq === 1 || eq === 3
        const mag = Math.round(interactionHud.ammoInMag)
        const res = Math.round(interactionHud.ammoReserve)
        const reloading = interactionHud.reloadProgress > 0.01 && interactionHud.reloadProgress < 0.99 ? 1 : 0
        const showAmmo = isFirearm ? 1 : 0
        if (showAmmo !== lastAmmoVisible) {
          lastAmmoVisible = showAmmo
          hudAmmo.style.display = isFirearm ? 'inline-block' : 'none'
          if (!isFirearm) { lastAmmoMag = -1; lastAmmoRes = -1; lastReloading = -1 }
        }
        if (isFirearm && (mag !== lastAmmoMag || res !== lastAmmoRes || reloading !== lastReloading)) {
          lastAmmoMag = mag
          lastAmmoRes = res
          lastReloading = reloading
          hudAmmo.textContent = reloading ? 'RLD' : `${mag}/${res}`
        }
        const cashVal = Math.round(interactionHud.cash ?? 0)
        if (hudCash && cashVal !== lastCash) {
          lastCash = cashVal
          hudCash.textContent = `$${cashVal}`
        }
        const wantedVal = Math.round(interactionHud.wanted ?? 0)
        if (hudWanted && wantedVal !== lastWanted) {
          lastWanted = wantedVal
          hudWanted.textContent = wantedVal > 0 ? '★'.repeat(Math.min(5, wantedVal)) : 'CLEAR'
          hudWanted.style.color = wantedVal > 0 ? '#ffbe4f' : '#96b0ce'
        }
      }
    },
  }
}
