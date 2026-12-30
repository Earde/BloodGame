# BloodGame — Stylized PBR Shader & Rendering Cookbook (Loop v4.0)

> Practical WebGL2 + Three.js `0.175` + `pmndrs/postprocessing` + `n8ao` + `CSM` recipes for BloodGame's **dumb projector** (`web/src/`). Zero gameplay or physics logic may live in TypeScript or GLSL — shaders read flat instance/telemetry data from Blood (`sim/`) and local projection time/uniforms only.

Read alongside [`docs/ART_BIBLE.md`](ART_BIBLE.md), [`docs/PERFORMANCE_BUDGETS.md`](PERFORMANCE_BUDGETS.md), and [`.agents/skills/bloodgame-lookdev/SKILL.md`](../.agents/skills/bloodgame-lookdev/SKILL.md).

---

## 1. HDR NaN-Safety Checklist (Mandatory in Every Custom Shader)

Under a `HalfFloatType` `EffectComposer` + `BloomEffect` (`mipmapBlur: true`), **one** `NaN` or `Infinity` pixel spreads into an entire black or white screen tile.

| Hazard | Unsafe GLSL | Required Safe Pattern |
| --- | --- | --- |
| Integer squaring | `pow(x, 2.0)` | `x * x` |
| Fractional / variable power | `pow(x, p)` | `pow(max(0.0001, x), p)` |
| Normalizing zero/near-zero vector | `normalize(v)` | `normalize(v + vec3(1e-5))` |
| Division by dot/length/depth | `a / denom` | `a / max(denom, 1e-4)` |
| Inverted/degenerate `smoothstep` | `smoothstep(e0, e1, x)` | Guarantee `e0 < e1` strictly (invert with `1.0 - smoothstep(lo, hi, x)`) |
| Unbounded HDR emissive | `emissive * 20.0` | Clamp emissive luminance **`<= 5.0`** (selective bloom threshold `>= 1.50`) |
| Negative `sqrt` / `log` | `sqrt(x)` | `sqrt(max(0.0, x))` |
| Non-finite blend/lerp inputs | `mix(a, b, t)` | `mix(a, b, clamp(t, 0.0, 1.0))` |

Before handing off any shader edit, audit every `pow`, `sqrt`, `normalize`, `smoothstep`, and `/` in the patched snippet.

### 1.1 Intel Arc D3D11 ANGLE WebGL2 Grid-Free Analytic Noise Rule

Cell-based hash noise (`floor()` / `fract(sin(dot(...)))`) causes severe polygonal/triangular precision seams on Intel Arc D3D11 ANGLE WebGL2.
- **Always** use **grid-free analytic multi-sine domain-warped FBM** for sky domes, clouds, and water/ocean shaders.
- **Never** use `floor()`-indexed lattice hashes or `fract(sin(dot(...)))` inside fullscreen sky or coastal water shaders.
- Static enforcement: `web/tests/verify-resources.mjs` (plus self-test `web/tests/test-verify-resources.mjs`) automatically fails **Step 5/14** on `inverted-smoothstep`, `driver-unsafe-cell-hash`, `unsafe-glsl-pow`, `csm-chain-order`, and **`nondeterministic-slice-clock`** (visual slices under `web/src/slices/` must drive animation deterministically from Blood `telemetry.tick * 0.016`, never `performance.now()`, `Date.now()`, or `Math.random()`).

---

## 2. Measured PBR Dielectric & Metal Reference Table

All dielectrics keep base albedo inside **sRGB `50–205`** (canonical per-feature slices live in `assets/material-palette.json`, targeting `256 px/m` texel density — never pure `#000` black or `#FFF` white) so golden-hour sun highlights and cobalt shadow fill remain readable.

