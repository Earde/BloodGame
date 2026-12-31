// Tier 1 Protocol ABI — must match sim/core/abi.blood 1:1.
// Slot 13 (`flags_or_alpha`): bitmask (FLAG_* bits 0..3, slice-local bits 4..8)
// for solid/vehicle/box/prop meshes; normalized fade alpha [0.0, 1.0] for particle/decal meshes (MESH_SMOKE, MESH_SKID).

export const INSTANCE_STRIDE = 14
export const MAX_PLAYERS = 8
export const PLAYER_TELEMETRY_FLOATS = 6
export const SNAPSHOT_HEADER_FLOATS = 4
export const SNAPSHOT_PLAYER_FLOATS = 10

export const FLAG_NONE = 0
export const FLAG_EMISSIVE = 1
export const FLAG_SHINY = 2
export const FLAG_BRAKING = 4

export const INPUT_THROTTLE = 1
export const INPUT_BRAKE = 2
export const INPUT_LEFT = 4
export const INPUT_RIGHT = 8
export const INPUT_INTERACT = 16
export const INPUT_FIRE = 32
export const INPUT_ACTION_ALT = 64
export const INPUT_JUMP = 128
export const INPUT_CROUCH = 256
export const INPUT_RELOAD = 512
export const INPUT_WEAPON_CYCLE = 1024
export const INPUT_SLOT_1 = 2048
export const INPUT_SLOT_2 = 4096
export const INPUT_SLOT_3 = 8192
export const INPUT_SLOT_4 = 16384
