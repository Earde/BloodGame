# BloodGame — Art Bible ("Vice Coast Golden Hour")

> **Single visual truth** for all agents, asset pipelines, shaders, lighting setups, HUD/UI, and fresh-context Visual Director Critics.

## 0. Approved Top-1% Visual Reference Bar (`docs/references/`)

These 3 user-approved renders are the **non-negotiable visual benchmark** every game screenshot and Critic review is graded directly against:

1. **[ref-01-hero-3quarter.jpg](references/ref-01-hero-3quarter.jpg)** — Hero front-3/4 benchmark: sculpted retro-modern coupe with glossy clearcoat paint reflecting the sunset sky, dark tinted reflective glass, detailed multi-spoke alloy rims, matte rubber tires flush on weathered asphalt with tar seams, warm LED headlights with tasteful selective bloom, curved concrete curb, tiled sidewalk, lush stylized palms, warm glowing streetlamps, bollards, and layered 3-story pastel Art Deco facades.
2. **[ref-02-chase-action.jpg](references/ref-02-chase-action.jpg)** — Chase-cam multiplayer action benchmark: dynamic rear-3/4 framing behind crimson red & electric blue clearcoat sports coupes, glowing red LED taillights with selective bloom, drift tire smoke wisps & faint dark skid marks on weathered crosswalk asphalt, crisp long golden-hour shadows with cool cobalt fill, coastal horizon/ocean feel, streetlamps, bollards, and lively Art Deco storefronts.
3. **[ref-03-street-overview.jpg](references/ref-03-street-overview.jpg)** — Elevated intersection & street-dressing benchmark: wide two-lane weathered boulevard with crosswalks and lane dashes, tiled sidewalks packed with street furniture (traffic signals, planters, benches, fire hydrants, streetlamps, bollards), 3-to-5 story pastel coral/cream/terracotta/teal Art Deco buildings with striped awnings, recessed windows, balconies, rooftop parapets/AC/water towers, and neon signage breaking the skyline.

> **Anti-Slop Rule:** Any hero car, character, palm tree, or building that looks visibly closer to blocky programmer art than these 3 references **fails automatically** — even if it runs at 60 FPS and passes unit tests.

## 1. Aesthetic Target: Stylized PBR

**Reference Pillars:** *GTA Vice City / Sunset Overdrive / Fortnite* — bold, readable, chamfered silhouettes paired with genuine physically based rendering (PBR) material contrast, warm golden-hour sunlight, rich cool shadow fill, prefiltered PMREM environment reflections, and disciplined selective HDR bloom.

- **Never** realistic photo-slop (noisy, muddy, unreadable silhouettes at driving speed).
- **Never** flat untextured toy-blocks (uniform Lambert/Standard solid boxes with zero edge catch, zero roughness contrast, and empty flat streets).
- **Always** bold primary/secondary shapes, crisp chamfered bevels that catch golden specular rim light, clear foreground-vs-background value separation, and lively street dressing.

## 2. Lighting & Atmosphere

| Element | Target Value | Notes |
| --- | --- | --- |
| **Key Sunlight** | `#ffd29d` – `#ffb86c`, intensity `2.4–3.2` | Low-to-mid golden-hour elevation (~28°–38°) casting long directional shadows that sculpt buildings and vehicles. |
| **Sky / Shadow Fill (Hemisphere)** | Sky `#7bb6f0` / Ground `#6e6058`, intensity `0.9–1.3` | Cool cobalt/sky fill keeps shadowed wheels, tires, and building recesses crisp and colorful — never crushed black. |
| **Rim / Bounce Fill** | `#4d6b99` (or soft `#7ea6d8`), intensity `0.45–0.7` | Subtle opposing fill separates dark silhouettes and car windshields from asphalt. |
| **Coastal Sky Gradient** | Zenith `#3b82d6` → Mid `#6faae0` → Horizon `#ff9a76` | Baked into sky dome shader and fed through unclamped `PMREMGenerator` for authentic golden-to-cobalt reflections on cars and windows (pair with `createInteriorEnvTexture` for interior bays). |
| **Atmospheric Fog** | Analytical exponential height fog + Mie sun-inscatter (`web/src/engine/atmosphere.ts`), haze `#f0b99e`–`#c7d4e6` | Keeps foreground hero contrast crisp while bathing distant silhouettes in aerial perspective and warm directional sun glow. |
| **Tone Mapping** | **`AgX` tone mapping**, exposure `~1.0–1.15` | Clean filmic highlight rolloff and pastel desaturation; warm sun glints never clip harshly (plus cobalt-tinted `N8AO` and sRGB-space `SMAA`). |
| **Selective HDR Bloom** | **`DEFAULT_BLOOM_THRESHOLD = 2.10`** (floor `>= 1.50`), `mipmapBlur: true`, `intensity: 0.35–0.65` | Strictly hits true HDR emissives (taillights, brake lights, streetlamp bulbs, neon signs) and strong sun specular glints — **never** the whole road, sky, or HUD. |

