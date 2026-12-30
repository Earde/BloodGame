---
name: bloodgame-lookdev
description: BloodGame's 4-Layer Sequential LookDev workflow (Form/Clay -> Materials/Normal/Roughness -> Lighting/Value/Calibration/Grade -> Event-Driven VFX & Audio) plus AOV contact sheet and pixel-metric interpretation from capture-lookdev.mjs. Use during Stage 2 fast lookdev and Stage 5 visual polish whenever iterating on lighting, materials, shaders, post-processing, or VFX.
---

# BloodGame — 4-Layer Sequential LookDev Workflow (Loop v3.2)

Stop guessing why a scene feels flat by tweaking ten knobs at once. Work strictly **bottom-up through Layers A → D** using `npm --prefix web run lookdev` (`~8s` fast capture), inspecting outputs side-by-side against `docs/references/*.jpg` via `read_file`.

Read `docs/ART_BIBLE.md`, `docs/SHADER_COOKBOOK.md`, and `docs/PERFORMANCE_BUDGETS.md` before starting a LookDev pass.

## Fast Capture Artifacts (`web/test-artifacts/lookdev/`)

Running:
```powershell
npm --prefix web run typecheck && npm --prefix web run build && npm --prefix web run lookdev
```
generates:
- **`aov-contact-sheet.png`** — side-by-side diagnostic strip: **`reference | beauty | clay | value | roughness`**
- **`05-calibration.png`** — LookDev Calibration Spheres (chrome metal, mid-gray `18%` matte, glossy dielectric, clearcoat paint) lit under the exact active HDRI, `CSM`, `N8AO`, `LUT3D`, and `Bloom`
- Individual beauty/angle captures & **`metrics.json`** (measured pixel diagnostics)

---

## Layer A — Form & Composition (`clay` AOV Pass)

Isolate geometry and camera framing with lighting/color stripped:
- **Silhouettes:** Can you instantly identify the hero car, palms, lamps, curbs, and open doorways purely from silhouette?
- **Organic variation:** Zero copy-paste rows of identical palms/props; vary yaw, slight scale, tilt, and spacing deterministically from Blood.
- **Ground contact:** Every tire, curb, lamp base, bench foot, rock, and building threshold sits flush at `y = 0.0` (no hovering air gaps, no sunken wheels).
- **Framing & negative space:** Hero sits cleanly on rule-of-thirds / chase axis with clear horizon sightlines; HUD never covers the car or road ahead.

> **Exit rule:** Do NOT tune bloom, LUT, or specular until the `clay` pass looks strong and grounded.

---

## Layer B — Materials & Grounding (`roughness` / `normal` AOV Passes)

Verify clear physical separation between matte and reflective materials:
- **PBR contrast:** Matte asphalt/concrete/stucco/tires (`roughness 0.82–0.95`) must clearly separate in value from clearcoat car paint (`clearcoat: 1.0`, `clearcoatRoughness: 0.05–0.08`) and metals (`chrome 0.06–0.15`, `brushed alloy 0.25–0.40`).
- **Dielectric albedo sanity:** No pure-black tires/asphalt or clipped-white walls (stay inside sRGB `50–200`).
- **Macro-variation shaders:** Confirm world-space warmth/albedo/roughness break-up, tire wear tracks, gutter darkening, and worn crosswalk paint (`docs/SHADER_COOKBOOK.md` §4).
- **Ground seam dressing:** Grass tufts, pebbles, sand drift, and gutter grime soften hard vertical-to-horizontal intersections.
- **Foliage spherical normals:** Palm crowns and coastal shrubs read as plump sunlit volumes — no faceted flat leaf-card darkness.

---

## Layer C — Lighting, Shadows & Grade (`beauty` + `value` AOV + `05-calibration.png`)

Build depth, mood, and golden-hour color separation:
- **Warm key vs cool fill:** Golden sunset sun key plays against cool cobalt sky/HDRI shadow fill (never muddy neutral gray shadows).
- **LookDev Calibration Spheres (`05-calibration.png`):**
  - Chrome sphere shows crisp sky horizon + sun reflection (no black void, no blown halo).
  - Mid-gray matte sphere separates lit side, core shadow, and ambient sky bounce cleanly.
  - Clearcoat sphere shows razor-tight specular highlight over softer base coat.
