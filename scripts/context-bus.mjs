import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..')

export const VALID_LAYERS = ['leaf', 'domain', 'stage', 'critic', 'meta']
export const VALID_SEVERITIES = ['info', 'warn', 'blocker']
export const VALID_HANDOFF_STATUSES = ['PASS', 'NEEDS_SPLIT', 'RETRY', 'BLOCKED']
export const MAX_RECURSION_DEPTH = 3
export const MAX_PACK_BYTES = 12288
export const LOCKED_ROOTS = [
  'sim/game/world/world.blood',
  'web/src/app/bootstrap.ts',
  'assets/scripts/build_all_assets.py',
  'docs/CODEBASE_MAP.json',
]

const LAYER_SET = new Set(VALID_LAYERS)
const SEVERITY_SET = new Set(VALID_SEVERITIES)
const HANDOFF_STATUS_SET = new Set(VALID_HANDOFF_STATUSES)
const SHARED_HELPER_PREFIXES = [
  'sim/core/',
  'sim/game/world/abi.blood',
  'web/src/engine/',
  'web/src/slices/world-abi.ts',
  'assets/scripts/lib/',
]

function nowIso() {
  return new Date().toISOString()
}

function normPosix(p) {
  let out = String(p || '').replace(/\\/g, '/').trim()
  while (out.startsWith('./')) out = out.slice(2)
  while (out.endsWith('/') && out.length > 1) out = out.slice(0, -1)
  return out
}

function pathsOverlap(aRaw, bRaw) {
  const a = normPosix(aRaw)
  const b = normPosix(bRaw)
  if (!a || !b) return false
  if (a === b) return true
  return a.startsWith(`${b}/`) || b.startsWith(`${a}/`)
}

function sanitizeId(id, label = 'id') {
  const clean = String(id || '').trim()
  if (!clean || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(clean)) {
    throw new Error(`Invalid ${label}: '${id}'`)
  }
  return clean
}

function resolveBaseRoot(opts = {}) {
  return opts.repoRoot ? path.resolve(opts.repoRoot) : DEFAULT_REPO_ROOT
}

function getRunDir(nodeId, opts = {}) {
  const id = sanitizeId(nodeId, 'nodeId')
  return path.join(resolveBaseRoot(opts), '.bloodgame', 'runs', id)
}

function readJson(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8')
}

function deepMerge(target, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch
  const out = { ...(target && typeof target === 'object' && !Array.isArray(target) ? target : {}) }
  for (const [k, v] of Object.entries(patch)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v)
    } else {
      out[k] = v
    }
  }
  return out
}

function emptyTokens() {
  return { input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, total_tokens: 0 }
}

function readBusRecords(busPath) {
  if (!fs.existsSync(busPath)) return []
  const raw = fs.readFileSync(busPath, 'utf8').trim()
  if (!raw) return []
  return raw.split(/\r?\n/).filter(Boolean).map((line, idx) => {
    try {
      return JSON.parse(line)
    } catch (err) {
      throw new Error(`Invalid JSONL at ${busPath}:${idx + 1}: ${err.message}`)
    }
  })
}

function replayFeedback(busPath) {
  const packets = new Map()
  const order = []
  let maxNum = 0
  for (const rec of readBusRecords(busPath)) {
    if (rec.type === 'emit') {
      const m = /^FB-(\d+)$/.exec(String(rec.fbId || ''))
      if (m) maxNum = Math.max(maxNum, Number(m[1]))
      const entry = {
        fbId: rec.fbId,
        ts: rec.ts,
        fromTaskId: rec.fromTaskId || null,
        fromLayer: rec.fromLayer,
        targetLayers: Array.isArray(rec.targetLayers) ? rec.targetLayers : [],
        targetTaskId: rec.targetTaskId || null,
        severity: rec.severity,
        category: rec.category,
        summary: rec.summary,
        files: Array.isArray(rec.files) ? rec.files.map(normPosix) : [],
        actionRequired: rec.actionRequired || '',
        resolved: false,
        resolvedByTaskId: null,
        resolutionNote: null,
        resolvedAt: null,
      }
      packets.set(rec.fbId, entry)
      order.push(rec.fbId)
    } else if (rec.type === 'resolve' && packets.has(rec.fbId)) {
      const p = packets.get(rec.fbId)
      p.resolved = true
      p.resolvedByTaskId = rec.resolvedByTaskId || null
      p.resolutionNote = rec.note || ''
      p.resolvedAt = rec.ts || null
    }
  }
  return { packets: order.map((id) => packets.get(id)), byId: packets, maxNum }
}

