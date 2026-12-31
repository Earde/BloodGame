# BloodGame — 100-Player Zero-Cost P2P Architecture

> Target: **100 concurrent players** inside a seamless open world with **\$0 game-server hosting cost**. Cloudflare Durable Objects carry **control & signaling only** (ICE/SDP + deterministic cell election); 100% of gameplay state travels directly browser-to-browser over WebRTC DataChannels.

## 1. Why the Current Star Topology Stops at ~8 Players
`web/src/engine/net.ts` (`MAX_PLAYERS = 8`) uses a single host star:
- Host sends full `SNAPSHOT_FLOATS` (`~1.8 KiB`) to every peer at ~30 Hz -> at 100 peers, host egress would be `100 × 1.8 KiB × 30 ≈ 5.4 MB/s` (~43 Mbps) and 99 open `RTCPeerConnection`s per tab.

## 2. Spatial Cell Authority (`128 m × 128 m` Grid)
Partition the open world into deterministic `128 m × 128 m` cells (`cellX = floor(x / 128)`, `cellZ = floor(z / 128)`):
- Every cell owns only the dynamic entities currently inside it (players, vehicles, destructibles, projectiles, AI).
- Each cell has a **single Cell Authority** elected deterministically: the active peer inside (or adjacent to) that cell with the lowest lexical `peerId` / epoch tuple `(epoch, peerId)`.
- Players subscribe to their **current cell + 8 neighbors** (3×3 neighborhood = `384 m × 384 m` local horizon) and exchange authoritative input/state only with peers inside their active cell cluster.

## 3. Bounded WebRTC Mesh (`8–16` DataChannels per Peer)
- Hard cap per browser tab: **`MAX_DIRECT_PEERS = 16`** (12 nearest/same-cell peers + up to 4 gossip/neighbor relay peers).
- Never connect all-to-all (`N×N`); total connections scale `O(N)` instead of `O(N²)`.
- Separate two DataChannels per link:
  - `state` (unordered, `maxRetransmits: 0`): compact quantized binary deltas.
  - `control` (ordered, reliable): discrete world events (`door_opened`, `lamp_broken`, `vehicle_exploded`, `cell_handoff`).

## 4. 3-Ring Area-of-Interest (AOI) Quantized Binary Deltas
Replace raw `Float32Array` full snapshots with delta-encoded bitmasked binary packets (`~20–40 B` per active entity):

| Ring | Distance | Rate | Payload |
| --- | --- | --- | --- |
| **Ring 0 — Near** | `< 60 m` | `20–30 Hz` | Quantized `int16` pos (`1 cm` local cell offset), `uint16` yaw/pitch/roll, `int16` vel, packed anim/damage/flags |
| **Ring 1 — Mid** | `60–180 m` | `5–10 Hz` | Quantized pos + yaw + vehicle/damage state bitmask |
| **Ring 2 — World** | `> 180 m` | `1 Hz` | `O(log N)` gossip map blips (`playerId`, `cellX`, `cellZ`, `wanted`, `iconKind`) |

**Bandwidth math (100 players, dense hotspot of 15 nearby peers):**
- Per-peer uplink/downlink stays under **`~25–60 KB/s`** (well within typical home Wi-Fi & mobile connections).

## 5. Free Signaling & Zero-Downtime Cell/Host Migration
- **Cloudflare Durable Object** handles only: WebSocket room presence, SDP/ICE relay, and cell-authority epoch announcements (free-tier CPU/requests easily cover friend/community rooms).
- **Zero-downtime handoff:** Because simulation state is deterministic **Blood WASM** (`@budget(max_heap_allocs: 0)`), every peer inside a cell keeps the latest verified cell snapshot in WASM memory. When a Cell Authority disconnects or exits the cell:
  1. The DO bumps `epoch` and announces the next lowest `peerId` as the new authority.
  2. That peer resumes stepping from the latest verified cell snapshot with zero world reset or loading screen.
  3. Any peer crossing a cell boundary sends a single reliable `entity_handoff` packet on `control` with its serialized Blood entity record.

## 6. Anti-Chaos & Trust Model
Per project policy (*"play with friends, no central server"*): prioritize **smoothness, fun, and zero cost** over heavyweight anti-cheat. Peer packets are validated for structural bounds (`NaN`, packet length, finite coords, valid enum tags) so a malformed packet never crashes WASM or Three.js.

## 7. Implementation Milestones (`E04-p2p-100-player-cell-sharding`)
1. Binary quantized entity codec (`sim/core/net_codec.blood` ↔ `web/src/engine/net-codec.ts`) with round-trip tests.
2. Spatial cell registry & 3-ring AOI interest scheduler (`sim/game/slices/net_cells/`).
3. Bounded `MAX_DIRECT_PEERS = 16` WebRTC pool manager & `O(log N)` gossip layer (`web/src/engine/net-mesh.ts`).
4. DO cell-authority epoch election & seamless handoff (`deploy/worker/src/index.ts`).
5. Automated 100-virtual-peer load & convergence test proving bandwidth + zero-downtime migration invariants.
