# BloodGame — Quality Bar & Feature Definition of Done (Loop v5.1)

Every feature satisfies **all 8 pillars** before entering **Stage 5 Quad Critics**. Nothing ships "bare bones — polish later."

| # | Pillar | Non-Negotiable Requirement | SSOT Contract |
| --- | --- | --- | --- |
| 1 | **Blood-First Sim & Reuse** | All rules/physics/timers/camera live in `sim/` (`@budget(max_heap_allocs: 0)`, deterministic); reuse `sim.core`, isolate in `sim/game/slices/<name>/`, sibling `*_tests.blood`; zero TS gameplay logic. | [ARCHITECTURE.md](ARCHITECTURE.md) |
| 2 | **P2P Sync** | Compact Two-Tier ABI (both sides + `wasm_exports.blood` smoke arrays synced); stale/NaN rejected; 2-phase `verify-p2p.mjs` (`zeroAccidentalDriftBreaks` + live sync + audio parity + particle decay) within `perf-budgets.json`. | [LIVING_WORLD.md](LIVING_WORLD.md) |
| 3 | **Stylized PBR Visuals** | Matches `docs/references/` + `refs/` Concept Keyframes, `assets/material-palette.json`, hard ARM occlusion, Stage 2 8-tile turntable `>= 8.0/10`. | [ART_BIBLE.md](ART_BIBLE.md) |
| 4 | **Physical Juice** | Blood-driven camera FOV/lag/shake, eased transitions, noise-eroded VFX & streaked energy (no circular white blobs). | [SHADER_COOKBOOK.md](SHADER_COOKBOOK.md) |
| 5 | **Web Audio Hooks** | Distinct deterministic event seq counters -> slice `audio.ts` (zero double-SFX on Client; mute-safe telemetry). | [LIVING_WORLD.md](LIVING_WORLD.md) |
| 6 | **HUD / UI Legibility** | Frosted Vice Coast aesthetic, readable day & night, zero hero occlusion (`assertBoxInFrame`), responsive at `1280×720` and smaller. | [ART_BIBLE.md](ART_BIBLE.md) |
| 7 | **Verification Pack** | Blood unit tests + `web/tests/scenarios/<NN>-<slug>.mjs` (`01..03.png`, 6-frame `04-filmstrip.png` w/ `48px` footer, `assertDeltaGreater`, `assertBoxInFrame`, audio telemetry, `0` errors). | [CRITIC_RUBRIC.md](CRITIC_RUBRIC.md) |
| 8 | **Living World Depth** | Zero static playable props, zero fake buildings, unique NPCs, live Blood-driven lights/pools, client particle decay in `world.apply_snapshot`. | [LIVING_WORLD.md](LIVING_WORLD.md) |

## Pre-Critic Checklist
- [ ] `docs/features/<NN>-<slug>.md` complete (Reuse-First Audit, Palette/Blueprint, CC0 Sourcing Table, Living World Matrix)
- [ ] Stage 2 `.glb` assets passed `verify-assets` (hard ARM occlusion) & 8-tile Turntable Critic (`>= 8.0/10`)
- [ ] Stage 3 LookDev Pre-Critic passed (`>= 8.0/10`) + hard-passing `metrics.json` (`lowTwoCar` & `mediumTwoCar`, `assertBoxInFrame`)
- [ ] `npm --prefix web run map` fresh and `pwsh -File verify.ps1` exited `0` (all 14 steps)
- [ ] All artifacts present in `web/test-artifacts/`; zero weakened budgets, skipped tests, silenced lints, or `@ts-ignore`
