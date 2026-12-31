import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const USER_AGENT = 'BloodGame-AssetSearcher/1.0 (local-dev)'
const API_BASE = 'https://api.polyhaven.com/assets'
const CACHE_PATH = path.join(os.tmpdir(), 'bloodgame-polyhaven-index.json')
const CACHE_TTL_MS = 24 * 60 * 60 * 1000
const ALL_TYPES = ['models', 'textures', 'hdris']

function parseArgs(argv) {
  const opts = { type: 'all', query: '', limit: 10, manifestSnippet: false, refresh: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--manifest-snippet') {
      opts.manifestSnippet = true
    } else if (arg === '--refresh') {
      opts.refresh = true
    } else if (arg === '--type' && argv[i + 1] !== undefined) {
      opts.type = argv[++i].toLowerCase()
    } else if (arg.startsWith('--type=')) {
      opts.type = arg.slice(7).toLowerCase()
    } else if (arg === '--query' && argv[i + 1] !== undefined) {
      opts.query = argv[++i]
    } else if (arg.startsWith('--query=')) {
      opts.query = arg.slice(8)
    } else if (arg === '--limit' && argv[i + 1] !== undefined) {
      opts.limit = Number.parseInt(argv[++i], 10)
    } else if (arg.startsWith('--limit=')) {
      opts.limit = Number.parseInt(arg.slice(8), 10)
    }
  }
  if (opts.type !== 'all' && !ALL_TYPES.includes(opts.type)) {
    throw new Error(`Invalid --type '${opts.type}'. Expected one of: models, textures, hdris, all`)
  }
  if (!Number.isFinite(opts.limit) || opts.limit < 1) {
    opts.limit = 10
  }
  return opts
}

function readCache() {
  if (!fs.existsSync(CACHE_PATH)) return null
  try {
    const parsed = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || !parsed.types) return null
    return parsed
  } catch {
    return null
  }
}

function writeCache(cache) {
  const tmpPath = `${CACHE_PATH}.tmp-${process.pid}`
  fs.writeFileSync(tmpPath, JSON.stringify(cache), 'utf8')
  fs.renameSync(tmpPath, CACHE_PATH)
}

async function fetchAssetIndex(assetType) {
  const url = `${API_BASE}?t=${encodeURIComponent(assetType)}`
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching Poly Haven index for '${assetType}'`)
  }
  return res.json()
}

async function loadIndexes(requestedTypes, refresh) {
  const now = Date.now()
  const existing = refresh ? null : readCache()
  const cache = existing ? { ...existing, types: { ...existing.types } } : { fetchedAt: now, types: {} }
  const isFresh = existing && typeof existing.fetchedAt === 'number' && now - existing.fetchedAt < CACHE_TTL_MS
  let dirty = false

  for (const t of requestedTypes) {
    if (!isFresh || !cache.types[t]) {
      cache.types[t] = await fetchAssetIndex(t)
      dirty = true
    }
  }

  if (dirty) {
    cache.fetchedAt = now
    writeCache(cache)
  }
  return cache.types
}

function scoreTerm(term, idLower, idParts, nameLower, nameParts, tagsLower, catsLower, descLower) {
  let pts = 0
  if (idLower === term) pts += 24
  else if (idParts.includes(term)) pts += 14
  else if (idLower.includes(term)) pts += 8

  if (nameLower === term) pts += 18
  else if (nameParts.includes(term)) pts += 11
  else if (nameLower.includes(term)) pts += 6

  if (tagsLower.some((t) => t === term)) pts += 9
  else if (tagsLower.some((t) => t.includes(term))) pts += 4.5

  if (catsLower.some((c) => c === term)) pts += 7.5
  else if (catsLower.some((c) => c.includes(term))) pts += 3.5

  if (descLower.includes(term)) pts += 2
  return pts
}

function scoreAsset(id, meta, terms) {
  const dlLog = Math.log10(Math.max(0, Number(meta.download_count) || 0) + 1)
  if (terms.length === 0) return dlLog

  const idLower = id.toLowerCase()
  const idParts = idLower.split(/[_\-\s]+/).filter(Boolean)
  const nameLower = String(meta.name || '').toLowerCase()
  const nameParts = nameLower.split(/[^a-z0-9]+/).filter(Boolean)
  const tagsLower = Array.isArray(meta.tags) ? meta.tags.map((t) => String(t).toLowerCase()) : []
  const catsLower = Array.isArray(meta.categories) ? meta.categories.map((c) => String(c).toLowerCase()) : []
  const descLower = String(meta.description || '').toLowerCase()

  let total = 0
  let matched = 0
  for (const term of terms) {
    const pts = scoreTerm(term, idLower, idParts, nameLower, nameParts, tagsLower, catsLower, descLower)
    if (pts > 0) {
      total += pts
      matched++
    }
  }
  if (matched === 0) return -1
  return total + matched * 3 + dlLog * 0.6
}

function buildManifestSnippet(assetType, id, meta) {
  const purpose = String(meta.name || id)
  if (assetType === 'hdris') {
    return {
      section: 'hdris',
      entry: {
        id,
        source: 'polyhaven',
        resolution: '1k',
        format: 'hdr',
        license: 'CC0-1.0',
        outFile: `web/public/assets/env/${id}_1k.hdr`,
        purpose,
      },
    }
  }
  if (assetType === 'textures') {
    return {
      section: 'textures',
      entry: {
        id,
        source: 'polyhaven',
        resolution: '1k',
        maps: ['Diffuse', 'nor_gl', 'arm'],
        format: 'jpg',
        license: 'CC0-1.0',
        outDir: `web/public/assets/textures/${id}`,
        purpose,
      },
    }
  }
  return {
    section: 'models',
    entry: {
      id,
      source: 'polyhaven',
      resolution: '1k',
      license: 'CC0-1.0',
      outDir: `assets/sources/${id}`,
      purpose,
    },
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const targetTypes = opts.type === 'all' ? ALL_TYPES : [opts.type]
  const terms = opts.query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean)

  const indexes = await loadIndexes(targetTypes, opts.refresh)
  const hits = []

  for (const t of targetTypes) {
    const entries = indexes[t]
    if (!entries || typeof entries !== 'object') continue
    for (const [id, meta] of Object.entries(entries)) {
      if (!meta || typeof meta !== 'object') continue
      const score = scoreAsset(id, meta, terms)
      if (score < 0) continue
      const hit = {
        id,
        type: t,
        name: String(meta.name || id),
        categories: Array.isArray(meta.categories) ? meta.categories : [],
        tags: Array.isArray(meta.tags) ? meta.tags.slice(0, 12) : [],
        downloadCount: Number(meta.download_count) || 0,
        score: Number(score.toFixed(2)),
        url: `https://polyhaven.com/a/${id}`,
      }
      if (opts.manifestSnippet) {
        hit.manifestSnippet = buildManifestSnippet(t, id, meta)
      }
      hits.push(hit)
    }
  }

  hits.sort((a, b) => b.score - a.score || b.downloadCount - a.downloadCount || a.id.localeCompare(b.id))
  const results = hits.slice(0, opts.limit)
  process.stdout.write(
    `${JSON.stringify({ ok: true, query: opts.query, type: opts.type, count: results.length, results }, null, 2)}\n`,
  )
}

main().catch((err) => {
  process.stderr.write(`${JSON.stringify({ ok: false, error: err?.message || String(err) })}\n`)
  process.exit(1)
})
