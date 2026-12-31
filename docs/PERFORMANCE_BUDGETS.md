# BloodGame — WebGL2 Performance Budgets & Presets (Loop v6.0)

> **Single performance contract** (machine-readable source of truth: [`web/tests/perf-budgets.json`](../web/tests/perf-budgets.json)). Target: **locked 60+ FPS (`<= 16.67 ms/frame`)** on modern laptops (`medium`) and discrete GPUs (`high`). The legacy `low` preset was retired in Loop v6.0.

## 1. WebGL2 / Three.js 60+ FPS Principles
1. **Zero-copy swapchain:** `preserveDrawingBuffer` is `false` for real players (enabled only under `navigator.webdriver` for deterministic Playwright captures).
2. **Draw calls are the #1 CPU bottleneck:** Instance repeated meshes via `THREE.InstancedMesh` and merge static hardware inside Blender (`<= 4–6` material groups per building GLB).
3. **Continuous distance-based `LOD0 -> LOD1`:** Both `medium` and `high` actively swap distant boulevard/skyline/fuel/vehicle/traffic instances (and hillside palms) to `*_lod1.glb` sharing full materials (`0` duplicated textures).
4. **Fast 2-cascade CSM + single `PCFShadowMap`:** Only the directional sun casts real-time `CSM` shadows (`2` cascades on both tiers, `PCFShadowMap` everywhere — no slow 9-tap `PCFSoftShadowMap` stall).
5. **Single-pass `N8AO` without transparency double-rendering:** `aoCfg.halfRes = true`, `aoCfg.transparencyAware = false` on both tiers (eliminates 2 extra full-screen `HalfFloat` render targets and 2 extra full-scene passes per frame!).
6. **Lean ocean shader & constant PointLight count:** `water.ts` uses 3 FBM waves + 4+4 analytic wave layers with horizon `detailFade > 0.32` skip. `local-lights.ts` parks inactive slots without toggling `light.visible` (eliminating shader-recompile freezes).

## 2. Graphics Presets (`currentBaselineTier = "medium"`, `low` Retired)

| Setting | `medium` (Standard, default) | `high` |
| --- | --- | --- |
| **Target Hardware** | Modern laptops (Iris Xe / Vega / Apple Silicon) | Dedicated GPU / Apple M-Pro+ |
| **DPR Cap** | `min(dpr, 1.15)` | `min(dpr, 1.5)` |
| **Shadows (`CSM`)** | `2×1024`, `maxFar 110m`, `PCFShadowMap` | `2×1536`, `maxFar 135m`, `PCFShadowMap` |
| **Framebuffer / PMREM** | `HalfFloatType` (`multisampling: 0`) / ON | `HalfFloatType` (`multisampling: 0`) / ON |
| **Local Lights (`setMaxActive`)** | **`4`** total (`2` boulevard + `1` fuel + `1` lockup) | **`6`** total (`3` boulevard + `2` fuel + `1` lockup) |
| **N8AO (`halfRes: true`)** | `6` AO / `3` denoise, `transparencyAware: false` | `10` AO / `4` denoise, `transparencyAware: false` |
| **Post-Processing** | Cobalt `N8AO` + `Bloom` (`2.10`) + `AgX` + `LUT3D` (32³) + sRGB `SMAA` | Cobalt `N8AO` + `Bloom` (`2.10`) + `Vignette` + `AgX` + `LUT3D` (32³) + sRGB `SMAA` |
| **Distance LOD1** | `75m` hotels, `185m` other buildings/vehicles; `13.0m` (exit `11.2m`) organic foliage/boulders; bg skyline/scatter always LOD1 | `110m` hotels, `220m` other buildings/vehicles; `14.5m` (exit `12.5m`) organic foliage/boulders; bg skyline towers/planters always LOD1 |
| **`maxDrawCalls`** | **`<= 195`** | **`<= 240`** |
| **`maxTriangles`** | **`<= 650,000`** | **`<= 900,000`** |
| **`maxTextureVramMB`** | **`< 360 MB`** | **`< 448 MB`** |

## 3. Universal Invariants (Both Presets)
- **WASM & Hot Loop:** `web/public/sim.wasm < 512 KiB`; `@budget(max_heap_allocs: 0)` on tick + snapshot R/W.
- **Assets & Errors:** Individual `.glb <= 8 MB` (`assets/asset-budgets.json`); `0` console/page/network/WebGL/glTF errors.
- **P2P Sync:** Position error `< 0.75 m`, yaw error `< 0.08 rad` (100-player delta roadmap in [P2P_100_ARCHITECTURE.md](P2P_100_ARCHITECTURE.md)).
- **Memory Hygiene:** Pre-allocated `InstancedMesh` pools with upfront `setColorAt(0, white)` initialization; zero per-frame JS allocs inside `renderFrame()`.

## 4. Runtime Controls & Automated Verification
- URL `?quality=medium|high` (legacy `?quality=low` normalizes safely to `medium`), HUD selector (`localStorage`), and `window.__GAME_DEBUG__.setQuality(tier)`.
- LookDev (`capture-lookdev.mjs`) asserts **`medium`**, **`mediumTwoCar`**, **`high`**, and **`highTwoCar`** budgets; scenarios verify both `medium` and `high`.