| Surface | Type | sRGB Albedo Guideline | `metalness` | `roughness` | Extra Material Notes |
| --- | --- | --- | --- | --- | --- |
| Asphalt road (dry) | Dielectric | `55–85` | `0.0` | `0.82–0.94` | Shift lower in worn tire tracks; darken near curbs |
| Concrete / sidewalk | Dielectric | `135–190` | `0.0` | `0.82–0.95` | Subtle warm/cool macro patchiness |
| Car tire / vulcanized rubber | Dielectric | `48–62` | `0.0` | `0.85–0.95` | Never pure black; rely on AO & rim light for tread read |
| Car paint (clearcoat) | Dielectric coat | Saturated mid-high (`<= 200` value) | `0.0–0.25` (flake) | `0.25–0.40` (base) | `clearcoat: 1.0`, `clearcoatRoughness: 0.05–0.08` |
| Brushed aluminum / alloy rim | Metal | `185–215` | `1.0` | `0.25–0.40` | Crisp anisotropic-style sheen from HDRI PMREM |
| Chrome / trim / exhaust | Metal | `220–240` | `1.0` | `0.06–0.15` | Mirror-like reflection of sky/sun/horizon |
| Wood (unfinished / bench) | Dielectric | `95–155` | `0.0` | `0.60–0.80` | Grain normal map (`Non-Color`) |
| Wood (varnished / lacquered) | Dielectric coat | `90–145` | `0.0` | `0.20` (base) | `clearcoat: 0.8–1.0`, `clearcoatRoughness: 0.08–0.12` |
| Coastal stucco / plaster | Dielectric | `155–205` | `0.0` | `0.80–0.92` | High roughness, warm sunset bounce |

### 2.1 Packed ORM Scalar Guard & Linear AOV Rule

- **Packed ORM scalar guard:** When a loaded GLB material already carries a `roughnessMap` or `metalnessMap`, keep scalar overrides at **`roughness = 1.0`, `metalness = 1.0`, and `color = '#ffffff'`** so TypeScript never double-multiplies packed ORM channels into overly glossy/dark plastic.
- **Linear roughness & AOV suite (`web/src/engine/aov-modes.ts`):** Supports **`beauty`, `clay`, `value`, `roughness`, `normal`, `albedo`, `ao`**. `ROUGHNESS_AOV_FRAG` encodes `pow(max(vec3(rough, metal, 0.18), 0.0001), vec3(2.2))` and `setRenderMode()` disables `bloomEffect` for non-beauty diagnostic passes so AOV sheets separate glass, alloy, tar cracks, and stucco cleanly (target `roughnessAov.stdDev >= 0.12`).

---

## 3. Safe `CSM` + `onBeforeCompile` Chaining Pattern

Three.js `CSM` injects its own `onBeforeCompile` callback and program cache behavior. Assigning `mat.onBeforeCompile = ...` directly **silently destroys shadows** or causes shader-cache collisions.

Always use **`chainOnBeforeCompile(mat, cacheKeySuffix, patchFn)`** from `web/src/engine/shader-utils.ts`:

```ts
// 1. Register material with CSM FIRST (medium/high presets only).
if (csm) csm.setupMaterial(material);

// 2. Chain custom GLSL patch AFTER CSM so prevCompile runs first.
chainOnBeforeCompile(material, "road-weathering-v1", (shader) => {
  shader.uniforms.uMacroScale = { value: 0.045 };
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", /* glsl */ `
      #include <common>
      varying vec3 vWorldPos;
      uniform float uMacroScale;
    `)
    .replace("#include <map_fragment>", /* glsl */ `
      #include <map_fragment>
      // custom patch here...
    `);
});
```

