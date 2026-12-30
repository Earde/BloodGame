import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..', '..')
const MANIFEST_PATH = path.join(REPO_ROOT, 'assets', 'manifest.json')
const CACHE_PATH = path.join(REPO_ROOT, 'assets', '.fetch-cache.json')
const ATTRIBUTION_PATH = path.join(REPO_ROOT, 'assets', 'ATTRIBUTION.md')

const USER_AGENT = 'BloodGame-AssetFetcher/1.0 (local-dev)'
const POLYHAVEN_FILES_API = 'https://api.polyhaven.com/files'

function readJson(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))
}

function hashBuffer(buf, algo) {
  return crypto.createHash(algo).update(buf).digest('hex')
}

function hashFile(filePath, algo) {
  return hashBuffer(fs.readFileSync(filePath), algo)
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching JSON: ${url}`)
  }
  return res.json()
}

async function downloadFile(url, destPath, expectedHash = null, hashAlgo = 'md5') {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} downloading ${url}`)
  }
  const buf = Buffer.from(await res.arrayBuffer())
  if (expectedHash) {
    const actual = hashBuffer(buf, hashAlgo)
    if (actual.toLowerCase() !== expectedHash.toLowerCase()) {
      throw new Error(`Checksum mismatch (${hashAlgo}) for ${destPath}: expected ${expectedHash}, got ${actual}`)
    }
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const tmpPath = `${destPath}.tmp-${process.pid}`
  fs.writeFileSync(tmpPath, buf)
  fs.renameSync(tmpPath, destPath)
  return { bytes: buf.length, hash: hashBuffer(buf, hashAlgo), algo: hashAlgo }
}

function cacheMatches(cache, relPath) {
  const absPath = path.join(REPO_ROOT, relPath)
  const entry = cache[relPath]
  if (!entry || !fs.existsSync(absPath)) return false
  const stat = fs.statSync(absPath)
  if (entry.bytes !== undefined && stat.size !== entry.bytes) return false
  if (entry.hash && entry.algo) {
    return hashFile(absPath, entry.algo).toLowerCase() === entry.hash.toLowerCase()
  }
  return true
}

function resolveOutRel(filePath) {
  return filePath.replace(/\\/g, '/')
}

async function processPolyHavenHdri(item, cache, stats, attributions) {
  const outRel = resolveOutRel(item.outFile)
  const outAbs = path.join(REPO_ROOT, outRel)

  if (cacheMatches(cache, outRel)) {
    stats.skipped++
    attributions.push({
      kind: 'HDRI',
      id: item.id,
      source: `Poly Haven (https://polyhaven.com/a/${item.id})`,
      license: item.license || 'CC0-1.0',
      purpose: item.purpose || '',
      path: outRel,
    })
    return
  }

  const data = await fetchJson(`${POLYHAVEN_FILES_API}/${encodeURIComponent(item.id)}`)
  const resKey = item.resolution || '1k'
  const fmt = item.format || 'hdr'
  const fileInfo = data?.hdri?.[resKey]?.[fmt]
  if (!fileInfo?.url) {
    throw new Error(`Poly Haven HDRI '${item.id}' missing hdri.${resKey}.${fmt}`)
  }

  console.log(`Downloading HDRI ${item.id} (${resKey} ${fmt}) -> ${outRel}`)
  const dl = await downloadFile(fileInfo.url, outAbs, fileInfo.md5 || null, 'md5')
  cache[outRel] = { source: 'polyhaven', id: item.id, bytes: dl.bytes, hash: dl.hash, algo: dl.algo }
  stats.downloaded++
  attributions.push({
    kind: 'HDRI',
    id: item.id,
    source: `Poly Haven (https://polyhaven.com/a/${item.id})`,
    license: item.license || 'CC0-1.0',
    purpose: item.purpose || '',
    path: outRel,
  })
}

