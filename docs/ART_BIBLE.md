# BloodGame — Art Bible ("Vice Coast Golden Hour", Loop v5.1)

> **Single visual truth** for assets, shaders, lighting, HUD/UI, and Critic reviews.

## 0. Approved Top-1% Visual Bar (`docs/references/`)
Every render and Critic verdict is graded strictly side-by-side against:
1. **[ref-01-hero-3quarter.jpg](references/ref-01-hero-3quarter.jpg):** Hero front-3/4 coupe (clearcoat sunset reflection, dark tinted glass, multi-spoke alloys, matte rubber flush on weathered asphalt, selective LED bloom, curved curb, tiled sidewalk, palms, lamps, bollards, 3-story pastel Art Deco facades).
2. **[ref-02-chase-action.jpg](references/ref-02-chase-action.jpg):** Rear-3/4 chase action (crimson & blue clearcoat coupes, selective red taillight bloom, drift smoke wisps & skids, warm/cobalt shadows, ocean horizon, lively storefronts).
3. **[ref-03-street-overview.jpg](references/ref-03-street-overview.jpg):** Elevated intersection (two-lane boulevard, crosswalks, street furniture, 3–5 story coral/cream/terracotta/teal Art Deco buildings, awnings, recessed windows, balconies, rooftop parapets/AC/water towers, neon signs).

*Anti-Slop Rule:* Anything visibly closer to blocky programmer art than `ref-01..03` **fails automatically** — even at 60 FPS with green tests.

## 1. Aesthetic Target: Stylized PBR
*GTA Vice City / Sunset Overdrive / Fortnite* — bold chamfered silhouettes, genuine PBR contrast, warm golden-hour sun, cool cobalt shadow fill, unclamped PMREM reflections, and selective HDR bloom. Never noisy photo-slop; never flat untextured toy-blocks.

## 2. Lighting & Atmosphere (`WorldClock` phases: [LIVING_WORLD.md](LIVING_WORLD.md) §2)

| Element | Target | Notes |
| --- | --- | --- |
| **Key Sun** | `#ffd29d`–`#ffb86c`, `2.4–3.2` | ~28°–38° golden-hour elevation; crisp long shadows (`CSM`, tight player frustum). |
| **Sky / Shadow Fill** | Sky `#7bb6f0` / Ground `#6e6058`, `0.9–1.3` | Cool cobalt fill keeps shadowed wheels, tires & recesses colorful — never crushed black. |
| **Rim / Bounce** | `#4d6b99`–`#7ea6d8`, `0.45–0.7` | Separates dark silhouettes and windshields from asphalt. |
| **Sky Gradient & PMREM** | `#3b82d6` -> `#6faae0` -> `#ff9a76` | Cloudy HDRI background + unclamped PMREM (+ `createInteriorEnvTexture` indoors). |
| **Fog** | Exponential height fog + Mie (`#f0b99e`–`#c7d4e6`) | Crisp foreground contrast with warm horizon inscatter (`atmosphere.ts`). |
| **Tone Mapping & Bloom** | `AgX` (`~1.0–1.15`); `Bloom` **`2.10`** (`>= 1.50`) | Selective HDR emissives + strong sun glints only; never washes out road/sky/HUD. |

## 3. Color & PBR Material Contrast (Dielectric sRGB **`[38, 230]`**, `assets/material-palette.json`)

