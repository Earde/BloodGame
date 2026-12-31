import { Vector3 } from 'three'
import {
  INPUT_ACTION_ALT,
  INPUT_BRAKE,
  INPUT_CROUCH,
  INPUT_FIRE,
  INPUT_INTERACT,
  INPUT_JUMP,
  INPUT_LEFT,
  INPUT_RELOAD,
  INPUT_RIGHT,
  INPUT_SLOT_1,
  INPUT_SLOT_2,
  INPUT_SLOT_3,
  INPUT_SLOT_4,
  INPUT_THROTTLE,
  INPUT_WEAPON_CYCLE,
} from '../engine/abi'
import { sampleCanvasStats } from '../engine/canvas-stats'
import type {
  DebugAudioTelemetry,
  InstallDebugApiOptions,
  KeyboardControlsOptions,
} from './debug-types'
import { isQualityTier } from './hud'

export type {
  BoulevardAudioCounts,
  CharacterAudioTelemetry,
  DebugAudioTelemetry,
  DebugTelemetry,
  FuelAudioCounts,
  GameDebugApi,
  InstallDebugApiOptions,
  InteractionAudioTelemetry,
  KeyboardControlsOptions,
  LookDevShotDescriptor,
  LookDevShots,
  LookDevSubject,
  SkylineAudioCounts,
  TrafficAudioCounts,
  FoliageAudioCounts,
} from './debug-types'

export const TIME_PRESETS = [13.0, 17.6, 18.6, 21.5] as const

export function createWorkerTicker(intervalMs: number, onTick: () => void): () => void {
  const code = `const id = setInterval(() => postMessage(0), ${intervalMs}); self.onmessage = () => clearInterval(id);`
  const blob = new Blob([code], { type: 'application/javascript' })
  const url = URL.createObjectURL(blob)
  const worker = new Worker(url)
  worker.onmessage = onTick
  return () => {
    worker.postMessage(1)
    worker.terminate()
    URL.revokeObjectURL(url)
  }
}

export function bindKeyboardControls(opts: KeyboardControlsOptions): {
  readInputBits: () => number
  dispose: () => void
} {
  const pressedKeys = new Set<string>()
  let mouseFire = false
  const fireTarget = opts.canvas ?? (typeof document !== 'undefined' ? document.getElementById('scene') : null)
  const normKey = (e: KeyboardEvent) => (e.code === 'Space' ? 'space' : e.key.toLowerCase())
  const onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement | null)?.tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA') return
    opts.onUnlockAudio()
    const k = normKey(e)
    if (k === 'space' || k === 'arrowup' || k === 'arrowdown' || k === 'arrowleft' || k === 'arrowright') {
      e.preventDefault()
    }
    pressedKeys.add(k)
    if (k === 'r' && opts.mode !== 'client') opts.onReset()
    else if (k === 't' && opts.mode !== 'client') opts.onCycleTime()
    else if (k === 'm') opts.onToggleMute()
  }
  const onKeyUp = (e: KeyboardEvent) => pressedKeys.delete(normKey(e))
  const onMouseDown = (e: MouseEvent) => {
    if (e.button !== 0) return
    opts.onUnlockAudio()
    mouseFire = true
  }
  const onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) mouseFire = false
  }
  const onBlur = () => {
    pressedKeys.clear()
    mouseFire = false
  }
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  fireTarget?.addEventListener('mousedown', onMouseDown)
  window.addEventListener('mouseup', onMouseUp)
  window.addEventListener('blur', onBlur)
  return {
    readInputBits: () => {
      let bits = 0
      if (pressedKeys.has('w') || pressedKeys.has('arrowup')) bits |= INPUT_THROTTLE
      if (pressedKeys.has('s') || pressedKeys.has('arrowdown')) bits |= INPUT_BRAKE
      if (pressedKeys.has('a') || pressedKeys.has('arrowleft')) bits |= INPUT_LEFT
      if (pressedKeys.has('d') || pressedKeys.has('arrowright')) bits |= INPUT_RIGHT
      if (pressedKeys.has('e')) bits |= INPUT_INTERACT
      if (pressedKeys.has('f') || mouseFire) bits |= INPUT_FIRE
      if (pressedKeys.has('shift')) bits |= INPUT_ACTION_ALT
      if (pressedKeys.has('space')) bits |= INPUT_JUMP
      if (pressedKeys.has('c')) bits |= INPUT_CROUCH
      if (pressedKeys.has('g')) bits |= INPUT_RELOAD
      if (pressedKeys.has('q')) bits |= INPUT_WEAPON_CYCLE
      if (pressedKeys.has('1')) bits |= INPUT_SLOT_1
      if (pressedKeys.has('2')) bits |= INPUT_SLOT_2
      if (pressedKeys.has('3')) bits |= INPUT_SLOT_3
      if (pressedKeys.has('4')) bits |= INPUT_SLOT_4
      return bits
    },
    dispose: () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      fireTarget?.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mouseup', onMouseUp)
      window.removeEventListener('blur', onBlur)
    },
  }
}

