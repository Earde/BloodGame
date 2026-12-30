# Feature Spec: <Feature Title>

- **Slug:** `<nn-feature-slug>`
- **Status:** `Draft | In Build | In Critic Review | Approved`
- **Owner Loop:** `.agents/skills/bloodgame-feature-loop/SKILL.md` (Loop v4.0)
- **Feature Archetype(s):** `vehicle | character-npc | weapon-combat | architecture-interior | world-prop-env | gameplay-system-ui-audio`
- **Applicable Stages (`docs/RECURSIVE_AGENTS.md` §1.1):**
  - `[x]` Stage 1 Spec & Reuse-First Audit (always)
  - `[ ]` Stage 1.2 Visual & Spatial Blueprint + `assets/material-palette.json` Slice (required when visual/spatial/HUD output changes)
  - `[ ]` Stage 1.5 Blender 5.3 Asset Pipeline & 8-Tile Live-Pipeline Turntable Critic (`N/A` only if zero `.glb` assets added/changed)
  - `[ ]` Stage 2A Wave A Sim / P2P + Atmosphere/Lighting/Calibration & Clay Spatial Lock
  - `[ ]` Stage 2B Parallel Visual Craft Leads against FROZEN lighting/exposure/LUT baseline (list applicable subset)
  - `[ ]` Stage 2.2 Dual Visual Pre-Critics (`>= 8.0/10` + hard-passing `metrics.json`)
  - `[x]` Stage 2.5 Scenario + Stage 3 14-Step Gate + Stage 4 Quad Critics + Stage 5 Serialized `L0 -> L1 -> L2 -> L3` Polish (always)

## 1. Player Fantasy & Goal
What should the player **feel**, **see**, and **do**? Why is this deeply interactive, fun, and unmistakably GTA-style Stylized PBR rather than generic or static?

## 1.2. Reuse-First Architecture Audit (`docs/ARCHITECTURE.md` + `docs/CODEBASE_MAP.json`)
- **Existing primitives reused:**
  - `sim/core/`: (list exact modules/symbols, e.g., `Destructible`, `WorldClock`, `EntityIdentity`, `FloatCursor`, `Ray2`)
  - `web/src/engine/`: (e.g., `pool.ts`, `materials.ts`, `surface-patches.ts`, `atmosphere.ts`, `water.ts`, `decals.ts`, `local-lights.ts`, `aov-modes.ts`, `shader-utils.ts`, `audio-synth.ts`, `slice.ts`)
  - `assets/`: `assets/material-palette.json`, `assets/scripts/lib/{blender_utils,pbr_materials}.py` (`make_beveled_box`, `apply_bevel_and_weighted_normals`, `bake_ao_cavity_height_vcol`, `transfer_dome_normals`, `wire_gltf_occlusion`)
- **New slice directories & disjoint ownership:**
  - Blood slice: `sim/game/slices/<name>/` (owner: `Blood Sim & P2P Specialist`)
  - Asset slice: `assets/scripts/slices/<name>/` (owner: `Asset Specialist`)
  - Web slice: `web/src/slices/<name>/` (owner: `Lighting/VFX Specialist`)
- **Composition-root registrations (1-line each, wired once by integrator):**
  - `sim/game/world/world.blood`:
  - `web/src/app/bootstrap.ts`:
  - `assets/scripts/build_all_assets.py`:
- **New shared primitive (only if none exists):** justify why it belongs in `sim/core/`, `web/src/engine/`, or `assets/scripts/lib/`.

## 1.3. Visual & Spatial Composition Blueprint + Palette Contract (Loop v4.0)

