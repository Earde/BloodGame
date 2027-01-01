import type { P2PNet, WorldEvent } from '../engine/net'
import type { SimBridge, SimTelemetry } from '../engine/wasm'
import {
  WT_SFX_FURNITURE_BREAK_SEQ,
  WT_SFX_HYDRANT_BURST_SEQ,
  WT_SFX_LAMP_BREAK_SEQ,
  WT_SFX_PROP_REPAIR_SEQ,
  type BoulevardAudioEventKind,
} from '../slices/boulevard/audio'
import type { CharacterAudio } from '../slices/character/audio'
import {
  readFoliageEventPos,
  WT_SFX_FOLIAGE_BREAK,
  WT_SFX_FOLIAGE_RUSTLE,
  WT_SFX_ROCK_CHIP,
  type FoliageAudioEventKind,
} from '../slices/foliage/audio'
import {
  WT_SFX_ALARM_SEQ,
  WT_SFX_PUMP_EXPLODE_SEQ,
  WT_SFX_REFUEL_SEQ,
  WT_SFX_REGISTER_ROB_SEQ,
  type FuelAudioEventKind,
} from '../slices/fuel/audio'
import type { InteractionAudioEventKind } from '../slices/interactions/audio'
import type { SandboxAudio } from '../slices/sandbox/audio'
import {
  WT_APT_DOOR_OPEN,
  WT_SFX_APT_DOOR,
  WT_SFX_APT_INTERCOM,
  WT_SFX_APT_MAILBOX,
  WT_SFX_APT_SCONCE,
  WT_SFX_ATM_HACK,
  WT_SFX_BILLBOARD_SHATTER,
  WT_SFX_SHOP_DOOR,
  WT_SFX_SHOP_JUKEBOX,
  WT_SFX_SHOP_MARQUEE,
  WT_SFX_SHOP_REGISTER,
  WT_SFX_SKYLINE_REPAIR,
  WT_SHOP_DOOR_OPEN,
  WT_SHOP_JUKEBOX_ON,
  type SkylineAudioEventKind,
} from '../slices/skyline/audio'
import {
  WT_SFX_TRAFFIC_DISABLE,
  WT_SFX_TRAFFIC_HIJACK,
  WT_SFX_TRAFFIC_HORN,
  WT_SFX_TRAFFIC_SIREN,
  type TrafficAudioEventKind,
} from '../slices/traffic/audio'

export type { BoulevardAudioEventKind, FoliageAudioEventKind, FuelAudioEventKind, InteractionAudioEventKind, SkylineAudioEventKind, TrafficAudioEventKind }

const SKYLINE_EVENTS = new Set<string>([
  'billboard_shatter', 'atm_hack', 'skyline_repair',
  'shop_door_open', 'shop_door_close', 'shop_register', 'shop_jukebox_on', 'shop_jukebox_off', 'shop_marquee',
  'apt_door_open', 'apt_door_close', 'apt_intercom', 'apt_mailbox', 'apt_sconce',
])

export const ALLOWED_WORLD_EVENTS = [
  'wall_bump',
  'reset',
  'footstep',
  'jump',
  'land',
  'car_enter',
  'car_exit',
  'pistol_shot',
  'rifle_shot',
  'melee_swing',
  'reload',
  'lock_tick',
  'door_breach',
  'pickup',
  'lamp_break',
  'hydrant_burst',
  'prop_repair',
  'furniture_break',
  'pump_explode',
  'refuel',
  'register_rob',
  'alarm',
  'billboard_shatter',
  'atm_hack',
  'skyline_repair',
  'shop_door_open',
  'shop_door_close',
  'shop_register',
  'shop_jukebox_on',
  'shop_jukebox_off',
  'shop_marquee',
  'apt_door_open',
  'apt_door_close',
  'apt_intercom',
  'apt_mailbox',
  'apt_sconce',
  'traffic_horn',
  'traffic_siren',
  'traffic_hijack',
  'traffic_disable',
  'foliage_rustle',
  'foliage_break',
  'rock_chip',
] as const

export interface InteractionAudioSink {
  recordRemoteEvent: (kind: InteractionAudioEventKind) => void
}