async function processPolyHavenTexture(item, cache, stats, attributions) {
  const resKey = item.resolution || '1k'
  const fmt = item.format || 'jpg'
  const maps = item.maps || ['Diffuse', 'nor_gl', 'arm']
  const outDirRel = resolveOutRel(item.outDir)

  const expectedFiles = maps.map((mapName) => ({
    mapName,
    rel: `${outDirRel}/${item.id}_${mapName.toLowerCase()}_${resKey}.${fmt}`,
  }))

  const allCached = expectedFiles.every((f) => cacheMatches(cache, f.rel))
  if (allCached) {
    stats.skipped += expectedFiles.length
    attributions.push({
      kind: 'PBR Texture Set',
      id: item.id,
      source: `Poly Haven (https://polyhaven.com/a/${item.id})`,
      license: item.license || 'CC0-1.0',
      purpose: `${item.purpose || ''} [${maps.join(', ')} @ ${resKey}]`,
      path: outDirRel,
    })
    return
  }

  const data = await fetchJson(`${POLYHAVEN_FILES_API}/${encodeURIComponent(item.id)}`)
  for (const f of expectedFiles) {
    if (cacheMatches(cache, f.rel)) {
      stats.skipped++
      continue
    }
    const fileInfo = data?.[f.mapName]?.[resKey]?.[fmt]
    if (!fileInfo?.url) {
      throw new Error(`Poly Haven texture '${item.id}' missing ${f.mapName}.${resKey}.${fmt}`)
    }
    const outAbs = path.join(REPO_ROOT, f.rel)
    console.log(`Downloading texture ${item.id}/${f.mapName} (${resKey} ${fmt}) -> ${f.rel}`)
    const dl = await downloadFile(fileInfo.url, outAbs, fileInfo.md5 || null, 'md5')
    cache[f.rel] = { source: 'polyhaven', id: item.id, map: f.mapName, bytes: dl.bytes, hash: dl.hash, algo: dl.algo }
    stats.downloaded++
  }

  attributions.push({
    kind: 'PBR Texture Set',
    id: item.id,
    source: `Poly Haven (https://polyhaven.com/a/${item.id})`,
    license: item.license || 'CC0-1.0',
    purpose: `${item.purpose || ''} [${maps.join(', ')} @ ${resKey}]`,
    path: outDirRel,
  })
}

async function processPolyHavenModel(item, cache, stats, attributions) {
  const resKey = item.resolution || '1k'
  const outDirRel = resolveOutRel(item.outDir || `assets/sources/${item.id}`)
  const data = await fetchJson(`${POLYHAVEN_FILES_API}/${encodeURIComponent(item.id)}`)
  const gltfEntry = data?.gltf?.[resKey]?.gltf
  if (!gltfEntry?.url) {
    throw new Error(`Poly Haven model '${item.id}' missing gltf.${resKey}.gltf`)
  }

  const mainFileName = path.basename(new URL(gltfEntry.url).pathname)
  const filesToFetch = [{ rel: `${outDirRel}/${mainFileName}`, url: gltfEntry.url, md5: gltfEntry.md5 || null }]
  if (gltfEntry.include && typeof gltfEntry.include === 'object') {
    for (const [incRel, incInfo] of Object.entries(gltfEntry.include)) {
      if (incInfo?.url) {
        filesToFetch.push({
          rel: resolveOutRel(`${outDirRel}/${incRel}`),
          url: incInfo.url,
          md5: incInfo.md5 || null,
        })
      }
    }
  }

  for (const f of filesToFetch) {
    if (cacheMatches(cache, f.rel)) {
      stats.skipped++
      continue
    }
    const outAbs = path.join(REPO_ROOT, f.rel)
    console.log(`Downloading model ${item.id} -> ${f.rel}`)
    const dl = await downloadFile(f.url, outAbs, f.md5, 'md5')
    cache[f.rel] = { source: 'polyhaven', id: item.id, bytes: dl.bytes, hash: dl.hash, algo: dl.algo }
    stats.downloaded++
  }

  attributions.push({
    kind: '3D Model',
    id: item.id,
    source: `Poly Haven (https://polyhaven.com/a/${item.id})`,
    license: item.license || 'CC0-1.0',
    purpose: item.purpose || '',
    path: outDirRel,
  })
}

