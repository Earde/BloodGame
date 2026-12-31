# BloodGame — Living World Depth & Interactivity Contract (Loop v3.5)

> **Non-negotiable core rule:** *Quality over Quantity.* Every feature built in BloodGame ships **deep, reactive, interactive, and alive** — never as a static placeholder or hollow shell.

## 1. Zero Static Playable Props & Zero Fake Buildings Ever

1. **Zero static playable props:** Any gameplay-facing prop or entity placed in the playable world must carry meaningful state, environmental reactivity, and physical feedback/recovery.
   - *Example — Streetlamp:* Off during daytime, warms up smoothly at dusk, fully lit at night, casts warm ground light pool, can be shot **or** rammed down with sparks/flicker/impact audio, falls physically, stays dark, then auto-repairs after a cooldown and re-syncs with the current time of day.
2. **Zero fake buildings ever:** Never place hollow, unenterable gray-box or facade-only buildings anywhere in the world.
   - Every building that exists in the world **must** be 100% enterable and interactive (real interior, working or breakable/lockpickable door, openable containers/switches, interior lights, portal/distance-culled when far away for 60 FPS).
   - **Open-air interactive architectural structures** (Art Deco colonnades, covered patio pavilions, piers/boardwalks, kiosks/lifeguard towers, pergolas) fitted with `WorldClock`-reactive lights and interactive props satisfy **both** Zero Fake Buildings **and** rich `ref-01..03` streetscape density.
   - Horizons and vistas outside the playable street are framed strictly with **ocean, sandy beaches, stylized palms, rocks, hills/mountains, and dynamic sky** — never fake skyline boxes.
3. **Unique NPC identity:** Every NPC added to the world must have its own distinct 3D model/appearance, identity/archetype, schedule or reactive behavior, and interaction/reaction states — never soulless identical clones.
4. **Collider-to-GLB Spatial Anchor Parity:** Every Blood physics AABB, doorway opening, stepped planter, curb, and prop resting angle must match its rendered GLB bounds **1:1** — never split visual and collision offsets or hide floating/clipping geometry with ad-hoc renderer nudges.

## 2. Shared Deterministic Blood Primitives (`sim/`)

All systemic Living World state lives inside `sim/core/` primitives and isolated `sim/game/slices/<name>/` modules as fixed-capacity, zero-allocation deterministic state (`@budget(max_heap_allocs: 0)`):

### `WorldClock`
- Continuous `time_of_day: f32` in `[0.0, 24.0)` hours with deterministic `clock_rate: f32` (hours/sec).
- Derived phases:
  - **Day** (`06:30–17:00`) — lamps OFF, headlights OFF/low, crisp sunlit sky.
  - **Golden Hour** (`17:00–18:20`) — warm low sunset key light, cool cobalt shadow fill.
  - **Dusk** (`18:20–19:00`) — smooth `0 → 1` lamp warm-up & headlight activation ramp.
  - **Night** (`19:00–05:30`) — lamps ON (`1.0`), headlights ON, cool moonlit sky & strong selective bloom.
  - **Dawn** (`05:30–06:30`) — smooth `1 → 0` lamp cool-down ramp.
- Exposes deterministic debug/test override `sim_set_time_of_day(handle, hours_x100)` so Playwright scenarios can prove Day, Golden Hour, Dusk, and Night deterministically.

### `Interactable`
- Fixed-capacity registry of interactable world objects (doors, locks, safes, switches, containers, terminals).
- Tracks proximity radius, locked/unlocked/open state, break-in/interaction progress, prompt kind, and cooldown timer.
- Emits deterministic interaction feedback & SFX counters to `web/`.

### `Destructible + Repairable`
- Uniform lifecycle across props, lamps, glass, doors, and cover:
  - `INTACT` → `FALLING / DAMAGED` → `BROKEN` → `REPAIRING` → `INTACT`.
- Responds consistently to **vehicle ramming**, **gunfire/projectiles**, and **explosions**.
- Always tracks deterministic physics animation state (e.g. `fall_angle`, `fall_yaw`), flicker/blackout timers, `repair_delay`, and smooth recovery back to `INTACT` matching the current `WorldClock`.
- Emits monotonic deterministic SFX/VFX sequence counters (`sfx_crash_seq`, `sfx_shot_seq`, `sfx_spark_seq`, `sfx_repair_seq`, etc.).

### `EntityIdentity / Archetype`
- Every NPC, landmark, and interactive prop group carries an explicit archetype/variant ID, unique mesh reference, and reactive behavior state machine (never hardcoded generic copies).

