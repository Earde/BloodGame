# Feature Spec: <Feature Title>

- **Slug:** `<nn-feature-slug>`
- **Status:** `Draft | In Build | In Critic Review | Approved`
- **Owner Loop:** `.agents/skills/bloodgame-feature-loop/SKILL.md` (Loop v2.1)

## 1. Player Fantasy & Goal
What should the player **feel**, **see**, and **do**? Why is this deeply interactive, fun, and unmistakably GTA-style Stylized PBR rather than generic or static?

## 1.5. Living World Depth & Interactivity Matrix (`docs/LIVING_WORLD.md`)
- **Lifecycle states:** Exact state machine (e.g., `INTACT -> FALLING -> BROKEN -> REPAIRING -> INTACT`, or `LOCKED -> BREAKING_IN -> UNLOCKED -> OPEN`).
- **Environmental reactivity:** How the feature responds to `WorldClock` (Day / Golden Hour / Dusk / Night) and nearby entities.
- **Player interactions:** Every way the player can interact (ram, shoot, enter, break in, open, trigger, repair).
- **Recovery / cooldown:** What happens after destruction/use and how it returns cleanly to sync with `WorldClock`.
- **Unique identity & zero fake placeholders:** Confirm zero fake/unenterable buildings and unique NPC models/identities (where applicable).
- **Deep sub-slice breakdown:** If multi-system (e.g., enterable break-in building), list ordered vertical sub-slices — each verified independently through `verify.ps1` + all 3 Critics.

## 2. Blood Sim & Wire ABI Contract (`sim/`)
- **State additions:** New fields/structs/constants in `sim/sim.blood` (keep fixed-capacity & 0-alloc).
- **Kinematics / Rules / Edge Cases:** Exact behavior, clamps, cooldowns, reset behavior, failure recovery.
- **Wire ABI changes:** Instance buffer (`mesh_kind`, `flags`), telemetry buffer, or new audio/FX event slots.
- **Hot-loop budget:** `@budget(max_heap_allocs: 0)` impact and determinism invariants.

## 3. P2P Multiplayer Sync Contract (`web/src/net.ts` + Snapshot ABI)
- **Snapshot layout changes:** New bytes/floats (if any) and stale-packet rejection check.
- **Host authority:** How Host resolves conflicts and replicates to Clients.
- **Convergence target:** Expected error bounds (`posError < 0.75 m`, `yawError < 0.08 rad`).

## 4. Stylized PBR Visuals & Assets (`docs/ART_BIBLE.md`)
- **Assets required:** New or updated `.glb` assets (CC0 source + license OR headless Blender script in `assets/scripts/`).
- **Materials & lighting:** Clearcoat/roughness/metalness/emissive choices matching `ART_BIBLE.md`.
- **Asset budget entries:** `assets/asset-budgets.json` thresholds (bytes, triangles, bounds, `minY`, `COLOR_0`).

## 5. Game Feel, Juice, HUD & Web Audio SFX Hooks (`docs/QUALITY_BAR.md`)
- **Camera dynamics:** Framing, FOV kick, spring lag, tilt, or impact shake (in Blood).
- **Motion & animation transitions:** Easing, lean, wheel turn, anticipation, recovery.
- **VFX / Particles:** Sparks, dust, skid marks, glow, trails, flashes.
- **HUD / UI:** What appears on screen, contrast/style, unobstructed placement.
- **Web Audio SFX hooks:** Deterministic event triggers / continuous params emitted from Blood -> played by `web/` Web Audio synth/SFX (plus mute-safe headless telemetry check).

## 6. Graphics Preset Behavior (`docs/PERFORMANCE_BUDGETS.md`)
- **`low`:** How the feature stays crisp, readable, and `<= 80` draw calls / `<= 150k` triangles without dynamic shadows or post-processing.
- **`medium`:** Default look with `1024` sun shadows + merged `BloomEffect` + `ACES_FILMIC`.
- **`high`:** Maximum Stylized PBR polish (`2048` soft shadows, `HalfFloatType`, clearcoat, optional AO, full VFX).

## 7. Performance Budget Impact
- **Estimated draw calls delta:** `+N`
- **Estimated visible triangles delta:** `+N`
- **Estimated WASM size delta:** `+N KiB` (total `< 512 KiB`)
- **Per-asset sanity cap & culling impact:** Largest single `.glb` size (`<= 8 MB`, no hard 15 MB total cap) and how distance/zone/interior culling protects 60 FPS.

## 8. Verification Pack
- **Native Blood tests (`sim/sim_tests.blood`):**
  - Happy path:
  - Determinism:
  - Edge case(s):
  - P2P snapshot round-trip:
  - `@budget(max_heap_allocs: 0)`:
- **Playwright scenario (`web/tests/scenarios/<NN>-<slug>.mjs`):**
  - `01-hero-3quarter.png` — exact camera framing & what must be visible
  - `02-closeup-detail.png` — contact/material/grounding check
  - `03-overview.png` — spatial/P2P/bounds overview
  - `04-filmstrip.png` — exact 6 frames (Frame 1..6) showing motion/transitions/VFX across time
  - Assertions: telemetry deltas, audio-event telemetry, budget ceilings, 0 errors
- **Baseline compare:** `web/test-baselines/scenarios/<NN>-<slug>/01-hero-3quarter.png` (if promoted)
