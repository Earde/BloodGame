# Feature Spec: <Feature Title>

- **Slug:** `<nn-feature-slug>`
- **Status:** `Draft | In Build | In Critic Review | Approved`
- **Owner Loop:** [bloodgame-feature-loop](../../.agents/skills/bloodgame-feature-loop/SKILL.md) (6-Stage Loop v5.1)
- **Archetype(s):** `vehicle | character-npc | weapon-combat | architecture-interior | world-prop-env | gameplay-system-ui-audio`
- **Applicable Stages ([RECURSIVE_AGENTS.md](../RECURSIVE_AGENTS.md) §1.1):**
  - `[x]` Stage 1 Spec, Reuse Audit, Concept Keyframes (`refs/`), Palette Slice & CC0 Sourcing Table
  - `[ ]` Stage 2 Assets & 8-Tile Turntable Critic (`N/A` only if zero `.glb` changes)
  - `[ ]` Stage 3A Wave A Sim/P2P + Lighting/Calibration/Clay Lock
  - `[ ]` Stage 3B Parallel Craft Leads (frozen baseline) + Unified LookDev Pre-Critic (`>= 8.0/10`) + Scenario/P2P
  - `[x]` Stage 4 `verify.ps1` (14 steps) -> Stage 5 Quad Critics -> Stage 6 `L0->L3` Polish

## 1. Player Fantasy & Goal
What should the player **feel**, **see**, and **do**? Why is it deeply interactive, fun, and unmistakably Stylized PBR?

## 2. Reuse-First Audit ([ARCHITECTURE.md](../ARCHITECTURE.md) §2 + `CODEBASE_MAP.json`)
- **Reused primitives:** `sim/core/` · `web/src/engine/` · `assets/scripts/lib/`
- **Disjoint slice dirs & owners:** `sim/game/slices/<name>/` · `assets/scripts/slices/<name>/` · `web/src/slices/<name>/`
- **1-line root registrations (`D0` only):** `world.blood` · `bootstrap.ts` · `build_all_assets.py`
- **New shared primitive (only if none exists):** justify placement in `sim/core/`, `web/src/engine/`, or `assets/scripts/lib/`.

## 3. Visual & Spatial Blueprint, Palette & CC0 Scout
- **Palette slice (`assets/material-palette.json`):** dielectric **sRGB `[38, 230]`**, roughness bands, bevel radii, `256 px/m` texel density.
- **Hero illumination & Vista Closure:** sun azimuth / interior key (`heroShadowBuried: false`); curved/terraced civic & natural closure (or sealed interior), **100% Zero Fake Buildings**.
- **Tint, glazing & ORM:** tintable walls separated from untinted trim; recessed dark reflective/parallax glazing; hard ARM `occlusionTexture` + packed ORM scalar guard (`1, 1, '#fff'`).
- **3-Shot Framing Matrix (`assertBoxInFrame` 8-corner bbox):**
  | Shot | Angle & Anchor | Focus / Value Separation | Key Cue |
  | --- | --- | --- | --- |
  | `01-hero-3quarter` | Primary 3/4 establishing | Clear PBR + warm/cool | Golden Hour / Key |
  | `02-closeup-detail` / `02-chase-action` | Distinct angle from Shot 1 | Bloom, AO, VFX, seams/HUD | Active State |
  | `03-overview` | Elevated/wide zone context | Full density, closed horizon | Active State |
- **Collider-to-GLB & Clearance Table (1:1 parity, `>= 0.45 m` navigable clearance):**
  | Entity / Asset | Blood AABB / Pivot | GLB Bounds (`minY`) | Clearance | Parity |
  | --- | --- | --- | --- | --- |
  | `<example>` | `<cx,cy,cz,hx,hy,hz,yaw>` | `<match, minY>` | `<>= 0.45 m / N/A>` | `[ ] 1:1` |
- **CC0 Sourcing Table (`node assets/scripts/search_cc0_assets.mjs "<query>"`):**
  | Asset / PBR / HDRI | Source URL | License | Target File | Notes |
  | --- | --- | --- | --- | --- |
  | `<example>` | `<url>` | `CC0-1.0` | `<path>` | `<why chosen>` |

## 4. Living World Depth Matrix ([LIVING_WORLD.md](../LIVING_WORLD.md))
- **Lifecycle:** (e.g. `INTACT -> FALLING -> BROKEN -> REPAIRING -> INTACT`) · **`WorldClock` reactivity:** · **Player interactions:** · **Recovery:** · **Unique identity / zero fake shells:** · **Sub-slices (if multi-system):**

## 5. Blood Sim, Two-Tier ABI, P2P & Audio Contract
- **Fixed-cap state & edge cases (`@budget(max_heap_allocs: 0)`):**
- **ABI changes (both sides + `wasm_exports.blood` smoke arrays):** `MESH_*`, `TELEMETRY_FLOATS`, `SNAPSHOT_*`, `flags` `4..7`.
- **P2P sync:** Host authority, snapshot floats, reliable `control` events (no double-SFX on Client), client transient particle decay in `world.apply_snapshot`.
- **Juice, HUD & Web Audio:** Camera dynamics, VFX, HUD layout, distinct seq counters -> slice `audio.ts`.

## 6. Budget Impact ([PERFORMANCE_BUDGETS.md](../PERFORMANCE_BUDGETS.md))
- **Preset targets:** `low <= 120 / 300k`, `medium <= 200 / 750k`, `high <= 280 / 1.5M` (assert `lowTwoCar` & `mediumTwoCar`).
- **Delta:** `+<N>` draws, `+<N>` tris, `+<N> KiB` WASM (`< 512 KiB`), max GLB `<= 8 MB`, max SLOC `<= 450` (`<= 300` roots), max Blood CC `<= 30`.

## 7. Verification Pack
- **Blood tests:** `*_tests.blood` (transitions, determinism, snapshot round-trip, 0 allocs).
- **Scenario (`web/tests/scenarios/<NN>-<slug>.mjs`):** `01..03.png`, 6-frame `04-filmstrip.png` (`48px` footer), `assertDeltaGreater`, 8-corner `assertBoxInFrame`, audio telemetry, `0` errors.
- **Two-phase P2P (`web/tests/verify-p2p.mjs`):** `zeroAccidentalDriftBreaks` + live sync + audio parity + particle decay.
- **Stage 6 Polish Tags:** `L0` (Blender `.py` — No-Band-Aid!) | `L1` (Material/Shader) | `L2` (Lighting/Grade) | `L3` (Composition/VFX/HUD/Sim).