function requireRunDir(nodeId, opts = {}) {
  const runDir = getRunDir(nodeId, opts)
  const statePath = path.join(runDir, 'state.json')
  if (!fs.existsSync(statePath)) {
    throw new Error(`Context bus run not initialized for '${nodeId}' at ${runDir}. Run init first.`)
  }
  return runDir
}

function findFeatureNode(repoRoot, nodeId) {
  const graphPath = path.join(repoRoot, 'docs', 'FEATURE_GRAPH.json')
  const graph = readJson(graphPath, null)
  if (!graph || !Array.isArray(graph.nodes)) return null
  const exact = graph.nodes.find((n) => n.id === nodeId)
  if (exact) return exact
  return graph.nodes.find((n) => nodeId.startsWith(`${n.id}-`)) || null
}

export function initRun(nodeId, opts = {}) {
  const repoRoot = resolveBaseRoot(opts)
  const runDir = getRunDir(nodeId, opts)
  const statePath = path.join(runDir, 'state.json')
  const contractPath = path.join(runDir, 'contract.json')
  const busPath = path.join(runDir, 'feedback-bus.jsonl')

  if (opts.reset && fs.existsSync(runDir)) {
    fs.rmSync(runDir, { recursive: true, force: true })
  }
  fs.mkdirSync(path.join(runDir, 'handoffs'), { recursive: true })
  fs.mkdirSync(path.join(runDir, 'packs'), { recursive: true })

  if (fs.existsSync(statePath) && !opts.reset) {
    return { ok: true, created: false, runDir, state: readJson(statePath) }
  }

  const ts = nowIso()
  const state = {
    schema: '6.1',
    nodeId,
    stage: Number.isFinite(opts.stage) ? opts.stage : 0,
    status: 'active',
    createdAt: ts,
    updatedAt: ts,
    completedTasks: [],
    activeTasks: [],
    wiringQueue: [],
    spawnQueue: [],
    tokenTotals: emptyTokens(),
    polishRound: 0,
  }
  const graphNode = findFeatureNode(repoRoot, nodeId)
  const contract = {
    node: graphNode
      ? {
          id: graphNode.id,
          title: graphNode.title,
          kind: graphNode.kind,
          archetype: graphNode.archetype,
          priority: graphNode.priority,
          dependsOn: graphNode.dependsOn || [],
          specPath: graphNode.specPath || null,
          acceptanceCriteria: graphNode.acceptanceCriteria || [],
        }
      : { id: nodeId },
    specSummary: '',
    paletteSlice: {},
    abiOffsets: {},
    colliderTable: [],
    budgets: {},
    custom: {},
  }
  writeJson(statePath, state)
  writeJson(contractPath, contract)
  if (!fs.existsSync(busPath)) fs.writeFileSync(busPath, '', 'utf8')
  return { ok: true, created: true, runDir, state }
}

export function mergeContract(nodeId, patch, opts = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new Error('Contract patch must be a JSON object')
  }
  const runDir = requireRunDir(nodeId, opts)
  const contractPath = path.join(runDir, 'contract.json')
  const statePath = path.join(runDir, 'state.json')
  const merged = deepMerge(readJson(contractPath, {}), patch)
  writeJson(contractPath, merged)
  const state = readJson(statePath)
  state.updatedAt = nowIso()
  writeJson(statePath, state)
  return { ok: true, contractPath, contract: merged }
}