export interface BoulevardAudioSink {
  recordRemoteEvent: (kind: BoulevardAudioEventKind) => void
}

export interface FuelAudioSink {
  recordRemoteEvent: (kind: FuelAudioEventKind) => void
}

export interface SkylineAudioSink {
  recordRemoteEvent: (kind: SkylineAudioEventKind) => void
}

export interface TrafficAudioSink {
  recordRemoteEvent: (kind: TrafficAudioEventKind) => void
}

export interface FoliageAudioSink {
  recordRemoteEvent: (kind: FoliageAudioEventKind, x?: number, z?: number) => void
}

export interface WorldEventBridge {
  syncFromTelemetry: (tel: SimTelemetry) => void
  drainHost: (tel: SimTelemetry) => void
  handleRemote: (ev: WorldEvent, sim: Pick<SimBridge, 'setTimeOfDay'>) => void
}

// World telemetry offsets emitted by sim/game/world/snapshot.blood (relative to BASE_TELEMETRY_FLOATS=24):
// [6]=footstep, [7]=jump, [8]=land, [10]=doorEnter, [11]=doorExit,
// [23]=pistolShot, [24]=rifleShot, [25]=meleeSwing, [26]=reload,
// [27]=lockTick, [28]=doorBreach, [29]=pickup.
const WT_FOOTSTEP = 6
const WT_JUMP = 7
const WT_LAND = 8
const WT_DOOR_ENTER = 10
const WT_DOOR_EXIT = 11
const WT_PISTOL_SHOT = 23
const WT_RIFLE_SHOT = 24
const WT_MELEE_SWING = 25
const WT_RELOAD = 26
const WT_LOCK_TICK = 27
const WT_DOOR_BREACH = 28
const WT_PICKUP = 29

function readWtSeq(wt: Float32Array | undefined, idx: number): number {
  return Math.round(wt?.[idx] ?? 0)
}