| Surface | sRGB / Palette | Roughness | Metalness | Notes |
| --- | --- | --- | --- | --- |
| **Asphalt** | `#2c313b`–`#3a404c` | `0.78–0.92` | `0.00–0.05` | Macro variation, wear tracks, tar seams |
| **Lane / Crosswalk Paint** | Yellow `#e5b94c` / Chalk `#d9dde3` | `0.72–0.85` | `0.00` | Worn matte, `+0.01–0.02m` flush, zero z-fighting |
| **Concrete / Sidewalks** | `#b8b2a6`–`#cec7b9` | `0.82–0.95` | `0.00` | Tile joints, beveled curbs, contact darkening |
| **Sunlit Stucco** | Cream `#eadcc4`, Coral `#e38c76`, Terracotta `#c96f53`, Teal `#4b9e9a`, Sand `#d6b88e` | `0.78–0.92` | `0.00` | Warm bounce; split from untinted trim |
| **Car Clearcoat** | Saturated hero colors (`#e02f36`, `#2979e6`, `#f2b632`, `#2ec4a9`) | `0.16–0.28` | `0.25–0.55` | `clearcoat: 1.0`, `clearcoatRoughness: 0.06–0.12` |
| **Tinted Glass** | `#1c2b3a`–`#24394d` | `0.05–0.12` | `0.15–0.35` | Strong Fresnel/PMREM; never `#000` matte hole |
| **Chrome / Alloy** | `#cfd6de` / `#9aa3ad` | `0.15–0.35` | `0.85–1.00` | Needs PMREM IBL to read as bright metal |
| **Rubber Tires** | `#23262b`–`#2d3138` | `0.85–0.96` | `0.00` | Matte next to rims/paint; flush on `y = 0.0` |
| **Foliage / Palms** | `#3e7d47`–`#5c9c4e` (tips `#7fb052`) | `0.58–0.78` | `0.00` | Dome normals + gentle sway + backlit tips |
| **Emissives / Neon** | `#fff6df`, `#ff2b2b`, `#ffcf86`, `#ff55b8`, `#3ef0e8` | — | — | HDR `1.5–4.0` (cap `<= 5.0`) |

## 4. Architecture, Closure & Archetype Standards
- **Zero Fake Buildings ([LIVING_WORLD.md](LIVING_WORLD.md)):** Every building is 100% enterable with 3 layers: (1) awning, recessed glazing/door, signage, plinth; (2) recessed windows/sills, pilasters, cornice; (3) parapet, AC, water tower, antenna/neon. Pair with open-air interactive colonnades, pavilions, pergolas, boardwalks, and kiosks. Vistas use ocean, sand, palms, rocks, hills, and HDRI sky.
- **Vista & Density Closure:** Zero dead-straight road cutoffs, bald end-mounds, or barren slabs. Enclose exteriors with curved/terraced civic & natural ensembles sweeping into fog; seal interiors with real walls, ceilings, floors, and framed windows.
- **No-Cel-Outline Architectural Rule (Loop v5.2):** Masonry plinths and pilasters use warm weathered concrete (`#8e8a82`, never charcoal `#2d3640` slate — reserve dark slate strictly for thin steel hardware/flashing). Keep vertex AO gentle on light matte architecture (`aoStrength <= 0.45`, `heightGrimeStrength <= 0.16`) so bevels never look cel-outlined or inked.
- **Ground-Transition & Apron Rule (Loop v5.2):** Every exterior building or street prop must sit on a concrete apron, sidewalk, or chamfered curb skirt — never naked on cracked asphalt driving lanes.
- **Dark-State Emissive Separation (Loop v5.2.1):** Never render unlit/broken lamp globes on an un-tonemapped pale `MeshBasicMaterial`; split lit HDR globes (`toneMapped: false`) from light-reactive `MeshStandardMaterial` frosted glass so broken/daytime globes naturally read dark at night.
- **Pure-Channel AgX LEDs (Loop v5.2.1):** Small ruby/emerald status LEDs must set `color=0`, `roughness=0.9`, `envMapIntensity=0`, and pure saturated linear emissive (`>= 4.0`, `toneMapped: false`) so environment IBL never washes them peach/pink.
- **Full-Perimeter Vista Closure & Coastal Landside Grounding (Loop v5.2.1):** Rendered seawalls/barriers must match Blood clamp bounds along oceanfront edges only — **never** float the playable corridor as a narrow straight rectangular pier surrounded by ocean on 3 sides. Ground the landside edge with continuous terrain/coastal dunes/open-air civic pavilions and sweep road extensions smoothly into atmospheric fog (tracking `edgeDensityRatio` against `ref-01`).
- **Hero Illumination:** Primary key light (outdoor sun azimuth or interior key) sculpts the hero with raking warm-vs-cool contrast (`heroLighting.heroShadowBuried === false`).
- **Multi-Material Tint, Glazing & Clearance:** Separate tintable stucco submeshes from untinted trim/pilasters/awnings (zero whole-building `setColorAt`); recessed dark reflective glazing over real interior depth; `>= 0.45 m` navigable clearance; chamfered bevels (`0.02–0.08m`).