export function emitFeedback(nodeId, packet, opts = {}) {
  const runDir = requireRunDir(nodeId, opts)
  const fromLayer = String(packet.fromLayer || '')
  if (!LAYER_SET.has(fromLayer)) {
    throw new Error(`Invalid fromLayer '${fromLayer}'. Expected one of: ${VALID_LAYERS.join(', ')}`)
  }
  const targetLayers = Array.isArray(packet.targetLayers)
    ? [...new Set(packet.targetLayers.map((x) => String(x || '').trim()).filter(Boolean))]
    : []
  if (targetLayers.length === 0 || targetLayers.some((l) => !LAYER_SET.has(l))) {
    throw new Error(`Invalid targetLayers '${JSON.stringify(packet.targetLayers)}'. Must be non-empty subset of: ${VALID_LAYERS.join(', ')}`)
  }
  const severity = String(packet.severity || 'info')
  if (!SEVERITY_SET.has(severity)) {
    throw new Error(`Invalid severity '${severity}'. Expected one of: ${VALID_SEVERITIES.join(', ')}`)
  }
  const category = String(packet.category || '').trim()
  const summary = String(packet.summary || '').trim()
  if (!category) throw new Error('Feedback packet requires non-empty category')
  if (!summary) throw new Error('Feedback packet requires non-empty summary')

  const busPath = path.join(runDir, 'feedback-bus.jsonl')
  const { maxNum } = replayFeedback(busPath)
  const fbId = `FB-${String(maxNum + 1).padStart(4, '0')}`
  const rec = {
    type: 'emit',
    fbId,
    ts: nowIso(),
    fromTaskId: packet.fromTaskId || null,
    fromLayer,
    targetLayers,
    targetTaskId: packet.targetTaskId || null,
    severity,
    category,
    summary,
    files: Array.isArray(packet.files) ? packet.files.map(normPosix).filter(Boolean) : [],
    actionRequired: String(packet.actionRequired || '').trim(),
  }
  fs.appendFileSync(busPath, JSON.stringify(rec) + '\n', 'utf8')
  return { ok: true, packet: rec }
}

export function resolveFeedback(nodeId, { fbId, resolvedByTaskId = null, note = '' }, opts = {}) {
  const runDir = requireRunDir(nodeId, opts)
  const busPath = path.join(runDir, 'feedback-bus.jsonl')
  const { byId } = replayFeedback(busPath)
  if (!byId.has(fbId)) {
    throw new Error(`Feedback id '${fbId}' not found in ${busPath}`)
  }
  const rec = {
    type: 'resolve',
    fbId,
    ts: nowIso(),
    resolvedByTaskId,
    note: String(note || ''),
  }
  fs.appendFileSync(busPath, JSON.stringify(rec) + '\n', 'utf8')
  return { ok: true, resolution: rec }
}

export function queryFeedback(nodeId, filters = {}, opts = {}) {
  const runDir = requireRunDir(nodeId, opts)
  const busPath = path.join(runDir, 'feedback-bus.jsonl')
  const { packets } = replayFeedback(busPath)
  const layer = filters.layer || null
  const unresolvedOnly = Boolean(filters.unresolvedOnly)
  const category = filters.category || null
  const severity = filters.severity || null
  const targetTaskId = filters.targetTaskId || null
  const filePaths = Array.isArray(filters.files) ? filters.files.map(normPosix).filter(Boolean) : []

  const filtered = packets.filter((p) => {
    if (unresolvedOnly && p.resolved) return false
    if (layer && !p.targetLayers.includes(layer)) return false
    if (category && p.category !== category) return false
    if (severity && p.severity !== severity) return false
    if (targetTaskId && p.targetTaskId && p.targetTaskId !== targetTaskId) return false
    if (filePaths.length > 0 && p.files.length > 0) {
      const layerMatch = layer && p.targetLayers.includes(layer)
      const taskMatch = targetTaskId && p.targetTaskId === targetTaskId
      const pathMatch = p.files.some((pf) => filePaths.some((fp) => pathsOverlap(pf, fp)))
      if (!layerMatch && !taskMatch && !pathMatch) return false
    }
    return true
  })
  return filtered
}

export function checkDisjointOwnership(subtasks = []) {
  const conflicts = []
  const entries = (Array.isArray(subtasks) ? subtasks : []).map((s, idx) => ({
    taskId: String(s?.taskId || `task-${idx}`),
    ownedPaths: Array.isArray(s?.ownedPaths) ? s.ownedPaths.map(normPosix).filter(Boolean) : [],
  }))
  for (const e of entries) {
    for (const p of e.ownedPaths) {
      for (const root of LOCKED_ROOTS) {
        if (pathsOverlap(p, root)) {
          conflicts.push({ kind: 'locked-root', taskId: e.taskId, path: p, lockedRoot: root })
        }
      }
    }
  }
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i]
      const b = entries[j]
      for (const pa of a.ownedPaths) {
        for (const pb of b.ownedPaths) {
          if (pathsOverlap(pa, pb)) {
            conflicts.push({ kind: 'path-overlap', taskA: a.taskId, pathA: pa, taskB: b.taskId, pathB: pb })
          }
        }
      }
    }
  }
  return { disjoint: conflicts.length === 0, conflicts }
}

