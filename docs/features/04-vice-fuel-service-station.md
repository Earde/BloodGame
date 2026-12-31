# Feature Spec: Vice Fuel 24/7 Service Station

- **Slug:** `04-vice-fuel-service-station`
- **Status:** `Approved (Closed via Feature 05 Skyline + Loop v5.4 Spatial/Visual Polish — C1/C2/C3/C4 PASS, verify.ps1 14/14 GREEN)`
- **Owner Loop:** [bloodgame-feature-loop](../../.agents/skills/bloodgame-feature-loop/SKILL.md) (6-Stage Loop v5.3)
- **Archetype(s):** `architecture-interior`, `world-prop-env`, `gameplay-system-ui-audio`
- **Applicable Stages ([RECURSIVE_AGENTS.md](../RECURSIVE_AGENTS.md) §1.1):**
  - `[x]` Stage 1 Spec, Reuse Audit, Concept Keyframes (`refs/`), Palette Slice & CC0 Sourcing Table
  - `[x]` Stage 2 Assets & 8-Tile Turntable Critic (`fuel_pump` 8.6, `fuel_store` 8.5, `fuel_canopy` 8.2, `fuel_door` 8.2 — 4/4 `PASS`)
  - `[x]` Stage 3A Wave A Sim/P2P (`sim/game/slices/fuel/{fuel,fuel_wire,fuel_tests}.blood` + Tier 2 ABI, 59/59 Blood tests, `sim.wasm` 168 KiB)
  - `[x]` Stage 3B Parallel Craft Leads (`web/src/slices/fuel/`) + HUD/Audio + Scenario & 2-Phase P2P + LookDev (`ok: true`, `aoAovValid: true`)
  - `[x]` Stage 4 `verify.ps1` (14/14 steps green incl. P2P Phase 1E & 5/5 scenarios) -> `[ ]` Stage 5 Quad Critics -> Stage 6 `L0->L3` Polish

## 1. Player Fantasy & Goal
Turn the sunlit West coastal strip north of `VICE LOCKUP 04` into an unmistakable, fully enterable **GTA 6 Vice Coast Art Deco gas station (`VICE FUEL 24/7`)**:
- Cruise under the cantilevered teal-and-coral **Art Deco canopy**, pull alongside the retro turquoise dispensers, and press **`E` on foot** (restores stamina) or **`G` in the Ferrari** (`3 s` cooldown turbo surge) to **refuel & boost**.
- Walk or push through the **twin hinged aluminum storefront glass doors** into a real **enterable convenience store interior** featuring checkered tile floors, glowing beverage coolers, snack shelving, a breaker light switch, and an interactive **cash register hold-up (`+$500` cash + `★` wanted heat that decays over 25 s)**.
- **Shoot, crowbar, or ram either fuel pump** -> sparks flare during a tense `0.45 s` ignition warning -> **chain-reacting fireball explosion** blasts nearby actors/vehicles, shakes the camera, scorches the pump, and ignites the adjacent pump `0.35 s` later! Both pumps automatically repair and restore after `22 s`.

## 2. Reuse-First Audit ([ARCHITECTURE.md](../ARCHITECTURE.md) §2 + `CODEBASE_MAP.json`)
- **Reused primitives:**
  - `sim/core/`: `Destructible`, `Interactable`, `Aabb2`, `Circle2`, `Ray2`, `push_out_aabb`, `push_out_circle`, `ray_vs_circle`, `WorldClock`/`night_factor`, `Rng`, `FloatCursor`, `push_instance`.
  - `web/src/engine/`: `pool.ts`, `local-lights.ts` (`createLocalLightManager`, `createGroundLightPool`), `audio-synth.ts` (`AudioSynthBase`), `slice.ts`, `shader-utils.ts` (`chainOnBeforeCompile`), `surface-patches.ts`.
  - `assets/scripts/lib/`: `blender_utils.py`, `pbr_materials.py`, `arm_materials.py` (shared ARM occlusion + dielectric clamp + JPEG packing), `texture_utils.py`.
- **Disjoint slice dirs & owners:** `sim/game/slices/fuel/` · `assets/scripts/slices/fuel/` · `web/src/slices/fuel/`
- **1-line root registrations (`D0` only):** `sim/game/world/world.blood` · `web/src/app/bootstrap.ts` · `assets/scripts/build_all_assets.py`

