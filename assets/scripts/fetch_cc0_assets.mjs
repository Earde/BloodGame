import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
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
  const defaultFmt = item.format || 'jpg'
  const maps = item.maps || ['Diffuse', 'nor_gl', 'arm']
  const outDirRel = resolveOutRel(item.outDir)

  const cachedCandidates = maps.map((mapName) => {
    const base = `${outDirRel}/${item.id}_${mapName.toLowerCase()}_${resKey}`
    const preferredFmts =
      mapName === 'nor_gl' && item.preferPngNormal !== false ? ['png', defaultFmt] : [defaultFmt]
    const hit = preferredFmts.map((fmt) => `${base}.${fmt}`).find((rel) => cacheMatches(cache, rel))
    return { mapName, base, preferredFmts, cachedRel: hit || null }
  })

  if (cachedCandidates.every((c) => c.cachedRel !== null)) {
    stats.skipped += cachedCandidates.length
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
  for (const c of cachedCandidates) {
    if (c.cachedRel) {
      stats.skipped++
      continue
    }
    let chosenFmt = null
    let fileInfo = null
    for (const fmt of c.preferredFmts) {
      const candidate = data?.[c.mapName]?.[resKey]?.[fmt]
      if (candidate?.url) {
        chosenFmt = fmt
        fileInfo = candidate
        break
      }
    }
    if (!fileInfo?.url || !chosenFmt) {
      throw new Error(`Poly Haven texture '${item.id}' missing ${c.mapName}.${resKey}.(${c.preferredFmts.join('|')})`)
    }
    const rel = `${c.base}.${chosenFmt}`
    const outAbs = path.join(REPO_ROOT, rel)
    console.log(`Downloading texture ${item.id}/${c.mapName} (${resKey} ${chosenFmt}) -> ${rel}`)
    const dl = await downloadFile(fileInfo.url, outAbs, fileInfo.md5 || null, 'md5')
    cache[rel] = { source: 'polyhaven', id: item.id, map: c.mapName, bytes: dl.bytes, hash: dl.hash, algo: dl.algo }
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
  if (item.fetchAlpha) {
    const alphaInfo = data?.Alpha?.[resKey]?.png || data?.Alpha?.[resKey]?.jpg
    if (alphaInfo?.url) {
      const aExt = data?.Alpha?.[resKey]?.png ? 'png' : 'jpg'
      filesToFetch.push({
        rel: resolveOutRel(`${outDirRel}/textures/${item.id}_alpha_${resKey}.${aExt}`),
        url: alphaInfo.url,
        md5: alphaInfo.md5 || null,
      })
    }
  }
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

function extractZipArchive(zipAbs, destDirAbs) {
  fs.mkdirSync(destDirAbs, { recursive: true })
  if (process.platform === 'win32') {
    const escapedZip = zipAbs.replace(/'/g, "''")
    const escapedDest = destDirAbs.replace(/'/g, "''")
    const cmd = `Expand-Archive -LiteralPath '${escapedZip}' -DestinationPath '${escapedDest}' -Force`
    execFileSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', cmd], { stdio: 'inherit' })
  } else {
    execFileSync('unzip', ['-o', zipAbs, '-d', destDirAbs], { stdio: 'inherit' })
  }
}

function resolveSafeChild(rootDir, relChild) {
  const resolved = path.resolve(rootDir, relChild)
  const rootPrefix = rootDir.endsWith(path.sep) ? rootDir : `${rootDir}${path.sep}`
  if (resolved !== rootDir && !resolved.startsWith(rootPrefix)) {
    throw new Error(`Blocked unsafe archive path traversal: ${relChild}`)
  }
  return resolved
}

function normalizeExtractEntries(item) {
  const list = item.extractFiles
  if (!Array.isArray(list) || list.length === 0) return []
  const baseOutDir = resolveOutRel(item.outDir || `assets/sources/${item.id}`)
  return list.map((entry) => {
    if (typeof entry === 'string') {
      return { src: entry, destRel: resolveOutRel(`${baseOutDir}/${path.basename(entry)}`) }
    }
    const src = entry.entry || entry.src
    const destRel = resolveOutRel(entry.outFile || entry.dest || `${baseOutDir}/${path.basename(src)}`)
    if (!src) throw new Error(`Invalid extractFiles entry for '${item.id}'`)
    return { src, destRel }
  })
}

async function processDirectUrlAsset(kind, item, cache, stats, attributions) {
  const extractEntries = normalizeExtractEntries(item)
  const outRel = item.outFile ? resolveOutRel(item.outFile) : resolveOutRel(item.outDir || `assets/sources/${item.id}`)
  const expectedAlgo = item.sha256 ? 'sha256' : item.md5 ? 'md5' : 'sha256'
  const expectedHash = item.sha256 || item.md5 || null

  if (extractEntries.length > 0) {
    const allExtractedCached = extractEntries.every((e) => cacheMatches(cache, e.destRel))
    if (allExtractedCached) {
      stats.skipped += extractEntries.length
    } else {
      if (!item.url) throw new Error(`Direct URL zip asset '${item.id}' missing url`)
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodgame-zip-'))
      const tmpZip = path.join(tmpRoot, 'archive.zip')
      const tmpExtract = path.join(tmpRoot, 'out')
      try {
        console.log(`Downloading ${kind} archive ${item.id} -> extracting ${extractEntries.length} file(s)`)
        await downloadFile(item.url, tmpZip, expectedHash, expectedAlgo)
        extractZipArchive(tmpZip, tmpExtract)
        for (const e of extractEntries) {
          const srcAbs = resolveSafeChild(tmpExtract, e.src)
          if (!fs.existsSync(srcAbs)) {
            throw new Error(`Archive for '${item.id}' missing expected entry '${e.src}'`)
          }
          const destAbs = resolveSafeChild(REPO_ROOT, e.destRel)
          fs.mkdirSync(path.dirname(destAbs), { recursive: true })
          fs.copyFileSync(srcAbs, destAbs)
          const buf = fs.readFileSync(destAbs)
          cache[e.destRel] = { source: 'url-zip', id: item.id, bytes: buf.length, hash: hashBuffer(buf, 'sha256'), algo: 'sha256' }
          stats.downloaded++
        }
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true })
      }
    }
    attributions.push({
      kind,
      id: item.id,
      source: item.sourceUrl || item.url,
      license: item.license || 'CC0-1.0',
      purpose: item.purpose || '',
      path: outRel,
    })
    return
  }

  const outAbs = path.join(REPO_ROOT, outRel)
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
  fs.writeFileSync(ATTRIBUTION_PATH, lines.join('\n'), 'utf8')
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
    } else if (item.source === 'generated') {
      attributions.push({
        kind: 'Generated Texture',
        id: item.id,
        source: item.sourceUrl || 'procedural (see manifest purpose)',
        license: item.license || 'CC0-1.0',
        purpose: item.purpose || '',
        path: resolveOutRel(item.outFile || item.outDir || ''),
      })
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