export function recordHandoff(nodeId, handoff, opts = {}) {
  const runDir = requireRunDir(nodeId, opts)
  const taskId = sanitizeId(handoff?.taskId, 'taskId')
  const depth = Number(handoff?.depth ?? 0)
  if (!Number.isInteger(depth) || depth < 0 || depth > MAX_RECURSION_DEPTH) {
    throw new Error(`Invalid depth '${handoff?.depth}'. Must be integer 0..${MAX_RECURSION_DEPTH}`)
  }
  const layer = String(handoff?.layer || '')
  if (!LAYER_SET.has(layer)) {
    throw new Error(`Invalid layer '${layer}'. Expected one of: ${VALID_LAYERS.join(', ')}`)
  }
  const status = String(handoff?.status || '')
  if (!HANDOFF_STATUS_SET.has(status)) {
    throw new Error(`Invalid handoff status '${status}'. Expected one of: ${VALID_HANDOFF_STATUSES.join(', ')}`)
  }

  const record = {
    taskId,
    parentTaskId: handoff.parentTaskId ? sanitizeId(handoff.parentTaskId, 'parentTaskId') : null,
    depth,
    layer,
    role: String(handoff.role || taskId),
    status,
    summary: String(handoff.summary || ''),
    ownedPaths: Array.isArray(handoff.ownedPaths) ? handoff.ownedPaths.map(normPosix) : [],
    filesTouched: Array.isArray(handoff.filesTouched) ? handoff.filesTouched.map(normPosix) : [],
    metrics: handoff.metrics && typeof handoff.metrics === 'object' ? handoff.metrics : {},
    decisions: Array.isArray(handoff.decisions) ? handoff.decisions.map(String) : [],
    wiringRequests: Array.isArray(handoff.wiringRequests) ? handoff.wiringRequests.map(String) : [],
    spawnRequests: Array.isArray(handoff.spawnRequests) ? handoff.spawnRequests : [],
    feedback: Array.isArray(handoff.feedback) ? handoff.feedback : [],
    resolvedFeedbackIds: Array.isArray(handoff.resolvedFeedbackIds) ? handoff.resolvedFeedbackIds : [],
    subtasks: Array.isArray(handoff.subtasks) ? handoff.subtasks : [],
    tokensUsed: {
      input_tokens: Number(handoff.tokensUsed?.input_tokens || 0),
      output_tokens: Number(handoff.tokensUsed?.output_tokens || 0),
      cache_read_tokens: Number(handoff.tokensUsed?.cache_read_tokens || 0),
      total_tokens: Number(handoff.tokensUsed?.total_tokens || 0),
    },
    recordedAt: nowIso(),
  }

  const handoffPath = path.join(runDir, 'handoffs', `${taskId}.json`)
  writeJson(handoffPath, record)

  const emittedFeedbackIds = []
  for (const fb of record.feedback) {
    const res = emitFeedback(nodeId, {
      ...fb,
      fromTaskId: fb.fromTaskId || taskId,
      fromLayer: fb.fromLayer || layer,
    }, opts)
    emittedFeedbackIds.push(res.packet.fbId)
  }

  const resolvedIds = []
  for (const fbId of record.resolvedFeedbackIds) {
    resolveFeedback(nodeId, { fbId, resolvedByTaskId: taskId, note: `Resolved in handoff ${taskId}` }, opts)
    resolvedIds.push(fbId)
  }

  const statePath = path.join(runDir, 'state.json')
  const state = readJson(statePath)
  state.completedTasks = state.completedTasks.filter((t) => t.taskId !== taskId)
  state.completedTasks.push({
    taskId,
    parentTaskId: record.parentTaskId,
    depth,
    layer,
    role: record.role,
    status,
    summary: record.summary.slice(0, 220),
    recordedAt: record.recordedAt,
  })
  state.activeTasks = state.activeTasks.filter((id) => id !== taskId)
  for (const wr of record.wiringRequests) {
    if (!state.wiringQueue.some((e) => e.taskId === taskId && e.request === wr)) {
      state.wiringQueue.push({ taskId, request: wr, ts: record.recordedAt })
    }
  }
  for (const sr of record.spawnRequests) {
    state.spawnQueue.push({ taskId, spawn: sr, ts: record.recordedAt })
  }
  for (const k of ['input_tokens', 'output_tokens', 'cache_read_tokens', 'total_tokens']) {
    state.tokenTotals[k] = Number(state.tokenTotals[k] || 0) + Number(record.tokensUsed[k] || 0)
  }
  state.updatedAt = record.recordedAt
  writeJson(statePath, state)

  return { ok: true, handoffPath, emittedFeedbackIds, resolvedIds, state }
}