### 2.1 Dynamic Time-of-Day Lighting Palette (`WorldClock`)

| Phase | Hours | Key Sun / Moon | Sky / Fill | Emissives (Lamps & Headlights) |
| --- | --- | --- | --- | --- |
| **Day** | `06:30–17:00` | `#fff2d6`, high elevation, intensity `2.6–3.0` | Bright coastal blue `#5fa8eb` / ground `#787066` | **OFF** (`0.0`) — lamps stay dark matte glass |
| **Golden Hour** | `17:00–18:20` | `#ffd096`, low sunset angle, intensity `2.4–3.2` | Sunset sky + cool cobalt shadow fill `#7bb6f0` | Warm-up begins near end of phase |
| **Dusk** | `18:20–19:00` | `#ff8f5c`, near horizon, fading `2.0 → 0.5` | Deep lavender-blue zenith `#304d82` → peach horizon | Smooth `0.0 → 1.0` warm-up ramp |
| **Night** | `19:00–05:30` | Cool moonlight `#8fb4ff`, intensity `0.55–0.85` | Night HDRI + indigo fill `#2a3f66` (never crushed black!) | **ON** (`1.0`) — warm `#ffcf86` pools + crisp selective bloom |
| **Dawn** | `05:30–06:30` | `#ffb482`, rising low, `0.5 → 2.4` | Peach-to-blue coastal transition | Smooth `1.0 → 0.0` cool-down ramp |

## 3. Color & PBR Material Contrast Table

| Surface | Base Color / Palette (sRGB) | Roughness | Metalness | Extra PBR / Notes |
| --- | --- | --- | --- | --- |
| **Road / Weathered Asphalt** | `#2c313b` – `#3a404c` (macro variation) | `0.78–0.92` | `0.00–0.05` | Tiled albedo/roughness/normal variation or subtle wear patches + tar seams + lane wear tracks; matte enough to contrast with clearcoat cars. |
| **Lane Markings / Crosswalks** | Sun-faded Yellow `#e5b94c` / Chalk `#d9dde3` | `0.72–0.85` | `0.00` | Slightly worn, matte paint; flush just above road (`+0.01–0.02m`) with zero z-fighting. |
| **Concrete Curbs & Sidewalks** | `#b8b2a6` – `#cec7b9` | `0.82–0.95` | `0.00` | Expansion joints/tile grid, curb bevel edge, subtle contact darkening near walls/base. |
| **Sunlit Stucco / Facades** | Cream `#eadcc4`, Coral `#e38c76`, Terracotta `#c96f53`, Coastal Teal `#4b9e9a`, Sandstone `#d6b88e` | `0.78–0.92` | `0.00` | Matte warm walls bounce golden light; never flat mid-gray cubes. |
| **Car Body Clearcoat** | Player/hero saturated colors (Host Red `#e02f36`, Client Blue `#2979e6`, Sunset Yellow `#f2b632`, Mint `#2ec4a9`) | `0.16–0.28` | `0.25–0.55` | `clearcoat: 1.0`, `clearcoatRoughness: 0.06–0.12` (where supported / high & medium) for crisp sky/sun reflections. |
| **Tinted Auto Glass** | `#1c2b3a` – `#24394d` | `0.05–0.12` | `0.15–0.35` | Strong Fresnel/PMREM reflection; never pure `#000000` matte hole. |
| **Chrome / Brushed Trim / Rims** | `#cfd6de` / `#9aa3ad` | `0.15–0.35` | `0.85–1.00` | Needs PMREM IBL to read properly as bright metal, never black plastic. |
| **Matte Rubber Tires** | `#23262b` – `#2d3138` | `0.85–0.96` | `0.00` | Clearly matte next to glossy rims/clearcoat body; tires must sit flush on `y = 0.0`. |
| **Foliage / Palm Fronds** | `#3e7d47` – `#5c9c4e` (sunlit tips `#7fb052`) | `0.58–0.78` | `0.00` | Stylized clustered silhouettes, gentle sway, warm backlit hue shift where feasible. |
| **Emissive Lights / Neon** | Headlights `#fff6df`, Taillights `#ff2b2b`, Streetlamps `#ffcf86`, Neon `#ff55b8` / `#3ef0e8` | — | — | HDR emissive intensity `> 1.2` (`toneMapped: false` or `emissiveIntensity: 1.5–4.0`) to drive selective bloom cleanly. |

