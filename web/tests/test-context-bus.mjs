import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  MAX_PACK_BYTES,
  checkDisjointOwnership,
  compileContextPack,
  emitFeedback,
  getRunStatus,
  initRun,
  mergeContract,
  queryFeedback,
  recordHandoff,
  resolveFeedback,
  validateRun,
} from '../../scripts/context-bus.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..', '..')
const WORKFLOW_PY = path.join(REPO_ROOT, 'scripts', 'workflows', 'bloodgame_recursive.py')

function withTempRoot(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bg-ctx-bus-'))
  try {
    fn(dir)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

let passed = 0
function test(name, fn) {
  fn()
  passed++
  console.log(`PASS: ${name}`)
}

test('initRun + mergeContract deep-merges and persists across fresh reads', () => {
  withTempRoot((tmp) => {
    const r1 = initRun('F07-test', { repoRoot: tmp, stage: 1 })
    assert.equal(r1.ok, true)
    assert.equal(r1.created, true)

    mergeContract('F07-test', { specSummary: 'Replace bushes', paletteSlice: { leaf: '#3a6a3a' } }, { repoRoot: tmp })
    const r2 = mergeContract('F07-test', { paletteSlice: { rock: '#9a968c' }, abiOffsets: { foliage: 456 } }, { repoRoot: tmp })
    assert.equal(r2.contract.specSummary, 'Replace bushes')
    assert.equal(r2.contract.paletteSlice.leaf, '#3a6a3a')
    assert.equal(r2.contract.paletteSlice.rock, '#9a968c')
    assert.equal(r2.contract.abiOffsets.foliage, 456)

    // Idempotent re-init keeps state
    const r3 = initRun('F07-test', { repoRoot: tmp, stage: 9 })
    assert.equal(r3.created, false)
    assert.equal(r3.state.stage, 1)
  })
})

test('multi-layer feedback emits, filters by layer/category/unresolved, and resolves append-only', () => {
  withTempRoot((tmp) => {
    initRun('F07-fb', { repoRoot: tmp })
    const f1 = emitFeedback('F07-fb', {
      fromTaskId: 'leaf-bush',
      fromLayer: 'leaf',
      targetLayers: ['domain', 'stage', 'meta'],
      severity: 'warn',
      category: 'reuse-gap',
      summary: 'No shared curved-twig helper in assets/scripts/lib',
      files: ['assets/scripts/lib/blender_utils.py'],
      actionRequired: 'Extract helper in Stage 7',
    }, { repoRoot: tmp })
    assert.equal(f1.packet.fbId, 'FB-0001')

    const f2 = emitFeedback('F07-fb', {
      fromTaskId: 'critic-2',
      fromLayer: 'critic',
      targetLayers: ['leaf', 'domain', 'meta'],
      severity: 'blocker',
      category: 'L0',
      summary: 'Rock still reads faceted at 8m',
      files: ['assets/scripts/slices/foliage/rock.py'],
      actionRequired: 'Add bevel + smooth displacement',
    }, { repoRoot: tmp })
    assert.equal(f2.packet.fbId, 'FB-0002')

    assert.equal(queryFeedback('F07-fb', { layer: 'meta', unresolvedOnly: true }, { repoRoot: tmp }).length, 2)
    assert.equal(queryFeedback('F07-fb', { layer: 'stage', unresolvedOnly: true }, { repoRoot: tmp }).length, 1)
    assert.equal(queryFeedback('F07-fb', { layer: 'leaf', category: 'L0', unresolvedOnly: true }, { repoRoot: tmp }).length, 1)

    resolveFeedback('F07-fb', { fbId: 'FB-0002', resolvedByTaskId: 'leaf-rock-r2', note: 'Sculpted smooth LOD0+LOD1' }, { repoRoot: tmp })
    const remaining = queryFeedback('F07-fb', { layer: 'leaf', unresolvedOnly: true }, { repoRoot: tmp })
    assert.equal(remaining.length, 0)
    const audit = queryFeedback('F07-fb', { layer: 'leaf', unresolvedOnly: false }, { repoRoot: tmp })
    assert.equal(audit.length, 1)
    assert.equal(audit[0].resolved, true)
    assert.equal(audit[0].resolvedByTaskId, 'leaf-rock-r2')
  })
})

test('recordHandoff enforces max depth 3, auto-emits feedback, queues wiring/spawns, accumulates tokens', () => {
  withTempRoot((tmp) => {
    initRun('F07-ho', { repoRoot: tmp })
    assert.throws(() => recordHandoff('F07-ho', {
      taskId: 'too-deep',
      depth: 4,
      layer: 'leaf',
      status: 'PASS',
    }, { repoRoot: tmp }), /Invalid depth/)

    const out = recordHandoff('F07-ho', {
      taskId: 'leaf-shrub',
      parentTaskId: 'dom-foliage',
      depth: 2,
      layer: 'leaf',
      role: 'Shrub Builder',
      status: 'PASS',
      summary: 'Built coastal_shrub.glb + lod1',
      ownedPaths: ['assets/scripts/slices/foliage/coastal_shrub.py'],
      filesTouched: ['assets/scripts/slices/foliage/coastal_shrub.py'],
      decisions: ['Dome normals applied', 'Hard ARM occlusion verified'],
      wiringRequests: ['Register coastal_shrub in build_all_assets.py'],
      spawnRequests: [{ id: 'F07b-wind-gust', reason: 'Missing gust curve helper' }],
      feedback: [{
        targetLayers: ['domain', 'meta'],
        severity: 'info',
        category: 'pipeline-tip',
        summary: 'Dome normal transfer halved leaf shimmer',
        actionRequired: 'Document in blender_utils',
      }],
      tokensUsed: { input_tokens: 1000, output_tokens: 200, cache_read_tokens: 3000, total_tokens: 4200 },
    }, { repoRoot: tmp })

    assert.equal(out.emittedFeedbackIds.length, 1)
    const st = getRunStatus('F07-ho', { repoRoot: tmp })
    assert.equal(st.completedTasksCount, 1)
    assert.equal(st.wiringQueueCount, 1)
    assert.equal(st.spawnQueueCount, 1)
    assert.equal(st.tokenTotals.total_tokens, 4200)
    assert.equal(st.unresolvedByLayer.meta, 1)
  })
})

test('compileContextPack stays <= 12 KB against real CODEBASE_MAP.json and scopes context cleanly', () => {
  const realMapPath = path.join(REPO_ROOT, 'docs', 'CODEBASE_MAP.json')
  const mapBytes = fs.statSync(realMapPath).size
  assert.ok(mapBytes > 25000, `Expected real CODEBASE_MAP.json > 25KB, got ${mapBytes}`)

  initRun('F07-pack-unit', { repoRoot: REPO_ROOT, reset: true, stage: 3 })
  try {
    recordHandoff('F07-pack-unit', {
      taskId: 'dom-foliage',
      depth: 1,
      layer: 'domain',
      status: 'NEEDS_SPLIT',
      summary: 'Split into backdrop and helper leaves',
      decisions: ['Reuse existing instancing helper', 'Keep LOD1 share at 0'],
      feedback: [{
        targetLayers: ['leaf'],
        targetTaskId: 'leaf-backdrop',
        severity: 'warn',
        category: 'perf',
        summary: 'Avoid mid-corridor split batches',
        files: ['web/src/slices/sandbox/backdrop.ts'],
        actionRequired: 'Switch LOD1 past 185m',
      }],
    }, { repoRoot: REPO_ROOT })
    recordHandoff('F07-pack-unit', {
      taskId: 'leaf-sibling',
      parentTaskId: 'dom-foliage',
      depth: 2,
      layer: 'leaf',
      status: 'PASS',
      summary: 'Sibling verified ARM helpers',
      decisions: ['arm_materials.py covers hard AO'],
    }, { repoRoot: REPO_ROOT })

    const packed = compileContextPack('F07-pack-unit', {
      taskId: 'leaf-backdrop',
      parentTaskId: 'dom-foliage',
      depth: 2,
      layer: 'leaf',
      role: 'Backdrop Leaf',
      objective: 'Audit dune shrub replacement',
      ownedPaths: ['web/src/slices/sandbox/backdrop.ts'],
    }, { repoRoot: REPO_ROOT })

    assert.ok(packed.bytes <= MAX_PACK_BYTES, `Pack exceeded ${MAX_PACK_BYTES}B: ${packed.bytes}B`)
    assert.ok(packed.bytes < mapBytes / 3, `Pack should be much smaller than raw CODEBASE_MAP.json`)
    assert.ok(packed.pack.parentDecisions.some((d) => d.taskId === 'dom-foliage'))
    assert.ok(packed.pack.recentSiblingDecisions.some((d) => d.taskId === 'leaf-sibling'))
    assert.equal(packed.pack.incomingFeedback.length, 1)
    assert.equal(packed.pack.incomingFeedback[0].category, 'perf')
    assert.ok(packed.pack.task.forbiddenPaths.includes('web/src/app/bootstrap.ts'))
    assert.ok(packed.pack.codebaseSlice.files.includes('web/src/slices/sandbox/backdrop.ts'))
    assert.ok(!packed.pack.codebaseSlice.files.some((f) => f.includes('skyline/')))
  } finally {
    fs.rmSync(path.join(REPO_ROOT, '.bloodgame', 'runs', 'F07-pack-unit'), { recursive: true, force: true })
  }
})

test('checkDisjointOwnership catches exact, ancestor/descendant, and locked-root conflicts', () => {
  const clean = checkDisjointOwnership([
    { taskId: 'a', ownedPaths: ['web/src/slices/sandbox/backdrop.ts'] },
    { taskId: 'b', ownedPaths: ['assets/scripts/lib'] },
  ])
  assert.equal(clean.disjoint, true)

  const nested = checkDisjointOwnership([
    { taskId: 'a', ownedPaths: ['web/src/slices/sandbox'] },
    { taskId: 'b', ownedPaths: ['web/src/slices/sandbox/backdrop.ts'] },
  ])
  assert.equal(nested.disjoint, false)
  assert.ok(nested.conflicts.some((c) => c.kind === 'path-overlap'))

  const locked = checkDisjointOwnership([
    { taskId: 'a', ownedPaths: ['web/src/app/bootstrap.ts'] },
  ])
  assert.equal(locked.disjoint, false)
  assert.ok(locked.conflicts.some((c) => c.kind === 'locked-root'))
})

test('validateRun passes clean run and fails --require-no-blockers on unresolved blocker', () => {
  withTempRoot((tmp) => {
    initRun('F07-val', { repoRoot: tmp })
    recordHandoff('F07-val', {
      taskId: 'c1',
      depth: 1,
      layer: 'critic',
      status: 'PASS',
      summary: 'Found blocker',
      feedback: [{
        targetLayers: ['leaf', 'domain'],
        severity: 'blocker',
        category: 'L0',
        summary: 'Missing LOD1 mesh',
        actionRequired: 'Export coastal_shrub_lod1.glb',
      }],
    }, { repoRoot: tmp })

    assert.equal(validateRun('F07-val', { repoRoot: tmp }).ok, true)
    const blocked = validateRun('F07-val', { repoRoot: tmp, requireNoBlockers: true })
    assert.equal(blocked.ok, false)
    assert.ok(blocked.errors.some((e) => e.kind === 'unresolved-blockers'))
  })
})

test('bloodgame_recursive.py parses cleanly as async workflow script in Python', () => {
  const pyCheck = [
    'import ast, pathlib, textwrap',
    `src = pathlib.Path(${JSON.stringify(WORKFLOW_PY)}).read_text(encoding="utf-8")`,
    'wrapped = "async def __wf():\\n" + textwrap.indent(src, "    ")',
    'ast.parse(wrapped)',
    'print("AST_OK")',
  ].join('\n')
  const out = execFileSync('python', ['-c', pyCheck], { encoding: 'utf8' }).trim()
  assert.equal(out, 'AST_OK')
})

console.log(`\nALL ${passed} CONTEXT-BUS TESTS PASSED.`)
