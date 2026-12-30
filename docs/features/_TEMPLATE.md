# Feature Spec: <Feature Title>

- **Slug:** `<nn-feature-slug>`
- **Status:** `Draft | In Build | In Critic Review | Approved`
- **Owner Loop:** `.agents/skills/bloodgame-feature-loop/SKILL.md` (Loop v3.3)

## 1. Player Fantasy & Goal
What should the player **feel**, **see**, and **do**? Why is this deeply interactive, fun, and unmistakably GTA-style Stylized PBR rather than generic or static?

## 1.2. Reuse-First Architecture Audit (`docs/ARCHITECTURE.md` + `docs/CODEBASE_MAP.json`)
- **Existing primitives reused:**
  - `sim/core/`: (list exact modules/symbols, e.g., `Destructible`, `WorldClock`, `EntityIdentity`, `FloatCursor`, `Ray2`)
  - `web/src/engine/`: (e.g., `pool.ts`, `materials.ts`, `shader-utils.ts`, `audio-synth.ts`, `slice.ts`)
  - `assets/scripts/lib/`: (e.g., `blender_utils.py`, `pbr_materials.py`)
- **New slice directories & disjoint ownership:**
  - Blood slice: `sim/game/slices/<name>/` (owner: `Blood Sim & P2P Specialist`)
  - Asset slice: `assets/scripts/slices/<name>/` (owner: `Asset Specialist`)
  - Web slice: `web/src/slices/<name>/` (owner: `Lighting/VFX Specialist`)
- **Composition-root registrations (1-line each, wired once by integrator):**
  - `sim/game/world/world.blood`:
  - `web/src/app/bootstrap.ts`:
  - `assets/scripts/build_all_assets.py`:
- **New shared primitive (only if none exists):** justify why it belongs in `sim/core/`, `web/src/engine/`, or `assets/scripts/lib/`.

## 1.3. Visual Composition, Density & Color Script Blueprint (Loop v3.3)

- **3-Shot Matrix (matched directly against `docs/references/ref-01..03`):**
  | Shot | Reference Match | Camera Angle & Framing (`assertInFrame`) | Hero Focus & Value Separation | Key Sky / Time-of-Day Cue |
  | --- | --- | --- | --- | --- |
  | `01-hero-3quarter` | `ref-01-hero-3quarter.jpg` | Front 3/4, low-hero horizon | Clearcoat hero vs matte asphalt + warm-key / cool-fill | Golden Hour |
  | `02-closeup-detail` | `ref-02-chase-action.jpg` | Rear 3/4 / close prop detail | PBR separation, selective bloom, VFX, grounded contact AO | Golden Hour / Dusk |
  | `03-overview` | `ref-03-street-overview.jpg` | Elevated intersection / coast | Full sightline density, zero bare aprons or blunt fog cutoffs | Golden Hour |
- **Macro-Meso-Micro Density Plan (Playable Coastal Ensemble):**
  - *Macro (horizon & silhouettes):* Enterable buildings, open-air colonnades/pavilions/piers/kiosks, layered cliffs/dunes, multi-tier palms.
  - *Meso (street/corridor rhythm):* Stepped planters, pergolas, glowing streetlamps, crosswalks, curbs, coastal props.
  - *Micro (surface & foreground):* Asphalt weathering, tire wear tracks, contact AO, foliage wind sway, feathered VFX pools.
- **Collider-to-GLB Spatial Anchor Table (1:1 parity — zero split offsets):**
  | Entity / Asset | Blood AABB / Doorway / Resting Angle | Rendered GLB Bounds & Origin (`minY`) | Verified Parity |
  | --- | --- | --- | --- |
  | `<example_prop>` | `<cx, cy, cz, hx, hy, hz, yaw>` | `<matching bounds, minY=0.0>` | `[ ] 1:1` |
- **Draw-Call Budget Plan (`low <= 80`, `medium <= 120`, `high <= 150`):**
  | Layer / Slice | Est. Draw Calls (`med`) | Instancing / Batching Strategy |
  | --- | --- | --- |
  | `<slice_name>` | `+<N>` | `<shared InstancedMesh / single material atlas>` |

