import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_GRAPH_PATH = path.resolve(__dirname, '..', 'docs', 'FEATURE_GRAPH.json')

const VALID_KINDS = new Set(['epic', 'feature', 'subfeature', 'atomic-slice'])
const VALID_STATUSES = new Set([
  'unexpanded',
  'expanded',
  'ready',
  'in_build',
  'in_review',
  'polishing',
  'approved',
  'blocked',
])
const REQUIRED_CRITICS = [
  'visualRealism',
  'animationVfxFeel',
  'gameplayP2pPerf',
  'livingWorldCompleteness',
  'architectureReuse',
]

function detectCycle(nodeIds, adjFn, label, errors) {
  const state = new Map()
  const stack = []
  const dfs = (id) => {
    state.set(id, 1)
    stack.push(id)
    for (const next of adjFn(id)) {
      if (!nodeIds.has(next)) continue
      const st = state.get(next) || 0
      if (st === 1) {
        const start = stack.indexOf(next)
        const cycle = stack.slice(start).concat(next)
        errors.push({ kind: 'graph-cycle', graph: label, cycle, message: `Cycle detected in ${label}: ${cycle.join(' -> ')}` })
      } else if (st === 0) {
        dfs(next)
      }
    }
    stack.pop()
    state.set(id, 2)
  }
  for (const id of nodeIds) {
    if ((state.get(id) || 0) === 0) dfs(id)
  }
}

export function validateGraph(graph) {
  const errors = []
  if (!graph || typeof graph !== 'object') {
    return { ok: false, errors: [{ kind: 'invalid-schema', message: 'Graph root must be an object' }], summary: null }
  }
  if (!Array.isArray(graph.nodes)) {
    return { ok: false, errors: [{ kind: 'invalid-schema', message: 'graph.nodes must be an array' }], summary: null }
  }

  const legacyApproved = new Set(Array.isArray(graph.legacyApprovedIds) ? graph.legacyApprovedIds : [])
  const byId = new Map()

  for (const n of graph.nodes) {
    if (!n || typeof n !== 'object' || typeof n.id !== 'string' || !n.id.trim()) {
      errors.push({ kind: 'invalid-node', message: 'Each node must have a non-empty string id' })
      continue
    }
    if (byId.has(n.id)) {
      errors.push({ kind: 'duplicate-id', id: n.id, message: `Duplicate node id: ${n.id}` })
      continue
    }
    byId.set(n.id, n)

    if (typeof n.title !== 'string' || !n.title.trim()) {
      errors.push({ kind: 'invalid-node', id: n.id, message: `${n.id}: missing title` })
    }
    if (!VALID_KINDS.has(n.kind)) {
      errors.push({ kind: 'invalid-kind', id: n.id, value: n.kind, message: `${n.id}: invalid kind '${n.kind}'` })
    }
    if (!VALID_STATUSES.has(n.status)) {
      errors.push({ kind: 'invalid-status', id: n.id, value: n.status, message: `${n.id}: invalid status '${n.status}'` })
    }
    if (typeof n.priority !== 'number' || !Number.isFinite(n.priority)) {
      errors.push({ kind: 'invalid-node', id: n.id, message: `${n.id}: priority must be a finite number` })
    }
    if (!Array.isArray(n.dependsOn)) {
      errors.push({ kind: 'invalid-node', id: n.id, message: `${n.id}: dependsOn must be an array` })
    }
    if (!Array.isArray(n.acceptanceCriteria) || n.acceptanceCriteria.length === 0) {
      errors.push({ kind: 'invalid-node', id: n.id, message: `${n.id}: acceptanceCriteria must be a non-empty array` })
    }
    if (typeof n.retrospectiveApplied !== 'boolean') {
      errors.push({ kind: 'invalid-node', id: n.id, message: `${n.id}: retrospectiveApplied must be a boolean` })
    }
  }

  for (const n of byId.values()) {
    if (n.parentId !== null && n.parentId !== undefined) {
      if (!byId.has(n.parentId)) {
        errors.push({ kind: 'missing-parent', id: n.id, parentId: n.parentId, message: `${n.id}: missing parentId '${n.parentId}'` })
      } else if (n.parentId === n.id) {
        errors.push({ kind: 'graph-cycle', graph: 'parentId', cycle: [n.id, n.id], message: `${n.id}: parentId cannot reference itself` })
      }
    }
    for (const dep of Array.isArray(n.dependsOn) ? n.dependsOn : []) {
      if (!byId.has(dep)) {
        errors.push({ kind: 'missing-dependency', id: n.id, dep, message: `${n.id}: missing dependency '${dep}'` })
      } else if (dep === n.id) {
        errors.push({ kind: 'graph-cycle', graph: 'dependsOn', cycle: [n.id, n.id], message: `${n.id}: cannot depend on itself` })
      }
    }

    if (n.status === 'approved' && !legacyApproved.has(n.id)) {
      if (n.retrospectiveApplied !== true) {
        errors.push({
          kind: 'meta-loop-incomplete',
          id: n.id,
          message: `${n.id}: approved v6+ node must have retrospectiveApplied === true (run Stage 7 meta-loop)`,
        })
      }
      if (!n.scores || typeof n.scores !== 'object') {
        errors.push({ kind: 'missing-critic-scores', id: n.id, message: `${n.id}: approved v6+ node requires 5-Critic scores >= 8.0` })
      } else {
        for (const critic of REQUIRED_CRITICS) {
          const val = n.scores[critic]
          if (typeof val !== 'number' || !Number.isFinite(val) || val < 8.0) {
            errors.push({
              kind: 'critic-score-below-bar',
              id: n.id,
              critic,
              score: val ?? null,
              message: `${n.id}: critic '${critic}' score ${val ?? 'missing'} < 8.0`,
            })
          }
        }
      }
    }
  }

  const nodeIds = new Set(byId.keys())
  detectCycle(nodeIds, (id) => {
    const p = byId.get(id)?.parentId
    return p ? [p] : []
  }, 'parentId', errors)
  detectCycle(nodeIds, (id) => {
    const deps = byId.get(id)?.dependsOn
    return Array.isArray(deps) ? deps : []
  }, 'dependsOn', errors)

  const countsByStatus = {}
  for (const s of VALID_STATUSES) countsByStatus[s] = 0
  for (const n of byId.values()) {
    if (countsByStatus[n.status] !== undefined) countsByStatus[n.status]++
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      schema: graph.schema || null,
      totalNodes: byId.size,
      countsByStatus,
    },
  }
}

