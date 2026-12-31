import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_REPO_ROOT = path.resolve(__dirname, '../..')

export function toPosix(p) {
  return p.replace(/\\/g, '/')
}

export const IGNORE_DIRS = new Set(['node_modules', '__pycache__', 'dist', 'test-artifacts', '.bloodgame'])

export function walkFiles(dir, exts = null, ignoreDirs = IGNORE_DIRS) {
  if (!fs.existsSync(dir)) return []
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory() && ignoreDirs.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, exts, ignoreDirs))
    } else if (!exts || exts.includes(path.extname(entry.name).toLowerCase())) {
      out.push(full)
    }
  }
  return out.sort((a, b) => toPosix(a).localeCompare(toPosix(b)))
}

export function resolveBloodBin() {
  try {
    execFileSync('blood', ['--version'], { stdio: 'ignore' })
    return 'blood'
  } catch {
    const localBin = path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Blood', 'bin', 'blood.exe')
    if (localBin && fs.existsSync(localBin)) return localBin
    return null
  }
}

export function runBloodMap(rootDir) {
  const simDir = path.join(rootDir, 'sim')
  if (!fs.existsSync(path.join(simDir, 'workspace.blood'))) return null
  const bloodBin = resolveBloodBin()
  if (!bloodBin) {
    throw new Error('Blood compiler binary not found on PATH or at %LOCALAPPDATA%\\Programs\\Blood\\bin\\blood.exe')
  }
  const raw = execFileSync(bloodBin, ['map', '--outline', '--deps', '--json'], {
    cwd: simDir,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  return JSON.parse(raw)
}

export function parseBloodAbiConstants(filePath) {
  const constants = {}
  if (!fs.existsSync(filePath)) return constants
  const src = fs.readFileSync(filePath, 'utf8')
  const re = /^\s*pub\s+const\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(?:u64|u32|i32|i64|f32|f64)\s*=\s*([+-]?\d+(?:\.\d+)?)(?:u64|u32|i32|i64|f32|f64)?\b/gm
  let m
  while ((m = re.exec(src)) !== null) {
    constants[m[1]] = Number(m[2])
  }
  return sortObjectKeys(constants)
}

export function parseTsAbiConstants(filePath) {
  const constants = {}
  if (!fs.existsSync(filePath)) return constants
  const src = fs.readFileSync(filePath, 'utf8')
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st)) continue
    const mods = ts.canHaveModifiers(st) ? ts.getModifiers(st) : undefined
    if (!mods || !mods.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)) continue
    for (const decl of st.declarationList.declarations) {
      if (!ts.isIdentifier(decl.name) || !decl.initializer) continue
      const init = decl.initializer
      if (ts.isNumericLiteral(init)) {
        constants[decl.name.text] = Number(init.text)
      } else if (
        ts.isPrefixUnaryExpression(init)
        && init.operator === ts.SyntaxKind.MinusToken
        && ts.isNumericLiteral(init.operand)
      ) {
        constants[decl.name.text] = -Number(init.operand.text)
      }
    }
  }
  return sortObjectKeys(constants)
}

export function parseTsExports(filePath) {
  const src = fs.readFileSync(filePath, 'utf8')
  const sf = ts.createSourceFile(filePath, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const exportsList = new Set()
  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const el of st.exportClause.elements) exportsList.add(el.name.text)
      continue
    }
    const mods = ts.canHaveModifiers(st) ? ts.getModifiers(st) : undefined
    if (!mods || !mods.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)) continue
    if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st) || ts.isEnumDeclaration(st)) && st.name) {
      exportsList.add(st.name.text)
    } else if (ts.isInterfaceDeclaration(st) || ts.isTypeAliasDeclaration(st)) {
      exportsList.add(`type:${st.name.text}`)
    } else if (ts.isVariableStatement(st)) {
      for (const decl of st.declarationList.declarations) {
        if (ts.isIdentifier(decl.name)) exportsList.add(decl.name.text)
      }
    }
  }
  return [...exportsList].sort()
}