function matchesOwnedOrShared(entryPath, ownedPaths) {
  const norm = normPosix(entryPath)
  if (!norm) return false
  if (ownedPaths.some((op) => pathsOverlap(norm, op))) return true
  if (SHARED_HELPER_PREFIXES.some((prefix) => norm === prefix || norm.startsWith(prefix))) return true
  return false
}

function sliceCodebaseMap(mapData, ownedPaths) {
  if (!mapData || typeof mapData !== 'object') return { abi: {}, files: [], helpers: [] }
  const files = new Set()
  const helpers = new Set()
  const pushItem = (raw) => {
    const rawPath = typeof raw === 'string' ? raw : raw?.file || raw?.path || ''
    const norm = normPosix(rawPath)
    if (!norm) return
    if (ownedPaths.some((op) => pathsOverlap(norm, op))) files.add(norm)
    else if (SHARED_HELPER_PREFIXES.some((p) => norm === p || norm.startsWith(p))) helpers.add(norm)
  }

  for (const f of mapData.assets?.lib || []) pushItem(f)
  if (mapData.assets?.orchestrator) pushItem(mapData.assets.orchestrator)
  for (const list of Object.values(mapData.assets?.slices || {})) {
    for (const f of list || []) pushItem(f)
  }
  for (const f of mapData.web?.engine || []) pushItem(f)
  for (const f of mapData.web?.app || []) pushItem(f)
  for (const f of mapData.web?.entrypoints || []) pushItem(f)
  if (mapData.web?.sharedSliceAbi) pushItem(mapData.web.sharedSliceAbi)
  for (const list of Object.values(mapData.web?.slices || {})) {
    for (const f of list || []) pushItem(f)
  }
  for (const pkg of Object.values(mapData.blood?.packages || {})) {
    for (const mod of pkg?.modules || []) {
      if (typeof mod === 'string') pushItem(mod)
      else if (mod?.file) pushItem(mod.file)
    }
    for (const list of Object.values(pkg?.slices || {})) {
      for (const f of list || []) {
        if (typeof f === 'string') pushItem(f)
        else if (f?.file) pushItem(f.file)
      }
    }
  }

  const abi = {}
  if (ownedPaths.some((p) => p.includes('abi') || p.startsWith('sim/') || p.startsWith('web/src/slices/'))) {
    abi.protocolKeys = Object.keys(mapData.abi?.protocol || {})
    abi.worldKeys = Object.keys(mapData.abi?.world || {})
  }
  return {
    abi,
    files: [...files].sort().slice(0, 60),
    helpers: [...helpers].sort().slice(0, 40),
  }
}

function loadHandoffSummaries(runDir) {
  const dir = path.join(runDir, 'handoffs')
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => readJson(path.join(dir, f)))
    .filter(Boolean)
}

function compactHandoff(h) {
  return {
    taskId: h.taskId,
    layer: h.layer,
    role: h.role,
    status: h.status,
    summary: String(h.summary || '').slice(0, 260),
    decisions: (h.decisions || []).slice(0, 8),
    metrics: h.metrics || {},
  }
}

