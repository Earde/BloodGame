import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const WEB_ROOT = path.resolve(__dirname, '..')
const REPO_ROOT = path.resolve(WEB_ROOT, '..')
const PUBLIC_ASSETS_DIR = path.join(WEB_ROOT, 'public', 'assets')
const MANIFEST_PATH = path.join(REPO_ROOT, 'assets', 'manifest.json')
const BUDGETS_PATH = path.join(REPO_ROOT, 'assets', 'asset-budgets.json')
const WEB_SRC_DIR = path.join(WEB_ROOT, 'src')
const ASSET_SCRIPTS_DIR = path.join(REPO_ROOT, 'assets', 'scripts')

function walkFiles(dir, extFilter = null) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, extFilter))
    } else if (!extFilter || extFilter.includes(path.extname(entry.name).toLowerCase())) {
      out.push(full)
    }
  }
  return out
}

function toPosix(p) {
  return p.replace(/\\/g, '/')
}

function stripGlslComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\r\n]*/g, '')
}

function main() {
  const issues = []
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'))
  const budgets = JSON.parse(fs.readFileSync(BUDGETS_PATH, 'utf8'))

  // 1. Collect all declared asset files and dirs from manifest + asset-budgets.
  const declaredFiles = new Set()
  const declaredDirs = []

  const registerManifestItem = (item) => {
    if (item.outFile) {
      declaredFiles.add(toPosix(item.outFile))
    }
    if (item.outDir) {
      declaredDirs.push(toPosix(item.outDir).replace(/\/+$/, ''))
    }
  }

  for (const item of manifest.hdris || []) registerManifestItem(item)
  for (const item of manifest.textures || []) registerManifestItem(item)
  for (const item of manifest.models || []) registerManifestItem(item)
  for (const entry of budgets.assets || []) {
    if (entry.file) {
      declaredFiles.add(`web/public/assets/${toPosix(entry.file)}`)
    }
  }

  // Every file in web/public/assets/ must be accounted for.
  const diskAssetFiles = walkFiles(PUBLIC_ASSETS_DIR)
  for (const absFile of diskAssetFiles) {
    const relRepo = toPosix(path.relative(REPO_ROOT, absFile))
    const inFiles = declaredFiles.has(relRepo)
    const inDirs = declaredDirs.some((d) => relRepo === d || relRepo.startsWith(`${d}/`))
    if (!inFiles && !inDirs) {
      issues.push({
        kind: 'untracked-asset-file',
        file: relRepo,
        message: `File exists in web/public/assets/ but is not declared in assets/manifest.json or assets/asset-budgets.json`,
      })
    }
  }

  // 2. Every manifest hdris[] and textures[] entry must be referenced in web/src/**/*.ts or assets/scripts/*.py.
  const codeFiles = [
    ...walkFiles(WEB_SRC_DIR, ['.ts']),
    ...walkFiles(ASSET_SCRIPTS_DIR, ['.py']),
  ]
  const codeCorpus = codeFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n')

  const entriesToCheck = [
    ...(manifest.hdris || []).map((e) => ({ section: 'hdris', ...e })),
    ...(manifest.textures || []).map((e) => ({ section: 'textures', ...e })),
  ]
  for (const entry of entriesToCheck) {
    const id = entry.id || ''
    const outRef = entry.outFile
      ? path.basename(entry.outFile)
      : entry.outDir
        ? path.basename(entry.outDir)
        : ''
    const hasId = id.length > 0 && codeCorpus.includes(id)
    const hasOut = outRef.length > 0 && codeCorpus.includes(outRef)
    if (!hasId && !hasOut) {
      issues.push({
        kind: 'unused-manifest-entry',
        section: entry.section,
        id,
        ref: outRef,
        message: `Manifest ${entry.section} entry '${id}' (${outRef}) is not referenced in web/src/**/*.ts or assets/scripts/*.py`,
      })
    }
  }

  // 3. Scan GLSL template literals in web/src/*.ts containing `void main(`.
  const tsFiles = walkFiles(WEB_SRC_DIR, ['.ts'])
  let shadersChecked = 0
  const templateLiteralRe = /`((?:\\.|[^`\\])*)`/g
  const uniformDeclRe = /\buniform\s+(?:(?:lowp|mediump|highp)\s+)?[A-Za-z_]\w*\s+([A-Za-z_]\w*)(?:\s*\[\s*\d+\s*\])?\s*;/g

  for (const tsFile of tsFiles) {
    const rel = toPosix(path.relative(REPO_ROOT, tsFile))
    const src = fs.readFileSync(tsFile, 'utf8')
    let shaderIdx = 0
    let m
    templateLiteralRe.lastIndex = 0
    while ((m = templateLiteralRe.exec(src)) !== null) {
      const raw = m[1]
      if (!/void\s+main\s*\(/.test(raw)) continue
      shadersChecked++
      shaderIdx++
      const cleaned = stripGlslComments(raw)

      let um
      uniformDeclRe.lastIndex = 0
      while ((um = uniformDeclRe.exec(cleaned)) !== null) {
        const uniformName = um[1]
        // Remove this declaration span, then check remaining shader body for identifier usage.
        const withoutDecl = cleaned.slice(0, um.index) + ' ' + cleaned.slice(um.index + um[0].length)
        const usageRe = new RegExp(`\\b${uniformName}\\b`)
        if (!usageRe.test(withoutDecl)) {
          issues.push({
            kind: 'unused-glsl-uniform',
            file: rel,
            shaderIndex: shaderIdx,
            uniform: uniformName,
            message: `GLSL uniform '${uniformName}' in ${rel} (shader #${shaderIdx}) is declared but never referenced`,
          })
        }
      }
    }
  }

  const result = {
    ok: issues.length === 0,
    assetFilesChecked: diskAssetFiles.length,
    manifestEntriesChecked: entriesToCheck.length,
    shadersChecked,
    issues,
  }
  console.log(JSON.stringify(result, null, 2))
  if (!result.ok) {
    process.exit(1)
  }
}

main()
