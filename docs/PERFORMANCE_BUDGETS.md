# BloodGame — WebGL2 / Three.js Performance Budgets & Graphics Presets

> **Single performance contract** for rendering, shaders, post-processing, assets, and automated verification (`web/tests/perf-budgets.json`).

## 1. Researched WebGL2 / Three.js 60 FPS Findings

Target: **Stable 60 FPS (≤ 16.67 ms/frame)** across mixed desktop GPUs and integrated laptop graphics (Intel Iris Xe, AMD Radeon Vega, entry Apple Silicon).

1. **Draw calls are the #1 CPU bottleneck:** Every unique `Mesh` incurs CPU-to-GPU WebGL submission overhead. On desktop + laptop browsers, keeping draw calls **≤ 280** on `high` (`≤ 200` `medium`, `≤ 120` `low`) and aggressively instancing repeated cars, props, trees, windows, and lamps via `THREE.InstancedMesh` + merging static geometry keeps frame submission well under budget even with dynamic shadows.
2. **Triangle throughput is cheap compared to draw calls & fill rate:** Modern integrated and discrete GPUs comfortably rasterize **300k–1.5M** visible triangles in Stylized PBR when draw calls are low and overdraw is controlled.
3. **Real-time shadow passes multiply cost:** Every shadow-casting mesh is rendered again per shadow-casting light. Limit real-time shadows to **1 directional key light (sun)** with a tight player-following shadow frustum; never enable `castShadow` on point/spot lights or distant background filler.
4. **Full-resolution post-processing kills laptop fill-rate:** Running vanilla Three.js multi-pass `EffectComposer` + full-res SSAO/Bloom easily eats 4–8 ms on integrated GPUs and high-DPI ("Retina") screens.
   - **DPR capping** prevents 4×–5× pixel bloat on HiDPI displays.
   - **Use `pmndrs/postprocessing` merged `EffectPass` (uber-shader)** rather than chaining separate full-screen `UnrealBloomPass`/`ShaderPass` stages.
   - **Selective HDR Bloom (`mipmapBlur: true`, `DEFAULT_BLOOM_THRESHOLD = 2.10`, floor `>= 1.50`)** saves bandwidth and preserves crisp stylized contrast.
   - **AO (`N8AOPostPass`):** Runs at half resolution (`halfRes: true`, `gammaCorrection: false`) on `medium` and `high` presets with `EffectComposer` `multisampling: 0` paired with `SMAAEffect` inside the merged `EffectPass` (keeping `low` raw/AO-free).
   - **Color Grading & Procedural VFX Atlas:** `LUT3DEffect` uses a single startup-baked `32×32×32` `Data3DTexture`, and `web/src/engine/vfx-atlas.ts` stays **`< 1.5 MB` VRAM** (shared periodic noise, soft smoke puff, 4-point star glint).
5. **Single-load PMREM IBL:** Bake/prefilter the sky dome or compressed HDR environment once via `PMREMGenerator` at startup; do not recompute on preset switches or per frame.
6. **VRAM, Per-Asset Sanity & Culling Discipline:** Total game content is **not** capped at 15 MB — interiors, districts, and props can scale richly via streaming/on-demand caching as long as **what is actively rendered stays at 60 FPS**. Compress textures where appropriate, cap texture sizes (`512–1024` for props/interiors, `1024–2048` only for road/hero trim sheets), enforce per-asset sanity caps (`maxSingleAssetBytes: 8 MB` in `perf-budgets.json` + exact bounds in `assets/asset-budgets.json`), distance/zone-cull interiors & props, and call `.dispose()` when tearing down or switching composers/shadow maps.

## 2. Graphics Quality Presets (`low` / `medium` / `high`)

Machine-readable source of truth: [`web/tests/perf-budgets.json`](../web/tests/perf-budgets.json).

| Setting | `low` | `medium` (default) | `high` |
| --- | --- | --- | --- |
| **Target Hardware** | Older / weak integrated laptops, mobile browsers | Modern laptops (Iris Xe / Vega / Apple Silicon), mid-range PC | Dedicated desktop GPU / Apple M-Pro+ |
| **DPR Cap** | `1.0` | `Math.min(devicePixelRatio, 1.5)` | `Math.min(devicePixelRatio, 2.0)` |
| **Sun Shadow Map (`CSM`)** | **OFF** (0 cascades; cheap grounded blob/contact shadow under vehicles & props) | **2-cascade `CSM`** (`1024×1024`, `maxFar` `120m`, `PCFShadowMap`, 1× directional sun) | **3-cascade `CSM`** (`2048×2048`, `maxFar` `160m`, `PCFSoftShadowMap`, tight player-following frustum) |
| **PMREM IBL** | ON (lightweight prefiltered env) | ON (prefiltered env) | ON (high-detail prefiltered env) |
| **Framebuffer Type** | Standard LDR (`UnsignedByteType`) | `HalfFloatType` (`multisampling: 0`) | `HalfFloatType` (`multisampling: 0`) |
| **Local Lights (`setMaxActive`)** | `<= 4` (or baked pools) | **`6`** active local lights | **`10`** active local lights |
| **Post-Processing** | **OFF** (raw WebGL render + `AgXToneMapping`) | `N8AOPostPass` (`halfRes: true`, `gammaCorrection: false`) + merged `EffectPass`: `BloomEffect(mipmapBlur, threshold 2.10 / >= 1.50)` + `ToneMappingEffect(AGX/ACES)` + `LUT3DEffect` (32³) + `SMAAEffect` | `N8AOPostPass` (`halfRes: true`, `gammaCorrection: false`) + merged `EffectPass`: `BloomEffect(mipmapBlur, threshold 2.10 / >= 1.50)` + subtle `VignetteEffect` + `ToneMappingEffect(AGX/ACES)` + `LUT3DEffect` (32³) + `SMAAEffect` |
| **Prop / VFX Density** | Reduced decorative props & particle caps | Full core street dressing & standard VFX | Full street dressing, maximum VFX/particles, clearcoat enabled |
| **`maxDrawCalls`** | **`<= 120`** | **`<= 200`** | **`<= 280`** |
| **`maxTriangles`** | **`<= 300,000`** | **`<= 750,000`** | **`<= 1,500,000`** |
| **`maxTextureVramMB`** | **`< 256 MB`** | **`< 384 MB`** | **`< 512 MB`** |