- **Canonical Material Palette Slice (`assets/material-palette.json`):** `<Feature slice key, dielectric sRGB 50–205 values, roughness bands, bevel radii, texel density 256 px/m>`
- **Hero Subject Illumination Check (Stage 2A Lock):** `<Outdoor Golden Hour sun azimuth/elevation OR interior key light setup verifying hero subject & playable space receive crisp raking light; target heroLighting.heroShadowBuried === false>`
- **Vista & Density Closure Plan:** `<Zero dead-straight road cutoffs, zero bald end-mounds, zero barren terrain slabs; enclose sightlines with curved/terraced civic & natural ensembles (or real interior walls/ceiling/framed windows) while keeping 100% Zero Fake Buildings>`
- **Multi-Material Tint, Glazing & ORM Check:** `<Tintable wall/shell submeshes separated from untinted trim/hardware; recessed dark reflective / parallax glazing over interior depth; packed ORM scalar guards; glTF Occlusion wired>`
- **Feature 3-Shot Framing Matrix (graded against `docs/ART_BIBLE.md` §4.2 & `docs/references/`):**
  | Shot | Role | Camera Angle & Framing (`assertInFrame`) | Hero Focus & Value Separation | Key Light / Context Cue |
  | --- | --- | --- | --- | --- |
  | `01-hero-3quarter` | Hero Showcase | Primary 3/4 establishing shot of the hero subject | Clear PBR separation vs background + warm-key / cool-fill | Golden Hour / Interior Key |
  | `02-closeup-detail` / `02-chase-action` | Dedicated Action / Interaction Close-Up | Distinct angle from Shot 1 (trailing chase, combat aim, door/UI interaction, or asset detail) | Selective bloom, contact AO, VFX, seam/UI clarity | Active State |
  | `03-overview` | Spatial Context | Elevated or wide framing of the playable zone/room | Full density, closed backdrop/horizon, zero bare aprons or voids | Golden Hour / Active State |
- **Feature Ensemble / Density Plan (adapt to archetype):**
  - *Macro (space & silhouettes):* Enterable buildings/rooms, open-air structures, terrain/backdrop layers, or main layout hierarchy.
  - *Meso (rhythm & props):* Functional street/interior furniture, NPC variety, weapon/loadout stations, interactive props.
  - *Micro (surface & foreground):* PBR weathering, macro variation, contact AO, wind sway, feathered VFX, clean UI typography.
- **Collider-to-GLB & Navigable Clearance Table (1:1 parity — zero split offsets):**
  | Entity / Asset | Blood AABB / Doorway / Pivot | Rendered GLB Bounds & Origin (`minY`) | Navigable Clearance (`>= 0.45 m`) | Verified Parity |
  | --- | --- | --- | --- | --- |
  | `<example_entity>` | `<cx, cy, cz, hx, hy, hz, yaw>` | `<matching bounds, minY contact>` | `<N/A or min m for player/NPC/vehicle>` | `[ ] 1:1` |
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
- **`medium`:** Default `2×1024` `CSM` + cobalt-tinted half-res `N8AO` + `Bloom` + `AgX` + `LUT3D` + sRGB-space `SMAA`.
- **`high`:** `3×2048` `CSM` + cobalt-tinted half-res `N8AO` + `Bloom` + `Vignette` + `AgX` + `LUT3D` + sRGB-space `SMAA`.

## 7. Performance & Architecture Budget Impact
- **Draw calls / triangles / WASM delta:** `+N` draws, `+N` tris, `+N KiB` (`< 512 KiB` total).
- **Per-asset sanity cap & culling:** Largest `.glb` (`<= 8 MB`) and culling strategy.
- **SLOC / CC estimate:** Largest touched file (`<= 450` prod, `<= 300` root) and max Blood fn CC (`<= 30`).

## 8. Verification Pack
- **Native Blood tests (`*_tests.blood`):** Happy path, determinism, edge cases, snapshot round-trip, `@budget(max_heap_allocs: 0)`.
- **Playwright scenario (`web/tests/scenarios/<NN>-<slug>.mjs`):** `01-hero-3quarter.png`, `02-closeup-detail.png`, `03-overview.png`, `04-filmstrip.png` (exact 6 frames), `assertDeltaGreater`, `assertInFrame(...)`, audio telemetry, 0 errors.
- **Stage 5 Polish Layer Tagging:** Any Critic `requiredFix` is tagged `L0` (Blender/UV/Bake — No-Band-Aid!) | `L1` (Material/Shader) | `L2` (Lighting/Grade) | `L3` (Composition/VFX/HUD/Sim) and executed bottom-up with `before | after` diff strips.
- **Baseline compare:** `web/test-baselines/scenarios/<NN>-<slug>/01-hero-3quarter.png` (if promoted).