function byPriorityThenId(a, b) {
  if (a.priority !== b.priority) return a.priority - b.priority
  return a.id.localeCompare(b.id)
}

export function pickNextAction(graph) {
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : []
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const depsApproved = (n) => (n.dependsOn || []).every((id) => byId.get(id)?.status === 'approved')

  // 1. Resume any active in-flight node first.
  const active = nodes
    .filter((n) => n.status === 'in_build' || n.status === 'in_review' || n.status === 'polishing')
    .sort(byPriorityThenId)
  if (active.length > 0) {
    return {
      action: 'RESUME',
      node: active[0],
      reason: `Node '${active[0].id}' is currently '${active[0].status}' — finish it before starting new work.`,
    }
  }

  // 2. Enforce Stage 7 Meta-Loop retrospective before advancing to any new node.
  const needsRetro = nodes
    .filter((n) => n.status === 'approved' && n.retrospectiveApplied === false)
    .sort(byPriorityThenId)
  if (needsRetro.length > 0) {
    return {
      action: 'RETROSPECTIVE',
      node: needsRetro[0],
      reason: `Node '${needsRetro[0].id}' is approved but retrospectiveApplied === false — run Stage 7 meta-loop first.`,
    }
  }

  // 3. Build highest-priority ready atomic-slice whose dependencies are all approved.
  const readySlices = nodes
    .filter((n) => n.status === 'ready' && n.kind === 'atomic-slice' && depsApproved(n))
    .sort(byPriorityThenId)
  if (readySlices.length > 0) {
    return {
      action: 'BUILD',
      node: readySlices[0],
      reason: `Atomic slice '${readySlices[0].id}' is ready with all dependencies approved.`,
    }
  }

  // 4. Expand highest-priority unexpanded node whose parent is expanded (or null),
  //    preferring nodes whose dependsOn are all approved first.
  const expandableAll = nodes
    .filter((n) => {
      if (n.status !== 'unexpanded') return false
      if (!n.parentId) return true
      return byId.get(n.parentId)?.status === 'expanded'
    })
  const expandableReady = expandableAll.filter(depsApproved)
  const expandable = (expandableReady.length > 0 ? expandableReady : expandableAll).sort(byPriorityThenId)
  if (expandable.length > 0) {
    return {
      action: 'EXPAND',
      node: expandable[0],
      reason: `Node '${expandable[0].id}' (${expandable[0].kind}) is unexpanded — run Stage 0 Recursive Feature Expander.`,
    }
  }

  // 5. All known nodes are approved or blocked: invent a new open-world epic.
  const allDone = nodes.every((n) => n.status === 'approved')
  if (allDone) {
    return {
      action: 'DISCOVER',
      node: null,
      reason: 'All graph nodes are approved — run Stage 0 Autonomous Game Director to invent the next open-world epic.',
    }
  }

  const blocked = nodes.filter((n) => n.status === 'blocked' || (n.status === 'ready' && !depsApproved(n))).sort(byPriorityThenId)
  return {
    action: 'BLOCKED',
    node: blocked[0] || null,
    reason: 'No ready or expandable node available; inspect blocked dependencies.',
  }
}