## 1.5. Living World Depth & Interactivity Matrix (`docs/LIVING_WORLD.md`)
- **Lifecycle states:** Exact state machine (e.g., `INTACT -> FALLING -> BROKEN -> REPAIRING -> INTACT`).
- **Environmental reactivity:** How the feature responds to `WorldClock` (Day / Golden Hour / Dusk / Night) and nearby entities.
- **Player interactions:** Every way the player can interact (ram, shoot, enter, break in, open, trigger, repair).
- **Recovery / cooldown:** How it returns cleanly to sync with `WorldClock`.
- **Unique identity & zero fake placeholders:** Confirm zero fake/unenterable buildings and unique NPC models/identities (where applicable).
- **Deep sub-slice breakdown:** If multi-system, list ordered vertical sub-slices — each verified independently through `verify.ps1` + all 4 Critics.

## 2. Blood Sim & Two-Tier Wire ABI Contract (`sim/`)
- **State additions:** New fixed-capacity slice structs (0-alloc).
- **Kinematics / Rules / Edge Cases:** Exact behavior, clamps, cooldowns, reset behavior, failure recovery.
- **Tier 1 / Tier 2 ABI changes:** `sim/core/abi.blood` ↔ `web/src/engine/abi.ts` (avoid unless cross-game) or `sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts` (`MESH_*`, `TELEMETRY_FLOATS`, `SNAPSHOT_*`, `flags` bits `4..7`).
- **Hot-loop budget:** `@budget(max_heap_allocs: 0)` impact and determinism invariants.

## 3. P2P Multiplayer Sync Contract (`web/src/engine/net.ts` + Snapshot ABI)
- **Snapshot layout changes:** New bytes/floats (if any) and stale/NaN packet rejection check.
- **Host authority:** How Host resolves conflicts and replicates to Clients.
- **Convergence target:** Expected error bounds (`posError < 0.75 m`, `yawError < 0.08 rad`).

## 4. Stylized PBR Visuals & Assets (`docs/ART_BIBLE.md`)
- **Assets required:** New or updated `.glb` assets (`assets/manifest.json` CC0/CC-BY + `assets/scripts/slices/<name>/`).
- **Materials & lighting:** Clearcoat/roughness/metalness/emissive choices matching `ART_BIBLE.md`.
- **Asset budget entries:** `assets/asset-budgets.json` thresholds (bytes, triangles, bounds, `minY`, `COLOR_0`).

## 5. Game Feel, Juice, HUD & Web Audio SFX Hooks (`docs/QUALITY_BAR.md`)
- **Camera dynamics:** Framing, FOV kick, spring lag, tilt, or impact shake (in Blood).
- **Motion & animation transitions:** Easing, lean, wheel turn, anticipation, recovery.
- **VFX / Particles:** Sparks, dust, skid marks, glow, trails, flashes.
- **HUD / UI:** Changes in `web/src/app/hud.ts` / `web/index.html`, contrast, unobstructed placement.
- **Web Audio SFX hooks:** Deterministic event counters -> `web/src/slices/<name>/audio.ts` (zero double-SFX on Client; mute-safe telemetry).

## 6. Graphics Preset Behavior (`docs/PERFORMANCE_BUDGETS.md`)
- **`low`:** Crisp, readable, `<= 80` draw calls / `<= 150k` triangles, raw ACES, no shadows/post.
- **`medium`:** Default `2×1024` `CSM` + half-res `N8AO` + `Bloom` + `LUT3D` + `SMAA`.
- **`high`:** `3×2048` `CSM` + half-res `N8AO` + `Bloom` + `Vignette` + `LUT3D` + `SMAA`.

## 7. Performance & Architecture Budget Impact
- **Draw calls / triangles / WASM delta:** `+N` draws, `+N` tris, `+N KiB` (`< 512 KiB` total).
- **Per-asset sanity cap & culling:** Largest `.glb` (`<= 8 MB`) and culling strategy.
- **SLOC / CC estimate:** Largest touched file (`<= 450` prod, `<= 300` root) and max Blood fn CC (`<= 30`).

## 8. Verification Pack
- **Native Blood tests (`*_tests.blood`):** Happy path, determinism, edge cases, snapshot round-trip, `@budget(max_heap_allocs: 0)`.
- **Playwright scenario (`web/tests/scenarios/<NN>-<slug>.mjs`):** `01-hero-3quarter.png`, `02-closeup-detail.png`, `03-overview.png`, `04-filmstrip.png` (exact 6 frames), `assertDeltaGreater`, audio telemetry, 0 errors.
- **Baseline compare:** `web/test-baselines/scenarios/<NN>-<slug>/01-hero-3quarter.png` (if promoted).