async function processDirectUrlAsset(kind, item, cache, stats, attributions) {
  const outRel = resolveOutRel(item.outFile)
  const outAbs = path.join(REPO_ROOT, outRel)
  const expectedAlgo = item.sha256 ? 'sha256' : item.md5 ? 'md5' : 'sha256'
  const expectedHash = item.sha256 || item.md5 || null

  if (cacheMatches(cache, outRel)) {
    stats.skipped++
  } else {
    if (!item.url) {
      throw new Error(`Direct URL asset '${item.id}' missing url`)
    }
    console.log(`Downloading ${kind} ${item.id} -> ${outRel}`)
    const dl = await downloadFile(item.url, outAbs, expectedHash, expectedAlgo)
    cache[outRel] = { source: 'url', id: item.id, bytes: dl.bytes, hash: dl.hash, algo: dl.algo }
    stats.downloaded++
  }

  attributions.push({
    kind,
    id: item.id,
    source: item.sourceUrl || item.url,
    license: item.license || 'CC0-1.0',
    purpose: item.purpose || '',
    path: outRel,
  })
}

function writeAttributionFile(attributions) {
  const lines = [
    '# BloodGame — Asset Attribution',
    '',
    'Auto-generated by `assets/scripts/fetch_cc0_assets.mjs` from `assets/manifest.json`.',
    '',
    '> **Powered by [Poly Haven](https://polyhaven.com/)** — CC0 public-domain HDRIs, PBR textures, and 3D models fetched via the public Poly Haven API.',
    '',
    '| Type | ID | License | Source | Output Path | Purpose |',
    '| --- | --- | --- | --- | --- | --- |',
  ]
  for (const a of attributions) {
    lines.push(`| ${a.kind} | \`${a.id}\` | ${a.license} | ${a.source} | \`${a.path}\` | ${a.purpose} |`)
  }
  lines.push('')
  fs.writeFileSync(ATTRIBUTION_PATH, lines.join('\n'))
}

async function main() {
  if (!fs.existsSync(MANIFEST_PATH)) {
    throw new Error(`Missing manifest at ${MANIFEST_PATH}`)
  }
  const manifest = readJson(MANIFEST_PATH)
  const cache = readJson(CACHE_PATH, {})
  const stats = { downloaded: 0, skipped: 0 }
  const attributions = []

  for (const item of manifest.hdris || []) {
    if (item.source === 'polyhaven') {
      await processPolyHavenHdri(item, cache, stats, attributions)
    } else if (item.source === 'url') {
      await processDirectUrlAsset('HDRI', item, cache, stats, attributions)
    } else {
      throw new Error(`Unsupported HDRI source '${item.source}' for '${item.id}'`)
    }
  }

  for (const item of manifest.textures || []) {
    if (item.source === 'polyhaven') {
      await processPolyHavenTexture(item, cache, stats, attributions)
    } else if (item.source === 'url') {
      await processDirectUrlAsset('PBR Texture', item, cache, stats, attributions)
    } else {
      throw new Error(`Unsupported texture source '${item.source}' for '${item.id}'`)
    }
  }

  for (const item of manifest.models || []) {
    if (item.source === 'polyhaven') {
      await processPolyHavenModel(item, cache, stats, attributions)
    } else if (item.source === 'url') {
      await processDirectUrlAsset('3D Model', item, cache, stats, attributions)
    } else {
      throw new Error(`Unsupported model source '${item.source}' for '${item.id}'`)
    }
  }

  fs.mkdirSync(path.dirname(CACHE_PATH), { recursive: true })
  fs.writeFileSync(CACHE_PATH, JSON.stringify(cache, null, 2))
  writeAttributionFile(attributions)

  console.log(
    JSON.stringify(
      {
        ok: true,
        downloaded: stats.downloaded,
        skippedCached: stats.skipped,
        attributedAssets: attributions.length,
        attributionFile: 'assets/ATTRIBUTION.md',
      },
      null,
      2,
    ),
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