### 4.1 Craft Standards Across Feature Archetypes
| Archetype | Silhouette & Detail | PBR Separation | Contact & Reactivity |
| --- | --- | --- | --- |
| **Vehicles** | CC0/modular hero, bevel seams, interior, recessed lights | Clearcoat vs Fresnel glass vs alloy/chrome vs matte tires | `minY` flush, contact AO, pitch/roll, lights/doors |
| **Characters / NPCs** | Stylized proportions, unique outfit/hair (zero clones) | Matte skin/fabric (`0.72–0.92`) vs satin leather vs metal | Grounded feet, zero sliding, idle/move/react anims |
| **Weapons / Combat** | Receiver, barrel, optic, grip, merged static hardware | Blued/brushed metal vs matte polymer/wood vs optics | Clean grip, muzzle/spark/decals, recoil/reload SFX |
| **Arch & Interiors** | 3-layer shell, real interior, thickness, furniture | Tintable wall vs untinted trim vs dark reflective glass | Hinged breakable doors, `>= 0.45 m` clearance, `WorldClock` lights |
| **Props / Foliage / Env** | Beveled props, dome-normal crowns, `COLOR_0` AO/cavity | sRGB `[38, 230]`, `256 px/m`, ORM scalar guard (`1,1,'#fff'`) | Destructible/repairable, deterministic wind, feathered VFX |
| **HUD / Menus / UI** | Frosted Vice Coast style, compact defaults | High day & night contrast | Zero hero occlusion (`assertBoxInFrame`), live reactivity |

## 5. Anti-Slop Red Flags (Auto-Fail)
1. Flat uniform/gray-box buildings lacking trim, recessed glazing, or awnings.
2. Floating, sunken, or clipping geometry (`minY` / curbs / doorways).
3. Crushed black shadows or muddy tint hiding tires/dark trim.
4. Blown full-screen bloom washing out sky, road, or HUD.
5. Missing material separation (glossy tires, black chrome, opaque glass).
6. Empty bare corridors lacking props, landmarks, or vertical rhythm.
7. Z-fighting decals or flickering lines.
8. Low-contrast or overlapping HUD obstructing the hero subject.
9. Heading/camera mismatch or cameras clipping walls.
10. Blind `bmesh` hero sculpting (no CC0 models + PBR textures + HDRIs).

*Pipeline rules:* 8-tile live-pipeline turntables ([bloodgame-art-asset](../.agents/skills/bloodgame-art-asset/SKILL.md)), tight texel-snapped `CSM` shadows (`2` cascades) + contact AO on both `medium` & `high` presets, cloudy HDRI day sky + `1–2px` pinpoint night stars, `Bloom 2.10` (`>= 1.50`), and noise-eroded/streaked VFX (zero circular blobs; see [bloodgame-lookdev](../.agents/skills/bloodgame-lookdev/SKILL.md)).

## 6. Loop v6.0 Realism, Variety, Animation & VFX Standards
1. **Ban Canvas-2D Cross-Card Foliage & Dodecahedron Rocks:** Every shrub, fern, hedgerow, and coastal boulder must be a sculpted CC0/Blender 3D asset with curved geometry, dome normals, `COLOR_0` AO/cavity, hard ARM occlusion, wind sway, and `*_lod1.glb`.
2. **Minimum Architectural Variety (`>= 3` Distinct Variants per District):** Never clone one boxy building GLB with tint swaps. Mix varied footprints, heights, rooflines, balconies, awnings, signage, and weathered trim (`>= 3` distinct silhouettes, all 100% enterable).
3. **Rounded Bevels & Grounded Contact:** Eliminate razor-sharp boxy corners — chamfer all foreground edges (`0.02–0.08m`) and anchor props flush on aprons/curbs/terrain.
4. **Weight-Shifted Animation Craft:** Blend locomotion smoothly with hip/shoulder counter-rotation, foot grounding (zero sliding), upper-body aim/recoil layering, melee follow-through/hitstop, and hinged car door enter/exit transitions.
5. **Layered Multi-Stage VFX:** Replace single-cone muzzle flashes and flat smoke puffs with layered emissive core + brief light pulse + brass casings + directional tracers + material-specific impact sparks/dust/glass/decals + noise-eroded volumetric smoke plumes.