## 3. Universal Non-Negotiable Invariants

These hold across **all** presets (`low`, `medium`, `high`):

- **WASM Brain Size:** `web/public/sim.wasm < 512 KiB` (`524,288` bytes).
- **Zero Hot-Loop Heap Allocations:** Fixed-timestep simulation ticks + P2P snapshot write/apply enforce `@budget(max_heap_allocs: 0)` in `sim/game/world/world_tests.blood` and slice `*_tests.blood`.
- **Per-Asset Sanity Cap (No Hard 15 MB Total Cap):** Individual normalized `.glb` assets must stay `<= 8 MB` (`maxSingleAssetBytes: 8388608`) and obey their exact entry in `assets/asset-budgets.json`. Active rendering stays strictly inside preset draw-call/triangle/VRAM limits via culling and zone activation.
- **P2P Sync Accuracy:** Player position error `< 0.75 m`, yaw error `< 0.08 rad` over real WebRTC DataChannels.
- **Zero Runtime Errors:** `0` console errors, `0` uncaught page errors, `0` failed network requests, `0` WebGL errors.
- **Zero glTF Validator Errors:** Every `.glb` passes Khronos `gltf-validator` + `assets/asset-budgets.json`.
- **Memory Hygiene:** Pre-allocated `THREE.InstancedMesh` pools; zero per-frame JS allocations inside `renderFrame()`; explicit `.dispose()` on composer/shadow-map rebuilds.

## 4. Exposure, Runtime Control & Automated Verification Contract

Once presets are implemented in the renderer (starting with the Stylized PBR Golden Vertical Slice):

1. **URL Parameter:** `?quality=low|medium|high` (defaults to `medium`).
2. **In-Game HUD Control:** Clean, compact graphics preset selector persisting user preference in `localStorage`.
3. **Debug Harness API:** `window.__GAME_DEBUG__.setQuality(tier)` switches presets cleanly and updates `renderer.info` stats.
4. **Automated Verification:** Every major visual scenario runs against:
   - **`high`** to verify maximum Stylized PBR visual fidelity (critics inspect `high` beauty & filmstrip PNGs).
   - **`low`** to verify the readability & performance floor (`drawCalls <= 120`, `triangles <= 300,000`, scene remains crisp and legible without shadows/bloom).
5. **Dynamic Resolution Scaling (DRS) / Auto-Tiering (Future Enhancement):** After asset load, a short frame-time probe can automatically step down one tier (e.g. `high -> medium` or `medium -> low`) if sustained frame time exceeds `~20 ms`, without blocking manual override.

## 5. Preset Notes: `currentBaselineTier` & Loop v5.0 Post Stack

In `web/tests/perf-budgets.json`, **`currentBaselineTier` is `"medium"`** (`<= 200` draw calls, `<= 750,000` triangles, `< 384 MB` texture VRAM, DPR cap `1.5`, `shadowMapSize: 1024`, `postProcessing: true`).

Loop v5.0 renderer modules & fixed footprints:
- **`CSM` cascade counts & `maxFar`:** `low` = `0` (contact/blob shadow only), `medium` = `2 × 1024` (`maxFar: 120m`), `high` = `3 × 2048` (`maxFar: 160m`).
- **`createLocalLightManager` `setMaxActive`:** `6` on `medium`, `10` on `high`.
- **Bloom threshold:** `DEFAULT_BLOOM_THRESHOLD = 2.10` (floor `>= 1.50`).
- **`N8AOPostPass`:** `halfRes: true`, `gammaCorrection: false`, paired with `EffectComposer` `multisampling: 0` + `SMAAEffect` inside the merged `EffectPass`.
- **`LUT3DEffect`:** Startup-baked `32³` (`32×32×32`) `Data3DTexture` (~128–512 KiB depending on format, zero per-frame allocations).
- **`web/src/engine/vfx-atlas.ts`:** Startup-baked procedural atlas (4-channel periodic noise + soft smoke puff + 4-point star glint) budgeted at **`< 1.5 MB` VRAM**.
