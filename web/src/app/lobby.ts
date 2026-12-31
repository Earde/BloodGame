import type { NetMode } from '../engine/net'

const ROOM_RE = /^[a-zA-Z0-9_-]{1,32}$/

function makeRoomCode(): string {
  const bytes = new Uint8Array(4)
  crypto.getRandomValues(bytes)
  return `vc-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`
}

function parseRoomInput(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    if (trimmed.includes('://') || trimmed.startsWith('?')) {
      const url = new URL(trimmed, window.location.origin)
      const q = url.searchParams.get('room')?.trim() ?? ''
      return ROOM_RE.test(q) ? q : null
    }
  } catch {
    // Fall through to raw code validation.
  }
  return ROOM_RE.test(trimmed) ? trimmed : null
}

function buildUrl(mode: NetMode, room?: string): string {
  const url = new URL(window.location.href)
  if (mode === 'solo') {
    url.searchParams.delete('mode')
    url.searchParams.delete('room')
  } else {
    url.searchParams.set('mode', mode)
    if (room) url.searchParams.set('room', room)
  }
  return url.toString()
}

export function bindLobbyUi(mode: NetMode, room: string): void {
  const openBtn = document.getElementById('btn-friends') as HTMLButtonElement | null
  const panel = document.getElementById('hud-lobby') as HTMLDivElement | null
  if (!openBtn || !panel) return

  const closeBtn = document.getElementById('lobby-close') as HTMLButtonElement | null
  const hostBtn = document.getElementById('lobby-host') as HTMLButtonElement | null
  const copyBtn = document.getElementById('lobby-copy') as HTMLButtonElement | null
  const joinBtn = document.getElementById('lobby-join') as HTMLButtonElement | null
  const soloBtn = document.getElementById('lobby-solo') as HTMLButtonElement | null
  const roomInput = document.getElementById('lobby-room-input') as HTMLInputElement | null
  const statusEl = document.getElementById('lobby-status') as HTMLDivElement | null

  const setStatus = (text: string, isErr = false) => {
    if (!statusEl) return
    statusEl.textContent = text
    statusEl.style.color = isErr ? '#ff9f94' : '#b8cbe0'
  }

  const syncPanelState = () => {
    if (mode === 'host') {
      setStatus(`HOSTING ROOM: ${room}`)
      if (copyBtn) copyBtn.disabled = false
    } else if (mode === 'client') {
      setStatus(`CONNECTED TO ROOM: ${room}`)
      if (copyBtn) copyBtn.disabled = false
    } else {
      setStatus('SOLO SESSION — HOST OR JOIN FRIENDS')
      if (copyBtn) copyBtn.disabled = true
    }
    if (soloBtn) soloBtn.style.display = mode === 'solo' ? 'none' : ''
  }

  const setOpen = (open: boolean) => {
    panel.classList.toggle('open', open)
    if (open) {
      syncPanelState()
      roomInput?.focus()
    }
  }

  openBtn.addEventListener('click', () => setOpen(!panel.classList.contains('open')))
  closeBtn?.addEventListener('click', () => setOpen(false))

  hostBtn?.addEventListener('click', () => {
    window.location.href = buildUrl('host', makeRoomCode())
  })

  copyBtn?.addEventListener('click', () => {
    if (mode === 'solo') return
    const invite = buildUrl('client', room)
    void navigator.clipboard?.writeText(invite).then(
      () => setStatus(`COPIED INVITE FOR ${room}`),
      () => setStatus(invite),
    )
  })

  const doJoin = () => {
    const parsed = parseRoomInput(roomInput?.value ?? '')
    if (!parsed) {
      setStatus('ENTER VALID ROOM CODE OR INVITE URL', true)
      return
    }
    window.location.href = buildUrl('client', parsed)
  }
  joinBtn?.addEventListener('click', doJoin)
  roomInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doJoin()
    else if (e.key === 'Escape') setOpen(false)
    e.stopPropagation()
  })

  soloBtn?.addEventListener('click', () => {
    window.location.href = buildUrl('solo')
  })

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && panel.classList.contains('open')) setOpen(false)
  })

  syncPanelState()
}
