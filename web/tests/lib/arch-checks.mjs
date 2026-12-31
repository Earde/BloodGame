import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import {
  parseBloodAbiConstants, parseTsAbiConstants, toPosix, walkFiles,
} from '../generate-codebase-map.mjs'

function parsePyImports(src) {
  const mods = []
  for (const rawLine of src.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim()
    let m = /^from\s+([A-Za-z_][A-Za-z0-9_.]*)\s+import\s+(.+)$/.exec(line)
    if (m) {
      const base = m[1]
      mods.push(base)
      for (const part of m[2].split(',')) {
        const name = part.trim().split(/\s+as\s+/)[0].trim()
        if (name && name !== '*' && /^[A-Za-z_]\w*$/.test(name)) mods.push(`${base}.${name}`)
      }
      continue
    }
    m = /^import\s+(.+)$/.exec(line)
    if (m) {
      for (const part of m[1].split(',')) {
        const name = part.trim().split(/\s+as\s+/)[0].trim()
        if (name && /^[A-Za-z_][\w.]*$/.test(name)) mods.push(name)
      }
    }
  }
  return mods
}

function resolvePyMod(scriptsDir, modName) {
  const relPath = modName.split('.').join(path.sep)
  const fileCand = path.join(scriptsDir, `${relPath}.py`)
  if (fs.existsSync(fileCand) && fs.statSync(fileCand).isFile()) return fileCand
  const pkgCand = path.join(scriptsDir, relPath, '__init__.py')
  if (fs.existsSync(pkgCand) && fs.statSync(pkgCand).isFile()) return pkgCand
  return null
}

export function checkPyBoundariesAndReachability(rootDir, issues) {
  const scriptsDir = path.join(rootDir, 'assets/scripts')
  if (!fs.existsSync(scriptsDir)) return { pyFilesChecked: 0, deadPy: [] }
  const allPy = walkFiles(scriptsDir, ['.py'])
  const adj = new Map()

  for (const abs of allPy) {
    const rel = toPosix(path.relative(rootDir, abs))
    const src = fs.readFileSync(abs, 'utf8')
    const fromSliceMatch = /^assets\/scripts\/slices\/([^/]+)\//.exec(rel)
    const fromIsLib = rel.startsWith('assets/scripts/lib/')
    const deps = []
    for (const mod of parsePyImports(src)) {
      if (fromIsLib && (mod === 'slices' || mod.startsWith('slices.'))) {
        issues.push({ kind: 'py-layer-violation', from: rel, to: mod, message: `Asset lib ${rel} must not import ${mod}` })
      } else if (fromSliceMatch && mod.startsWith('slices.')) {
        const toSlice = mod.split('.')[1]
        if (toSlice && toSlice !== fromSliceMatch[1]) {
          issues.push({ kind: 'py-slice-violation', from: rel, to: mod, message: `Cross-slice Python import ${rel} -> ${mod}` })
        }
      }
      const resolved = resolvePyMod(scriptsDir, mod)
      if (resolved) deps.push(resolved)
    }
    adj.set(abs, deps)
  }

  const orchestrator = path.join(scriptsDir, 'build_all_assets.py')
  const deadPy = []
  if (fs.existsSync(orchestrator)) {
    const visited = new Set()
    const stack = [orchestrator]
    while (stack.length > 0) {
      const cur = stack.pop()
      if (visited.has(cur)) continue
      visited.add(cur)
      for (const next of adj.get(cur) || []) {
        if (!visited.has(next)) stack.push(next)
      }
    }
    for (const abs of allPy) {
      if (path.basename(abs) === '__init__.py') continue
      if (!visited.has(abs)) {
        const rel = toPosix(path.relative(rootDir, abs))
        deadPy.push(rel)
        issues.push({ kind: 'dead-source-file', lang: 'py', file: rel, message: `Unreachable Python script: ${rel}` })
      }
    }
  }
  return { pyFilesChecked: allPy.length, deadPy }
}

export function checkAbiPair(rootDir, label, bloodRel, tsRel, issues) {
  const bloodPath = path.join(rootDir, bloodRel)
  const tsPath = path.join(rootDir, tsRel)
  const blood = parseBloodAbiConstants(bloodPath)
  const tsConsts = parseTsAbiConstants(tsPath)
  const keys = [...new Set([...Object.keys(blood), ...Object.keys(tsConsts)])].sort()
  let mismatches = 0
  for (const k of keys) {
    if (!(k in blood) || !(k in tsConsts) || blood[k] !== tsConsts[k]) {
      mismatches++
      issues.push({
        kind: 'abi-mismatch',
        tier: label,
        constant: k,
        blood: blood[k] ?? null,
        ts: tsConsts[k] ?? null,
        message: `ABI ${label} mismatch for ${k}: ${bloodRel}=${blood[k] ?? '<missing>'} vs ${tsRel}=${tsConsts[k] ?? '<missing>'}`,
      })
    }
  }
  return { tier: label, count: keys.length, mismatches }
}

