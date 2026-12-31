import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..', '..')

const TEMPLATE_LITERAL_RE = /`((?:\\.|[^`\\])*)`/g
const ANY_STRING_LITERAL_RE = /`((?:\\.|[^`\\])*)`|'((?:\\.|[^'\\])*)'|"((?:\\.|[^"\\])*)"/g
const UNIFORM_DECL_RE = /\buniform\s+(?:(?:lowp|mediump|highp)\s+)?[A-Za-z_]\w*\s+([A-Za-z_]\w*)(?:\s*\[\s*\d+\s*\])?\s*;/g
const SMOOTHSTEP_NUM_RE = /\bsmoothstep\s*\(\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*,\s*([+-]?(?:\d+\.?\d*|\.\d+))\s*,/g
const POW_CALL_RE = /(?<![.\w])pow\s*\(/g
const NORMALIZE_CALL_RE = /(?<![.\w])normalize\s*\(/g
const CELL_HASH_RE = /fract\s*\(\s*sin\s*\(\s*dot\s*\(/g
const OCEAN_WATER_MARKER_RE = /ocean|water|vOceanNormal|uFoamWidth|shoreMask/i
const SLICE_CLOCK_RE = /\b(performance\.now|Date\.now|Math\.random)\s*\(/g
const CONTROL_KEYWORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with'])
const CSM_TOKEN_RE = /[{}]|(?<!\bfunction\s+)(?<![.\w])(chainOnBeforeCompile|applyMacroVariationPatch|applyAlbedoLiftPatch|applyWorldWeatheringPatch|applyWetAsphaltPatch|applyStylizedFoliagePatch|applyVertexAoWearPatch|applyParallaxWindowPatch|applyWrapDiffusePatch|applyAtmosphericHeightFog|(?:csm\.)?setupMaterial)\s*\(\s*([A-Za-z_]\w*)(?=\s*[,)])/g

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

function lineOfOffset(src, offset) {
  let line = 1
  for (let i = 0; i < offset && i < src.length; i++) {
    if (src.charCodeAt(i) === 10) line++
  }
  return line
}

function stripGlslComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\r\n]/g, ' '))
    .replace(/\/\/[^\r\n]*/g, (m) => ' '.repeat(m.length))
}

function maskCommentsAndStrings(src) {
  const out = src.split('')
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    const next = src[i + 1]
    if (ch === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n' && src[i] !== '\r') { out[i] = ' '; i++ }
      continue
    }
    if (ch === '/' && next === '*') {
      out[i] = ' '; out[i + 1] = ' '; i += 2
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] !== '\n' && src[i] !== '\r') out[i] = ' '
        i++
      }
      if (i < src.length) { out[i] = ' '; out[i + 1] = ' '; i += 2 }
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      out[i] = ' '; i++
      while (i < src.length) {
        if (src[i] === '\\' && i + 1 < src.length) {
          if (src[i] !== '\n' && src[i] !== '\r') out[i] = ' '
          if (src[i + 1] !== '\n' && src[i + 1] !== '\r') out[i + 1] = ' '
          i += 2
          continue
        }
        const cur = src[i]
        if (cur !== '\n' && cur !== '\r') out[i] = ' '
        i++
        if (cur === quote) break
      }
      continue
    }
    i++
  }
  return out.join('')
}

function extractCallBlock(src, openParenIdx) {
  let depth = 0
  let inQuote = null
  for (let i = openParenIdx; i < src.length; i++) {
    const ch = src[i]
    if (inQuote) {
      if (ch === '\\') { i++; continue }
      if (ch === inQuote) inQuote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') { inQuote = ch; continue }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return src.slice(openParenIdx, i + 1)
    }
  }
  return null
}

function extractFirstCallArg(text, openParenIdx) {
  let depth = 0
  for (let i = openParenIdx + 1; i < text.length; i++) {
    const ch = text[i]
    if (ch === '(') depth++
    else if (ch === ')') {
      if (depth === 0) return text.slice(openParenIdx + 1, i).trim()
      depth--
    } else if (ch === ',' && depth === 0) {
      return text.slice(openParenIdx + 1, i).trim()
    }
  }
  return null
}