## 4. Architectural, Horizon & Street Dressing Rules

- **ZERO fake buildings ever (`docs/LIVING_WORLD.md`):** Never place unenterable facade boxes or hollow gray-box buildings anywhere in the world — not even as background filler.
  - **Outside the playable street / horizon:** Frame vistas with **ocean, sandy beaches, stylized palms, coastal rocks, rolling hills/mountains, and dynamic HDRI sky**.
  - **Whenever a building IS added:** It must be 100% enterable and interactive (real interior, working/breakable door, interactive props/lights, culled on distance for 60 FPS), authored with 3 architectural layers:
    1. **Ground floor:** Storefront overhang/awning, recessed glass/interactive doorway, signage band, subtle base plinth.
    2. **Mid body:** Recessed window frames/sills, balcony ledges or pilasters, color-blocked cornice trim.
    3. **Rooftop:** Parapet lip, rooftop AC units, water tower, antenna, or stylized billboard/neon sign so silhouettes break against the sky.
- **Lively street dressing:** Rounded or chamfered curbs, crosswalk stripes, palms/planters, bollards, benches, glowing streetlights, trash bins, traffic/street signs, fire hydrants, or parked props.
- **Readable visual hierarchy:** High-contrast vehicles and interactable props pop against lower-frequency, slightly warmer/desaturated road and building backgrounds.
- **Chamfered edges:** Hero meshes and prominent props use beveled/chamfered edges (`0.02–0.08m`) so golden sunlight catches crisp edge highlights.

### 4.1 Playable Architectural Ensemble & LookDev Rules (Loop v5.0)

Achieve `ref-01..03` Stylized PBR richness across **any** playable space (streets, interiors, piers, roofs, plazas) with **zero fake buildings**:
- **Canonical Palette Contract (`assets/material-palette.json`):** Every visual feature records its canonical material slice (dielectric sRGB **`[38, 230]`**, roughness bands, bevel radii, texel density `256 px/m`) in Stage 1.2 alongside style-locked Concept Keyframes (`docs/features/<NN>-<slug>/refs/`).
- **Anchor structures:** 100% enterable Hero buildings (real interiors, working/breakable doors, `WorldClock` lights) paired with **100% open-air walkable/drivable Art Deco colonnades, covered patio pavilions, pergolas, boardwalks/piers, and coastal kiosks/lifeguard towers**.
- **Foreground & edge density:** Stepped planters (with 1:1 matching collision), benches, streetlamps, bollards, and layered multi-tier palm groves breaking sightlines at low, mid, and high heights.
- **Vista & Density Closure Rule:** Zero dead-straight road cutoffs, zero bald end-mounds, and zero barren terrain slabs; enclose exterior sightlines with curved/terraced civic & natural ensembles (layered headlands, rocky outcrops, boardwalks, open-air pavilions, and multi-tier groves sweeping past fog) and seal interiors with real walls, ceilings, floors, and framed windows — always keeping **100% Zero Fake Buildings** (every building genuinely enterable/interactive).
- **Hero Subject Illumination Rule:** Primary key light (outdoor Golden Hour sun azimuth OR interior key light) must illuminate the **hero subject and playable space** with crisp raking light and readable warm-vs-cool contrast — never bury the hero shot in accidental shadow (verified via `heroLighting` in `metrics.json`).
- **Multi-Material Architectural Tint & Glazing Depth Rule:** Never apply whole-building monochromatic `setColorAt` tinting across walls, trim, pilasters, and roofs together. Split tintable stucco wall submeshes from untinted cream/stone trim/pilasters/awnings, and build recessed dark reflective glazing over real interior depth (never flat gray daytime stickers or solid orange nighttime slabs).
- **Navigable Clearance Rule:** Enterable buildings, doorways, corridors, and drive-in bays must preserve clear lanes (`>= 0.45 m` margin from stools, counters, furniture, and columns for whichever actor traverses the space — on-foot player, NPC, or vehicle).