export function evalTierCap(node, tier, fallback) {
  if (!node) return fallback
  if (ts.isParenthesizedExpression(node)) return evalTierCap(node.expression, tier, fallback)
  if (ts.isNumericLiteral(node)) return Number(node.text)
  if (!ts.isConditionalExpression(node)) return fallback
  const cond = node.condition
  if (ts.isBinaryExpression(cond) && ts.isStringLiteral(cond.right)) {
    const op = cond.operatorToken.kind
    const eq = op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.EqualsEqualsToken
    const ne = op === ts.SyntaxKind.ExclamationEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsToken
    if (eq || ne) return evalTierCap((eq ? cond.right.text === tier : cond.right.text !== tier) ? node.whenTrue : node.whenFalse, tier, fallback)
  }
  return Math.max(evalTierCap(node.whenTrue, tier, fallback), evalTierCap(node.whenFalse, tier, fallback))
}

export function checkLocalLightCaps(rootDir, issues) {
  const MAX_MED = 4, MAX_HIGH = 6, entries = []
  for (const abs of walkFiles(path.join(rootDir, 'web/src/slices'), ['.ts'])) {
    const rel = toPosix(path.relative(rootDir, abs)), managers = new Map()
    const sf = ts.createSourceFile(abs, fs.readFileSync(abs, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    let anon = 0
    const visit = (n) => {
      if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'createLocalLightManager') {
        const base = n.arguments[1] && ts.isNumericLiteral(n.arguments[1]) ? Number(n.arguments[1].text) : 6
        const name = ts.isVariableDeclaration(n.parent) && ts.isIdentifier(n.parent.name) ? n.parent.name.text : `__anon_${anon++}`
        managers.set(name, { file: rel, base, medium: null, high: null })
      } else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'setMaxActive' && ts.isIdentifier(n.expression.expression)) {
        const m = managers.get(n.expression.expression.text), arg = n.arguments[0]
        if (m && arg) {
          const clamp = (t) => Math.max(0, Math.min(m.base, Math.floor(evalTierCap(arg, t, m.base))))
          m.medium = Math.max(m.medium ?? 0, clamp('medium'))
          m.high = Math.max(m.high ?? 0, clamp('high'))
        }
      }
      ts.forEachChild(n, visit)
    }
    visit(sf)
    for (const m of managers.values()) entries.push({ file: m.file, base: m.base, medium: m.medium ?? m.base, high: m.high ?? m.base })
  }
  const medium = entries.reduce((s, e) => s + e.medium, 0), high = entries.reduce((s, e) => s + e.high, 0)
  for (const [tier, total, limit] of [['medium', medium, MAX_MED], ['high', high, MAX_HIGH]]) {
    if (total > limit) issues.push({ kind: 'local-light-cap-exceeded', tier, total, limit, entries, message: `Total ${tier} active PointLights ${total} exceeds cap ${limit}` })
  }
  return { medium, high, limits: { medium: MAX_MED, high: MAX_HIGH }, entries }
}

function unwrapExpr(node) {
  let cur = node
  while (cur && (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isParenthesizedExpression(cur))) {
    cur = cur.expression
  }
  return cur
}