## 3. Hybrid P2P World-State Sync (`sim/` + `web/src/engine/net.ts`)

1. **Unreliable/unordered `state` DataChannel (high frequency):** Compact binary snapshot carrying active players, vehicles, `WorldClock`, and compact dynamic/destructible object state (`state`, `fall_angle`, `bulb_intensity`).
2. **Reliable ordered `control` DataChannel (discrete events):** World-state event pings (`lamp_broken`, `lamp_repaired`, `door_opened`, `time_changed`) so Clients reliably trigger audio/VFX cues and never miss discrete state transitions. Late-joining peers hydrate immediately from the Host's authoritative snapshot.

## 4. Deep Feature Sizing & Sub-Slice Rule

- **Single-entity deep features** (e.g. Smart Streetlamp, Hydrant, Weapon Archetype, NPC Role, Menu Screen): complete in **1 deep vertical pass** including full lifecycle, reactivity, VFX, Web Audio SFX, P2P sync, unit tests, and state-transition filmstrip.
- **Multi-system deep features** (e.g. 100% Enterable Break-in Building with interior, lockpickable door, lootable cabinets, NPC occupant; or Heist/Mission flow): automatically decompose in Stage 1 (`docs/features/<NN>-<slug>.md`) into ordered **deep vertical sub-slices**. Each sub-slice must pass `pwsh -File verify.ps1` **and** all **4 fresh-context Quad Critics** before starting the next sub-slice.

## 5. Mandatory Verification Proof

No Living World feature passes verification unless its Playwright scenario proves **actual interactive state transitions** (never just static screenshots):
- Unit tests in sibling `*_tests.blood` (`sim/core/*_tests.blood`, `sim/game/slices/<name>/*_tests.blood`, `sim/game/world/world_tests.blood`) covering every state transition, edge case, recovery cooldown, and Host → Client snapshot round-trip.
- A **6-frame labeled filmstrip** (`04-filmstrip.png`) visually proving state progression across time (e.g., Day OFF → Night ON → Shoot/Ram → Falling/Broken → Repairing → Repaired & Re-lit).
- Deterministic telemetry & Web Audio SFX counter assertions matching every triggered interaction.

## 6. Loop v2.2 Core Invariants (Learned from Slice 1)

1. **No static polish props:** Never introduce unreactive dummy props (e.g., static bollards, crates, or barriers) during build or polish. Every placed roadside/playable prop MUST be interactive/destructible + repairable — or omitted.
2. **Shared pool-cap parity:** Every `THREE.InstancedMesh` pool MUST share one `POOL_CAP` constant between `makePool(..., POOL_CAP)` and its write guard (`if (idx < POOL_CAP)`) so zero instances are silently dropped.
3. **Single Client SFX path + distinct typed events:** Clients play discrete one-shot SFX **solely** from reliable `control` channel events (`skipDiscreteEvents = true` inside `audio.updateFromTelemetry()`), calling `audio.syncCounters()` on first snapshot (zero double-SFX!). Emit distinct typed events per prop class (never conflate `lamp_repaired` with `hydrant_repaired`/`prop_repaired`).
4. **Relative delta assertions:** P2P and scenario VFX checks MUST use `assertDeltaGreater(after, baseline, minDelta, label)` from `web/tests/lib/harness.mjs` — never static constants lower than the idle baseline count.
5. **Resource hygiene & zero-alloc render loop:** Dispose raw equirectangular HDRIs immediately after `pmrem.fromEquirectangular(...)`, dispose embedded GLB texture maps on `beforeunload`, pre-allocate `THREE.Color`/vector/status temporaries, and cache WASM `Float32Array` views keyed on `memory.buffer`.

## 7. Loop v5.1 Core Invariants (Learned from Benchmark Runs)

1. **Live Blood-emitted light & pool anchoring:** Dynamic lights (streetlamps, signage, beacons) and their ground light pools MUST be driven directly from Blood-emitted state so broken/off props immediately zero both `PointLight` and radial ground pool on the same frame. Never hardcode static light anchor coordinate arrays inside `environment.ts`.
2. **Client transient particle decay:** `world.apply_snapshot` MUST step slice-local transient VFX/particle systems (e.g., sparks, debris bursts) so client-side bursts animate and decay cleanly back to `0` instead of freezing between events.
3. **Two-phase P2P verification:** `verify-p2p.mjs` separates (Phase 1) open-area movement/drift convergence (`zeroAccidentalDriftBreaks`) from (Phase 2) live interaction/destruction sync, reliable discrete audio parity, and client particle decay (`activeSparks === 0`).