export function parseHtmlEntrypoints(rootDir) {
  const webDir = path.join(rootDir, 'web')
  if (!fs.existsSync(webDir)) return []
  const entrypoints = new Set()
  const htmlFiles = fs.readdirSync(webDir).filter((f) => f.endsWith('.html')).sort()
  const scriptRe = /<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi
  for (const htmlFile of htmlFiles) {
    const content = fs.readFileSync(path.join(webDir, htmlFile), 'utf8')
    let m
    scriptRe.lastIndex = 0
    while ((m = scriptRe.exec(content)) !== null) {
      const rawSrc = m[1].trim()
      if (/^https?:\/\//i.test(rawSrc)) continue
      const normalized = rawSrc.replace(/^\//, '').replace(/^\.\//, '')
      const abs = path.join(webDir, normalized)
      if (fs.existsSync(abs) && abs.endsWith('.ts')) {
        entrypoints.add(toPosix(path.relative(rootDir, abs)))
      }
    }
  }
  return [...entrypoints].sort()
}

export function sortObjectKeys(value) {
  if (Array.isArray(value)) return value.map(sortObjectKeys)
  if (value && typeof value === 'object') {
    const sorted = {}
    for (const key of Object.keys(value).sort()) {
      sorted[key] = sortObjectKeys(value[key])
    }
    return sorted
  }
  return value
}

export function canonicalJson(value) {
  return JSON.stringify(sortObjectKeys(value), null, 2) + '\n'
}

function buildOwnershipTags(rootDir) {
  const tags = {}
  if (fs.existsSync(path.join(rootDir, 'sim/core'))) tags['sim/core'] = 'core-primitive'
  if (fs.existsSync(path.join(rootDir, 'sim/game/world'))) tags['sim/game/world'] = 'composition-root'
  if (fs.existsSync(path.join(rootDir, 'sim/game/ffi'))) tags['sim/game/ffi'] = 'engine'
  const simSlicesDir = path.join(rootDir, 'sim/game/slices')
  if (fs.existsSync(simSlicesDir)) {
    for (const d of fs.readdirSync(simSlicesDir, { withFileTypes: true })) {
      if (d.isDirectory() && !IGNORE_DIRS.has(d.name)) tags[`sim/game/slices/${d.name}`] = `slice:${d.name}`
    }
  }
  if (fs.existsSync(path.join(rootDir, 'web/src/engine'))) tags['web/src/engine'] = 'engine'
  if (fs.existsSync(path.join(rootDir, 'web/src/app'))) tags['web/src/app'] = 'composition-root'
  if (fs.existsSync(path.join(rootDir, 'web/src/slices/world-abi.ts'))) tags['web/src/slices/world-abi.ts'] = 'slice:shared-abi'
  const webSlicesDir = path.join(rootDir, 'web/src/slices')
  if (fs.existsSync(webSlicesDir)) {
    for (const d of fs.readdirSync(webSlicesDir, { withFileTypes: true })) {
      if (d.isDirectory() && !IGNORE_DIRS.has(d.name)) tags[`web/src/slices/${d.name}`] = `slice:${d.name}`
    }
  }
  if (fs.existsSync(path.join(rootDir, 'assets/scripts/lib'))) tags['assets/scripts/lib'] = 'asset-lib'
  if (fs.existsSync(path.join(rootDir, 'assets/scripts/build_all_assets.py'))) {
    tags['assets/scripts/build_all_assets.py'] = 'composition-root'
  }
  const pySlicesDir = path.join(rootDir, 'assets/scripts/slices')
  if (fs.existsSync(pySlicesDir)) {
    for (const d of fs.readdirSync(pySlicesDir, { withFileTypes: true })) {
      if (d.isDirectory() && !IGNORE_DIRS.has(d.name)) tags[`assets/scripts/slices/${d.name}`] = `asset-slice:${d.name}`
    }
  }
  if (fs.existsSync(path.join(rootDir, 'web/tests'))) tags['web/tests'] = 'test-harness'
  return sortObjectKeys(tags)
}

function buildBloodSection(rootDir, bloodMapData) {
  const workspacePath = path.join(rootDir, 'sim/workspace.blood')
  const coreFiles = walkFiles(path.join(rootDir, 'sim/core'), ['.blood'])
    .map((f) => toPosix(path.relative(rootDir, f)))
    .filter((f) => !f.endsWith('_tests.blood'))
  const corePub = new Set()
  const gameSlices = new Set()
  const gameModules = new Set()
  const gameExports = new Set()

  if (bloodMapData && Array.isArray(bloodMapData.outline)) {
    for (const item of bloodMapData.outline) {
      if (item.kind === 'test' || String(item.file || '').endsWith('_tests.blood')) continue
      if (item.module === 'core') {
        if (item.visibility === 'pub') corePub.add(item.name)
      } else {
        gameModules.add(item.module)
        if (String(item.module).startsWith('game/slices/')) {
          gameSlices.add(String(item.module).split('/')[2])
        }
        if (item.visibility === 'pub') gameExports.add(item.name)
      }
    }
  }

  return {
    workspace: fs.existsSync(workspacePath) ? 'sim/workspace.blood' : null,
    packages: {
      'sim.core': {
        files: coreFiles.sort(),
        publicSymbols: [...corePub].sort(),
      },
      sim: {
        slices: [...gameSlices].sort(),
        modules: [...gameModules].sort(),
        exports: [...gameExports].sort(),
      },
    },
  }
}

function buildWebSection(rootDir) {
  const listDirModules = (dir) => {
    if (!fs.existsSync(dir)) return []
    return walkFiles(dir, ['.ts'])
      .filter((f) => !f.endsWith('.d.ts'))
      .map((abs) => ({
        file: toPosix(path.relative(rootDir, abs)),
        exports: parseTsExports(abs),
      }))
      .sort((a, b) => a.file.localeCompare(b.file))
  }

  const slices = {}
  const slicesDir = path.join(rootDir, 'web/src/slices')
  if (fs.existsSync(slicesDir)) {
    for (const d of fs.readdirSync(slicesDir, { withFileTypes: true })) {
      if (d.isDirectory() && !IGNORE_DIRS.has(d.name)) slices[d.name] = listDirModules(path.join(slicesDir, d.name))
    }
  }
  const sharedAbiPath = path.join(rootDir, 'web/src/slices/world-abi.ts')
  const sharedSliceAbi = fs.existsSync(sharedAbiPath)
    ? { file: 'web/src/slices/world-abi.ts', exports: parseTsExports(sharedAbiPath) }
    : null

  return {
    entrypoints: parseHtmlEntrypoints(rootDir),
    engine: listDirModules(path.join(rootDir, 'web/src/engine')),
    slices: sortObjectKeys(slices),
    sharedSliceAbi,
    app: listDirModules(path.join(rootDir, 'web/src/app')),
  }
}

function buildAssetsSection(rootDir) {
  const lib = walkFiles(path.join(rootDir, 'assets/scripts/lib'), ['.py'])
    .map((f) => toPosix(path.relative(rootDir, f)))
    .filter((f) => path.basename(f) !== '__init__.py')
    .sort()

  const slices = {}
  const slicesDir = path.join(rootDir, 'assets/scripts/slices')
  if (fs.existsSync(slicesDir)) {
    for (const d of fs.readdirSync(slicesDir, { withFileTypes: true })) {
      if (!d.isDirectory() || IGNORE_DIRS.has(d.name)) continue
      slices[d.name] = walkFiles(path.join(slicesDir, d.name), ['.py'])
        .map((f) => toPosix(path.relative(rootDir, f)))
        .filter((f) => path.basename(f) !== '__init__.py')
        .sort()
    }
  }

  const orchestratorPath = path.join(rootDir, 'assets/scripts/build_all_assets.py')
  return {
    lib,
    slices: sortObjectKeys(slices),
    orchestrator: fs.existsSync(orchestratorPath) ? 'assets/scripts/build_all_assets.py' : null,
  }
}

export function buildCodebaseMap(rootDir = DEFAULT_REPO_ROOT, bloodMapData = undefined) {
  const resolvedBlood = bloodMapData === undefined ? runBloodMap(rootDir) : bloodMapData
  return sortObjectKeys({
    schemaVersion: 1,
    ownershipTags: buildOwnershipTags(rootDir),
    blood: buildBloodSection(rootDir, resolvedBlood),
    web: buildWebSection(rootDir),
    assets: buildAssetsSection(rootDir),
    abi: {
      protocol: parseBloodAbiConstants(path.join(rootDir, 'sim/core/abi.blood')),
      world: parseBloodAbiConstants(path.join(rootDir, 'sim/game/world/abi.blood')),
    },
  })
}

export function summarizeMapDiff(expectedJson, actualJson) {
  const expLines = expectedJson.split('\n')
  const actLines = actualJson.split('\n')
  const max = Math.max(expLines.length, actLines.length)
  const diffs = []
  for (let i = 0; i < max; i++) {
    if (expLines[i] !== actLines[i]) {
      diffs.push(`L${i + 1}: expected ${JSON.stringify(expLines[i] ?? '<EOF>')}, got ${JSON.stringify(actLines[i] ?? '<EOF>')}`)
      if (diffs.length >= 10) break
    }
  }
  return diffs.join('; ')
}

function parseCliArgs(argv) {
  let rootDir = DEFAULT_REPO_ROOT
  let check = false
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1]) {
      rootDir = path.resolve(argv[++i])
    } else if (argv[i] === '--check') {
      check = true
    }
  }
  return { rootDir, check }
}

function main() {
  const { rootDir, check } = parseCliArgs(process.argv.slice(2))
  const outPath = path.join(rootDir, 'docs', 'CODEBASE_MAP.json')
  const expected = canonicalJson(buildCodebaseMap(rootDir))
  if (check) {
    if (!fs.existsSync(outPath)) {
      console.error(`CODEBASE_MAP missing: ${outPath}`)
      process.exit(1)
    }
    const actual = fs.readFileSync(outPath, 'utf8').replace(/\r\n/g, '\n')
    if (actual !== expected) {
      console.error(`CODEBASE_MAP stale: ${summarizeMapDiff(expected, actual)}`)
      process.exit(1)
    }
    console.log(JSON.stringify({ ok: true, mode: 'check', path: toPosix(path.relative(rootDir, outPath)), bytes: Buffer.byteLength(expected, 'utf8') }))
    return
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(outPath, expected, 'utf8')
  console.log(JSON.stringify({ ok: true, mode: 'write', path: toPosix(path.relative(rootDir, outPath)), bytes: Buffer.byteLength(expected, 'utf8') }))
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
