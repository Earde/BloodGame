# BloodGame — Stylized PBR Shader & Rendering Cookbook (Loop v5.1)

> WebGL2 + Three.js `0.175` + `pmndrs/postprocessing` + `n8ao` + `CSM` recipes for the **dumb projector** (`web/src/`). Zero gameplay/physics logic in TS or GLSL. Engine module catalog: [ARCHITECTURE.md](ARCHITECTURE.md) §2 · Presets: [PERFORMANCE_BUDGETS.md](PERFORMANCE_BUDGETS.md) §2 · Visual bar: [ART_BIBLE.md](ART_BIBLE.md).

## 1. HDR NaN-Safety Checklist (`HalfFloatType` + `Bloom` `mipmapBlur`)
One `NaN`/`Infinity` pixel ruins an entire tile:

| Hazard | Unsafe | Safe Pattern |
| --- | --- | --- |
| Squaring | `pow(x, 2.0)` | `x * x` |
| Fractional power | `pow(x, p)` | `pow(max(0.0001, x), p)` |
| Zero normalize | `normalize(v)` | `normalize(v + vec3(1e-5))` |
| Division | `a / denom` | `a / max(denom, 1e-4)` |
| Inverted `smoothstep` | `smoothstep(hi, lo, x)` | Strictly `e0 < e1` (invert via `1.0 - smoothstep(lo, hi, x)`) |
| Unbounded emissive | `emissive * 20.0` | Clamp **`<= 5.0`** (`DEFAULT_BLOOM_THRESHOLD = 2.10`, floor `>= 1.50`) |
| Negative `sqrt`/`log` | `sqrt(x)` | `sqrt(max(0.0, x))` |
| Unclamped `mix` | `mix(a, b, t)` | `mix(a, b, clamp(t, 0.0, 1.0))` |

**Intel Arc D3D11 WebGL2 Rule (Loop v5.3):** Never use `floor()` cell hashes or `fract(sin(dot(...)))` in **any** GLSL shader or `chainOnBeforeCompile` patch — use grid-free analytic multi-sine domain-warped FBM. Static gate `web/tests/verify-resources.mjs` fails Step 5/14 globally on `inverted-smoothstep`, `driver-unsafe-cell-hash`, `unsafe-glsl-pow`, `unsafe-glsl-normalize`, `playable-zone-ts-prop`, `csm-chain-order`, dead uniforms, untracked assets, and `nondeterministic-slice-clock` (drive slice animations from Blood `telemetry.tick * 0.016`).

## 2. Measured PBR Guidelines (Dielectrics sRGB **`[38, 230]`**, `assets/material-palette.json`)

| Surface | Type | sRGB | `metalness` | `roughness` | Notes |
| --- | --- | --- | --- | --- | --- |
| Asphalt (dry) | Dielectric | `55–85` | `0.0` | `0.82–0.94` | Lower in wheel tracks; darker at curbs |
| Concrete / sidewalk | Dielectric | `135–190` | `0.0` | `0.82–0.95` | Subtle warm/cool macro patches |
| Tire / rubber | Dielectric | `48–62` | `0.0` | `0.85–0.95` | Never pure black; rely on AO & rim |
| Car paint (clearcoat) | Coat | Mid-high (`<= 200`) | `0.0–0.25` | `0.25–0.40` | `clearcoat: 1.0`, `clearcoatRoughness: 0.05–0.08` |
| Brushed alloy | Metal | `185–215` | `1.0` | `0.25–0.40` | Crisp PMREM sheen |
| Chrome / exhaust | Metal | `220–240` | `1.0` | `0.06–0.15` | Mirror sky/horizon |
| Wood (raw / varnish) | Dielectric | `90–155` | `0.0` | `0.60–0.80` / `0.20` | Varnish: `clearcoat: 0.8–1.0`, `0.08–0.12` |
| Coastal stucco | Dielectric | `155–205` | `0.0` | `0.80–0.92` | Warm sunset bounce |

**Packed ORM Scalar Guard & AOVs:** When a GLB material has `roughnessMap` or `metalnessMap`, keep TS overrides at **`roughness = 1.0, metalness = 1.0, color = '#ffffff'`**. `aov-modes.ts` provides `beauty | clay | value | roughness | normal | albedo | ao`, rendering linear roughness bytes (`R=rough, G=metal, B=0.18`) with `NoToneMapping` and bloom disabled outside `beauty` (target `roughnessAov.stdDev >= 0.12`).