export function compileContextPack(nodeId, req, opts = {}) {
  const repoRoot = resolveBaseRoot(opts)
  const runDir = requireRunDir(nodeId, opts)
  const taskId = sanitizeId(req?.taskId, 'taskId')
  const layer = String(req?.layer || 'leaf')
  if (!LAYER_SET.has(layer)) {
    throw new Error(`Invalid layer '${layer}'. Expected one of: ${VALID_LAYERS.join(', ')}`)
  }
  const depth = Number(req?.depth ?? 0)
  if (!Number.isInteger(depth) || depth < 0 || depth > MAX_RECURSION_DEPTH) {
    throw new Error(`Invalid depth '${req?.depth}'. Must be integer 0..${MAX_RECURSION_DEPTH}`)
  }

  const ownedPaths = Array.isArray(req?.ownedPaths) ? req.ownedPaths.map(normPosix).filter(Boolean) : []
  const allowRootWiring = layer === 'stage' && Boolean(req?.allowRootWiring)
  const baseForbidden = allowRootWiring ? [] : LOCKED_ROOTS.filter((r) => !ownedPaths.includes(r))
  const forbiddenPaths = [...new Set([...(Array.isArray(req?.forbiddenPaths) ? req.forbiddenPaths.map(normPosix) : []), ...baseForbidden])]

  const state = readJson(path.join(runDir, 'state.json'))
  const contract = readJson(path.join(runDir, 'contract.json'), {})
  const allHandoffs = loadHandoffSummaries(runDir)
  const byId = new Map(allHandoffs.map((h) => [h.taskId, h]))

  const parentDecisions = []
  let cursor = req?.parentTaskId || null
  let hops = 0
  while (cursor && byId.has(cursor) && hops < 2) {
    const p = byId.get(cursor)
    parentDecisions.push(compactHandoff(p))
    cursor = p.parentTaskId || null
    hops++
  }

  const siblingDecisions = allHandoffs
    .filter((h) => h.taskId !== taskId && req?.parentTaskId && h.parentTaskId === req.parentTaskId)
    .slice(-8)
    .map(compactHandoff)

  const childDecisions = allHandoffs
    .filter((h) => h.parentTaskId === taskId || (Array.isArray(req?.childTaskIds) && req.childTaskIds.includes(h.taskId)))
    .slice(-12)
    .map(compactHandoff)

  const incomingFeedback = queryFeedback(nodeId, {
    layer,
    unresolvedOnly: true,
    targetTaskId: taskId,
  }, opts).concat(
    ownedPaths.length > 0
      ? queryFeedback(nodeId, { unresolvedOnly: true, files: ownedPaths }, opts).filter(
          (p) => !p.targetLayers.includes(layer)
        )
      : []
  )
  const seenFb = new Set()
  const dedupedFeedback = incomingFeedback.filter((p) => {
    if (seenFb.has(p.fbId)) return false
    seenFb.add(p.fbId)
    return true
  })

  const mapData = readJson(path.join(repoRoot, 'docs', 'CODEBASE_MAP.json'), null)
  const codebaseSlice = sliceCodebaseMap(mapData, ownedPaths)

  const pack = {
    schema: '6.1',
    run: {
      nodeId,
      stage: req?.stage ?? state.stage,
      polishRound: state.polishRound || 0,
    },
    task: {
      taskId,
      parentTaskId: req?.parentTaskId || null,
      depth,
      layer,
      role: String(req?.role || taskId),
      objective: String(req?.objective || ''),
      ownedPaths,
      forbiddenPaths,
    },
    contract,
    parentDecisions,
    recentSiblingDecisions: siblingDecisions,
    childDecisions,
    incomingFeedback: dedupedFeedback,
    codebaseSlice,
    codebaseSliceTruncated: false,
  }

  const byteSize = () => Buffer.byteLength(JSON.stringify(pack, null, 2) + '\n', 'utf8')
  if (byteSize() > MAX_PACK_BYTES) {
    pack.codebaseSliceTruncated = true
    while (byteSize() > MAX_PACK_BYTES && pack.codebaseSlice.helpers.length > 0) {
      pack.codebaseSlice.helpers.pop()
    }
    while (byteSize() > MAX_PACK_BYTES && pack.codebaseSlice.files.length > 0) {
      pack.codebaseSlice.files.pop()
    }
    if (byteSize() > MAX_PACK_BYTES) {
      pack.codebaseSlice.abi = {}
    }
    while (byteSize() > MAX_PACK_BYTES && pack.recentSiblingDecisions.length > 0) {
      pack.recentSiblingDecisions.shift()
    }
    while (byteSize() > MAX_PACK_BYTES && pack.childDecisions.length > 0) {
      pack.childDecisions.shift()
    }
    while (byteSize() > MAX_PACK_BYTES && pack.parentDecisions.length > 0) {
      pack.parentDecisions.pop()
    }
  }

  const packPath = path.join(runDir, 'packs', `${taskId}.json`)
  writeJson(packPath, pack)
  return { ok: true, packPath, bytes: byteSize(), maxBytes: MAX_PACK_BYTES, pack }
}

