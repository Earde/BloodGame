import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildCodebaseMap, canonicalJson } from './generate-codebase-map.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const VERIFY_SCRIPT = path.join(__dirname, 'verify-architecture.mjs')

function writeFixtureFile(root, rel, content) {
  const full = path.join(root, rel)
  fs.mkdirSync(path.dirname(full), { recursive: true })
  fs.writeFileSync(full, content, 'utf8')
}

function makeCleanFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bloodgame-arch-test-'))
  writeFixtureFile(root, 'sim/core/abi.blood', [
    'namespace sim.core',
    'pub const INSTANCE_STRIDE: u64 = 14u64',
    'pub const FLAG_NONE: f32 = 0.0f32',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'sim/game/world/abi.blood', [
    'namespace sim.world',
    'pub const TELEMETRY_FLOATS: u64 = 24u64',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/index.html', '<script type="module" src="/src/main.ts"></script>\n')
  writeFixtureFile(root, 'web/src/engine/abi.ts', [
    'export const INSTANCE_STRIDE = 14',
    'export const FLAG_NONE = 0',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/slices/world-abi.ts', 'export const TELEMETRY_FLOATS = 24\n')
  writeFixtureFile(root, 'web/src/slices/a/mod.ts', "import { TELEMETRY_FLOATS } from '../world-abi'\nexport const A_VAL = TELEMETRY_FLOATS\n")
  writeFixtureFile(root, 'web/src/slices/b/mod.ts', "import { INSTANCE_STRIDE } from '../../engine/abi'\nexport const B_VAL = INSTANCE_STRIDE\n")
  writeFixtureFile(root, 'web/src/app/bootstrap.ts', [
    "import { A_VAL } from '../slices/a/mod'",
    "import { B_VAL } from '../slices/b/mod'",
    'export function boot() { return A_VAL + B_VAL }',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/main.ts', "import { boot } from './app/bootstrap'\nboot()\n")
  writeFixtureFile(root, 'assets/scripts/lib/__init__.py', '')
  writeFixtureFile(root, 'assets/scripts/lib/util.py', 'def helper():\n    return 1\n')
  writeFixtureFile(root, 'assets/scripts/slices/prop/__init__.py', '')
  writeFixtureFile(root, 'assets/scripts/slices/prop/crate.py', 'from lib.util import helper\ndef build():\n    return helper()\n')
  writeFixtureFile(root, 'assets/scripts/build_all_assets.py', 'from slices.prop.crate import build\nbuild()\n')
  const mapJson = canonicalJson(buildCodebaseMap(root, null))
  writeFixtureFile(root, 'docs/CODEBASE_MAP.json', mapJson)
  return root
}

function runVerify(root) {
  try {
    const out = execFileSync(process.execPath, [VERIFY_SCRIPT, '--root', root], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return { status: 0, report: JSON.parse(out) }
  } catch (err) {
    const stdout = String(err.stdout || '').trim()
    return { status: err.status ?? 1, report: JSON.parse(stdout) }
  }
}

const results = []

function runCase(name, mutate, assertFn) {
  const root = makeCleanFixture()
  try {
    mutate(root)
    const { status, report } = runVerify(root)
    assertFn(status, report)
    results.push({ name, ok: true })
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

runCase('clean-valid-fixture', () => {}, (status, report) => {
  assert.equal(status, 0)
  assert.equal(report.ok, true)
  assert.deepEqual(report.issues, [])
})

runCase('sloc-budget-exceeded', (root) => {
  const lines = Array.from({ length: 460 }, (_, i) => `export const V${i} = ${i}`).join('\n') + '\n'
  writeFixtureFile(root, 'web/src/slices/a/mod.ts', lines)
}, (status, report) => {
  assert.equal(status, 1)
  assert.ok(report.issues.some((i) => i.kind === 'sloc-budget-exceeded'))
})

runCase('ts-layer-violation-engine-to-slice', (root) => {
  writeFixtureFile(root, 'web/src/engine/bad.ts', "import { A_VAL } from '../slices/a/mod'\nexport const BAD = A_VAL\n")
  writeFixtureFile(root, 'web/src/main.ts', "import { boot } from './app/bootstrap'\nimport { BAD } from './engine/bad'\nconsole.log(boot() + BAD)\n")
}, (status, report) => {
  assert.equal(status, 1)
  assert.ok(report.issues.some((i) => i.kind === 'ts-layer-violation'))
})

runCase('ts-slice-violation-cross-slice', (root) => {
  writeFixtureFile(root, 'web/src/slices/a/mod.ts', "import { B_VAL } from '../b/mod'\nexport const A_VAL = B_VAL\n")
}, (status, report) => {
  assert.equal(status, 1)
  assert.ok(report.issues.some((i) => i.kind === 'ts-slice-violation'))
})

runCase('ts-ignore-forbidden', (root) => {
  writeFixtureFile(root, 'web/src/slices/b/mod.ts', '// @ts-ignore\nexport const B_VAL = 1\n')
}, (status, report) => {
  assert.equal(status, 1)
  assert.ok(report.issues.some((i) => i.kind === 'ts-ignore-forbidden'))
})

runCase('abi-mismatch', (root) => {
  writeFixtureFile(root, 'web/src/engine/abi.ts', 'export const INSTANCE_STRIDE = 12\nexport const FLAG_NONE = 0\n')
}, (status, report) => {
  assert.equal(status, 1)
  assert.ok(report.issues.some((i) => i.kind === 'abi-mismatch' && i.constant === 'INSTANCE_STRIDE'))
})

runCase('dead-source-file-ts-and-py', (root) => {
  writeFixtureFile(root, 'web/src/engine/orphan.ts', 'export const ORPHAN = 1\n')
  writeFixtureFile(root, 'assets/scripts/lib/orphan.py', 'def unused():\n    return 0\n')
}, (status, report) => {
  assert.equal(status, 1)
  const dead = report.issues.filter((i) => i.kind === 'dead-source-file')
  assert.ok(dead.some((i) => i.lang === 'ts' && i.file.endsWith('orphan.ts')))
  assert.ok(dead.some((i) => i.lang === 'py' && i.file.endsWith('orphan.py')))
})

runCase('py-layer-violation-lib-to-slice', (root) => {
  writeFixtureFile(root, 'assets/scripts/lib/util.py', 'from slices.prop import crate\ndef helper():\n    return crate\n')
}, (status, report) => {
  assert.equal(status, 1)
  assert.ok(report.issues.some((i) => i.kind === 'py-layer-violation'))
})

runCase('codebase-map-stale', (root) => {
  writeFixtureFile(root, 'docs/CODEBASE_MAP.json', '{}\n')
}, (status, report) => {
  assert.equal(status, 1)
  assert.ok(report.issues.some((i) => i.kind === 'codebase-map-stale'))
})

runCase('pycache-excluded-from-map', (root) => {
  writeFixtureFile(root, 'assets/scripts/slices/__pycache__/crate.cpython-311.pyc', '')
  const map = buildCodebaseMap(root, null)
  assert.ok(!('__pycache__' in map.assets.slices), '__pycache__ must not appear in assets.slices')
  assert.ok(!('assets/scripts/slices/__pycache__' in map.ownershipTags), '__pycache__ must not appear in ownershipTags')
}, (status, report) => {
  assert.equal(status, 0)
  assert.equal(report.ok, true)
  assert.equal(report.mapFresh, true)
})

runCase('local-light-cap-at-cap-passes', (root) => {
  writeFixtureFile(root, 'web/src/slices/a/mod.ts', [
    "import { TELEMETRY_FLOATS } from '../world-abi'",
    'export function setupA(createLocalLightManager: any, scene: any, tier: string) {',
    '  const shared = createLocalLightManager(scene, 3)',
    "  shared.setMaxActive(tier === 'medium' ? 2 : 3)",
    '  return TELEMETRY_FLOATS',
    '}',
    'export const A_VAL = 1',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/slices/b/mod.ts', [
    "import { INSTANCE_STRIDE } from '../../engine/abi'",
    'export function setupB(createLocalLightManager: any, scene: any) {',
    '  createLocalLightManager(scene, 1)',
    '  return INSTANCE_STRIDE',
    '}',
    'export const B_VAL = 1',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/slices/c/mod.ts', [
    'export function setupC(createLocalLightManager: any, scene: any, tier: string) {',
    '  const lm = createLocalLightManager(scene, 2)',
    "  lm.setMaxActive(tier === 'medium' ? 1 : 2)",
    '  return 1',
    '}',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/app/bootstrap.ts', [
    "import { A_VAL } from '../slices/a/mod'",
    "import { B_VAL } from '../slices/b/mod'",
    "import { setupC } from '../slices/c/mod'",
    'export function boot() { return A_VAL + B_VAL + setupC(null, null, "medium") }',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'docs/CODEBASE_MAP.json', canonicalJson(buildCodebaseMap(root, null)))
}, (status, report) => {
  assert.equal(status, 0)
  assert.equal(report.ok, true)
  assert.equal(report.localLights.medium, 4)
  assert.equal(report.localLights.high, 6)
})

runCase('local-light-cap-over-cap-fails', (root) => {
  writeFixtureFile(root, 'web/src/slices/a/mod.ts', [
    "import { TELEMETRY_FLOATS } from '../world-abi'",
    'export function setupA(createLocalLightManager: any, scene: any, tier: string) {',
    '  const shared = createLocalLightManager(scene, 4)',
    "  shared.setMaxActive(tier === 'medium' ? 3 : 4)",
    '  return TELEMETRY_FLOATS',
    '}',
    'export const A_VAL = 1',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/slices/b/mod.ts', [
    "import { INSTANCE_STRIDE } from '../../engine/abi'",
    'export function setupB(createLocalLightManager: any, scene: any, tier: string) {',
    '  const lm = createLocalLightManager(scene, 3)',
    "  lm.setMaxActive(tier === 'medium' ? 2 : 3)",
    '  return INSTANCE_STRIDE',
    '}',
    'export const B_VAL = 1',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'docs/CODEBASE_MAP.json', canonicalJson(buildCodebaseMap(root, null)))
}, (status, report) => {
  assert.equal(status, 1)
  const hits = report.issues.filter((i) => i.kind === 'local-light-cap-exceeded')
  assert.ok(hits.some((h) => h.tier === 'medium' && h.total === 5))
  assert.ok(hits.some((h) => h.tier === 'high' && h.total === 7))
})

runCase('prompt-parity-pass', (root) => {
  writeFixtureFile(root, 'sim/game/slices/a/prompts.blood', [
    'namespace sim.slices.a',
    'pub const PROMPT_NONE: u32 = 0u32',
    'pub const PROMPT_CAR: u32 = 1u32',
    'pub const PROMPT_ATM: u32 = 11u32',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/app/hud.ts', [
    'const PROMPT_LABELS: Record<number, string> = {',
    "  1: 'ENTER CAR',",
    "  11: 'HACK ATM',",
    '}',
    'export function promptCount() { return Object.keys(PROMPT_LABELS).length }',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/app/bootstrap.ts', [
    "import { A_VAL } from '../slices/a/mod'",
    "import { B_VAL } from '../slices/b/mod'",
    "import { promptCount } from './hud'",
    'export function boot() { return A_VAL + B_VAL + promptCount() }',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'docs/CODEBASE_MAP.json', canonicalJson(buildCodebaseMap(root, null)))
}, (status, report) => {
  assert.equal(status, 0)
  assert.equal(report.ok, true)
  assert.equal(report.promptParity.checked, true)
  assert.equal(report.promptParity.bloodPrompts, 2)
  assert.equal(report.promptParity.hudLabels, 2)
  assert.equal(report.promptParity.mismatches, 0)
})

runCase('prompt-parity-fail-missing-label', (root) => {
  writeFixtureFile(root, 'sim/game/slices/a/prompts.blood', [
    'namespace sim.slices.a',
    'pub const PROMPT_NONE: u32 = 0u32',
    'pub const PROMPT_CAR: u32 = 1u32',
    'pub const PROMPT_VAULT: u32 = 12u32',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/app/hud.ts', [
    'const PROMPT_LABELS: Record<number, string> = {',
    "  1: 'ENTER CAR',",
    '}',
    'export function promptCount() { return Object.keys(PROMPT_LABELS).length }',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'web/src/app/bootstrap.ts', [
    "import { A_VAL } from '../slices/a/mod'",
    "import { B_VAL } from '../slices/b/mod'",
    "import { promptCount } from './hud'",
    'export function boot() { return A_VAL + B_VAL + promptCount() }',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'docs/CODEBASE_MAP.json', canonicalJson(buildCodebaseMap(root, null)))
}, (status, report) => {
  assert.equal(status, 1)
  const hits = report.issues.filter((i) => i.kind === 'prompt-parity-mismatch')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].name, 'PROMPT_VAULT')
  assert.equal(hits[0].value, 12)
  assert.equal(hits[0].bloodFile, 'sim/game/slices/a/prompts.blood')
})

runCase('lod1-texture-share-pass', (root) => {
  writeFixtureFile(root, 'web/src/slices/a/mod.ts', [
    "import { TELEMETRY_FLOATS } from '../world-abi'",
    'declare function extractLod1PoolsSharingMaterials(scene: any): any[]',
    'declare function extractGltfPoolsPreserveMaps(scene: any): any[]',
    'export function loadA(loader: any, fullGltf: any, lod1Gltf: any) {',
    "  const url = './assets/prop_lod1.glb'",
    '  const full = extractGltfPoolsPreserveMaps(fullGltf.scene)',
    '  const lod1 = extractLod1PoolsSharingMaterials(lod1Gltf.scene)',
    '  return url.length + full.length + lod1.length + TELEMETRY_FLOATS + Boolean(loader).valueOf()',
    '}',
    'export const A_VAL = 1',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'docs/CODEBASE_MAP.json', canonicalJson(buildCodebaseMap(root, null)))
}, (status, report) => {
  assert.equal(status, 0)
  assert.equal(report.ok, true)
  assert.equal(report.lod1TextureShare.lod1Files, 1)
  assert.equal(report.lod1TextureShare.violations, 0)
})

runCase('lod1-texture-share-fail-missing-helper', (root) => {
  writeFixtureFile(root, 'web/src/slices/a/mod.ts', [
    "import { TELEMETRY_FLOATS } from '../world-abi'",
    'declare function extractGltfPoolsPreserveMaps(scene: any): any[]',
    'export function loadA(lod1Gltf: any) {',
    "  const url = './assets/prop_lod1.glb'",
    '  const lod1 = extractGltfPoolsPreserveMaps(lod1Gltf.scene)',
    '  return url.length + lod1.length + TELEMETRY_FLOATS',
    '}',
    'export const A_VAL = 1',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'docs/CODEBASE_MAP.json', canonicalJson(buildCodebaseMap(root, null)))
}, (status, report) => {
  assert.equal(status, 1)
  const hits = report.issues.filter((i) => i.kind === 'lod1-texture-duplication')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].file, 'web/src/slices/a/mod.ts')
})

runCase('lod1-texture-share-fail-preserve-maps-on-lod1', (root) => {
  writeFixtureFile(root, 'web/src/slices/a/mod.ts', [
    "import { TELEMETRY_FLOATS } from '../world-abi'",
    'declare function extractLod1PoolsSharingMaterials(scene: any): any[]',
    'declare function extractGltfPoolsPreserveMaps(scene: any): any[]',
    'export function loadA(lod1A: any, lod1B: any) {',
    "  const url = './assets/prop_lod1.glb'",
    '  const a = extractLod1PoolsSharingMaterials(lod1A.scene)',
    '  const b = extractGltfPoolsPreserveMaps(lod1B.scene)',
    '  return url.length + a.length + b.length + TELEMETRY_FLOATS',
    '}',
    'export const A_VAL = 1',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'docs/CODEBASE_MAP.json', canonicalJson(buildCodebaseMap(root, null)))
}, (status, report) => {
  assert.equal(status, 1)
  const hits = report.issues.filter((i) => i.kind === 'lod1-texture-duplication')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].file, 'web/src/slices/a/mod.ts')
})

runCase('no-procedural-slop-pass', (root) => {
  writeFixtureFile(root, 'web/src/slices/a/mod.ts', [
    "import { TELEMETRY_FLOATS } from '../world-abi'",
    'export const A_VAL = TELEMETRY_FLOATS',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'docs/CODEBASE_MAP.json', canonicalJson(buildCodebaseMap(root, null)))
}, (status, report) => {
  assert.equal(status, 0)
  assert.equal(report.ok, true)
  assert.equal(report.noProceduralSlop.violations, 0)
})

runCase('no-procedural-slop-fail-dodecahedron', (root) => {
  writeFixtureFile(root, 'web/src/slices/a/mod.ts', [
    "import { TELEMETRY_FLOATS } from '../world-abi'",
    'declare class DodecahedronGeometry { constructor(r: number, d: number) }',
    'export function makeRock() { return new DodecahedronGeometry(1, 1) }',
    'export const A_VAL = TELEMETRY_FLOATS',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'docs/CODEBASE_MAP.json', canonicalJson(buildCodebaseMap(root, null)))
}, (status, report) => {
  assert.equal(status, 1)
  const hits = report.issues.filter((i) => i.kind === 'procedural-slop-geometry')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].geometry, 'DodecahedronGeometry')
})

runCase('no-procedural-slop-fail-bush-card', (root) => {
  writeFixtureFile(root, 'web/src/slices/a/mod.ts', [
    "import { TELEMETRY_FLOATS } from '../world-abi'",
    'export function buildDuneShrubGeo() { return 1 }',
    'export const A_VAL = TELEMETRY_FLOATS',
    '',
  ].join('\n'))
  writeFixtureFile(root, 'docs/CODEBASE_MAP.json', canonicalJson(buildCodebaseMap(root, null)))
}, (status, report) => {
  assert.equal(status, 1)
  const hits = report.issues.filter((i) => i.kind === 'procedural-slop-bush-card')
  assert.equal(hits.length, 1)
  assert.equal(hits[0].fn, 'buildDuneShrubGeo')
})

console.log(JSON.stringify({ ok: true, passed: results.length, cases: results }, null, 2))