## 3. Safe `CSM` + `onBeforeCompile` Chaining
Never overwrite `mat.onBeforeCompile` directly. Call `csm.setupMaterial(mat)` **first**, then `chainOnBeforeCompile(mat, uniqueCacheKey, (shader) => { ... })` (`shader-utils.ts`) so `prevCompile` runs first and shader caches never collide.

## 4. World-Space Macro Variation (`surface-patches.ts`)
Break tiling on roads, sidewalks, and stucco using world-space position (`vWorldPos`):
- Shift diffuse `±6–10%` with gentle warm/cool tint (`0.02–0.06` cycles/m).
- Perturb `roughnessFactor` by `±0.08` (clamped `[0.04, 1.0]`).
- Darken wheel tracks (`-0.08..0.14` roughness) and curb gutters (`0.78–0.92×` within `0.4–0.9m`).
- Erode crosswalk/lane paint alpha with noise (`smoothstep(0.32, 0.72, n)`).

```glsl
float macroN = vfxNoise2D(vWorldPos.xz * uMacroScale);
diffuseColor.rgb *= mix(0.91, 1.07, macroN);
float warmth = (macroN - 0.5) * 0.045;
diffuseColor.rgb += vec3(warmth, warmth * 0.35, -warmth);
roughnessFactor = clamp(roughnessFactor + (0.5 - macroN) * 0.14, 0.04, 1.0);
```

## 5. Foliage Normals, Backlit Translucency & Wind Sway
1. Transfer palm/shrub vertex normals from a smooth upward-biased enclosing sphere/dome in Blender (`transfer_dome_normals`).
2. Backlit wrap/translucency in `#include <lights_fragment_end>`:
   ```glsl
   vec3 sunN = normalize(uSunDir + vec3(1e-5)), viewN = normalize(vViewPosition + vec3(1e-5));
   reflectedLight.directDiffuse += diffuseColor.rgb * uSunColor * pow(max(0.0001, dot(viewN, -sunN)), 3.0) * uTranslucency;
   ```
3. GPU wind sway weighted by `(clamp(position.y / h, 0.0, 1.0))^2`, seeded per-instance XZ, wrapped `uTime`.

## 6. Procedural VFX Atlas & Soft Particles (`vfx-atlas.ts`, `< 1.5 MB` VRAM)
Bake 4-channel periodic noise + multi-lobe smoke puff + 4-point glint once at startup. Use 2-phase curl-flow advection, age-based noise erosion (`smoothstep(age * 0.65, age * 0.65 + 0.35, puff * noise)`), velocity-stretched streaks for sparks/spray, and optional depth softening against ground/curbs. Zero white circular dot sprites.
- **Anti-Donut Smoke Rule (Loop v5.2):** Never apply radial `edgeRim` brightening or rotationally-symmetric centered lobe overlays to smoke billboards — both create repeating ring/donut stamp halos. Sample off-center scrolling domain-warped fBm from `noiseAtlasTex` with a soft monotonic elliptical falloff.
- **AgX Selective Bloom Rule (Loop v5.2):** Small emissive indicator LEDs that must bloom clearly past `DEFAULT_BLOOM_THRESHOLD = 2.10` require pure saturated linear colors at intensity **`>= 3.4`** (`toneMapped: false` on tiny LED meshes) so AgX does not desaturate red into flat salmon.

## 7. Organic Ocean & Shoreline Foam (`water.ts`)
Grid-free 6-swell + 6-cross-chop domain-warped analytic normals (zero tiling/cell hashes), Schlick Fresnel (`0.02 + 0.98 * (1-NoV)^5`), tight GGX sun glitter clamped `<= 5.0`, scalloped seawall surf pockets (zero parallel stripes), and horizon aerial haze blended into `uHorizonColor`.

## 8. Post-Processing Pipeline (Presets: [PERFORMANCE_BUDGETS.md](PERFORMANCE_BUDGETS.md) §2)
Use unclamped PMREM outdoors and `createInteriorEnvTexture` indoors:
```text
EffectComposer (HalfFloatType, multisampling: 0)
  ├── RenderPass
  ├── N8AOPostPass (halfRes: true, gammaCorrection: false, cobalt-tinted)  [med & high]
  └── EffectPass: Bloom(mipmapBlur, 2.10) + Vignette[high] + AgX + LUT3D(32³)[med/high] + SMAA(sRGB)[med/high]
```

## 9. Zero Dead Uniforms & Assets
Every declared uniform must be read in GLSL, and every file in `web/public/assets/` must be declared in `manifest.json`/`asset-budgets.json` and referenced in code (enforced by `verify-resources.mjs` + `test-verify-resources.mjs`). Remove unused uniforms immediately.