export function createWorldEventBridge(
  net: Pick<P2PNet, 'broadcastWorldEvent'>,
  sandboxAudio: Pick<SandboxAudio, 'recordRemoteEvent'>,
  charAudio: Pick<CharacterAudio, 'recordRemoteEvent'>,
  interactionAudio: InteractionAudioSink,
  boulevardAudio?: BoulevardAudioSink,
  fuelAudio?: FuelAudioSink,
  skylineAudio?: SkylineAudioSink,
  trafficAudio?: TrafficAudioSink,
  foliageAudio?: FoliageAudioSink,
): WorldEventBridge {
  let lastWallBump = 0
  let lastReset = 0
  let lastFootstep = 0
  let lastJump = 0
  let lastLand = 0
  let lastDoorEnter = 0
  let lastDoorExit = 0
  let lastPistolShot = 0
  let lastRifleShot = 0
  let lastMeleeSwing = 0
  let lastReload = 0
  let lastLockTick = 0
  let lastDoorBreach = 0
  let lastPickup = 0
  let lastLampBreak = 0
  let lastHydrantBurst = 0
  let lastPropRepair = 0
  let lastFurnitureBreak = 0
  let lastPumpExplode = 0
  let lastRefuel = 0
  let lastRegisterRob = 0
  let lastAlarm = 0
  let lastBillboardShatter = 0
  let lastAtmHack = 0
  let lastSkylineRepair = 0
  let lastShopDoor = 0
  let lastShopRegister = 0
  let lastShopJukebox = 0
  let lastShopMarquee = 0
  let lastAptDoor = 0
  let lastAptIntercom = 0
  let lastAptMailbox = 0
  let lastAptSconce = 0
  let lastTrafficHorn = 0
  let lastTrafficSiren = 0
  let lastTrafficHijack = 0
  let lastTrafficDisable = 0
  let lastFoliageRustle = 0
  let lastFoliageBreak = 0
  let lastRockChip = 0

  const emitSeq = (type: (typeof ALLOWED_WORLD_EVENTS)[number], prev: number, next: number, x?: number, z?: number): number => {
    if (next < prev) return next
    let cursor = prev
    const hasCoords = typeof x === 'number' && typeof z === 'number' && Number.isFinite(x) && Number.isFinite(z)
    while (cursor < next) {
      net.broadcastWorldEvent(hasCoords ? { type, seq: ++cursor, x, z } : { type, seq: ++cursor })
    }
    return cursor
  }

  return {
    syncFromTelemetry(tel) {
      lastWallBump = tel.sfx.wallBumpSeq
      lastReset = tel.sfx.resetSeq
      const wt = tel.worldTelemetry
      lastFootstep = readWtSeq(wt, WT_FOOTSTEP)
      lastJump = readWtSeq(wt, WT_JUMP)
      lastLand = readWtSeq(wt, WT_LAND)
      lastDoorEnter = readWtSeq(wt, WT_DOOR_ENTER)
      lastDoorExit = readWtSeq(wt, WT_DOOR_EXIT)
      lastPistolShot = readWtSeq(wt, WT_PISTOL_SHOT)
      lastRifleShot = readWtSeq(wt, WT_RIFLE_SHOT)
      lastMeleeSwing = readWtSeq(wt, WT_MELEE_SWING)
      lastReload = readWtSeq(wt, WT_RELOAD)
      lastLockTick = readWtSeq(wt, WT_LOCK_TICK)
      lastDoorBreach = readWtSeq(wt, WT_DOOR_BREACH)
      lastPickup = readWtSeq(wt, WT_PICKUP)
      lastLampBreak = readWtSeq(wt, WT_SFX_LAMP_BREAK_SEQ)
      lastHydrantBurst = readWtSeq(wt, WT_SFX_HYDRANT_BURST_SEQ)
      lastPropRepair = readWtSeq(wt, WT_SFX_PROP_REPAIR_SEQ)
      lastFurnitureBreak = readWtSeq(wt, WT_SFX_FURNITURE_BREAK_SEQ)
      lastPumpExplode = readWtSeq(wt, WT_SFX_PUMP_EXPLODE_SEQ)
      lastRefuel = readWtSeq(wt, WT_SFX_REFUEL_SEQ)
      lastRegisterRob = readWtSeq(wt, WT_SFX_REGISTER_ROB_SEQ)
      lastAlarm = readWtSeq(wt, WT_SFX_ALARM_SEQ)
      lastBillboardShatter = readWtSeq(wt, WT_SFX_BILLBOARD_SHATTER)
      lastAtmHack = readWtSeq(wt, WT_SFX_ATM_HACK)
      lastSkylineRepair = readWtSeq(wt, WT_SFX_SKYLINE_REPAIR)
      lastShopDoor = readWtSeq(wt, WT_SFX_SHOP_DOOR)
      lastShopRegister = readWtSeq(wt, WT_SFX_SHOP_REGISTER)
      lastShopJukebox = readWtSeq(wt, WT_SFX_SHOP_JUKEBOX)
      lastShopMarquee = readWtSeq(wt, WT_SFX_SHOP_MARQUEE)
      lastAptDoor = readWtSeq(wt, WT_SFX_APT_DOOR)
      lastAptIntercom = readWtSeq(wt, WT_SFX_APT_INTERCOM)
      lastAptMailbox = readWtSeq(wt, WT_SFX_APT_MAILBOX)
      lastAptSconce = readWtSeq(wt, WT_SFX_APT_SCONCE)
      lastTrafficHorn = readWtSeq(wt, WT_SFX_TRAFFIC_HORN)
      lastTrafficSiren = readWtSeq(wt, WT_SFX_TRAFFIC_SIREN)
      lastTrafficHijack = readWtSeq(wt, WT_SFX_TRAFFIC_HIJACK)
      lastTrafficDisable = readWtSeq(wt, WT_SFX_TRAFFIC_DISABLE)
      lastFoliageRustle = readWtSeq(wt, WT_SFX_FOLIAGE_RUSTLE)
      lastFoliageBreak = readWtSeq(wt, WT_SFX_FOLIAGE_BREAK)
      lastRockChip = readWtSeq(wt, WT_SFX_ROCK_CHIP)
    },
    drainHost(tel) {
      lastWallBump = emitSeq('wall_bump', lastWallBump, tel.sfx.wallBumpSeq)
      lastReset = emitSeq('reset', lastReset, tel.sfx.resetSeq)
      const wt = tel.worldTelemetry
      lastFootstep = emitSeq('footstep', lastFootstep, readWtSeq(wt, WT_FOOTSTEP))
      lastJump = emitSeq('jump', lastJump, readWtSeq(wt, WT_JUMP))
      lastLand = emitSeq('land', lastLand, readWtSeq(wt, WT_LAND))
      lastDoorEnter = emitSeq('car_enter', lastDoorEnter, readWtSeq(wt, WT_DOOR_ENTER))
      lastDoorExit = emitSeq('car_exit', lastDoorExit, readWtSeq(wt, WT_DOOR_EXIT))
      lastPistolShot = emitSeq('pistol_shot', lastPistolShot, readWtSeq(wt, WT_PISTOL_SHOT))
      lastRifleShot = emitSeq('rifle_shot', lastRifleShot, readWtSeq(wt, WT_RIFLE_SHOT))
      lastMeleeSwing = emitSeq('melee_swing', lastMeleeSwing, readWtSeq(wt, WT_MELEE_SWING))
      lastReload = emitSeq('reload', lastReload, readWtSeq(wt, WT_RELOAD))
      lastLockTick = emitSeq('lock_tick', lastLockTick, readWtSeq(wt, WT_LOCK_TICK))
      lastDoorBreach = emitSeq('door_breach', lastDoorBreach, readWtSeq(wt, WT_DOOR_BREACH))
      lastPickup = emitSeq('pickup', lastPickup, readWtSeq(wt, WT_PICKUP))
      lastLampBreak = emitSeq('lamp_break', lastLampBreak, readWtSeq(wt, WT_SFX_LAMP_BREAK_SEQ))
      lastHydrantBurst = emitSeq('hydrant_burst', lastHydrantBurst, readWtSeq(wt, WT_SFX_HYDRANT_BURST_SEQ))
      lastPropRepair = emitSeq('prop_repair', lastPropRepair, readWtSeq(wt, WT_SFX_PROP_REPAIR_SEQ))
      lastFurnitureBreak = emitSeq('furniture_break', lastFurnitureBreak, readWtSeq(wt, WT_SFX_FURNITURE_BREAK_SEQ))
      lastPumpExplode = emitSeq('pump_explode', lastPumpExplode, readWtSeq(wt, WT_SFX_PUMP_EXPLODE_SEQ))
      lastRefuel = emitSeq('refuel', lastRefuel, readWtSeq(wt, WT_SFX_REFUEL_SEQ))
      lastRegisterRob = emitSeq('register_rob', lastRegisterRob, readWtSeq(wt, WT_SFX_REGISTER_ROB_SEQ))
      lastAlarm = emitSeq('alarm', lastAlarm, readWtSeq(wt, WT_SFX_ALARM_SEQ))
      lastBillboardShatter = emitSeq('billboard_shatter', lastBillboardShatter, readWtSeq(wt, WT_SFX_BILLBOARD_SHATTER))
      lastAtmHack = emitSeq('atm_hack', lastAtmHack, readWtSeq(wt, WT_SFX_ATM_HACK))
      lastSkylineRepair = emitSeq('skyline_repair', lastSkylineRepair, readWtSeq(wt, WT_SFX_SKYLINE_REPAIR))
      const doorEv = (wt?.[WT_SHOP_DOOR_OPEN] ?? 0) > 0.5 ? 'shop_door_open' : 'shop_door_close'
      lastShopDoor = emitSeq(doorEv, lastShopDoor, readWtSeq(wt, WT_SFX_SHOP_DOOR))
      lastShopRegister = emitSeq('shop_register', lastShopRegister, readWtSeq(wt, WT_SFX_SHOP_REGISTER))
      const jukeEv = (wt?.[WT_SHOP_JUKEBOX_ON] ?? 0) > 0.5 ? 'shop_jukebox_on' : 'shop_jukebox_off'
      lastShopJukebox = emitSeq(jukeEv, lastShopJukebox, readWtSeq(wt, WT_SFX_SHOP_JUKEBOX))
      lastShopMarquee = emitSeq('shop_marquee', lastShopMarquee, readWtSeq(wt, WT_SFX_SHOP_MARQUEE))
      const aptDoorEv = (wt?.[WT_APT_DOOR_OPEN] ?? 0) > 0.5 ? 'apt_door_open' : 'apt_door_close'
      lastAptDoor = emitSeq(aptDoorEv, lastAptDoor, readWtSeq(wt, WT_SFX_APT_DOOR))
      lastAptIntercom = emitSeq('apt_intercom', lastAptIntercom, readWtSeq(wt, WT_SFX_APT_INTERCOM))
      lastAptMailbox = emitSeq('apt_mailbox', lastAptMailbox, readWtSeq(wt, WT_SFX_APT_MAILBOX))
      lastAptSconce = emitSeq('apt_sconce', lastAptSconce, readWtSeq(wt, WT_SFX_APT_SCONCE))
      lastTrafficHorn = emitSeq('traffic_horn', lastTrafficHorn, readWtSeq(wt, WT_SFX_TRAFFIC_HORN))
      lastTrafficSiren = emitSeq('traffic_siren', lastTrafficSiren, readWtSeq(wt, WT_SFX_TRAFFIC_SIREN))
      lastTrafficHijack = emitSeq('traffic_hijack', lastTrafficHijack, readWtSeq(wt, WT_SFX_TRAFFIC_HIJACK))
      lastTrafficDisable = emitSeq('traffic_disable', lastTrafficDisable, readWtSeq(wt, WT_SFX_TRAFFIC_DISABLE))
      const [fx, fz] = readFoliageEventPos(tel)
      lastFoliageRustle = emitSeq('foliage_rustle', lastFoliageRustle, readWtSeq(wt, WT_SFX_FOLIAGE_RUSTLE), fx, fz)
      lastFoliageBreak = emitSeq('foliage_break', lastFoliageBreak, readWtSeq(wt, WT_SFX_FOLIAGE_BREAK), fx, fz)
      lastRockChip = emitSeq('rock_chip', lastRockChip, readWtSeq(wt, WT_SFX_ROCK_CHIP), fx, fz)
    },
    handleRemote(ev, sim) {
      if (ev.type === 'wall_bump' || ev.type === 'reset') {
        sandboxAudio.recordRemoteEvent(ev.type)
      } else if (ev.type === 'footstep' || ev.type === 'jump' || ev.type === 'land') {
        charAudio.recordRemoteEvent(ev.type)
      } else if (ev.type === 'car_enter') {
        charAudio.recordRemoteEvent('car_door', true)
      } else if (ev.type === 'car_exit') {
        charAudio.recordRemoteEvent('car_door', false)
      } else if (
        ev.type === 'pistol_shot'
        || ev.type === 'rifle_shot'
        || ev.type === 'melee_swing'
        || ev.type === 'reload'
        || ev.type === 'lock_tick'
        || ev.type === 'door_breach'
        || ev.type === 'pickup'
      ) {
        interactionAudio.recordRemoteEvent(ev.type)
      } else if (ev.type === 'lamp_break' || ev.type === 'hydrant_burst' || ev.type === 'prop_repair' || ev.type === 'furniture_break') {
        boulevardAudio?.recordRemoteEvent(ev.type)
      } else if (ev.type === 'pump_explode' || ev.type === 'refuel' || ev.type === 'register_rob' || ev.type === 'alarm') {
        fuelAudio?.recordRemoteEvent(ev.type)
      } else if (SKYLINE_EVENTS.has(ev.type)) {
        skylineAudio?.recordRemoteEvent(ev.type as SkylineAudioEventKind)
      } else if (ev.type === 'traffic_horn' || ev.type === 'traffic_siren' || ev.type === 'traffic_hijack' || ev.type === 'traffic_disable') {
        trafficAudio?.recordRemoteEvent(ev.type)
      } else if (ev.type === 'foliage_rustle' || ev.type === 'foliage_break' || ev.type === 'rock_chip') {
        foliageAudio?.recordRemoteEvent(ev.type, 'x' in ev ? ev.x : undefined, 'z' in ev ? ev.z : undefined)
      } else if (ev.type === 'time_changed' && 'timeOfDay' in ev) {
        sim.setTimeOfDay(ev.timeOfDay)
      }
    },
  }
}