export function getRunStatus(nodeId, opts = {}) {
  const runDir = requireRunDir(nodeId, opts)
  const state = readJson(path.join(runDir, 'state.json'))
  const { packets } = replayFeedback(path.join(runDir, 'feedback-bus.jsonl'))
  const unresolvedByLayer = {}
  for (const l of VALID_LAYERS) unresolvedByLayer[l] = 0
  let blockerCount = 0
  let unresolvedTotal = 0
  for (const p of packets) {
    if (p.resolved) continue
    unresolvedTotal++
    if (p.severity === 'blocker') blockerCount++
    for (const l of p.targetLayers) {
      if (unresolvedByLayer[l] !== undefined) unresolvedByLayer[l]++
    }
  }
  return {
    nodeId: state.nodeId,
    stage: state.stage,
    status: state.status,
    polishRound: state.polishRound,
    completedTasksCount: state.completedTasks.length,
    totalFeedbackCount: packets.length,
    unresolvedFeedbackCount: unresolvedTotal,
    unresolvedByLayer,
    blockerCount,
    wiringQueueCount: state.wiringQueue.length,
    spawnQueueCount: state.spawnQueue.length,
    tokenTotals: state.tokenTotals,
    updatedAt: state.updatedAt,
  }
}

export function validateRun(nodeId, opts = {}) {
  const runDir = requireRunDir(nodeId, opts)
  const errors = []
  const state = readJson(path.join(runDir, 'state.json'), null)
  const contract = readJson(path.join(runDir, 'contract.json'), null)
  if (!state || typeof state !== 'object') errors.push({ kind: 'invalid-state', message: 'Missing or invalid state.json' })
  if (!contract || typeof contract !== 'object') errors.push({ kind: 'invalid-contract', message: 'Missing or invalid contract.json' })

  const handoffs = loadHandoffSummaries(runDir)
  const handoffIds = new Set(handoffs.map((h) => h.taskId))
  for (const h of handoffs) {
    if (!Number.isInteger(h.depth) || h.depth < 0 || h.depth > MAX_RECURSION_DEPTH) {
      errors.push({ kind: 'invalid-depth', taskId: h.taskId, message: `${h.taskId}: depth ${h.depth} outside 0..${MAX_RECURSION_DEPTH}` })
    }
    if (!LAYER_SET.has(h.layer)) {
      errors.push({ kind: 'invalid-layer', taskId: h.taskId, message: `${h.taskId}: invalid layer '${h.layer}'` })
    }
    if (!HANDOFF_STATUS_SET.has(h.status)) {
      errors.push({ kind: 'invalid-status', taskId: h.taskId, message: `${h.taskId}: invalid status '${h.status}'` })
    }
    if (h.parentTaskId && !handoffIds.has(h.parentTaskId)) {
      // Parent may be an orchestrator task that hasn't finalized its own handoff yet during live execution
      if (opts.strictParents) {
        errors.push({ kind: 'missing-parent', taskId: h.taskId, parentTaskId: h.parentTaskId, message: `${h.taskId}: parent '${h.parentTaskId}' missing` })
      }
    }
  }

  let packets = []
  try {
    packets = replayFeedback(path.join(runDir, 'feedback-bus.jsonl')).packets
  } catch (err) {
    errors.push({ kind: 'invalid-feedback-bus', message: err.message })
  }
  const unresolvedBlockers = packets.filter((p) => !p.resolved && p.severity === 'blocker')
  if (opts.requireNoBlockers && unresolvedBlockers.length > 0) {
    errors.push({
      kind: 'unresolved-blockers',
      count: unresolvedBlockers.length,
      fbIds: unresolvedBlockers.map((p) => p.fbId),
      message: `${unresolvedBlockers.length} unresolved blocker feedback packet(s): ${unresolvedBlockers.map((p) => p.fbId).join(', ')}`,
    })
  }

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      nodeId,
      handoffsCount: handoffs.length,
      feedbackCount: packets.length,
      unresolvedCount: packets.filter((p) => !p.resolved).length,
      unresolvedBlockersCount: unresolvedBlockers.length,
    },
  }
}

