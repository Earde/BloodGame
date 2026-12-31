# BloodGame — €0 / Zero-Git-LFS Deployment & Online P2P Plan

> **Status:** **LIVE** (`2026-12-31`) — gepubliceerd zonder Git LFS op **€0/maand**.
> - **Speelbare Live URL:** `https://bloodgame.eardelb.workers.dev`
> - **Health Check:** `https://bloodgame.eardelb.workers.dev/health`
> - **GitHub Repo (pure broncode, `19.45 MiB`, 0 LFS):** `https://github.com/Earde/BloodGame`
> - **Runtime Assets Release (`51` files, `37.37 MB`):** `https://github.com/Earde/BloodGame/releases/tag/assets-latest`
> - **Her-publiceren assets/bundels:** `pwsh -File scripts/publish-assets.ps1` (na `blood build` + `npm --prefix web run build`; uploadt `sim.wasm`, alle `.glb`, HDRI, runtime PBR maps en `web/dist/assets/*.js`, zonder de 3 Blender-only PNG texture-mappen).
> - **Worker & Durable Object:** `deploy/worker/src/index.ts` (`SignalRoom` SQLite DO met WebSocket Hibernation + `ping`/`pong` auto-response + edge-cached GitHub Release proxy via `caches.default`). Bestaande `stock-battle-realtime` worker is ongemoeid gelaten.
> - **Vrienden uitnodigen:** Klik `FRIENDS` in de HUD → `HOST ROOM` → `COPY INVITE LINK` (of deel `https://bloodgame.eardelb.workers.dev/?mode=client&room=<jouw-code>`).
> **Doel:** BloodGame wereldwijd speelbaar hosten zonder Git LFS en met **€0 extra maandelijkse kosten**, inclusief echte cross-internet P2P multiplayer.

---

## 1. Huidige Footprint Audit & Bundel-Dieet (Geen Git LFS!)