function parseHudPromptKeys(hudPath) {
  const keys = new Set()
  const sf = ts.createSourceFile(hudPath, fs.readFileSync(hudPath, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === 'PROMPT_LABELS' && node.initializer) {
      const init = unwrapExpr(node.initializer)
      if (init && ts.isObjectLiteralExpression(init)) {
        for (const prop of init.properties) {
          if (!ts.isPropertyAssignment(prop)) continue
          if (ts.isNumericLiteral(prop.name)) keys.add(Number(prop.name.text))
          else if (ts.isStringLiteral(prop.name) && /^\d+$/.test(prop.name.text)) keys.add(Number(prop.name.text))
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return keys
}

export function checkPromptParity(rootDir, issues) {
  const hudPath = path.join(rootDir, 'web/src/app/hud.ts')
  if (!fs.existsSync(hudPath)) {
    return { checked: false, bloodPrompts: 0, hudLabels: 0, mismatches: 0 }
  }
  const hudKeys = parseHudPromptKeys(hudPath)
  const slicesDir = path.join(rootDir, 'sim/game/slices')
  const promptRe = /^\s*pub\s+const\s+(PROMPT_[A-Z0-9_]+)\s*:\s*u32\s*=\s*(\d+)u32\b/gm
  const prompts = []
  if (fs.existsSync(slicesDir)) {
    for (const abs of walkFiles(slicesDir, ['.blood'])) {
      const rel = toPosix(path.relative(rootDir, abs))
      const src = fs.readFileSync(abs, 'utf8')
      let m
      promptRe.lastIndex = 0
      while ((m = promptRe.exec(src)) !== null) {
        const value = Number(m[2])
        if (value > 0) prompts.push({ name: m[1], value, bloodFile: rel })
      }
    }
  }
  let mismatches = 0
  for (const p of prompts) {
    if (!hudKeys.has(p.value)) {
      mismatches++
      issues.push({
        kind: 'prompt-parity-mismatch',
        name: p.name,
        value: p.value,
        bloodFile: p.bloodFile,
        message: `Blood prompt ${p.name} (${p.value}) in ${p.bloodFile} has no matching key in web/src/app/hud.ts PROMPT_LABELS`,
      })
    }
  }
  return { checked: true, bloodPrompts: prompts.length, hudLabels: hudKeys.size, mismatches }
}

function exprReferencesLod1(node) {
  let found = false
  const visit = (n) => {
    if (found) return
    if (ts.isIdentifier(n) && /lod1/i.test(n.text)) {
      found = true
      return
    }
    ts.forEachChild(n, visit)
  }
  if (node) visit(node)
  return found
}

const LOD1_SHARE_HELPERS = new Set([
  'extractLod1PoolsSharingMaterials',
  'extractGltfPools',
  'disposeGltfTexturesAndScene',
])

export function checkLod1TextureShare(rootDir, issues) {
  const slicesDir = path.join(rootDir, 'web/src/slices')
  if (!fs.existsSync(slicesDir)) return { filesChecked: 0, lod1Files: 0, violations: 0 }
  const files = walkFiles(slicesDir, ['.ts'])
  let lod1Files = 0
  let violations = 0
  for (const abs of files) {
    const rel = toPosix(path.relative(rootDir, abs))
    const sf = ts.createSourceFile(abs, fs.readFileSync(abs, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    let hasLod1Load = false
    let hasSharedHelper = false
    let dupLod1Call = false
    const visit = (n) => {
      if ((ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) && n.text.includes('_lod1.glb')) {
        hasLod1Load = true
      } else if (ts.isCallExpression(n) && ts.isIdentifier(n.expression)) {
        const name = n.expression.text
        if (LOD1_SHARE_HELPERS.has(name)) hasSharedHelper = true
        else if (name === 'extractGltfPoolsPreserveMaps' && exprReferencesLod1(n.arguments[0])) dupLod1Call = true
      }
      ts.forEachChild(n, visit)
    }
    visit(sf)
    if (hasLod1Load) {
      lod1Files++
      if (!hasSharedHelper || dupLod1Call) {
        violations++
        const reason = dupLod1Call
          ? 'calls extractGltfPoolsPreserveMaps on a LOD1 scene'
          : 'loads *_lod1.glb without extractLod1PoolsSharingMaterials, extractGltfPools, or disposeGltfTexturesAndScene'
        issues.push({
          kind: 'lod1-texture-duplication',
          file: rel,
          message: `${rel} ${reason}`,
        })
      }
    }
  }
  return { filesChecked: files.length, lod1Files, violations }
}

const SLOP_GEO_NAMES = new Set(['DodecahedronGeometry', 'IcosahedronGeometry'])
const SLOP_BUSH_FN_RE = /(?:DuneShrub|CrossCardBush|BushCard|FoliageCard)/i

export function checkNoProceduralFoliageOrRockSlop(rootDir, issues) {
  const slicesDir = path.join(rootDir, 'web/src/slices')
  if (!fs.existsSync(slicesDir)) return { filesChecked: 0, violations: 0 }
  const files = walkFiles(slicesDir, ['.ts'])
  let violations = 0
  for (const abs of files) {
    const rel = toPosix(path.relative(rootDir, abs))
    const sf = ts.createSourceFile(abs, fs.readFileSync(abs, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const visit = (n) => {
      if (ts.isNewExpression(n)) {
        const expr = n.expression
        const clsName = ts.isIdentifier(expr)
          ? expr.text
          : ts.isPropertyAccessExpression(expr)
            ? expr.name.text
            : null
        if (clsName && SLOP_GEO_NAMES.has(clsName)) {
          violations++
          issues.push({
            kind: 'procedural-slop-geometry',
            file: rel,
            geometry: clsName,
            message: `${rel} uses forbidden ${clsName}; ship a sculpted CC0/Blender GLB asset instead`,
          })
        }
      } else if (ts.isFunctionDeclaration(n) && n.name && SLOP_BUSH_FN_RE.test(n.name.text)) {
        violations++
        issues.push({
          kind: 'procedural-slop-bush-card',
          file: rel,
          fn: n.name.text,
          message: `${rel} defines forbidden procedural bush-card builder ${n.name.text}; ship a sculpted CC0/Blender GLB asset instead`,
        })
      }
      ts.forEachChild(n, visit)
    }
    visit(sf)
  }
  return { filesChecked: files.length, violations }
}