function isSafePowBase(arg) {
  if (/^(?:max|clamp|abs)\s*\(/.test(arg)) return true
  if (/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(arg) && Number(arg) > 0) return true
  return false
}

function isFunctionOpenBrace(masked, braceIdx) {
  const start = Math.max(0, braceIdx - 200)
  const slice = masked.slice(start, braceIdx)
  const boundary = Math.max(slice.lastIndexOf(';'), slice.lastIndexOf('{'), slice.lastIndexOf('}'))
  const header = slice.slice(boundary + 1).trim()
  if (/=>\s*$/.test(header)) return true
  if (/\bfunction\b/.test(header)) return true
  const methodMatch = header.match(/([A-Za-z_$][\w$]*)\s*\([^;{}]*\)\s*(?::[^{;=]*)?$/)
  if (methodMatch && !CONTROL_KEYWORDS.has(methodMatch[1])) return true
  return false
}

function auditUniformsInGlsl(rawGlsl, rel, kindLabel, shaderIdx, issues) {
  const cleaned = stripGlslComments(rawGlsl)
  let foundUniform = false
  let um
  UNIFORM_DECL_RE.lastIndex = 0
  while ((um = UNIFORM_DECL_RE.exec(cleaned)) !== null) {
    foundUniform = true
    const uniformName = um[1]
    const withoutDecl = cleaned.slice(0, um.index) + ' ' + cleaned.slice(um.index + um[0].length)
    if (!new RegExp(`\\b${uniformName}\\b`).test(withoutDecl)) {
      issues.push({
        kind: 'unused-glsl-uniform',
        file: rel,
        shaderIndex: shaderIdx,
        uniform: uniformName,
        message: `GLSL uniform '${uniformName}' in ${rel} (${kindLabel} #${shaderIdx}) is declared but never referenced`,
      })
    }
  }
  return foundUniform
}

function auditGlslSafety(rawGlsl, rel, kindLabel, shaderIdx, baseLine, issues) {
  const cleaned = stripGlslComments(rawGlsl)

  SMOOTHSTEP_NUM_RE.lastIndex = 0
  let sm
  while ((sm = SMOOTHSTEP_NUM_RE.exec(cleaned)) !== null) {
    const a = Number(sm[1])
    const b = Number(sm[2])
    if (a >= b) {
      const line = baseLine + lineOfOffset(cleaned, sm.index) - 1
      issues.push({
        kind: 'inverted-smoothstep',
        file: rel,
        shaderIndex: shaderIdx,
        line,
        edge0: a,
        edge1: b,
        message: `Inverted GLSL smoothstep(${sm[1]}, ${sm[2]}, ...) in ${rel}:${line} (${kindLabel} #${shaderIdx}) is undefined when edge0 >= edge1`,
      })
    }
  }

  POW_CALL_RE.lastIndex = 0
  let pm
  while ((pm = POW_CALL_RE.exec(cleaned)) !== null) {
    const openIdx = pm.index + pm[0].length - 1
    const firstArg = extractFirstCallArg(cleaned, openIdx)
    if (firstArg === null || isSafePowBase(firstArg)) continue
    const line = baseLine + lineOfOffset(cleaned, pm.index) - 1
    issues.push({
      kind: 'unsafe-glsl-pow',
      file: rel,
      shaderIndex: shaderIdx,
      line,
      arg: firstArg,
      message: `Unsafe GLSL pow(${firstArg}, ...) in ${rel}:${line} (${kindLabel} #${shaderIdx}); clamp base with max(, clamp(, abs(, or a positive literal`,
    })
  }

  // Flag custom GLSL normalize(a + b) or normalize(uUniform) lacking a + vec3(eps) NaN guard.
  NORMALIZE_CALL_RE.lastIndex = 0
  let nm
  while ((nm = NORMALIZE_CALL_RE.exec(cleaned)) !== null) {
    const openIdx = nm.index + nm[0].length - 1
    const arg = extractFirstCallArg(cleaned, openIdx)
    if (!arg) continue
    const hasEps = /\+\s*vec[234]\s*\([^)]*(?:0*\.0*[1-9]|1e-\d)/i.test(arg)
    const isRisky = /[A-Za-z0-9_)]\s*[+-]\s*[A-Za-z0-9_(]/.test(arg) || /^u[A-Z]\w*$/.test(arg)
    const isSafeConstruct = /^vec[234]\s*\(/.test(arg)
    if (!hasEps && isRisky && !isSafeConstruct) {
      const line = baseLine + lineOfOffset(cleaned, nm.index) - 1
      issues.push({
        kind: 'unsafe-glsl-normalize',
        file: rel,
        shaderIndex: shaderIdx,
        line,
        arg,
        message: `Unsafe GLSL normalize(${arg}) in ${rel}:${line} (${kindLabel} #${shaderIdx}); add + vec3(1e-5) guard per SHADER_COOKBOOK.md §1`,
      })
    }
  }
}

function auditCsmChainOrder(src, rel, issues) {
  const masked = maskCommentsAndStrings(src)
  const stack = [{ isFunction: true, unsetupPatches: new Map(), setups: new Set() }]
  const hasSetupInEnclosing = (matVar) => {
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i].setups.has(matVar)) return true
      if (stack[i].isFunction) break
    }
    return false
  }

  CSM_TOKEN_RE.lastIndex = 0
  let m
  while ((m = CSM_TOKEN_RE.exec(masked)) !== null) {
    const token = m[0]
    if (token === '{') {
      stack.push({
        isFunction: isFunctionOpenBrace(masked, m.index),
        unsetupPatches: new Map(),
        setups: new Set(),
      })
      continue
    }
    if (token === '}') {
      if (stack.length > 1) {
        const popped = stack.pop()
        if (!popped.isFunction) {
          const parent = stack[stack.length - 1]
          for (const [matVar, info] of popped.unsetupPatches) {
            if (!parent.unsetupPatches.has(matVar)) parent.unsetupPatches.set(matVar, info)
          }
        }
      }
      continue
    }
    const callName = m[1]
    const matVar = m[2]
    const line = lineOfOffset(src, m.index)
    const cur = stack[stack.length - 1]
    if (callName === 'setupMaterial' || callName === 'csm.setupMaterial') {
      const prior = cur.unsetupPatches.get(matVar)
      if (prior) {
        issues.push({
          kind: 'csm-chain-order',
          file: rel,
          variable: matVar,
          patchHelper: prior.helper,
          patchLine: prior.line,
          setupLine: line,
          message: `${prior.helper}(${matVar}, ...) at ${rel}:${prior.line} runs before ${callName}(${matVar}) at ${rel}:${line}; call setupMaterial first`,
        })
        cur.unsetupPatches.delete(matVar)
      }
      cur.setups.add(matVar)
    } else if (!hasSetupInEnclosing(matVar) && !cur.unsetupPatches.has(matVar)) {
      cur.unsetupPatches.set(matVar, { helper: callName, line })
    }
  }
}

