import type * as THREE from 'three'

declare const __BLOODGAME_BUILD__: string | undefined

const BUILD_VER_KEY = 'bloodgame-build-ver'
const RELOADED_FOR_KEY = 'bloodgame-reloaded-for'
const KEY_PREFIX = 'bloodgame-'
const POLL_INTERVAL_MS = 60_000
const VISIBILITY_THROTTLE_MS = 15_000

export const BUILD_VERSION =
  typeof __BLOODGAME_BUILD__ === 'string' && __BLOODGAME_BUILD__.length > 0
    ? __BLOODGAME_BUILD__
    : 'dev'

export function withBuildVersion(url: string): string {
  if (BUILD_VERSION === 'dev' || !url) return url
  if (/^(data:|blob:|https?:)/i.test(url)) return url
  if (/[?&]v=/.test(url)) return url
  return `${url}${url.includes('?') ? '&' : '?'}v=${encodeURIComponent(BUILD_VERSION)}`
}

export function installVersionedUrlModifier(manager: THREE.LoadingManager): void {
  manager.setURLModifier((url) => withBuildVersion(url))
}

export async function purgeBrowserCaches(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations()
      await Promise.all(regs.map((r) => r.unregister()))
    }
  } catch {
    // Ignore restricted storage/worker contexts
  }
  try {
    if (typeof window !== 'undefined' && 'caches' in window) {
      const keys = await window.caches.keys()
      await Promise.all(keys.map((k) => window.caches.delete(k)))
    }
  } catch {
    // Ignore restricted cache contexts
  }
}

function clearPrefixedStorage(storage: Storage): void {
  const toRemove: string[] = []
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i)
    if (key && key.startsWith(KEY_PREFIX) && key !== RELOADED_FOR_KEY) {
      toRemove.push(key)
    }
  }
  for (const key of toRemove) storage.removeItem(key)
}

export function resetClientStateIfUpdated(): void {
  if (BUILD_VERSION === 'dev') return
  if (typeof navigator !== 'undefined' && navigator.webdriver) return
  try {
    const prev = window.localStorage.getItem(BUILD_VER_KEY)
    if (prev !== BUILD_VERSION) {
      clearPrefixedStorage(window.localStorage)
      clearPrefixedStorage(window.sessionStorage)
      window.localStorage.setItem(BUILD_VER_KEY, BUILD_VERSION)
      void purgeBrowserCaches()
    }
  } catch {
    // Ignore storage quota/privacy mode failures
  }
}

export function clearStoredBuildVersion(): void {
  try {
    window.localStorage.removeItem(BUILD_VER_KEY)
  } catch {
    // Ignore
  }
}

export function startUpdateWatcher(onUpdate: (nextVer: string) => void): () => void {
  if (BUILD_VERSION === 'dev') return () => {}
  if (typeof navigator !== 'undefined' && navigator.webdriver) return () => {}
  const host = typeof window !== 'undefined' ? window.location.hostname : ''
  if (!host || host === 'localhost' || host === '127.0.0.1') return () => {}

  let stopped = false
  let lastCheckMs = Date.now()
  const check = async (): Promise<void> => {
    if (stopped) return
    lastCheckMs = Date.now()
    try {
      const res = await fetch(`/health?t=${Date.now()}`, { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as { buildVer?: string; assetCacheVer?: string }
      const remoteVer = data.buildVer || data.assetCacheVer
      if (!remoteVer || remoteVer === 'v1' || remoteVer === BUILD_VERSION) return
      if (window.sessionStorage.getItem(RELOADED_FOR_KEY) === remoteVer) return
      window.sessionStorage.setItem(RELOADED_FOR_KEY, remoteVer)
      onUpdate(remoteVer)
    } catch {
      // Offline / transient network error — retry on next cycle
    }
  }

  const onVisibility = (): void => {
    if (document.visibilityState !== 'visible') return
    if (Date.now() - lastCheckMs < VISIBILITY_THROTTLE_MS) return
    void check()
  }

  const timer = window.setInterval(() => { void check() }, POLL_INTERVAL_MS)
  document.addEventListener('visibilitychange', onVisibility)
  return () => {
    stopped = true
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibility)
  }
}