## 3. Visual & Spatial Blueprint, Palette & CC0 Scout
- **Concept Keyframes (`refs/`):** [ref-hero.jpg](04-vice-fuel-service-station/refs/ref-hero.jpg) · [ref-detail.jpg](04-vice-fuel-service-station/refs/ref-detail.jpg) · [ref-overview.jpg](04-vice-fuel-service-station/refs/ref-overview.jpg)
- **Palette slice (`assets/material-palette.json`):** `fuel_stucco_cream` `#ddd0ba`, `fuel_deco_teal` `#43948f`, `fuel_deco_coral` `#d98276`, `fuel_chrome_trim` `#cbd1d9`, `fuel_glass_storefront` `#182838`, `fuel_checker_tile` `#c8c2b4`, `fuel_neon_marquee` `#ff8f70`, `fuel_pump_teal` `#3d8f8b`, `fuel_pump_scorched` `#302b28` (all dielectrics strictly sRGB `[38, 230]`, `256 px/m`).
- **Spatial Layout & Boulevard Clearances (1:1 Blood ↔ GLB):**
  - **Store (`fuel_store.glb`)**: center `(-20.0, 0.0, -30.0)`, `5.62 m (X: [-22.76, -17.14]) × 7.68 m (Z: [-33.875, -26.195]) × 5.40 m` incl. rooftop `VICE FUEL 24/7` marquee. Open doorway `1.80 m` (`z ∈ [-30.9, -29.1]`) × `2.30 m` facing `+X` (East).
  - **Storefront Twin Doors (`fuel_door.glb` ×2)**: North leaf hinge `(-17.62, 0.0, -30.9)`, South leaf hinge `(-17.62, 0.0, -29.1)`, swing outward `0° -> 95°` (`>= 1.6 m` navigable clearance).
  - **Canopy (`fuel_canopy.glb`)**: center `(-12.8, 0.0, -30.0)`, `5.2 m (X: [-15.4, -10.2]) × 8.4 m (Z: [-34.2, -25.8]) × 4.35 m`, 2 fluted columns at `(-12.8, -32.6)` and `(-12.8, -27.4)` (`r = 0.28 m`), raised island curb `x ∈ [-13.4, -12.2], z ∈ [-33.0, -27.0], h = 0.14 m`.
  - **Fuel Pumps (`fuel_pump.glb` ×2)**: `(-12.8, 0.14, -31.2)` and `(-12.8, 0.14, -28.8)` (`r = 0.42 m`, `2.4 m` apart -> well inside `5.2 m` chain-detonation radius).
  - **Relocated Boulevard Props (zero overlap):** West palm #2 moved `(-21.5, -28.0) -> (-22.5, -40.0)`; West bench #2 moved `(-12.6, -32.0) -> (-12.6, -42.0)`.
- **3-Shot Framing Matrix (`assertBoxInFrame` 8-corner bbox):**
  | Shot | Concept Ref | Angle & Anchor | Focus / Value Separation | Key Cue |
  | --- | --- | --- | --- | --- |
  | `01-hero-3quarter` | [ref-hero.jpg](04-vice-fuel-service-station/refs/ref-hero.jpg) | 3/4 forecourt establishing | Ferrari under canopy, glowing `VICE FUEL 24/7` marquee, store windows | Golden Hour `17.6h` |
  | `02-closeup-detail` | [ref-detail.jpg](04-vice-fuel-service-station/refs/ref-detail.jpg) | Low forecourt detail | Retro pump display/hose + open twin glass doors showing checkered floor & coolers | Door Open |
  | `03-overview` | [ref-overview.jpg](04-vice-fuel-service-station/refs/ref-overview.jpg) | Elevated coastal overview | Vice Fuel + Vice Lockup + boulevard + seawall + ocean closure | Golden Hour `17.6h` |
- **Collider-to-GLB Table:**
  | Asset | Blood Bounds / Radius | GLB Target (`minY`) | Clearance | Parity |
  | --- | --- | --- | --- | --- |
  | `fuel_store.glb` | `x ∈ [-22.7,-17.3], z ∈ [-33.8,-26.2]`, door `z ∈ [-30.9,-29.1]` | `minY = 0.0`, `6,986 tris`, `6 mats`, `931 KB` | `1.80 m` door, `>= 1.0 m` aisles | `[x] 1:1` |
  | `fuel_canopy.glb` | Pillars `(-12.8, -32.6/-27.4), r=0.28`, island `h=0.14` | `minY = 0.0`, `4,304 tris`, `4 mats`, `276 KB` | `3.6 m` inner lane, `3.0 m` outer lane | `[x] 1:1` |
  | `fuel_pump.glb` (×2) | `(-12.8, 0.14, -31.2/-28.8), r=0.42` | `minY = 0.0`, `1,614 tris`, `4 mats`, `231 KB` | `2.4 m` spacing (`<= 5.2 m` chain) | `[x] 1:1` |
  | `fuel_door.glb` (×2) | Hinged at `(-17.62, 0, -30.9/-29.1)`, leaf `0.88 m` | `minY = 0.0`, `1,208 tris`, `3 mats`, `98 KB` | Swings outward `0° -> 95°` (`+X`) | `[x] 1:1` |
