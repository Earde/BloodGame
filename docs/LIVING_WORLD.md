# BloodGame — Living World Depth & Interactivity Contract (Loop v5.4)

> **Quality over Quantity.** Every feature ships **deep, reactive, interactive, and alive** — never a static placeholder or hollow shell.

## 1. Zero Static Props, Zero Fake Buildings & Anchor Parity
1. **Zero static playable props:** Every gameplay-facing prop carries state, context reactivity, and physical feedback/recovery (e.g., streetlamp: off day -> dusk ramp -> night pool -> shoot/ram down with sparks & audio -> dark -> auto-repair re-synced to `WorldClock`).
2. **Zero fake buildings ever:** No hollow/unenterable shells anywhere. Every building is 100% enterable (real interior, working/breakable door, containers/switches, lights, distance-culled). Pair with open-air interactive structures (colonnades, pavilions, boardwalks, kiosks, pergolas). Exterior vistas use ocean, sand, palms, rocks, hills, and sky — never fake skyline boxes.
3. **Unique NPC identity:** Distinct 3D model, archetype, schedule/reactions, and interaction states — zero soulless clones.
4. **Collider-to-GLB 1:1 parity:** Blood AABBs, doorways (`>= 0.45 m` clearance), planters, curbs, and resting angles match rendered GLB bounds 1:1 (zero split visual/physics offsets).

## 2. Shared Deterministic Blood Primitives (`sim/core/`)
All Living World state is fixed-capacity, zero-allocation (`@budget(max_heap_allocs: 0)`):

- **`WorldClock`** (`time_of_day` in `[0, 24)`, `sim_set_time_of_day(handle, hours_x100)`):
  | Phase | Hours | Key Light & Sky | Emissives |
  | --- | --- | --- | --- |
  | **Day** | `06:30–17:00` | `#fff2d6` high, bright coastal blue `#5fa8eb` | **OFF** (`0.0`) |
  | **Golden Hour** | `17:00–18:20` | `#ffd096` low, cobalt fill `#7bb6f0` | Warm-up near end |
  | **Dusk** | `18:20–19:00` | `#ff8f5c` fading `2.0 -> 0.5`, lavender-peach sky | `0.0 -> 1.0` ramp |
  | **Night** | `19:00–05:30` | Moon `#8fb4ff` (`0.55–0.85`), indigo fill `#2a3f66` | **ON** (`1.0`, `#ffcf86` pools) |
  | **Dawn** | `05:30–06:30` | `#ffb482` rising `0.5 -> 2.4` | `1.0 -> 0.0` ramp |
- **`Interactable`:** Proximity, locked/open state, progress, prompt kind, cooldown, SFX/VFX counters.
- **`Destructible + Repairable`:** `INTACT -> FALLING/DAMAGED -> BROKEN -> REPAIRING -> INTACT`; responds to ramming, gunfire, and explosions; tracks `fall_angle`/`fall_yaw`, flicker, `repair_delay`, and monotonic SFX/VFX seq counters.
- **`EntityIdentity`:** Explicit archetype/variant ID, unique mesh, reactive behavior.

## 3. Hybrid P2P World Sync (`web/src/engine/net.ts`)
- **Unreliable `state` channel:** High-frequency compact snapshot (players, vehicles, `WorldClock`, compact dynamic/destructible states).
- **Reliable `control` channel:** Discrete ordered events (`lamp_broken`, `lamp_repaired`, `door_opened`, `time_changed`) so Clients play SFX/VFX reliably. Late-joiners hydrate from the Host snapshot.

## 4. Deep Feature Sizing & Verification Proof
- **Single-entity features:** 1 deep vertical pass (lifecycle, reactivity, VFX, audio, P2P, tests, filmstrip).
- **Multi-system features:** Decompose in Stage 1 into ordered deep vertical sub-slices — each passes `verify.ps1` + all 4 Quad Critics before starting the next.
- **Proof required:** Sibling `*_tests.blood` (all transitions, edge cases, recovery, snapshot round-trip) + labeled **6-frame filmstrip** (`04-filmstrip.png`, `48px` footer) + deterministic telemetry/audio assertions (`assertDeltaGreater`).

## 5. Core Invariants (Loop v5.4)
1. **No static polish props & zero TS-only playable obstacles:** Any added roadside/playable prop is interactive/destructible + repairable — or omitted. Never place uncollided TS-only raised props inside playable bounds (enforced by `verify-resources.mjs`).
2. **Shared pool-cap parity:** One `POOL_CAP` constant shared between `makePool(..., POOL_CAP)` and its write guard.
3. **Single Client SFX path + typed events:** Clients fire discrete one-shot SFX **only** from reliable `control` events (`skipDiscreteEvents = true` in `updateFromTelemetry()`, `syncCounters()` on first snapshot). Never conflate event classes across props.
4. **Relative delta assertions:** Use `assertDeltaGreater(after, baseline, minDelta, label)` — never hardcoded idle assumptions.
5. **Live Blood-emitted light/pool anchoring:** Dynamic lights and ground pools read strictly from Blood-emitted state so broken/off props zero both `PointLight` and radial ground pool same-frame. Never hardcode static light coordinate arrays in `environment.ts`.
6. **Client transient particle decay:** `world.apply_snapshot` steps slice-local transient VFX/sparks so client bursts animate and decay cleanly to `0`.
7. **Two-phase P2P verification:** `verify-p2p.mjs` separates Phase 1 open-area convergence (`zeroAccidentalDriftBreaks`) from Phase 2 live interaction/destruction sync, audio parity, and client particle decay (`activeSparks === 0`).
8. **Resource hygiene & zero-alloc:** Dispose raw HDRIs right after `pmrem.fromEquirectangular`, dispose GLB maps on `beforeunload`, pre-allocate temporaries, cache WASM `Float32Array` views keyed on `memory.buffer`.
9. **Automated Boulevard↔Feature spatial clearance:** `sim/game/world/spatial_tests.blood` verifies zero overlap between every boulevard prop (lamps, hydrants, palms, pavilions, benches, bollards) and every feature apron/building footprint without introducing cross-slice imports.
10. **Multi-slice local light cap & `LOD1` reclamation:** `web/tests/verify-architecture.mjs` enforces the combined `createLocalLightManager` active PointLight cap across all slices (`medium <= 6`, `high <= 10`; backdrop/skyline emissives use `FLAG_EMISSIVE` + AgX bloom with `+0` PointLights). Whenever `lowTwoCar` triangles exceed **`85%`** of `presets.low.maxTriangles` (`255k / 300k`), mandatory `*_lod1.glb` variants (`export_lod1_glb`) must reclaim headroom on `low` tier.