### 4.2 Stylized PBR Craft Standards Across Feature Archetypes

| Archetype | Silhouette & Detail Bar | Material / PBR Separation | Contact, Motion & Reactivity |
| --- | --- | --- | --- |
| **Vehicles** (cars, boats, aircraft) | Artist-made CC0/modular hero geometry, chamfered body seams, interior/cockpit, recessed light cavities & rotors/props | Glossy clearcoat paint vs dark Fresnel glass vs bright alloy/chrome vs matte rubber tires (`sRGB 48–62`) | Ground/waterline flush (`minY`), contact AO, suspension/pitch/roll, working lights/brakes/doors |
| **Characters & NPCs** | Expressive stylized proportions, distinct silhouette/hair/outfit per NPC (zero clones), clean face/hand topology | Matte skin & fabric (`roughness 0.72–0.92`) vs satin leather/denim vs metallic accessories/buckles | Grounded feet (`minY=0`), zero foot-sliding, idle/walk/run/react animations, unique archetype behavior |
| **Weapons & Combat** | Crisp receiver, barrel, optic/sights, grip, magazine & mechanical rails (merged static hardware) | Blued/anodized metal vs brushed steel vs matte polymer/wood stock vs glowing optics/sights | Clean grip/hand alignment, muzzle flash + shell/spark/impact decals, recoil/reload animation, audio punch |
| **Architecture & Interiors** | 3-layer exteriors + real open interior shells (walls, floor, ceiling, thickness, framed windows, furniture) | Separate tintable wall stucco vs untinted trim/pilasters vs recessed reflective glass vs wood/tile floors | Working/breakable hinged doors, `>= 0.45 m` navigable clearance, `WorldClock` interior/exterior lighting |
| **Props, Foliage & Environment** | Chamfered functional street/room props (`make_beveled_box` / `apply_bevel_and_weighted_normals`); spherical/dome-normal foliage crowns (`transfer_dome_normals`); `COLOR_0` AO/cavity/height bake; organic terrain/water variation | Non-metallic albedo inside `sRGB [38, 230]` (`assets/material-palette.json`), `256 px/m` texel density, packed ORM scalar guard (`rough=1, metal=1, color='#fff'`), soft macro break-up | Destructible/interactable/repairable lifecycles, wind sway driven by deterministic Blood tick, feathered VFX |
| **HUD, Menus & Diegetic UI** | Cohesive frosted-glass Vice Coast styling, crisp typography, compact collapsed defaults | High contrast legibility over both bright sky and dark night scenes | Zero overlap with hero subject/playfield, smooth live reactivity to P2P/sim state, mute & tier controls |

## 5. "Anti-Slop" Visual Red Flags (Auto-Fail / Heavy Penalty)

Any of the following is unacceptable and must be rejected by the Visual Director Critic:

1. **Flat uniform colors / gray-box buildings** with no windows, trim, awnings, or material variation.
2. **Ungrounded / floating or sunken geometry** (tires floating above or sunk into road `y = 0.0`, buildings/poles hovering, cars clipping into curbs/sidewalks).
3. **Crushed black shadows or muddy tint** where tires, dark trims, or building shadows lose readable shape.
4. **Blown-out full-screen bloom** washing out sky, road, buildings, or HUD text.
5. **Missing material separation** (rubber tires look as glossy as car paint, chrome reads as flat black, glass reads as an opaque hole).
6. **Dead / empty corridors** with long stretches of bare asphalt and zero street props, landmarks, or vertical silhouette breaks.
7. **Z-fighting / flickering decals** (lane lines or shadows fighting with road plane).
8. **Unreadable or cluttered HUD/UI** (low contrast text, overlapping debug walls obscuring the hero vehicle, cheap unstyled system text).
9. **Heading / camera / control mismatch** (headlights on the wrong end, car sliding sideways unnaturally, camera clipping through walls or blocking the action).
10. **Zero programmer-art / zero blind `bmesh` hero sculpting** (hero vehicles, characters, or organic foliage built by stacking raw boxes/cylinders in Python instead of using artist-made CC0 3D models + PBR textures & HDRIs).

### 5.1 Mandatory Visual Craft & Look-Dev Standards (Loop v5.0)

Core asset and LookDev rules enforced across every feature archetype:

1. **8-Tile Live-Pipeline Turntable Gate (Stage 1.5):** Every hero vehicle, character, weapon, architecture, foliage, prop, and landmark `.glb` MUST pass `verify-assets.mjs` **and** be visually inspected on the **8-tile live-pipeline `createRenderPipeline` Turntable** (`front34`, `side + 1.8m scale bar`, `rear34`, `closeup`, `night`, `top34`, `clay`, `roughness` in `web/test-artifacts/turntables/*.png`) with quantitative occupancy/clip/crush checks and a flat fresh-context Turntable Critic score **`>= 8.0/10`** *before* Stage 2. Immediately reject smooth plastic noodle trunks, untextured foliage, or bland hero assets lacking cavities/bevels/seams.
2. **Silky Shadows & Ground Contact AO:** Directional shadow camera frustums MUST stay tightly fitted and texel-snapped around the local player (`±22–26m`, `bias=-0.00025`, `normalBias=0.015`, `2048` `PCFSoftShadowMap` on `high` / `1024` `PCFShadowMap` on `medium`) — zero staircase shadow aliasing beside vehicles. Render baked/radial ground contact AO under every vehicle on **all** presets (`low`, `medium`, `high`).
3. **Real Cloudy Sky, Pinpoint Stars & Seamless Horizon:** Golden Hour/Day skies use real cloudy pure-sky HDRI backgrounds (`scene.background`) paired with PMREM IBL — never flat gradient bands. Night skies use crisp `1–2px` `THREE.Points` pinpoint stars (`sizeAttenuation: false`) — never `floor()` block grids or oversized blurry circles. Ocean/park planes extend far past fog and blend seamlessly to the horizon with zero hard rectangular corners.
4. **Specular & Selective Bloom Discipline:** Keep `BloomEffect` at **`DEFAULT_BLOOM_THRESHOLD = 2.10`** (hard floor `>= 1.50`) so sunlight on clearcoat paint or alloy rims **never** clips into blown-out white-pink patches. Drive only intentional HDR emissives (taillights, brake lights, headlights, amber streetlamp bulbs, neon) above threshold.
5. **Zero Programmer-Art VFX:**
   - **Puddles & Light Pools:** Organic feathered radial alpha textures clamped cleanly to the supporting surface (never hard-edged rectangular quads overhanging curbs).
   - **Water Geysers:** Elongated translucent spray streaks + soft radial mist plumes anchored directly at the sheared nozzle (never opaque solid spheres).
   - **Drift Smoke & Skid Marks:** Soft billowing multi-lobe alpha plumes spawned from rear tires only on real slip/braking + fading dark rubber skid marks on asphalt.
   - **Headlight Beams:** Road-clamped shader falloff beams that never slice through raised curbs onto sidewalks or beaches.
