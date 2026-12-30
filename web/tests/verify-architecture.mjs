import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import {
  DEFAULT_REPO_ROOT, buildCodebaseMap, canonicalJson,
  parseBloodAbiConstants, parseHtmlEntrypoints, parseTsAbiConstants,
  runBloodMap, summarizeMapDiff, toPosix, walkFiles,
} from './generate-codebase-map.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DEFAULT_BUDGETS_PATH = path.join(__dirname, 'arch-budgets.json')

function countSlocCStyle(src) {
  let count = 0
  let inBlock = false
  for (const rawLine of src.split(/\r?\n/)) {
    let line = rawLine
    let hasCode = false
    let i = 0
    while (i < line.length) {
      if (inBlock) {
        const end = line.indexOf('*/', i)
        if (end === -1) { i = line.length; continue }
        inBlock = false
        i = end + 2
        continue
      }
      if (line[i] === '/' && line[i + 1] === '/') break
      if (line[i] === '/' && line[i + 1] === '*') {
        inBlock = true
        i += 2
        continue
      }
      if (!/\s/.test(line[i])) hasCode = true
      i++
    }
    if (hasCode) count++
  }
  return count
}

function countSlocPython(src) {
  let count = 0
  let docQuote = null
  for (const rawLine of src.split(/\r?\n/)) {
    const t = rawLine.trim()
    if (!t) continue
    if (docQuote) {
      if (t.includes(docQuote)) docQuote = null
      continue
    }
    if (t.startsWith('#')) continue
    if (t.startsWith('"""') || t.startsWith("'''")) {
      const q = t.slice(0, 3)
      const rest = t.slice(3)
      if (!rest.includes(q)) docQuote = q
      continue
    }
    count++
  }
  return count
}

function isTestFile(rel) {
  return (
    rel.endsWith('_tests.blood')
    || /^web\/tests\/scenarios\/[^/]+\.mjs$/.test(rel)
    || /^web\/tests\/test-[^/]+\.mjs$/.test(rel)
  )
}

function checkSlocBudgets(rootDir, budgets, issues) {
  const roots = ['sim', 'web/src', 'assets/scripts', 'web/tests']
  const exts = ['.blood', '.ts', '.py', '.mjs']
  const compSet = new Set(budgets.compositionRoots.map(toPosix))
  const topFiles = []
  let filesChecked = 0
  let totalSloc = 0

  for (const sub of roots) {
    for (const abs of walkFiles(path.join(rootDir, sub), exts)) {
      const rel = toPosix(path.relative(rootDir, abs))
      const src = fs.readFileSync(abs, 'utf8')
      const sloc = rel.endsWith('.py') ? countSlocPython(src) : countSlocCStyle(src)
      filesChecked++
      totalSloc += sloc
      const limit = compSet.has(rel)
        ? budgets.maxCompositionRootSloc
        : isTestFile(rel)
          ? budgets.maxTestSloc
          : budgets.maxProdSloc
      const bucket = compSet.has(rel) ? 'composition-root' : isTestFile(rel) ? 'test' : 'prod'
      topFiles.push({ file: rel, sloc, limit, bucket })
      if (sloc > limit) {
        issues.push({
          kind: 'sloc-budget-exceeded',
          file: rel,
          sloc,
          limit,
          bucket,
          message: `${rel} has ${sloc} SLOC (exceeds ${bucket} budget ${limit})`,
        })
      }
    }
  }
  topFiles.sort((a, b) => b.sloc - a.sloc)
  return { filesChecked, totalSloc, maxFile: topFiles[0] || null, top5: topFiles.slice(0, 5) }
}