export function installDebugApi(opts: InstallDebugApiOptions): void {
  const { mode, renderer, camera, sim, net, audio, pipeline, tmpTel, renderFrame, snapshotTelemetry } = opts
  const tmpProj = new Vector3()
  window.__GAME_DEBUG__ = {
    ready: true,
    setPaused: (next) => opts.setPaused(next),
    setInput: (bits) => opts.setForcedInput(bits),
    setTimeOfDay(hours) {
      sim.setTimeOfDay(hours)
      if (mode === 'host') {
        net.broadcastWorldEvent({ type: 'time_changed', timeOfDay: hours })
        net.broadcastSnapshot(sim.writeSnapshotBytes())
      }
      renderFrame()
      return snapshotTelemetry()
    },
    setQuality(tier) {
      if (isQualityTier(tier)) opts.applyQuality(tier)
      renderFrame()
      return snapshotTelemetry()
    },
    getQuality: opts.getQuality,
    setRenderMode(nextMode) { pipeline.setRenderMode(nextMode); renderFrame(); return snapshotTelemetry() },
    setCalibrationRig(visible, x, y, z) { pipeline.setCalibrationRig(visible, x, y, z); renderFrame(); return snapshotTelemetry() },
    addPlayer(playerId) { sim.addPlayer(playerId); renderFrame(); return snapshotTelemetry() },
    removePlayer(playerId) { sim.removePlayer(playerId); renderFrame(); return snapshotTelemetry() },
    reset(seed = 42) { opts.doReset(seed); return snapshotTelemetry() },
    stepTicks(bits, count, dtMs = 16) {
      for (let i = 0; i < count; i++) {
        sim.step(bits, dtMs)
        sim.readTelemetryInto(tmpTel)
        audio.updateFromTelemetry(tmpTel, mode === 'client')
        opts.onStepTelemetry?.(tmpTel)
      }
      renderFrame()
      return snapshotTelemetry()
    },
    setCamera(pos, target, fov) {
      opts.setManualCamera(true)
      camera.position.set(pos[0], pos[1], pos[2])
      if (typeof fov === 'number' && Number.isFinite(fov) && fov > 10 && fov < 140) {
        camera.fov = fov
        camera.updateProjectionMatrix()
      }
      camera.lookAt(target[0], target[1], target[2])
      renderFrame()
      return snapshotTelemetry()
    },
    useChaseCamera() { opts.setManualCamera(false); renderFrame(); return snapshotTelemetry() },
    getTelemetry: snapshotTelemetry,
    getAudioTelemetry: () => {
      const base: DebugAudioTelemetry = audio.getTelemetry()
      if (opts.getCharacterAudioTelemetry) base.character = opts.getCharacterAudioTelemetry()
      if (opts.getInteractionAudioTelemetry) base.interactions = opts.getInteractionAudioTelemetry()
      if (opts.getBoulevardAudioTelemetry) base.boulevard = opts.getBoulevardAudioTelemetry()
      if (opts.getFuelAudioTelemetry) base.fuel = opts.getFuelAudioTelemetry()
      if (opts.getSkylineAudioTelemetry) base.skyline = opts.getSkylineAudioTelemetry()
      if (opts.getTrafficAudioTelemetry) base.traffic = opts.getTrafficAudioTelemetry()
      if (opts.getFoliageAudioTelemetry) base.foliage = opts.getFoliageAudioTelemetry()
      return base
    },
    getPlayers: () => sim.readAllPlayers(),
    getNetStatus: () => net.getStatus(),
    getLookDevSubject() {
      const tel = sim.readTelemetry()
      const onFoot = (tel.worldTelemetry?.[0] ?? 1) < 0.5
      const px = tel.vehicle.x
      const py = tel.vehicle.y
      const pz = tel.vehicle.z
      if (onFoot) {
        return {
          label: 'protagonist',
          center: [px, py + 0.86, pz],
          halfExtents: [0.44, 0.86, 0.40],
          groundExtent: 5.5,
        }
      }
      return {
        label: 'vehicle',
        center: [px, py + 0.6, pz],
        halfExtents: [0.95, 0.52, 2.15],
        groundExtent: 6.0,
      }
    },
    getLookDevShots() {
      const tel = sim.readTelemetry()
      const onFoot = (tel.worldTelemetry?.[0] ?? 1) < 0.5
      const px = tel.vehicle.x
      const py = tel.vehicle.y
      const pz = tel.vehicle.z
      const yaw = tel.vehicle.yaw
      const fwdX = -Math.sin(yaw)
      const fwdZ = -Math.cos(yaw)
      const rightX = Math.cos(yaw)
      const rightZ = -Math.sin(yaw)
      if (onFoot) {
        return {
          hero: {
            timeOfDay: 17.6,
            fov: 58,
            pos: [px + 6.8, py + 2.05, pz + 5.2],
            target: [px - 6.2, py + 1.65, pz - 2.6],
          },
          chase: {
            timeOfDay: 17.6,
            fov: 56,
            pos: [px - fwdX * 4.1 - rightX * 1.45, py + 1.78, pz - fwdZ * 4.1 - rightZ * 1.45],
            target: [px + fwdX * 2.2 + rightX * 0.75, py + 1.02, pz + fwdZ * 2.2 + rightZ * 0.75],
          },
          overview: {
            timeOfDay: 17.6,
            fov: 58,
            pos: [px + 2.5, py + 11.8, pz + 22.0],
            target: [px + 2.0, py + 1.0, pz - 16.0],
          },
          closeup: {
            timeOfDay: 17.6,
            fov: 50,
            pos: [px + fwdX * 4.7 - rightX * 2.15, py + 1.56, pz + fwdZ * 4.7 - rightZ * 2.15],
            target: [px + fwdX * 0.35 + rightX * 0.35, py + 0.88, pz + fwdZ * 0.35 + rightZ * 0.35],
          },
          night: {
            timeOfDay: 21.5,
            fov: 54,
            pos: [px - fwdX * 7.8 + rightX * 2.8, py + 1.95, pz - fwdZ * 7.8 + rightZ * 2.8],
            target: [px - 3.6, py + 1.15, pz - 4.2],
          },
        }
      }
      return {
        hero: {
          timeOfDay: 17.6,
          fov: 56,
          pos: [px + fwdX * 4.8 + rightX * 3.1, 1.42, pz + fwdZ * 4.8 + rightZ * 3.1],
          target: [px + fwdX * 1.1 + rightX * 0.25, 0.85, pz + fwdZ * 1.1 + rightZ * 0.25],
        },
        chase: {
          timeOfDay: 17.6,
          fov: 56,
          pos: [px - fwdX * 6.4 + rightX * 3.6, 1.90, pz - fwdZ * 6.4 + rightZ * 3.6],
          target: [px + fwdX * 2.8 + rightX * 0.9, 0.88, pz + fwdZ * 2.8 + rightZ * 0.9],
        },
        overview: {
          timeOfDay: 17.6,
          fov: 56,
          pos: [px + 12.0, 10.5, pz + 20.0],
          target: [px, 0.9, pz - 6.0],
        },
        closeup: {
          timeOfDay: 17.6,
          fov: 56,
          pos: [px - fwdX * 3.8 + rightX * 3.0, 0.95, pz - fwdZ * 3.8 + rightZ * 3.0],
          target: [px - fwdX * 0.2, 0.65, pz - fwdZ * 0.2],
        },
        night: {
          timeOfDay: 21.5,
          fov: 56,
          pos: [-14.5, 11.5, 34.0],
          target: [6.5, 1.2, -10.0],
        },
      }
    },
    sampleCanvasStats: () => { renderFrame(); return sampleCanvasStats(renderer) },
    projectWorldPoint(x, y, z) {
      camera.updateMatrixWorld()
      tmpProj.set(x, y, z).project(camera)
      const round4 = (v: number) => {
        const r = Math.round(v * 10000) / 10000
        return r === 0 ? 0 : r
      }
      const inFront = tmpProj.z >= -1 && tmpProj.z <= 1
      const inFrame = inFront && Math.abs(tmpProj.x) <= 0.96 && Math.abs(tmpProj.y) <= 0.96
      return {
        ndcX: round4(tmpProj.x),
        ndcY: round4(tmpProj.y),
        ndcZ: round4(tmpProj.z),
        inFront,
        inFrame,
      }
    },
  }
}
