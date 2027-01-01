import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { pickNextAction, validateGraph } from '../../scripts/feature-graph.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const GRAPH_PATH = path.resolve(__dirname, '..', '..', 'docs', 'FEATURE_GRAPH.json')

function baseNode(overrides = {}) {
  return {
    id: 'N1',
    title: 'Test Node',
    parentId: null,
    kind: 'atomic-slice',
    archetype: 'world-prop-env',
    priority: 1,
    status: 'ready',
    dependsOn: [],
    specPath: null,
    acceptanceCriteria: ['Works end to end'],
    scores: null,
    retrospectiveApplied: false,
    ...overrides,
  }
}

function passingScores() {
  return {
    visualRealism: 8.2,
    animationVfxFeel: 8.1,
    gameplayP2pPerf: 8.4,
    livingWorldCompleteness: 8.3,
    architectureReuse: 8.5,
  }
}

let passed = 0
function test(name, fn) {
  fn()
  passed++
  console.log(`PASS: ${name}`)
}

test('live docs/FEATURE_GRAPH.json validates cleanly', () => {
  const graph = JSON.parse(fs.readFileSync(GRAPH_PATH, 'utf8'))
  const res = validateGraph(graph)
  assert.equal(res.ok, true, JSON.stringify(res.errors, null, 2))
  assert.ok(res.summary.totalNodes >= 10, 'Expected seeded epics and features')
})

test('detects dependency cycle', () => {
  const graph = {
    schema: '6.0',
    nodes: [
      baseNode({ id: 'A', dependsOn: ['B'] }),
      baseNode({ id: 'B', dependsOn: ['A'] }),
    ],
  }
  const res = validateGraph(graph)
  assert.equal(res.ok, false)
  assert.ok(res.errors.some((e) => e.kind === 'graph-cycle' && e.graph === 'dependsOn'))
})

test('rejects missing dependsOn reference', () => {
  const graph = {
    schema: '6.0',
    nodes: [baseNode({ id: 'A', dependsOn: ['GHOST'] })],
  }
  const res = validateGraph(graph)
  assert.equal(res.ok, false)
  assert.ok(res.errors.some((e) => e.kind === 'missing-dependency' && e.dep === 'GHOST'))
})

test('enforces retrospectiveApplied and 5-Critic scores >= 8.0 on approved v6+ nodes', () => {
  const graph = {
    schema: '6.0',
    legacyApprovedIds: [],
    nodes: [
      baseNode({
        id: 'F99',
        status: 'approved',
        retrospectiveApplied: false,
        scores: { ...passingScores(), animationVfxFeel: 7.4 },
      }),
    ],
  }
  const res = validateGraph(graph)
  assert.equal(res.ok, false)
  assert.ok(res.errors.some((e) => e.kind === 'meta-loop-incomplete'))
  assert.ok(res.errors.some((e) => e.kind === 'critic-score-below-bar' && e.critic === 'animationVfxFeel'))
})

test('pickNextAction enforces RESUME > RETROSPECTIVE > BUILD > EXPAND > DISCOVER', () => {
  // RESUME beats everything
  assert.equal(pickNextAction({
    nodes: [
      baseNode({ id: 'A', status: 'approved', retrospectiveApplied: false, scores: passingScores() }),
      baseNode({ id: 'B', status: 'in_build', priority: 5 }),
      baseNode({ id: 'C', status: 'ready', priority: 1 }),
    ],
  }).action, 'RESUME')

  // RETROSPECTIVE blocks BUILD/EXPAND
  assert.equal(pickNextAction({
    nodes: [
      baseNode({ id: 'A', status: 'approved', retrospectiveApplied: false, scores: passingScores() }),
      baseNode({ id: 'C', status: 'ready', priority: 1 }),
    ],
  }).action, 'RETROSPECTIVE')

  // BUILD beats EXPAND when deps approved
  assert.equal(pickNextAction({
    nodes: [
      baseNode({ id: 'D', status: 'approved', retrospectiveApplied: true, scores: passingScores() }),
      baseNode({ id: 'E', kind: 'feature', status: 'unexpanded', priority: 1 }),
      baseNode({ id: 'F', kind: 'atomic-slice', status: 'ready', priority: 2, dependsOn: ['D'] }),
    ],
  }).action, 'BUILD')

  // EXPAND when no ready atomic-slice
  assert.equal(pickNextAction({
    nodes: [
      baseNode({ id: 'E', kind: 'epic', status: 'unexpanded', priority: 1 }),
    ],
  }).action, 'EXPAND')

  // EXPAND prefers unexpanded node whose dependsOn are all approved over blocked-dep epic
  const expandPref = pickNextAction({
    nodes: [
      baseNode({ id: 'F07', kind: 'atomic-slice', status: 'approved', retrospectiveApplied: true, scores: passingScores() }),
      baseNode({ id: 'E01', kind: 'epic', status: 'expanded', priority: 1 }),
      baseNode({ id: 'E02', kind: 'epic', status: 'unexpanded', priority: 2, dependsOn: ['E01'] }),
      baseNode({ id: 'F08', kind: 'feature', parentId: 'E01', status: 'unexpanded', priority: 2, dependsOn: ['F07'] }),
    ],
  })
  assert.equal(expandPref.action, 'EXPAND')
  assert.equal(expandPref.node.id, 'F08')

  // DISCOVER when all approved
  assert.equal(pickNextAction({
    nodes: [
      baseNode({ id: 'A', status: 'approved', retrospectiveApplied: true, scores: passingScores() }),
    ],
  }).action, 'DISCOVER')
})

console.log(`\nALL ${passed} FEATURE-GRAPH TESTS PASSED.`)
