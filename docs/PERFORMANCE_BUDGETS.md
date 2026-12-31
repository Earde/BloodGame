# BloodGame — WebGL2 Performance Budgets & Presets (Loop v5.1)

> **Single performance contract** (machine-readable source of truth: [`web/tests/perf-budgets.json`](../web/tests/perf-budgets.json)). Target: **stable 60 FPS (<= 16.67 ms/frame)** across discrete and integrated laptop GPUs.

## 1. WebGL2 / Three.js 60 FPS Principles
1. **Draw calls are the #1 CPU bottleneck:** Instance repeated meshes via `THREE.InstancedMesh` and merge static geometry/hardware inside Blender (`<= 4–6` material groups per building GLB).
2. **Triangles are cheaper than draws & overdraw:** Modern GPUs comfortably rasterize `300k–1.5M` Stylized PBR tris when draw calls and fill-rate stay bounded.
3. **One shadow-casting light:** Only the directional sun casts real-time `CSM` shadows (tight player-following frustum). Never enable `castShadow` on point/spot lights or distant filler.
4. **Merged post-processing:** Cap DPR, use `pmndrs/postprocessing` merged `EffectPass` (`multisampling: 0`), run `N8AOPostPass` at `halfRes: true, gammaCorrection: false`, bake `LUT3DEffect` (`32³` `Data3DTexture`) and `vfx-atlas.ts` (`< 1.5 MB` VRAM) once at startup, and keep `BloomEffect` at **`DEFAULT_BLOOM_THRESHOLD = 2.10`** (`>= 1.50`).
5. **Single-load PMREM & streaming:** Prefilter HDRI via `PMREMGenerator` once at startup (unclamped; pair with `createInteriorEnvTexture` indoors). World content scales richly via culling/streaming — cap textures (`512–1024` props, `1024–2048` roads/hero trim), enforce `<= 8 MB` per `.glb`, and `.dispose()` on teardown/rebuild.

## 2. Graphics Presets (`currentBaselineTier = "medium"`)

| Setting | `low` | `medium` (default) | `high` |
| --- | --- | --- | --- |
| **Target Hardware** | Older integrated laptops / mobile | Modern laptops (Iris Xe / Vega / Apple Silicon) | Dedicated GPU / Apple M-Pro+ |
| **DPR Cap** | `1.0` | `min(dpr, 1.5)` | `min(dpr, 2.0)` |
| **Shadows (`CSM`)** | OFF (contact/blob pool) | `2×1024`, `maxFar 120m`, `PCFShadowMap` | `3×2048`, `maxFar 160m`, `PCFSoftShadowMap` |
| **Framebuffer / PMREM** | `UnsignedByteType` / ON | `HalfFloatType` (`multisampling: 0`) / ON | `HalfFloatType` (`multisampling: 0`) / ON |
| **Local Lights (`setMaxActive`)** | `<= 4` (or baked pools) | **`6`** | **`10`** |
| **Post-Processing** | OFF (raw `AgX` / ACES) | Cobalt `N8AO` (`halfRes`) + `Bloom` (`2.10`) + `AgX` + `LUT3D` (32³) + sRGB `SMAA` | Cobalt `N8AO` (`halfRes`) + `Bloom` (`2.10`) + `Vignette` + `AgX` + `LUT3D` (32³) + sRGB `SMAA` |
| **Density** | Reduced props/particles | Full core dressing & VFX | Full dressing, max VFX, clearcoat |
| **`maxDrawCalls`** | **`<= 120`** | **`<= 200`** | **`<= 280`** |
| **`maxTriangles`** | **`<= 300,000`** | **`<= 750,000`** | **`<= 1,500,000`** |
| **`maxTextureVramMB`** | **`< 256 MB`** | **`< 384 MB`** | **`< 512 MB`** |

## 3. Universal Invariants (All Presets)
- **WASM & Hot Loop:** `web/public/sim.wasm < 512 KiB`; `@budget(max_heap_allocs: 0)` on tick + snapshot R/W.
- **Assets & Errors:** Individual `.glb <= 8 MB` (`assets/asset-budgets.json`); `0` console/page/network/WebGL/glTF errors.
- **P2P Sync:** Position error `< 0.75 m`, yaw error `< 0.08 rad` over real WebRTC DataChannels.
- **Memory Hygiene:** Pre-allocated `InstancedMesh` pools; zero per-frame JS allocs inside `renderFrame()`.

## 4. Runtime Controls & Automated Verification
- URL `?quality=low|medium|high`, HUD selector (`localStorage`), and `window.__GAME_DEBUG__.setQuality(tier)`.
- LookDev (`capture-lookdev.mjs`) asserts **`low`**, **`lowTwoCar`**, **`medium`**, **`mediumTwoCar`**, and **`high`** budgets; scenarios verify `high` fidelity and `low` floor readability.
- *Future:* auto-tiering probe stepping down one preset if sustained frame time exceeds `~20 ms`.