Op basis van live repo-meting (pre-F06 `web/dist/` + F06 GLB's):

| Onderdeel | In Git? | Omvang (gemeten) | Hoe geproduceerd |
| --- | --- | --- | --- |
| Broncode (`sim/`, `web/src/`, `assets/scripts/`, `docs/`) | **Ja** | `< 10 MB` | Pure tekstbestanden (`.blood`, `.ts`, `.py`, `.md`, `.json`) |
| `assets/sources/` | Nee (`.gitignore`) | `63.61 MB` (62 files) | Herproduceerbaar via `node assets/scripts/fetch_cc0_assets.mjs` + `assets/manifest.json` |
| `web/public/assets/*.glb` | Nee (`.gitignore`) | `~18–20 MB` (+ `~1.08 MB` F06 GLB's) | Blender 5.3.1 headless build (`build_all_assets.py`) |
| `web/public/sim.wasm` | Nee (`.gitignore`) | `204.2 KiB` | Blood compiler (`wasm32-unknown-unknown`) |
| `web/public/assets/textures/` & `env/` | Nee (`.gitignore`) | `~29 MB` | Gekopieerde/bewerkte CC0 textures + HDRI |
| `web/dist/` (totaal, pre-F06) | Nee (`.gitignore`) | **`57.16 MB`** (62 files; grootste: `5.56 MB`) | `npm --prefix web run build` |
| `git remote` | — | *(leeg — nog geen GitHub remote)* | Aan te maken in Fase 1 |

### Directe Bundel-Dieet Winst: 5 PNG Normal Maps (`23.75 MB` in `web/dist/`)

Live `web/src/` scan wijst uit dat **3 van de 5** zware 1K PNG normal maps **ongebruikt** zijn in de web-runtime:

| Texture-map | `web/src/` refs | PNG normal | Diff + ARM | Totaal | Actie |
| --- | --- | --- | --- | --- | --- |
| `concrete_floor_worn_02` | **0 (ongebruikt)** | `5.56 MB` | `1.33 MB` | **`6.89 MB`** | Niet meenemen in web-bundle (verwijder uit release-tarball / `fetch_cc0_assets`) |
| `rusty_painted_metal` | **0 (ongebruikt)** | `5.53 MB` | `0.81 MB` | **`6.34 MB`** | Niet meenemen in web-bundle |
| `painted_plaster_wall` | **0 (ongebruikt)** | `5.42 MB` | `1.14 MB` | **`6.56 MB`** | Niet meenemen in web-bundle |
| `concrete_tiles_02` | 1 (`boulevard.ts:63`) | `5.02 MB` | `0.99 MB` | `6.01 MB` | Converteer normal map PNG → q90 JPEG/WebP (`~0.35–0.5 MB`) |
| `asphalt_02` | 1 (`environment.ts:68`) | `2.22 MB` | `0.98 MB` | `3.20 MB` | Converteer normal map PNG → q90 JPEG/WebP (`~0.25–0.4 MB`) |

> **Resultaat bundel-dieet:** alleen al het schrappen van de 3 ongebruikte maps (`-19.79 MB`) + converteren van de 2 gebruikte normal maps (`-6.5 MB`) brengt `web/dist/` van **`~58 MB` terug naar `~31 MB`** (`-46%`, zonder visueel verlies!).

*(Overige grootste bestanden: `protagonist.glb` `4.31 MB`, `sports_car.glb` `1.82 MB`, `palm_tree.glb` `1.27 MB` — allemaal ruim onder de 25 MiB Cloudflare Pages-limiet.)*

---

## 2. Grote Bestanden & Blender/Blood Builds Zonder Git LFS (€0/mnd)

### Waarom een naïeve `git push → Vercel build` faalt
Cloud build runners (Vercel, Cloudflare Pages, GitHub Actions standaard) hebben **geen Blender 5.3.1** en **geen Blood compiler (`blood` + `wasm-ld`)**. Bovendien wil je gegenereerde `.glb` / `.wasm` / `.png` bestanden niet in Git of Git LFS (LFS free tier = slechts 1 GB opslag / 1 GB bandbreedte per maand).

### De 2-Fase Zero-LFS Oplossing
De broncode-repo blijft brandschoon (`< 10 MB`); binaire assets bouwen lokaal na een groene `verify.ps1`:

- **Fase A — Nu (`< 100 MB` bundel): GitHub Release (`assets-latest`)**
  - Gratis **2 GB per bestand**, **0 MB Git LFS quota**, onbeperkt versies.
  - Eén lokaal commando (nieuw script `scripts/publish-assets.ps1`) verpakt na `verify.ps1`:
    `bloodgame-assets.tar.gz` (`web/public/sim.wasm` + `web/public/assets/*.glb` + `env/` + *alleen gebruikte* `textures/`) en uploadt via `gh release upload assets-latest`.
  - GitHub Actions (of deploy-script) haalt `bloodgame-assets.tar.gz` op, pakt uit in `web/public/`, draait `npm --prefix web run build`, en publiceert `web/dist/`.
- **Fase B — Schaal (`100 MB – 10 GB` of viraal verkeer): Cloudflare R2 Free Tier**
  - **10 GB opslag gratis**, **€0 egress-kosten** (ook bij miljoenen downloads!).
  - Stel `VITE_ASSET_BASE_URL=https://assets.jouwdomein.nl` in zodat de browser GLB's/textures direct van R2 streamt met immutable cache headers.

---

## 3. Hosting Vergelijking (€0 extra kosten als prioriteit)

| Platform | Prijs | Bandbreedte / Limieten | Grootste file | P2P Signaling | Oordeel |
| --- | --- | --- | --- | --- | --- |
| **Cloudflare Pages (Free)** | **€0 / altijd** | **Onbeperkt** statisch verkeer | `25 MiB` (max hier: `5.56 MB`) | Naadloos met Workers + Durable Objects | **Aanbevolen voor €0 zonder risico** |
| **Bestaande Vercel Pro** *(al `$20/mnd` betaald)* | **€0 extra** *(tot 1 TB)* | `1 TB/mnd` Fast Data Transfer (~30.000 loads à `31 MB`, ~17.000 à `58 MB`), daarna **`$0.15/GB`** overage | `100 MB` | Stateless Functions missen room state (aparte signaling nodig) | **Snelle start** (`vercel deploy --prebuilt --prod`), let op overage |
| **GitHub Pages (Free)** | **€0 / altijd** | `1 GB` site / `100 GB/mnd` soft limit (~3.200 loads à `31 MB`) | `100 MB` | Alleen statisch (aparte signaling nodig) | Prima voor solo-demo |

### Advies
1. **Nul risico op onverwachte rekeningen:** **Cloudflare Pages (Free) + GitHub Release (`assets-latest`)**. Onbeperkte bandbreedte, globale CDN, geen creditcard-overage mogelijk.
2. **Snelste live preview vandaag:** **Bestaande Vercel Pro (`--prebuilt --prod`) + GitHub Release**. Geen extra account nodig; schakel over naar Cloudflare Pages + R2 zodra traffic richting `> 500 GB/mnd` gaat.

---

## 4. Online P2P Multiplayer Echt Werkend Maken Over Internet (€0/mnd)

### Eerlijke Gap-Audit van `web/src/engine/net.ts`
- `BroadcastSignaling` (`net.ts:36`) gebruikt `BroadcastChannel` → werkt **alleen tussen tabs in dezelfde browser** (heeft al `stun:stun.l.google.com:19302` op `net.ts:152`, maar peers op andere apparaten kunnen elkaar niet vinden).
- `HttpSignaling` (`net.ts:55`) gebruikt lokaal `/signal/events` (SSE) + `/signal/send` (POST) met **`iceServers: []`** → alleen bedoeld voor `verify-p2p.mjs` lokaal.
- **Ontbreekt voor publiek internet:**
  1. Een **internet-bereikbare WebRTC signaling relay** met room-isolatie.
  2. **Publieke STUN + optionele TURN fallback** voor spelers achter strenge mobiele/kantoor-NAT's.
  3. Een **compacte Room Lobby UI in HUD** (`Solo` / `Host Room → Kopieer Link` / `Join via ?mode=host&room=...` of room code).

### €0 Signaling Opties (behoud `broadcast` + `http` voor `verify-p2p.mjs`!)

| Optie | Free Tier | Stateful Rooms? | Complexiteit | Notities |
| --- | --- | --- | --- | --- |
| **Cloudflare Worker + Durable Object** *(aanbevolen)* | `100k req/dag`, **€0** | **Ja** (WebSocket hibernation) | Laag (~100 regels TS) | Exact dezelfde stack als Pages + R2; geen cold-start drift |
| **Supabase Realtime Broadcast** | `2M msgs/mnd`, `200 concurrent`, **€0** | Ja (channels per room) | Heel laag | Geen eigen server; project pauzeert na 7 dagen inactiviteit |
| **Trystero (BitTorrent/MQTT/Nostr)** | **€0**, zero-server | Pub/sub via publieke relays | Laag | Minder betrouwbaar op strenge firewalls; geen eigen SLA |

### STUN / TURN (NAT Traversal)
- Voeg voor de nieuwe `ws`-signaling transport naast Google STUN ook Cloudflare STUN toe:
  `stun:stun.l.google.com:19302`, `stun:stun.cloudflare.com:3478`.
- **Optioneel voor strenge NAT's (4G/5G/werk):** **Cloudflare Calls TURN** — gratis tot **`1 TB/mnd`** egress; short-lived credentials opvragen via dezelfde Worker.

---

## 5. Stappenplan naar Live (4 Fases)

| Fase | Acties | Verificatie |
| --- | --- | --- |
| **Fase 1 — Git & Bundel-Dieet** | 1. Maak privé/publieke GitHub repo + `git remote add origin`. 2. Houd `.gitignore` exact zoals nu (`< 10 MB` repo, zero LFS). 3. Verwijder 3 ongebruikte texture-mappen uit web-bundle en converteer `concrete_tiles_02` / `asphalt_02` normal PNG → q90 JPEG/WebP (`web/dist/` → `~31 MB`). | `git count-objects -vH` (`< 20 MB`), `pwsh -File verify.ps1` exit `0`, `web/dist/` `<= 35 MB`. |
| **Fase 2 — Zero-LFS Release Pipeline** | 1. Voeg `scripts/publish-assets.ps1` toe (`tar -czf bloodgame-assets.tar.gz` van `sim.wasm` + `*.glb` + `env/` + gebruikte `textures/` → `gh release upload assets-latest --clobber`). 2. Voeg optionele GitHub Action toe die `assets-latest` ophaalt + `npm --prefix web run build` draait. | Verse checkout + unpack + `vite build` geeft werkende `web/dist/` zonder lokale Blender/Blood. |
| **Fase 3 — Statische Deploy (€0)** | **Cloudflare Pages** (of tijdelijk `vercel deploy --prebuilt --prod`) + cache headers voor versie-gepinde assets: `Cache-Control: public, max-age=31536000, immutable` voor `assets/*.glb`, `textures/*`, `env/*`; `no-cache` voor `index.html`. Optioneel `COOP: same-origin` / `COEP: require-corp` alleen als `SharedArrayBuffer` nodig wordt (nu niet nodig voor `sim.wasm`). | Live HTTPS URL laadt `0` console/404 errors; `sim.wasm` + alle GLB's laden `< 3s` op warme cache. |
| **Fase 4 — Online P2P Multiplayer** | 1. Voeg `SignalKind = 'ws'` (`WebSocketSignaling`) + STUN/TURN config toe aan `web/src/engine/net.ts` (behoud `'broadcast'` en `'http'`). 2. Deploy ~100-regel **Cloudflare Worker + Durable Object** signaling endpoint (`wss://...`). 3. Bouw compacte HUD Room Lobby (`Solo`, `Host Room`, `Join Code`, `?mode=host&room=XXXX` kopieerlink). | `verify-p2p.mjs` blijft `0` regressie; live test tussen **2 verschillende netwerken** (bijv. desktop Wi-Fi ↔ telefoon 4G) met synchronized movement, traffic en audio events. |
