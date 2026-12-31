---
name: bloodgame-lookdev
description: BloodGame's Loop v5.1 Two-Phase Locked LookDev workflow (Stage 2A Atmosphere/Lighting/Calibration & Clay Spatial Lock -> Stage 2B Parallel Craft vs FROZEN baseline), lowTwoCar + mediumTwoCar + 8-corner assertBoxInFrame gates, extended aov-modes.ts, ref-triptych-compare.png, night/closeup/calibration captures, hard-passing metrics.json diagnostics (heroShadowBuried: false, roughnessAov.stdDev >= 0.12, zoneHistogram, cameraDistinctness, calibration), DEFAULT_BLOOM_THRESHOLD 2.10, csm.maxFar 120m/160m, localLights 6/10, and Mandatory Stage 2.2 Dual Pre-Critics (>= 8.0/10).
---

# BloodGame — Two-Phase Locked LookDev Workflow (Loop v5.1)

Stop guessing why a scene feels flat by tweaking ten knobs at once. Work in **two locked phases (`Stage 2A` -> `Stage 2B`)** bottom-up through Layers A → D using `npm --prefix web run lookdev` (`~8s` fast capture), inspecting outputs side-by-side against `docs/references/*.jpg` via `read_file`:
- **Stage 2A (Lock First):** Blood Sim (Wave A) + **Atmosphere, Lighting, Calibration & Clay Spatial Lock** (`06-calibration.png`, `clay` AOV, `heroLighting.heroShadowBuried === false`, sun azimuth, distinct hero/action cameras).
- **Stage 2B (Parallel Craft vs FROZEN Baseline):** Material (`surface-patches.ts`), Environment, Arch/Props (`local-lights.ts`, `decals.ts`), Hero Subject, Water (`water.ts`), VFX & HUD leads execute **without altering the frozen lighting/exposure/LUT baseline**.

Read `docs/ART_BIBLE.md`, `docs/SHADER_COOKBOOK.md`, and `docs/PERFORMANCE_BUDGETS.md` before starting a LookDev pass.

## Fast Capture Artifacts (`web/test-artifacts/lookdev/`)