function checkBloodGraph(bloodMapData, budgets, issues) {
  const summary = { checked: false, cycles: 0, depsCount: 0, maxCC: 0, maxCCFn: null, maxExprs: 0, maxExprsFn: null }
  if (!bloodMapData) return summary
  summary.checked = true
  const cycles = bloodMapData.cycles || []
  summary.cycles = cycles.length
  if (cycles.length > 0) {
    issues.push({ kind: 'blood-cycle', cycles, message: `Blood module cycle(s) detected: ${JSON.stringify(cycles)}` })
  }
  const deps = bloodMapData.deps || []
  summary.depsCount = deps.length
  for (const dep of deps) {
    const from = String(dep.from || '')
    const to = String(dep.to || '')
    if (from === 'core' && to.startsWith('game')) {
      issues.push({ kind: 'blood-layer-violation', from, to, message: `sim.core must not depend on ${to}` })
    } else if (from.startsWith('game/slices/')) {
      const fromSlice = from.split('/')[2]
      if (to === 'game/world' || to.startsWith('game/world/')) {
        issues.push({ kind: 'blood-layer-violation', from, to, message: `Slice ${from} must not depend on ${to}` })
      } else if (to.startsWith('game/slices/')) {
        const toSlice = to.split('/')[2]
        if (toSlice && toSlice !== fromSlice) {
          issues.push({ kind: 'blood-slice-violation', from, to, message: `Cross-slice Blood dependency ${from} -> ${to}` })
        }
      }
    }
  }

  for (const item of bloodMapData.outline || []) {
    if (item.kind !== 'fn' || String(item.file || '').endsWith('_tests.blood')) continue
    const cc = Number(item.cc || 0)
    const exprs = Number(item.exprs || 0)
    if (cc > summary.maxCC) { summary.maxCC = cc; summary.maxCCFn = item.name }
    if (exprs > summary.maxExprs) { summary.maxExprs = exprs; summary.maxExprsFn = item.name }
    if (cc > budgets.maxBloodFunctionCC) {
      issues.push({ kind: 'blood-cc-exceeded', fn: item.name, file: item.file, cc, limit: budgets.maxBloodFunctionCC, message: `${item.name} CC ${cc} > ${budgets.maxBloodFunctionCC}` })
    }
    if (exprs > budgets.maxBloodFunctionExprs) {
      issues.push({ kind: 'blood-exprs-exceeded', fn: item.name, file: item.file, exprs, limit: budgets.maxBloodFunctionExprs, message: `${item.name} exprs ${exprs} > ${budgets.maxBloodFunctionExprs}` })
    }
  }
  return summary
}