export function runResourceChecks(repoRoot = DEFAULT_REPO_ROOT) {
  const webRoot = path.join(repoRoot, 'web')
  const publicAssetsDir = path.join(webRoot, 'public', 'assets')
  const manifestPath = path.join(repoRoot, 'assets', 'manifest.json')
  const budgetsPath = path.join(repoRoot, 'assets', 'asset-budgets.json')
  const webSrcDir = path.join(webRoot, 'src')
  const assetScriptsDir = path.join(repoRoot, 'assets', 'scripts')

  const issues = []
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  const budgets = JSON.parse(fs.readFileSync(budgetsPath, 'utf8'))

  const declaredFiles = new Set()
  const declaredDirs = []
  const registerManifestItem = (item) => {
    if (item.outFile) declaredFiles.add(toPosix(item.outFile))
    if (item.outDir) declaredDirs.push(toPosix(item.outDir).replace(/\/+$/, ''))
  }
  for (const item of manifest.hdris || []) registerManifestItem(item)
  for (const item of manifest.textures || []) registerManifestItem(item)
  for (const item of manifest.models || []) registerManifestItem(item)
  for (const entry of budgets.assets || []) {
    if (entry.file) declaredFiles.add(`web/public/assets/${toPosix(entry.file)}`)
  }

  const tsFiles = walkFiles(webSrcDir, ['.ts'])
  const pyFiles = walkFiles(assetScriptsDir, ['.py'])
  const tsCorpus = tsFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n')
  const codeCorpus = tsCorpus + '\n' + pyFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n')

  const diskAssetFiles = walkFiles(publicAssetsDir)
  for (const absFile of diskAssetFiles) {
    const relRepo = toPosix(path.relative(repoRoot, absFile))
    const inFiles = declaredFiles.has(relRepo)
    const inDirs = declaredDirs.some((d) => relRepo === d || relRepo.startsWith(`${d}/`))
    const isOptionalLod1 = relRepo.endsWith('_lod1.glb') && (
      declaredFiles.has(relRepo.replace(/_lod1\.glb$/, '.glb'))
      || tsCorpus.includes(path.basename(relRepo))
    )
    if (!inFiles && !inDirs && !isOptionalLod1) {
      issues.push({
        kind: 'untracked-asset-file',
        file: relRepo,
        message: 'File exists in web/public/assets/ but is not declared in assets/manifest.json or assets/asset-budgets.json',
      })
    }
  }

  const entriesToCheck = [
    ...(manifest.hdris || []).map((e) => ({ section: 'hdris', ...e })),
    ...(manifest.textures || []).map((e) => ({ section: 'textures', ...e })),
  ]
  for (const entry of entriesToCheck) {
    const id = entry.id || ''
    const outRef = entry.outFile ? path.basename(entry.outFile) : entry.outDir ? path.basename(entry.outDir) : ''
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

  let shadersChecked = 0
  for (const tsFile of tsFiles) {
    const rel = toPosix(path.relative(repoRoot, tsFile))
    const baseName = path.basename(tsFile)
    const src = fs.readFileSync(tsFile, 'utf8')
    void baseName
    let shaderIdx = 0
    let m

    TEMPLATE_LITERAL_RE.lastIndex = 0
    while ((m = TEMPLATE_LITERAL_RE.exec(src)) !== null) {
      const raw = m[1]
      if (!/void\s+main\s*\(/.test(raw)) continue
      shadersChecked++
      shaderIdx++
      if (OCEAN_WATER_MARKER_RE.test(raw)) { /* tracked */ }
      auditUniformsInGlsl(raw, rel, 'shader', shaderIdx, issues)
      auditGlslSafety(raw, rel, 'shader', shaderIdx, lineOfOffset(src, m.index), issues)
    }

    const chainRe = /\bchainOnBeforeCompile\s*\(/g
    let patchIdx = 0
    let cm
    while ((cm = chainRe.exec(src)) !== null) {
      const openIdx = cm.index + cm[0].length - 1
      const callBlock = extractCallBlock(src, openIdx)
      if (!callBlock) continue
      const literals = []
      let lm
      ANY_STRING_LITERAL_RE.lastIndex = 0
      while ((lm = ANY_STRING_LITERAL_RE.exec(callBlock)) !== null) {
        literals.push(lm[1] ?? lm[2] ?? lm[3] ?? '')
      }
      const combined = literals.join('\n')
      if (OCEAN_WATER_MARKER_RE.test(combined)) { /* tracked */ }
      const hasUniform = /\buniform\s+/.test(combined)
      const hasSafetyTarget = /\b(?:smoothstep|pow|normalize)\s*\(/.test(combined)
      if (!hasUniform && !hasSafetyTarget) continue
      patchIdx++
      if (hasUniform && auditUniformsInGlsl(combined, rel, 'chainOnBeforeCompile', patchIdx, issues)) {
        shadersChecked++
      }
      auditGlslSafety(combined, rel, 'chainOnBeforeCompile', patchIdx, lineOfOffset(src, openIdx), issues)
    }

    const uncommented = stripGlslComments(src)
    CELL_HASH_RE.lastIndex = 0
    let cellMatch
    while ((cellMatch = CELL_HASH_RE.exec(uncommented)) !== null) {
      const line = lineOfOffset(uncommented, cellMatch.index)
      issues.push({
        kind: 'driver-unsafe-cell-hash',
        file: rel,
        line,
        message: `Driver-unsafe cell hash 'fract(sin(dot(' in ${rel}:${line}; use grid-free analytic multi-sine FBM instead`,
      })
    }

    if (rel === 'web/src/slices/sandbox/backdrop.ts' && /coastal_sidewalk_planters|\bPLANTERS\b/.test(maskCommentsAndStrings(src))) {
      issues.push({
        kind: 'playable-zone-ts-prop',
        file: rel,
        message: `TS-only raised prop pool detected in ${rel}; playable-zone obstacles must live in Blood with 1:1 colliders`,
      })
    }

    auditCsmChainOrder(src, rel, issues)

    if (rel.startsWith('web/src/slices/')) {
      const masked = maskCommentsAndStrings(src)
      SLICE_CLOCK_RE.lastIndex = 0
      let cm2
      while ((cm2 = SLICE_CLOCK_RE.exec(masked)) !== null) {
        const line = lineOfOffset(src, cm2.index)
        issues.push({
          kind: 'nondeterministic-slice-clock',
          file: rel,
          line,
          call: cm2[1],
          message: `Non-deterministic call '${cm2[1]}()' in ${rel}:${line}; drive slice animation from Blood telemetry.tick * 0.016`,
        })
      }
    }
  }

  return {
    ok: issues.length === 0,
    assetFilesChecked: diskAssetFiles.length,
    manifestEntriesChecked: entriesToCheck.length,
    shadersChecked,
    issues,
  }
}

function main() {
  const result = runResourceChecks(DEFAULT_REPO_ROOT)
  console.log(JSON.stringify(result, null, 2))
  if (!result.ok) process.exit(1)
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main()
}