function parseFlags(args) {
  const positional = []
  const flags = {}
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (a.startsWith('--')) {
      const key = a.slice(2)
      const next = args[i + 1]
      if (next === undefined || next.startsWith('--')) {
        flags[key] = true
      } else {
        flags[key] = next
        i++
      }
    } else {
      positional.push(a)
    }
  }
  return { positional, flags }
}

function splitCsv(val) {
  if (!val || val === true) return []
  return String(val).split(',').map((s) => s.trim()).filter(Boolean)
}

function readJsonFlag(flags) {
  if (flags.file) return JSON.parse(fs.readFileSync(path.resolve(String(flags.file)), 'utf8'))
  if (flags.json) return JSON.parse(String(flags.json))
  throw new Error('Provide either --file <path> or --json <str>')
}

function main() {
  const { positional, flags } = parseFlags(process.argv.slice(2))
  const cmd = positional[0]
  const nodeId = positional[1]
  const opts = {
    repoRoot: flags.root ? path.resolve(String(flags.root)) : DEFAULT_REPO_ROOT,
    reset: Boolean(flags.reset),
    requireNoBlockers: Boolean(flags['require-no-blockers']),
    strictParents: Boolean(flags['strict-parents']),
    stage: flags.stage !== undefined && flags.stage !== true ? Number(flags.stage) : undefined,
  }

  if (!cmd) {
    console.error('Usage: context-bus.mjs <init|contract-set|emit-feedback|resolve-feedback|query-feedback|handoff|pack|status|validate-run> <nodeId> [flags]')
    process.exit(1)
  }

  let out
  if (cmd === 'init') {
    out = initRun(nodeId, opts)
  } else if (cmd === 'contract-set') {
    out = mergeContract(nodeId, readJsonFlag(flags), opts)
  } else if (cmd === 'emit-feedback') {
    out = emitFeedback(nodeId, {
      fromTaskId: flags['from-task'] || null,
      fromLayer: flags.from,
      targetLayers: splitCsv(flags.targets),
      targetTaskId: flags['target-task'] || null,
      severity: flags.severity || 'info',
      category: flags.category,
      summary: flags.summary,
      files: splitCsv(flags.files),
      actionRequired: flags.action || '',
    }, opts)
  } else if (cmd === 'resolve-feedback') {
    out = resolveFeedback(nodeId, {
      fbId: flags.id,
      resolvedByTaskId: flags.by || null,
      note: flags.note || '',
    }, opts)
  } else if (cmd === 'query-feedback') {
    out = queryFeedback(nodeId, {
      layer: flags.layer || null,
      unresolvedOnly: Boolean(flags.unresolved),
      category: flags.category || null,
      severity: flags.severity || null,
      targetTaskId: flags['target-task'] || null,
      files: splitCsv(flags.files),
    }, opts)
  } else if (cmd === 'handoff') {
    out = recordHandoff(nodeId, readJsonFlag(flags), opts)
  } else if (cmd === 'pack') {
    out = compileContextPack(nodeId, {
      taskId: flags.task,
      parentTaskId: flags.parent || null,
      depth: flags.depth !== undefined ? Number(flags.depth) : 0,
      layer: flags.layer || 'leaf',
      role: flags.role || flags.task,
      stage: opts.stage,
      objective: flags.objective || '',
      ownedPaths: splitCsv(flags.owned),
      forbiddenPaths: splitCsv(flags.forbidden),
      childTaskIds: splitCsv(flags.children),
      allowRootWiring: Boolean(flags['allow-root-wiring']),
    }, opts)
  } else if (cmd === 'status') {
    out = getRunStatus(nodeId, opts)
  } else if (cmd === 'validate-run') {
    out = validateRun(nodeId, opts)
    console.log(JSON.stringify(out, null, 2))
    process.exit(out.ok ? 0 : 1)
  } else {
    console.error(`Unknown command '${cmd}'`)
    process.exit(1)
  }

  console.log(JSON.stringify(out, null, 2))
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main()
}