Rules inside `chainOnBeforeCompile`:
- Call `csm.setupMaterial(mat)` **first**.
- Always invoke the captured `prevCompile(shader, renderer)` before applying your patch.
- Always append a **unique `customProgramCacheKey`** suffix (so two differently patched `MeshStandardMaterial` instances never collide in Three.js's WebGL program cache).
- **Never** declare a uniform unless it is actively read in GLSL (see §9).

---

## 4. Loop v4.0 Engine Surface Patches, Atmosphere, Water, Decals & Local Lights

Reuse these engine modules (`web/src/engine/`) instead of re-authoring ad-hoc shader snippets inside slices:

| Module | Exported Helpers | Purpose |
| --- | --- | --- |
| `web/src/engine/aov-modes.ts` | `beauty / clay / value / roughness / normal / albedo / ao` | Unified diagnostic AOV mode switching for LookDev & 8-tile live-pipeline turntables. |
| `web/src/engine/atmosphere.ts` | Analytical exponential height fog + Mie sun-inscatter | Warm directional horizon glow + crisp foreground contrast + aerial perspective separation. |
| `web/src/engine/surface-patches.ts` | `applyVertexAoWearPatch`, `applyWorldWeatheringPatch`, `applyWetAsphaltPatch`, `applyStylizedFoliagePatch`, `applyParallaxWindowPatch`, `applyWrapDiffusePatch` | Consumes Blender `COLOR_0` (`R=AO`, `G=curvature`, `B=height`) for edge wear/cavity darkening, world weathering, wet clearcoat puddles, backlit foliage, recessed interior parallax glazing, and soft wrap diffuse. |
| `web/src/engine/water.ts` | `createStylizedWater` | Reusable Fresnel, multi-octave normal glint, and shoreline foam coastal water factory. |
| `web/src/engine/decals.ts` | `createDecalPool`, `createContactShadowPool` | Pooled ground decals (skids, grime, marks) and per-entity contact shadow AO on all presets. |
| `web/src/engine/local-lights.ts` | `createLocalLightManager`, `createGroundLightPool` | Budgeted night/interior local lights and ground-clamped light pools without exceeding draw-call/uniform caps. |

### 4.1 World-Space Macro-Variation & Surface Weathering

Break tiling repetition on roads, sidewalks, plazas, and stucco walls using `applyWorldWeatheringPatch` / world-space position (`vWorldPos`) — cheap ALU, zero extra texture samples when driven by the procedural VFX atlas noise channel or analytic hash/value noise:

1. **Low-frequency warmth/albedo shift:** Sample smooth 2D noise at ~`0.02–0.06` cycles/m; modulate diffuse brightness `±6–10%` and gently tint warm/cool (sun-bleached concrete vs damp shade).
2. **Roughness break-up:** Perturb `roughnessFactor` by `±0.08` (clamped inside `[0.04, 1.0]`) so low-angle golden-hour reflections shatter organically instead of forming a flat plastic sheen.
3. **Lane tire wear tracks:** Along road corridors, darken albedo slightly and lower roughness by `~0.08–0.14` in twin wheel-track bands centered on each lane (`smoothstep` masks with `e0 < e1`).
4. **Gutter darkening near curbs:** Within `~0.4–0.9 m` of the curb edge, apply subtle grime darkening (`0.78–0.92` multiplier) and higher roughness to anchor road-to-curb contact.
5. **Worn crosswalk & lane paint alpha erosion:** Modulate stripe alpha with high-frequency noise (`smoothstep(0.32, 0.72, n)`) so paint chips and wears naturally in tire tracks.

```glsl
float macroN = vfxNoise2D(vWorldPos.xz * uMacroScale);
diffuseColor.rgb *= mix(0.91, 1.07, macroN);
float warmth = (macroN - 0.5) * 0.045;
diffuseColor.rgb += vec3(warmth, warmth * 0.35, -warmth);
roughnessFactor = clamp(roughnessFactor + (0.5 - macroN) * 0.14, 0.04, 1.0);
```

---

## 5. Foliage Spherical/Dome Normal Transfer + Subsurface Translucency + Wind Sway

Flat leaf-card normals look papery and dark under directional golden-hour lighting.

1. **Blender Spherical/Dome Vertex Normal Transfer (Asset Stage):**
   - For palm crowns and coastal shrubs, transfer normals from a smooth enclosing sphere/dome (`Data Transfer` modifier or custom loop normal blend in `assets/scripts/slices/<name>/`) biased slightly upward (`+Z` in Blender / `+Y` in glTF).
   - Preserves soft sunlit crowns and cohesive dark-side silhouettes across every viewing angle.
2. **Backlit Golden-Hour Subsurface Translucency (Shader Stage):**
   - Inject view-to-sun wrap/back-scatter in `#include <lights_fragment_end>`:
   ```glsl
   vec3 sunDirN = normalize(uSunDir + vec3(1e-5));
   vec3 viewDirN = normalize(vViewPosition + vec3(1e-5));
   float backLit = pow(max(0.0001, dot(viewDirN, -sunDirN)), 3.0);
   reflectedLight.directDiffuse += diffuseColor.rgb * uSunColor * backLit * uTranslucency;
   ```
3. **GPU Wind Sway (Vertex Stage):**
   - Drive subtle low-amplitude vertex sway weighted by local height above the trunk base (`clamp(position.y / h, 0.0, 1.0)`) squared (`w * w`) and seeded by world/instance XZ phase so neighboring palms never bob in lockstep. Keep `uTime` strictly bounded/wrapped.

---

## 6. Startup-Baked Procedural VFX Atlas & Soft Particles (`web/src/engine/vfx-atlas.ts`)

Avoid white circular dot sprites and external PNG bloat by baking a compact **procedural VFX atlas** once at startup (`< 1.5 MB` VRAM, disposed cleanly on teardown):

- **Channels / Tiles:**
  - 4-channel seamless periodic noise tile (low/mid/high FBM + Voronoi/ridge channels for erosion and flow).
  - Soft multi-lobe smoke puff tile (non-circular silhouette with soft radial falloff).
  - Crisp 4-point star glint tile (for chrome/sun specular flashes and metal sparks).
- **2-Phase Curl-Flow Advection:**
  - Offset UV samples with two time-staggered flow phases blended by a triangle wave so drifting smoke/steam billows organically without visible texture stretching or popping.
- **Noise-Eroded Soft Drift Smoke & Streaked Water Spray:**
  - Multiply particle alpha by eroded noise threshold driven by normalized particle age (`uAge` / `aAge`):
    ```glsl
    float age = clamp(vAge, 0.0, 1.0);
    float mask = smoothstep(age * 0.65, age * 0.65 + 0.35, puffSample * noiseSample);
    alpha *= mask * vOpacity;
    ```
  - Stretch water spray & sparks along screen/velocity direction for crisp streaked silhouettes instead of blurry blobs.
- **Optional Depth-Softened Particles:**
  - When a scene depth texture is available on higher tiers, fade particle alpha smoothly against `max(0.0, sceneDepth - fragDepth)` (`smoothstep(0.0, softRange, depthDiff)`) to eliminate hard ground/curb clipping seams.

---

## 7. Shoreline Depth/Distance Foam & Schlick Fresnel Ocean

Keep water lightweight yet crisp at Vice Coast golden hour:

1. **Schlick Fresnel Reflectance:**
   ```glsl
   vec3 N = normalize(vOceanNormal + vec3(1e-5));
   vec3 V = normalize(vToCamera + vec3(1e-5));
   float NoV = clamp(dot(N, V), 0.0, 1.0);
   float oneMinusNoV = max(0.0, 1.0 - NoV);
   float om2 = oneMinusNoV * oneMinusNoV;
   float fresnel = 0.02 + 0.98 * (om2 * om2 * oneMinusNoV);
   ```
   Blend shallow turquoise-teal absorption near the beach with deep cobalt-azure reflections toward the horizon.
2. **Sun Glitter / Sparkling Specular:**
   - Perturb two scrolling normal octaves in opposite drift directions; add a tight GGX/Blinn highlight along the golden-hour sun vector clamped strictly `<= 5.0` so bloom halos stay crisp and localized.
3. **Shoreline Depth / Distance Foam:**
   - Drive dual-band foam using distance-to-shore (or water depth when available) modulated by periodic atlas noise and a gentle wave phase:
   ```glsl
   float shoreMask = 1.0 - smoothstep(0.0, uFoamWidth, max(0.0, vShoreDist));
   float foamNoise = texture2D(uVfxNoise, vWorldPos.xz * 0.12 + vec2(uTime * 0.03, -uTime * 0.02)).r;
   float foam = smoothstep(0.35, 0.75, shoreMask * 1.15 + foamNoise * 0.45);
   ```

---

## 8. Tiered Post-Processing & Shadow Stack (Loop v4.0)

Sync with [`docs/PERFORMANCE_BUDGETS.md`](PERFORMANCE_BUDGETS.md) and `web/tests/perf-budgets.json` (all numeric caps unchanged). Use **unclamped PMREM** for crisp metallic/clearcoat sun glints and `createInteriorEnvTexture` inside enterable buildings so interior metals never reflect an outdoor sky dome:

```text
EffectComposer (HalfFloatType, multisampling: 0)
  ├── RenderPass
  ├── N8AOPostPass (halfRes: true, gammaCorrection: false, cobalt-tinted)  [medium & high]
  └── EffectPass (camera, ...)
        ├── BloomEffect (mipmapBlur: true, luminanceThreshold >= 1.50)
        ├── VignetteEffect                                                  [high only]
        ├── ToneMappingEffect (AGX)
        ├── LUT3DEffect (32^3 Data3DTexture)                                [medium & high]
        └── SMAAEffect (sRGB-space)                                         [medium & high]
```

| Preset | Shadows (`CSM`) | `N8AOPostPass` | Post-Processing & Grade |
| --- | --- | --- | --- |
| `low` | OFF (0 cascades; `createContactShadowPool`) | OFF | OFF — raw WebGL render + `AgX` / `ACESFilmic` |
| `medium` (default) | 2-cascade `CSM` (`1024×1024`) | `halfRes: true`, `gammaCorrection: false`, cobalt-tinted | `HalfFloatType` `EffectComposer` + `Bloom` + `AgX` + `LUT3D` + sRGB-space `SMAA` |
| `high` | 3-cascade `CSM` (`2048×2048`) | `halfRes: true`, `gammaCorrection: false`, cobalt-tinted | `HalfFloatType` `EffectComposer` + `Bloom` + `Vignette` + `AgX` + `LUT3D` + sRGB-space `SMAA` |

*Notes:*
- Keep `multisampling: 0` on the `EffectComposer` when pairing with `N8AOPostPass` and let sRGB-space `SMAAEffect` inside the merged `EffectPass` handle anti-aliasing cleanly across WebGL2 drivers.
- Set `gammaCorrection: false` on `N8AOPostPass` because `ToneMappingEffect (AGX)` runs afterward in linear space; tint AO softly toward cobalt so shadowed corners stay vibrant rather than muddy gray.
- Bake the `32×32×32` `LUT3DEffect` `Data3DTexture` once at startup (trivial VRAM, zero per-frame allocs).

---

## 9. Zero Dead Uniforms Rule (Enforced by `verify-resources.mjs`)

Every uniform declared in `shader.uniforms` or custom GLSL **must** be actively referenced in the shader body, and every texture/model/helper asset wired into `web/public/assets/` must be actively imported and used (or explicitly allow-listed in the manifest/resource gate).

`node web/tests/verify-resources.mjs` (verified by `node web/tests/test-verify-resources.mjs`) fails the 14-step `pwsh -File verify.ps1` pipeline on:
- Shader safety violations: `inverted-smoothstep`, `driver-unsafe-cell-hash`, `unsafe-glsl-pow`, and `csm-chain-order`.
- Declared shader uniforms never read in GLSL.
- Orphaned/unreferenced `.glb`, `.hdr`, or texture files sitting dead on disk.
- Duplicate/unbounded resource allocations bypassing shared disposal hygiene.

Remove unused uniforms immediately during refactors rather than commenting out the line that reads them.