function buildStatus(graph) {
  const validation = validateGraph(graph)
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : []
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const depsApproved = (n) => (n.dependsOn || []).every((id) => byId.get(id)?.status === 'approved')
  const frontier = nodes
    .filter((n) => (n.status === 'ready' && depsApproved(n)) || (n.status === 'unexpanded' && (!n.parentId || byId.get(n.parentId)?.status === 'expanded')))
    .sort(byPriorityThenId)
    .map((n) => ({ id: n.id, kind: n.kind, status: n.status, priority: n.priority, title: n.title }))
  const blocked = nodes
    .filter((n) => n.status === 'blocked' || (n.status === 'ready' && !depsApproved(n)))
    .map((n) => ({
      id: n.id,
      status: n.status,
      waitingOn: (n.dependsOn || []).filter((id) => byId.get(id)?.status !== 'approved'),
    }))
  return {
    ok: validation.ok,
    summary: validation.summary,
    frontier,
    blocked,
    next: pickNextAction(graph),
    errors: validation.errors,
  }
}

function formatPrompt(next) {
  const n = next.node
  const lines = [
    `BLOODGAME LOOP v6.0 — AUTONOMOUS ROUND`,
    `ACTION: ${next.action}`,
    `REASON: ${next.reason}`,
  ]
  if (n) {
    lines.push(`NODE: ${n.id} (${n.kind}, archetype=${n.archetype}, priority=${n.priority})`)
    lines.push(`TITLE: ${n.title}`)
    lines.push(`DEPENDS_ON: ${(n.dependsOn || []).join(', ') || 'none'}`)
    lines.push(`SPEC: ${n.specPath || 'create docs/features/<NN>-<slug>.md'}`)
    lines.push(`ACCEPTANCE_CRITERIA:`)
    for (const c of n.acceptanceCriteria || []) lines.push(`  - ${c}`)
  }
  lines.push(``)
  lines.push(`READ FIRST: AGENTS.md, docs/ARCHITECTURE.md, docs/META_LOOP.md, docs/FLOW_RETROSPECTIVE.md, docs/CRITIC_RUBRIC.md`)
  if (next.action === 'EXPAND') {
    lines.push(`INSTRUCTIONS: Run Stage 0 Recursive Feature Expander. Decompose '${n?.id}' into deep subfeatures/atomic-slices AND spawn any missing prerequisites (e.g., if an interaction needs a vehicle/weapon/interior that does not exist yet, create that prerequisite subtree with full lifecycle criteria). Update docs/FEATURE_GRAPH.json, mark '${n?.id}' as 'expanded', and run 'node scripts/feature-graph.mjs validate'.`)
  } else if (next.action === 'BUILD' || next.action === 'RESUME') {
    lines.push(`INSTRUCTIONS: Execute Stages 1 -> 6 for '${n?.id}' using D0->D3 subagents, 8-tile turntables, 8-frame motion/VFX filmstrip, verify.ps1, and 5 flat Critics (ALL >= 8.0, min dim >= 7, criticalDefects: []). Then run Stage 7 Meta-Loop retrospective before marking retrospectiveApplied: true.`)
  } else if (next.action === 'RETROSPECTIVE') {
    lines.push(`INSTRUCTIONS: Run Stage 7 Mandatory Meta-Loop Retrospective for '${n?.id}'. Append concrete failure modes & process improvements to docs/FLOW_RETROSPECTIVE.md, patch the weakest skill/rubric/gate, set retrospectiveApplied: true, validate graph, commit & push.`)
  } else if (next.action === 'DISCOVER') {
    lines.push(`INSTRUCTIONS: Run Stage 0 Autonomous Game Director. Invent the next highest-impact no-limits open-world epic aligned with docs/ART_BIBLE.md and docs/P2P_100_ARCHITECTURE.md, add it to docs/FEATURE_GRAPH.json, and validate.`)
  }
  return lines.join('\n')
}

function main() {
  const args = process.argv.slice(2)
  const cmd = args[0] || 'status'
  const graphPath = args[1] ? path.resolve(args[1]) : DEFAULT_GRAPH_PATH
  if (!fs.existsSync(graphPath)) {
    console.error(`Missing feature graph at ${graphPath}`)
    process.exit(1)
  }
  const graph = JSON.parse(fs.readFileSync(graphPath, 'utf8'))

  if (cmd === 'validate') {
    const res = validateGraph(graph)
    console.log(JSON.stringify(res, null, 2))
    process.exit(res.ok ? 0 : 1)
  }
  if (cmd === 'status') {
    const res = buildStatus(graph)
    console.log(JSON.stringify(res, null, 2))
    process.exit(res.ok ? 0 : 1)
  }
  if (cmd === 'next') {
    console.log(JSON.stringify(pickNextAction(graph), null, 2))
    process.exit(0)
  }
  if (cmd === 'prompt') {
    console.log(formatPrompt(pickNextAction(graph)))
    process.exit(0)
  }
  console.error(`Unknown command '${cmd}'. Use: validate | status | next | prompt`)
  process.exit(1)
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