- **Shadows & AO:** `CSM` cascades (`medium`: 2×1024, `high`: 3×2048) anchor vehicles and buildings with **zero** shadow acne or peter-panning; `N8AOPostPass` (`halfRes: true`, `gammaCorrection: false`) grounds curbs, tires, and interior corners without dirty halos.
- **`value` AOV readability:** Squint test — hero car, road lane, and focal architecture pop immediately in luminance value against midground/background fog.
- **Grade (`LUT3D` + `ToneMapping`):** Balanced highlights, lifted cool shadows, disciplined saturation matching `docs/references/`.

---

## Layer D — Event-Driven VFX & Audio

Layer motion, juice, and feedback on top of a rock-solid static frame:
- **Noise-eroded soft particles:** Drift smoke, dust, and water spray use `web/src/engine/vfx-atlas.ts` (2-phase curl-flow + age erosion) — **zero circular white blob sprites**.
- **Selective HDR bloom:** `luminanceThreshold >= 1.50` and HDR emissive ceiling `<= 5.0` so only headlights, brake lights, neon signs, sun glints, and sparks bloom cleanly without washing out the road or sky.
- **Streaked energy & wet surfaces:** Pressurized water sprays and metal sparks streak along velocity; wet puddles stay dark and reflective.
- **Distinct Web Audio:** Every visual event maps to its own Blood seq counter and distinct Web Audio synthesis/sample (never piggyback unrelated SFX off `sparkSeq`).

---

## Interpreting Measured Pixel Metrics (`metrics.json`)

Use `capture-lookdev.mjs` metrics as **objective sanity checks** alongside visual inspection against `docs/references/*.jpg` (never chase numbers blindly):

| Metric | What It Measures | Healthy Signal | Failure Symptom & Fix |
| --- | --- | --- | --- |
| `colorEntropyBits` | Shannon entropy of quantized RGB histogram | Rich golden-hour color spread (matches reference range) | Too low -> flat monochromatic slab, weak lighting separation, or fog washing everything out. Add warm/cool bounce, macro-variation, and sky contrast. |
| `dominantColorShare` | Fraction of pixels in the single most common color bucket | Balanced sky / road / subject split (no single flat fill dominating) | Too high -> giant empty skybox/road slab or crushed black/white void. Improve composition framing, horizon dressing, or shadow fill. |
| `edgeDensity` | Ratio of strong gradient/edge pixels | Crisp asset silhouettes, PBR normal detail, and trim lines (without noisy aliasing) | Too low -> blurry textures, flat materials, low asset density. Too high -> shimmering high-frequency noise, moiré, or broken `SMAA`/mipmaps. |
| `luminanceContrast` | Spread / contrast ratio of scene luminance (`value` pass) | Clear dynamic range: crisp sunlit highlights + legible cool shadows | Too low -> hazy/washed-out gray image (lower fog/AO haze, boost sun key vs sky fill). Too high -> crushed pitch-black shadows or clipped blown highlights (check HDRI exposure, `LUT3D`, and emissive `<= 5.0`). |

## Anti-Regression Polish Check & Loop v3.2 Pre-Critic

Follow `docs/RECURSIVE_AGENTS.md`: during Stage 2 or Stage 5 polish, each `D1` Render/LookDev Lead routes multi-file edits to disjoint `D2`/`D3` micro-specialists (`<= 250` SLOC each) and optionally runs a fast `TypeName: "research"` **Domain Visual Pre-Critic** against `docs/references/*.jpg` to catch glaring defects before Stage 3. *(The Pre-Critic never replaces the flat Stage 4 Quad Critics.)*

Before handing off **any** LookDev or polish edit, run:
```powershell
node web/tests/verify-resources.mjs && npm --prefix web run typecheck && npm --prefix web run lookdev
```
Confirm zero dead uniforms, zero orphaned assets, clean types, and verified AOV improvement via `read_file`.