- **CC0 Sourcing Table:**
  | Target Surface | Source ID / Reuse | License | Notes |
  | --- | --- | --- | --- |
  | Stucco / Trim / Tile | Reuse procedural `arm_materials.py` + `white_stucco_02` / `concrete_tiles_02` palette (`checkered_pavement_tiles` & `painted_plaster_wall` verified available on Poly Haven) | `CC0-1.0` | Zero extra large VRAM downloads; packed JPEG textures `<= 512 px`, hard ARM occlusion |

## 4. Living World Depth Matrix ([LIVING_WORLD.md](../LIVING_WORLD.md))
- **Lifecycle:** Fuel pumps run `INTACT -> IGNITING (0.45s) -> FALLING/EXPLODED -> BROKEN (22.0s) -> REPAIRING (1.5s) -> INTACT`. Cash register runs `READY -> LOOTED (25.0s) -> READY`. Wanted heat decays `1 -> 0` over `25.0s`.
- **`WorldClock` reactivity:** Rooftop `VICE FUEL 24/7` marquee neon, canopy soffit downlights, and store interior lights ramp on dusk/night (`night_factor > 0.25`) unless overridden by the interior breaker switch.
- **Player interactions:** Refuel & stamina/turbo boost (`E` near pump); shoot/crowbar/ram pump -> chain detonation; open/close twin glass doors (`E` or bump); rob cash register (`E` inside store -> `+$500` + `★`); toggle interior lights (`E` breaker).
- **Recovery:** Pumps auto-repair after `22 s`; register restocks after `25 s`; wanted heat clears after `25 s`; client fireballs decay cleanly to `0`.

## 5. Blood Sim, Two-Tier ABI, P2P & Audio Contract
- **Tier 2 ABI (`sim/game/world/abi.blood` ↔ `web/src/slices/world-abi.ts`):**
  - `MESH_FUEL_STORE = 42.0`, `MESH_FUEL_CANOPY = 44.0`, `MESH_FUEL_PUMP = 46.0`, `MESH_FUEL_DOOR = 48.0`, `MESH_FIREBALL = 50.0`.
  - `TELEMETRY_FLOATS = 72` (`[62..71]`: `broken_pump_count`, `active_fireball_count`, `player_cash`, `wanted_level`, `fuel_store_door_open`, `fuel_register_looted`, `sfx_pump_explode_seq`, `sfx_refuel_seq`, `sfx_register_rob_seq`, `sfx_alarm_seq`).
  - `SNAPSHOT_MAGIC = 1346.0`, `SNAPSHOT_FUEL_OFFSET = 340`, `SNAPSHOT_FLOATS = 368` (`28` fuel floats).
  - Prompt tags: `PROMPT_FUEL_PUMP = 7`, `PROMPT_FUEL_DOOR = 8`, `PROMPT_CASH_REGISTER = 9`, `PROMPT_FUEL_BREAKER = 10`.
- **P2P sync:** Host authoritative, reliable control events (`pump_explode`, `refuel`, `register_rob`, `alarm`), zero double-SFX on Client, client fireball decay in `apply_snapshot`.
- **Audio (`web/src/slices/fuel/audio.ts`):** `pumpExplode` (sub-bass boom + debris crackle), `refuel` (nozzle hiss + chime), `registerRob` (cha-ching), `alarm` (dual-tone pulse).

## 6. Budget Impact ([PERFORMANCE_BUDGETS.md](../PERFORMANCE_BUDGETS.md))
- **Reclaimed headroom:** **~52.4k base tris** across `stash_crate` (`24,278->7,631`), `weapon_rifle` (`19,985->6,000`), `weapon_pistol` (`9,450->3,600`), `security_door` (`8,412->2,531`), `stash_house` (`16,278->6,230`) + uncollided TS planters removed.
- **Actual measured preset budgets (`lookdev/metrics.json` + `p2p-telemetry.json`):**
  - `low`: `85` draws / `214,376` tris / `213.50 MB` (`70.8% / 71.5% / 83.4%`)
  - `lowTwoCar`: `91` draws / `293,363` tris / `213.50 MB` (`75.8% / 97.8% / 83.4%`)
  - `medium`: `159` draws / `451,245` tris / `250.63 MB` (`79.5% / 60.2% / 65.3%`)
  - `mediumTwoCar`: `177` draws / `608,182` tris / `250.63 MB` (`88.5% / 81.1% / 65.3%`)
  - `high`: `257` draws / `791,977` tris / `301.18 MB` (`91.8% / 52.8% / 58.8%`)
  - `p2p-05-host-overview`: `191` draws / `617,617` tris / `250.63 MB` (`77 fps`, `95.5%` draws)

## 7. Verification Pack
- **Blood tests:** `sim/game/slices/fuel/fuel_tests.blood`.
- **Scenario:** `web/tests/scenarios/04-vice-fuel-service-station.mjs` (`01..03.png`, 6-frame `04-filmstrip.png` w/ `48px` footer).
- **Two-phase P2P:** Phase 1E fuel explosion, chain detonation, register cash sync, fireball decay (`activeFireballs === 0`), audio parity.