function collectTsSpecifiers(sf) {
  const specs = []
  for (const st of sf.statements) {
    if ((ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
      specs.push(st.moduleSpecifier.text)
    }
  }
  const visit = (node) => {
    if (
      ts.isCallExpression(node)
      && node.expression.kind === ts.SyntaxKind.ImportKeyword
      && node.arguments.length >= 1
      && ts.isStringLiteral(node.arguments[0])
    ) {
      specs.push(node.arguments[0].text)
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return specs
}

function resolveTsRelative(fromAbs, spec) {
  if (!spec.startsWith('.')) return null
  const base = path.resolve(path.dirname(fromAbs), spec)
  const candidates = [base, `${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c
  }
  return null
}

function classifyWebRel(rel) {
  if (rel.startsWith('web/src/engine/')) return { layer: 'engine', slice: null }
  if (rel.startsWith('web/src/app/')) return { layer: 'app', slice: null }
  if (rel === 'web/src/slices/world-abi.ts') return { layer: 'shared-slice-abi', slice: null }
  const m = /^web\/src\/slices\/([^/]+)\//.exec(rel)
  if (m) return { layer: 'slice', slice: m[1] }
  return { layer: 'entry', slice: null }
}

function checkTsBoundariesAndReachability(rootDir, issues) {
  const webSrc = path.join(rootDir, 'web/src')
  const allTs = walkFiles(webSrc, ['.ts']).filter((f) => !f.endsWith('.d.ts'))
  const adj = new Map()

  for (const abs of allTs) {
    const rel = toPosix(path.relative(rootDir, abs))
    const src = fs.readFileSync(abs, 'utf8')
    if (/@?ts-ignore\b/.test(src)) {
      issues.push({ kind: 'ts-ignore-forbidden', file: rel, message: `Forbidden ts-ignore directive in ${rel}` })
    }
    const sf = ts.createSourceFile(abs, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
    const fromInfo = classifyWebRel(rel)
    const deps = []
    for (const spec of collectTsSpecifiers(sf)) {
      const targetAbs = resolveTsRelative(abs, spec)
      if (!targetAbs) continue
      deps.push(targetAbs)
      const targetRel = toPosix(path.relative(rootDir, targetAbs))
      const toInfo = classifyWebRel(targetRel)
      if (fromInfo.layer === 'engine' && (toInfo.layer === 'slice' || toInfo.layer === 'shared-slice-abi' || toInfo.layer === 'app')) {
        issues.push({ kind: 'ts-layer-violation', from: rel, to: targetRel, message: `Engine file ${rel} must not import ${targetRel}` })
      } else if (fromInfo.layer === 'slice') {
        if (toInfo.layer === 'app') {
          issues.push({ kind: 'ts-layer-violation', from: rel, to: targetRel, message: `Slice file ${rel} must not import app file ${targetRel}` })
        } else if (toInfo.layer === 'slice' && toInfo.slice !== fromInfo.slice) {
          issues.push({ kind: 'ts-slice-violation', from: rel, to: targetRel, message: `Cross-slice TS import ${rel} -> ${targetRel}` })
        }
      }
    }
    adj.set(abs, deps)
  }

  const entrypoints = parseHtmlEntrypoints(rootDir)
  const visited = new Set()
  const stack = entrypoints.map((rel) => path.join(rootDir, rel))
  while (stack.length > 0) {
    const cur = stack.pop()
    if (visited.has(cur)) continue
    visited.add(cur)
    for (const next of adj.get(cur) || []) {
      if (!visited.has(next)) stack.push(next)
    }
  }
  const deadTs = []
  for (const abs of allTs) {
    if (!visited.has(abs)) {
      const rel = toPosix(path.relative(rootDir, abs))
      deadTs.push(rel)
      issues.push({ kind: 'dead-source-file', lang: 'ts', file: rel, message: `Unreachable TypeScript source file: ${rel}` })
    }
  }
  return { tsFilesChecked: allTs.length, entrypoints, deadTs }
}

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

function checkPyBoundariesAndReachability(rootDir, issues) {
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

function checkAbiPair(rootDir, label, bloodRel, tsRel, issues) {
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

function parseCliArgs(argv) {
  let rootDir = DEFAULT_REPO_ROOT
  let skipMapFreshness = false
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1]) rootDir = path.resolve(argv[++i])
    else if (argv[i] === '--skip-map-freshness') skipMapFreshness = true
  }
  return { rootDir, skipMapFreshness }
}

function main() {
  const { rootDir, skipMapFreshness } = parseCliArgs(process.argv.slice(2))
  const isDefaultRoot = path.resolve(rootDir) === path.resolve(DEFAULT_REPO_ROOT)
  const budgets = JSON.parse(fs.readFileSync(DEFAULT_BUDGETS_PATH, 'utf8'))
  const issues = []

  const slocSummary = checkSlocBudgets(rootDir, budgets, issues)
  const bloodMapData = runBloodMap(rootDir)
  const bloodSummary = checkBloodGraph(bloodMapData, budgets, issues)
  const tsSummary = checkTsBoundariesAndReachability(rootDir, issues)
  const pySummary = checkPyBoundariesAndReachability(rootDir, issues)
  const abiChecks = [
    checkAbiPair(rootDir, 'protocol', 'sim/core/abi.blood', 'web/src/engine/abi.ts', issues),
    checkAbiPair(rootDir, 'world', 'sim/game/world/abi.blood', 'web/src/slices/world-abi.ts', issues),
  ]

  let mapFresh = null
  if (!skipMapFreshness) {
    const mapPath = path.join(rootDir, 'docs', 'CODEBASE_MAP.json')
    const expected = canonicalJson(buildCodebaseMap(rootDir, bloodMapData))
    if (!fs.existsSync(mapPath)) {
      mapFresh = false
      issues.push({ kind: 'codebase-map-stale', file: 'docs/CODEBASE_MAP.json', message: 'docs/CODEBASE_MAP.json is missing; run `npm --prefix web run map`' })
    } else {
      const actual = fs.readFileSync(mapPath, 'utf8').replace(/\r\n/g, '\n')
      mapFresh = actual === expected
      if (!mapFresh) {
        issues.push({ kind: 'codebase-map-stale', file: 'docs/CODEBASE_MAP.json', message: `docs/CODEBASE_MAP.json is stale (${summarizeMapDiff(expected, actual)}); run \`npm --prefix web run map\`` })
      }
    }
  }

  const report = {
    ok: issues.length === 0,
    slocSummary,
    maxBloodCC: bloodSummary.maxCC,
    maxBloodCCFn: bloodSummary.maxCCFn,
    maxBloodExprs: bloodSummary.maxExprs,
    maxBloodExprsFn: bloodSummary.maxExprsFn,
    bloodCycles: bloodSummary.cycles,
    bloodDeps: bloodMapData ? bloodMapData.deps || [] : [],
    abiChecks,
    deadFiles: [...tsSummary.deadTs, ...pySummary.deadPy],
    mapFresh,
    issues,
  }

  if (isDefaultRoot) {
    const outPath = path.join(rootDir, 'web', 'test-artifacts', 'arch-report.json')
    fs.mkdirSync(path.dirname(outPath), { recursive: true })
    fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n', 'utf8')
  }

  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exit(1)
}

main()
