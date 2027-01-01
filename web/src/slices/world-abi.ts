// Tier 2 World ABI — must match sim/game/world/abi.blood 1:1.

export const TELEMETRY_FLOATS = 110
export const SNAPSHOT_MAGIC = 1351.0
export const SNAPSHOT_CLOCK_OFFSET = 84
export const SNAPSHOT_FX_OFFSET = 86
export const SNAPSHOT_CHAR_OFFSET = 92
export const SNAPSHOT_CHAR_SFX_OFFSET = 172
export const SNAPSHOT_INV_OFFSET = 180
export const SNAPSHOT_WORLD_INT_OFFSET = 228
export const SNAPSHOT_BOULEVARD_OFFSET = 244
export const SNAPSHOT_FUEL_OFFSET = 340
export const SNAPSHOT_SKYLINE_OFFSET = 368
export const SNAPSHOT_TRAFFIC_OFFSET = 412
export const SNAPSHOT_FOLIAGE_OFFSET = 484
export const SNAPSHOT_FLOATS = 528
export const MAX_INSTANCES = 2048

export const MESH_BOX = 0
export const MESH_CAR = 2
export const MESH_CHARACTER = 4
export const MESH_SMOKE = 8
export const MESH_ROAD = 10
export const MESH_STASH_HOUSE = 12
export const MESH_SECURITY_DOOR = 14
export const MESH_STASH_CRATE = 16
export const MESH_WEAPON_PICKUP = 18
export const MESH_SPARK = 20
export const MESH_SKID = 22
export const MESH_SIDEWALK = 24
export const MESH_STREETLAMP = 26
export const MESH_HYDRANT = 28
export const MESH_PALM = 30
export const MESH_SEAWALL = 32
export const MESH_WATER_SPRAY = 34
export const MESH_PAVILION = 36
export const MESH_BENCH = 38
export const MESH_BOLLARD = 40
export const MESH_FUEL_STORE = 42
export const MESH_FUEL_CANOPY = 44
export const MESH_FUEL_PUMP = 46
export const MESH_FUEL_DOOR = 48
export const MESH_FIREBALL = 50
export const MESH_DECO_HOTEL = 52
export const MESH_DECO_TOWER = 54
export const MESH_DECO_PLANTER = 56
export const MESH_NEON_BILLBOARD = 58
export const MESH_HOTEL_ATM = 60
export const MESH_VICE_CRUISER = 62
export const MESH_VCPD_CRUISER = 64
export const MESH_COASTAL_SHRUB = 66
export const MESH_COASTAL_FERN = 68
export const MESH_COASTAL_HEDGE = 70
export const MESH_LIMESTONE_BOULDER = 72
export const MESH_LEAF_BURST = 74
export const MESH_ROCK_CHIP = 76
export const MESH_ROCK_DUST = 78
export const MESH_ROCK_SPARK = 80
export const MESH_COASTAL_SHOP = 82
export const MESH_COASTAL_SHOP_DOOR = 84
export const MESH_CORAL_PALMS_APT = 86
export const MESH_CORAL_PALMS_DOOR = 88

// Slice-local instance flags (slot 13 bits 4..7) mirrored with shop.blood / apartments.blood:
// FLAG_SHOP_JUKEBOX_ON/FLAG_APT_INTERCOM_ACTIVE = 16, FLAG_*_INTACT = 32,
// FLAG_*_TRANSITION = 64, FLAG_SHOP_REGISTER_CD/FLAG_APT_MAILBOX_CD = 128