Running:
```powershell
npm --prefix web run typecheck && npm --prefix web run build && npm --prefix web run lookdev
```
generates:
- **`ref-triptych-compare.png`** — **`3×2` Reference vs Live comparison** grid pairing all 3 approved benchmarks (`ref-01-hero-3quarter`, `ref-02-chase-action`, `ref-03-street-overview`) directly above their live LookDev shots
- **`aov-contact-sheet.png`** — diagnostic strip driven by `web/src/engine/aov-modes.ts`: **`beauty | clay | value | roughness | normal | albedo | ao`** (paired with `reference`)
- **`04-night-street.png`** — dedicated night-lighting pass checking emissive rhythm, unlit dark glass, horizon silhouette separation, and road corridor readability
- **`05-closeup-car.png`** — close-up hero subject craft shot (vehicle rear/lights/brakes on the core sandbox; or the feature's primary close-up subject via `getLookDevSubject?.()` / scenario `02-closeup-detail.png`) inspecting PBR contrast, seams, cavities, glass Fresnel, and contact grounding
- **`06-calibration.png`** — LookDev Calibration Spheres (chrome metal, mid-gray `18%` matte, glossy dielectric, clearcoat paint) lit under the exact active HDRI, `CSM`, `N8AO`, `LUT3D`, and `Bloom`
- **`metrics.json`** — measured pixel diagnostics including `referenceMetrics` deltas and exposure/horizon flags

---

## Layer A — Form & Composition (`clay` AOV Pass + `ref-triptych-compare.png`)

Isolate geometry and camera framing with lighting/color stripped:
- **Silhouettes:** Can you instantly identify the hero car, palms, lamps, curbs, and open doorways purely from silhouette?
- **Organic variation:** Zero copy-paste rows of identical palms/props; vary yaw, slight scale, tilt, and spacing deterministically from Blood.
- **Ground contact:** Every tire, foot, prop base, lamp, bench, rock, and building threshold sits flush at its declared support surface (`y = 0.0` or floor elevation — no hovering air gaps, no sunken bases).
- **Framing & negative space:** Match focal axis, horizon line, and screen occupancy against the `3×2` `ref-triptych-compare.png`; `capture-lookdev.mjs` enforces 8-corner **`assertBoxInFrame`** on hero, chase, and overview shots plus **`lowTwoCar`** & **`mediumTwoCar`** budgets; HUD never covers the car or road ahead.

> **Exit rule:** Do NOT tune bloom, LUT, or specular until the `clay` pass looks strong and grounded.

---

## Layer B — Materials & Grounding (`roughness` AOV + `05-closeup-car.png`)

Verify clear physical separation between matte and reflective materials:
- **PBR contrast:** Matte asphalt/concrete/stucco/tires (`roughness 0.82–0.95`) must clearly separate in value from clearcoat car paint (`clearcoat: 1.0`, `clearcoatRoughness: 0.05–0.08`) and metals (`chrome 0.06–0.15`, `brushed alloy 0.25–0.40`).
- **Hero close-up (`05-closeup-car.png`):** Taillight cavities show depth, brake discs/calipers read crisply behind spokes, glass Fresnel reflects sky naturally, and trim/panel seams stay clean.
- **Dielectric albedo sanity:** No pure-black tires/asphalt or clipped-white walls (stay inside `assets/material-palette.json` sRGB **`[38, 230]`**, `256 px/m` texel density).
- **Roughness spread:** Confirm `roughnessAov.stdDev >= 0.12` in `metrics.json` — matte asphalt/stucco clearly separates from satin alloys, Fresnel glass, and clearcoat paint.
- **Surface patches & PBR loading:** Reuse `loadPbrSet` (optional resolution/ext options), `web/src/engine/surface-patches.ts` (`applyVertexAoWearPatch`, `applyWorldWeatheringPatch`, `applyWetAsphaltPatch`, `applyStylizedFoliagePatch`, `applyParallaxWindowPatch`, `applyWrapDiffusePatch`), and `decals.ts` (`createDecalPool`, `createContactShadowPool`).
- **Ground seam dressing:** Grass tufts, pebbles, sand drift, and gutter grime soften hard vertical-to-horizontal intersections.
- **Foliage spherical normals:** Palm crowns and coastal shrubs read as plump sunlit volumes — no faceted flat leaf-card darkness.

---

## Layer C — Lighting, Shadows & Grade (`beauty` + `value` AOV + `04-night-street.png` + `06-calibration.png`)

Build depth, mood, and golden-hour + night color separation:
- **Warm key vs cool fill:** Golden sunset sun key plays against cool cobalt sky/HDRI shadow fill (never muddy neutral gray shadows).
- **Night street pass (`04-night-street.png`):** Streetlamps and storefronts cast crisp warm pools across dark asphalt; emissive signs glow selectively while unlit glass stays dark with sharp reflections.
- **LookDev Calibration Spheres (`06-calibration.png`):**
  - Chrome sphere shows crisp sky horizon + sun reflection (no black void, no blown halo).
  - Mid-gray matte sphere separates lit side, core shadow, and ambient sky bounce cleanly.
  - Clearcoat sphere shows razor-tight specular highlight over softer base coat.
- **Shadows, Fog, Local Lights & AO:** `CSM` cascades (`medium`: `2×1024`, `csm.maxFar = 120m`; `high`: `3×2048`, `csm.maxFar = 160m`) anchor vehicles and buildings with **zero** shadow acne or peter-panning; `createLocalLightManager` uses `setMaxActive` (`6` medium / `10` high) and dynamic world lights/ground pools are driven strictly from Blood-emitted state (broken lamps zero both `PointLight` and ground pool same-frame — no hardcoded static lamp arrays in `environment.ts`); **cobalt-tinted `N8AOPostPass`** (`halfRes: true`, `gammaCorrection: false`) grounds curbs, tires, and interior corners without dirty halos; `atmosphere.ts` adds analytical exponential height fog + Mie sun-inscatter.
- **`value` AOV readability:** Squint test — hero car, road lane, and focal architecture pop immediately in luminance value against midground/background fog.
- **Grade (`AgX` + `LUT3D` + sRGB `SMAA` + unclamped PMREM):** Balanced highlights, lifted cool shadows, disciplined saturation matching `docs/references/`. Use `createInteriorEnvTexture` inside enterable buildings.

---

## Layer D — Event-Driven VFX & Audio

Layer motion, juice, and feedback on top of a rock-solid static frame:
- **Noise-eroded soft particles:** Drift smoke, dust, and water spray use `web/src/engine/vfx-atlas.ts` (2-phase curl-flow + age erosion) — **zero circular white blob sprites**.
- **Selective HDR bloom:** `DEFAULT_BLOOM_THRESHOLD = 2.10` (hard floor `>= 1.50`) and HDR emissive ceiling `<= 5.0` so only headlights, brake lights, neon signs, sun glints, and sparks bloom cleanly without washing out the road or sky.
- **Streaked energy & wet surfaces:** Pressurized water sprays and metal sparks streak along velocity; wet puddles stay dark and reflective.
- **Distinct Web Audio:** Every visual event maps to its own Blood seq counter and distinct Web Audio synthesis/sample (never piggyback unrelated SFX off `sparkSeq`).

---

## Interpreting Measured Pixel Metrics (`metrics.json`)

Use `capture-lookdev.mjs` metrics as **objective sanity checks** alongside visual inspection against `docs/references/*.jpg` (never chase numbers blindly):

| Metric | What It Measures | Healthy Signal | Failure Symptom & Fix |
| --- | --- | --- | --- |
| `referenceMetrics` (deltas) | Per-metric side-by-side baseline measured on `docs/references/*.jpg` vs live render | Live metrics track close to reference deltas without outlier swings | Large gap on entropy, contrast, edge density, or exposure -> fix composition, lighting balance, or material separation before tuning post-FX. |
| `colorEntropyBits` | Shannon entropy of quantized RGB histogram | Rich golden-hour color spread (matches reference range) | Too low -> flat monochromatic slab, weak lighting separation, or fog washing everything out. Add warm/cool bounce, macro-variation, and sky contrast. |
| `dominantColorShare` | Fraction of pixels in the single most common color bucket | Balanced sky / road / subject split (no single flat fill dominating) | Too high -> giant empty skybox/road slab or crushed black/white void. Improve composition framing, horizon dressing, or shadow fill. |
| `edgeDensity` | Ratio of strong gradient/edge pixels | Crisp asset silhouettes, PBR normal detail, and trim lines (without noisy aliasing) | Too low -> blurry textures, flat materials, low asset density. Too high -> shimmering high-frequency noise, moiré, or broken `SMAA`/mipmaps. |
| `luminanceContrast` | Spread / contrast ratio of scene luminance (`value` pass) | Clear dynamic range: crisp sunlit highlights + legible cool shadows | Too low -> hazy/washed-out gray image (lower fog/AO haze, boost sun key vs sky fill). Too high -> crushed pitch-black shadows or clipped blown highlights (check HDRI exposure, `LUT3D`, and emissive `<= 5.0`). |
| `clippedWhiteRatio` | Fraction of pixels blown to near-white highlight clipping | Low share matching `referenceMetrics` (small crisp glints only) | Elevated -> blown sky, overexposed HDRI/sun key, or emissive `> 5.0` flooding bloom. Lower exposure, clamp emissives, verify `DEFAULT_BLOOM_THRESHOLD = 2.10` (floor `>= 1.50`). |
| `crushedBlackRatio` | Fraction of pixels crushed to near-black shadow clipping | Low share matching `referenceMetrics` (deep dark crevices only) | Elevated -> unlit pitch-black shadows, pure-black dielectric albedo, or aggressive `LUT3D` toe. Raise cool sky/IBL fill and keep albedo in sRGB **`[38, 230]`**. |
| `roughnessAov.stdDev` | Standard deviation across the `roughness` AOV | **`>= 0.12`** (hard gate) | `< 0.12` -> flat uniform plastic roughness. Check packed ORM scalar guards, `assets/material-palette.json`, and clearcoat/matte separation. |
| `zoneHistogram` | Luminance distribution across tonal zones | Well-populated mids, controlled shadows/highlights | Clustered/spiked -> flat hazy exposure or crushed/clipped grading. Adjust Stage 2A lighting/AgX exposure before editing materials. |
| `cameraDistinctness` | Image divergence between hero Shot 1 and action Shot 2 | Distinct framing & perspective (hard gate) | Too low -> Shot 2 duplicates Shot 1. Reposition dedicated action/interaction camera in Stage 2A. |
| `calibration` | Measured chrome, 18% matte gray, glossy, & clearcoat sphere stats | Clean key/fill separation & horizon reflection (hard gate) | Failed sphere checks -> fix HDRI/PMREM/sun exposure in Stage 2A before Stage 2B. |
| `heroLighting` | Projected screen-rect lighting stats over the active hero subject (`window.__GAME_DEBUG__.getLookDevSubject?.()`, defaulting to the sandbox vehicle) & surrounding ground/floor — albedo-independent `clayHero`/`clayRoad` plus `beautyHero`/`beautyRoad` (`subject`, `meanLuminance`, `highlightRatio`, `shadowRatio`, `warmCoolDelta`, `heroShadowBuried`) | `heroShadowBuried: false` (`clayHero.meanLuminance >= 0.40`, `clayHero.warmCoolDelta >= -0.04`) | `heroShadowBuried: true` (`clayHero.meanLuminance < 0.40` or `clayHero.warmCoolDelta < -0.04`) -> shadow is burying the hero subject. Adjust outdoor sun azimuth/elevation, interior key light, or placement in Stage 1.2/2. |
| `upperBandJumpCount` | Abrupt luminance/color discontinuities across upper sky/horizon rows | Minimal, matching natural clouds/horizon silhouettes | Elevated -> hard sky-gradient banding, clipped skybox seam, z-fighting skyline, or bare flat horizon edge. Smooth sky shader/dithering and add midground horizon dressing. |

## Mandatory Stage 2.2 Dual Fresh-Context Pre-Critics (Loop v5.0)

Before Stage 3 (when visual/spatial/HUD output changes), `D0` **MUST** spawn **two brand-new flat `TypeName: "research"` Pre-Critics** in parallel (prompt templates in `docs/RECURSIVE_AGENTS.md` §7.4–7.5):
- **`Pre-Critic A: Composition, Framing & Closure`** — inspects `ref-triptych-compare.png`, `aov-contact-sheet.png`, `04-night-street.png`, and `metrics.json` (`referenceMetrics`, `cameraDistinctness`, `zoneHistogram`, `upperBandJumpCount`), enforcing Vista & Density Closure (zero dead-straight road cutoffs / bald end-mounds / barren slabs), distinct Shot 2 framing, & navigable clearance.
- **`Pre-Critic B: Materials, Lighting & Hero Craft`** — inspects `ref-triptych-compare.png`, `aov-contact-sheet.png`, `04-night-street.png`, `05-closeup-car.png`, `06-calibration.png`, and `metrics.json` (`referenceMetrics`, **`heroLighting`**, **`roughnessAov.stdDev`**, `zoneHistogram`, `calibration`, `clippedWhiteRatio`, `crushedBlackRatio`), incl. multi-material tint separation, parallax glazing depth, packed ORM scalar guards, & archetype-matched close-up craft.

**Gate:** Both must return **`PASS >= 8.0/10`** (aligned with Stage 4) **AND** hard-passing `metrics.json` (`heroShadowBuried: false`, `roughnessAov.stdDev >= 0.12`, `zoneHistogram`, `cameraDistinctness`, `calibration` spheres) with zero structural defects. Tag any polish fixes `L0 | L1 | L2 | L3` and execute bottom-up with automatic `before | after` diff strips (`L0` edits Blender `.py` — No-Band-Aid Rule). *(Stage 2.2 never replaces the flat Stage 4 Quad Critics.)*

Before handing off **any** LookDev or polish edit, run:
```powershell
node web/tests/verify-resources.mjs && node web/tests/test-verify-resources.mjs && npm --prefix web run typecheck && npm --prefix web run lookdev
```
Confirm zero dead uniforms, zero orphaned assets, static GLSL safety, clean types, and verified AOV/triptych improvement via `read_file`.
