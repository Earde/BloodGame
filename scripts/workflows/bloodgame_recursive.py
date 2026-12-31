"""Loop v6.1 — Context-Isolated Recursive Multi-Layer Workflow Orchestrator.

Runs inside Antigravity's `run_workflow` tool (Python 3.8+, top-level await,
zero local imports). Keeps every agent's context sharp and small by storing
state, contracts, handoffs, and multi-layer feedback on disk via
`scripts/context-bus.mjs`, and running deterministic CLI gates outside LLM context.

Supported modes via `args`:
  - mode="smoke" (default): fast read-only 3-layer proof (D1 split -> 2 parallel
    D2 research leaves -> fresh D1 synthesizer consuming multi-layer feedback).
  - mode="stage": execute one Loop v6.1 stage (0..7) for `nodeId` (or auto-next).
  - mode="recursive_task": execute `args["task"]` recursively with NEEDS_SPLIT.
"""

import json
import os
import subprocess
import tempfile

REPO_ROOT = WORKSPACES[0] if WORKSPACES else os.getcwd()
CONTEXT_BUS_JS = os.path.join(REPO_ROOT, "scripts", "context-bus.mjs")
FEATURE_GRAPH_JS = os.path.join(REPO_ROOT, "scripts", "feature-graph.mjs")

MAX_DEPTH = 3
LOCKED_ROOTS = [
    "sim/game/world/world.blood",
    "web/src/app/bootstrap.ts",
    "assets/scripts/build_all_assets.py",
    "docs/CODEBASE_MAP.json",
]

FEEDBACK_ITEM_SCHEMA = {
    "type": "object",
    "properties": {
        "targetLayers": {
            "type": "array",
            "items": {"type": "string", "enum": ["leaf", "domain", "stage", "critic", "meta"]},
        },
        "targetTaskId": {"type": ["string", "null"]},
        "severity": {"type": "string", "enum": ["info", "warn", "blocker"]},
        "category": {"type": "string"},
        "summary": {"type": "string"},
        "files": {"type": "array", "items": {"type": "string"}},
        "actionRequired": {"type": "string"},
    },
    "required": ["targetLayers", "severity", "category", "summary", "actionRequired"],
}

SUBTASK_SCHEMA = {
    "type": "object",
    "properties": {
        "taskId": {"type": "string"},
        "role": {"type": "string"},
        "layer": {"type": "string", "enum": ["leaf", "domain", "stage"]},
        "objective": {"type": "string"},
        "ownedPaths": {"type": "array", "items": {"type": "string"}},
        "dependsOn": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["taskId", "role", "layer", "objective", "ownedPaths"],
}

TASK_RESULT_SCHEMA = {
    "type": "object",
    "properties": {
        "status": {"type": "string", "enum": ["PASS", "NEEDS_SPLIT", "BLOCKED"]},
        "summary": {"type": "string"},
        "filesTouched": {"type": "array", "items": {"type": "string"}},
        "decisions": {"type": "array", "items": {"type": "string"}},
        "metrics": {"type": "object"},
        "wiringRequests": {"type": "array", "items": {"type": "string"}},
        "spawnRequests": {"type": "array", "items": {"type": "object"}},
        "resolvedFeedbackIds": {"type": "array", "items": {"type": "string"}},
        "feedback": {"type": "array", "items": FEEDBACK_ITEM_SCHEMA},
        "subtasks": {"type": "array", "items": SUBTASK_SCHEMA},
    },
    "required": ["status", "summary", "decisions", "feedback"],
}

VERIFIER_SCHEMA = {
    "type": "object",
    "properties": {
        "verdict": {"type": "string", "enum": ["PASS", "RETRY", "ESCALATE"]},
        "score": {"type": "number"},
        "summary": {"type": "string"},
        "resolvedFeedbackIds": {"type": "array", "items": {"type": "string"}},
        "feedback": {"type": "array", "items": FEEDBACK_ITEM_SCHEMA},
    },
    "required": ["verdict", "score", "summary", "resolvedFeedbackIds", "feedback"],
}

CRITIC_SCHEMA = {
    "type": "object",
    "properties": {
        "critic": {"type": "string"},
        "verdict": {"type": "string", "enum": ["PASS", "FAIL"]},
        "averageScore": {"type": "number"},
        "minDimension": {"type": "number"},
        "criticalDefects": {"type": "array", "items": {"type": "string"}},
        "requiredFixes": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "layer": {"type": "string", "enum": ["L0", "L1", "L2", "L3"]},
                    "file": {"type": "string"},
                    "issue": {"type": "string"},
                    "fix": {"type": "string"},
                },
                "required": ["layer", "file", "issue", "fix"],
            },
        },
        "metaFeedback": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["critic", "verdict", "averageScore", "minDimension", "criticalDefects", "requiredFixes", "metaFeedback"],
}


def norm_posix(p):
    out = str(p or "").replace("\\", "/").strip()
    while out.startswith("./"):
        out = out[2:]
    while out.endswith("/") and len(out) > 1:
        out = out[:-1]
    return out


def paths_overlap(a_raw, b_raw):
    a = norm_posix(a_raw)
    b = norm_posix(b_raw)
    if not a or not b:
        return False
    return a == b or a.startswith(b + "/") or b.startswith(a + "/")


def check_disjoint_ownership(subtasks):
    conflicts = []
    entries = [
        {"taskId": s.get("taskId", f"task-{i}"), "ownedPaths": [norm_posix(p) for p in s.get("ownedPaths", []) if p]}
        for i, s in enumerate(subtasks or [])
    ]
    for e in entries:
        for p in e["ownedPaths"]:
            for root in LOCKED_ROOTS:
                if paths_overlap(p, root):
                    conflicts.append({"kind": "locked-root", "taskId": e["taskId"], "path": p, "lockedRoot": root})
    for i in range(len(entries)):
        for j in range(i + 1, len(entries)):
            a, b = entries[i], entries[j]
            for pa in a["ownedPaths"]:
                for pb in b["ownedPaths"]:
                    if paths_overlap(pa, pb):
                        conflicts.append({"kind": "path-overlap", "taskA": a["taskId"], "pathA": pa, "taskB": b["taskId"], "pathB": pb})
    return len(conflicts) == 0, conflicts


def run_cmd(cmd, cwd=REPO_ROOT, timeout=900, tail_chars=4000):
    proc = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=timeout, shell=False)
    out = proc.stdout or ""
    err = proc.stderr or ""
    if tail_chars is not None:
        out = out[-tail_chars:]
        err = err[-2000:]
    return proc.returncode, out, err


def bus(subcmd, *cli_args, payload=None):
    tmp_path = None
    try:
        cmd = ["node", CONTEXT_BUS_JS, subcmd, *[str(a) for a in cli_args]]
        if payload is not None:
            fd, tmp_path = tempfile.mkstemp(prefix="bg_bus_", suffix=".json")
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                json.dump(payload, fh, ensure_ascii=False)
            cmd.extend(["--file", tmp_path])
        rc, out, err = run_cmd(cmd, timeout=60, tail_chars=None)
        if rc != 0:
            raise RuntimeError(f"context-bus {subcmd} failed (rc={rc}): {err or out}")
        return json.loads(out) if out.strip() else {}
    finally:
        if tmp_path and os.path.exists(tmp_path):
            os.remove(tmp_path)


def graph_next():
    rc, out, err = run_cmd(["node", FEATURE_GRAPH_JS, "next"], timeout=30, tail_chars=None)
    if rc != 0:
        raise RuntimeError(f"feature-graph next failed: {err or out}")
    return json.loads(out)


def layer_budget(layer, smoke=False):
    if smoke:
        return {"max_tokens": 750_000, "max_agents": 2, "max_seconds": 180}
    if layer == "leaf":
        return {"max_tokens": 1_200_000, "max_agents": 2, "max_seconds": 300}
    if layer == "domain":
        return {"max_tokens": 3_000_000, "max_agents": 8, "max_seconds": 600}
    return {"max_tokens": 6_000_000, "max_agents": 16, "max_seconds": 900}


def build_agent_prompt(pack_path, pack_obj, readonly=False, allow_split=True):
    mode_rule = (
        "READ-ONLY MODE: Do NOT create, edit, or delete any files."
        if readonly
        else "EDIT MODE: Only touch files inside task.ownedPaths. NEVER touch task.forbiddenPaths."
    )
    split_rule = (
        "SPLIT RULE: If this task spans > 1 asset, > 2 files, > 180 SLOC, or > 1 distinct concern, "
        "return status='NEEDS_SPLIT' with 2-4 disjoint subtasks[] (non-overlapping ownedPaths, zero locked roots) "
        "instead of bloating your context."
        if allow_split
        else "LEAF RULE: Execute this scoped task directly in place; do NOT return NEEDS_SPLIT."
    )
    return (
        f"You are an isolated Loop v6.1 agent.\n"
        f"LAYER: {pack_obj['task']['layer']} | DEPTH: {pack_obj['task']['depth']} | ROLE: {pack_obj['task']['role']}\n"
        f"CONTEXT_PACK_PATH: {pack_path}\n"
        f"{mode_rule}\n"
        f"{split_rule}\n"
        f"FEEDBACK RULE: Emit concise, concrete feedback[] packets routed to the exact targetLayers "
        f"('leaf', 'domain', 'stage', 'critic', 'meta') whenever you discover risks, reuse opportunities, "
        f"missing prerequisites, or process gaps. Keep decisions[] <= 6 short bullets.\n\n"
        f"INLINE_CONTEXT_PACK:\n{json.dumps(pack_obj, ensure_ascii=False, indent=2)}\n"
    )


def group_subtask_waves(subtasks):
    """Partition subtasks into dependency-ordered waves; overlapping paths serialize."""
    remaining = list(subtasks or [])
    done_ids = set()
    waves = []
    guard = 0
    while remaining and guard < 20:
        guard += 1
        ready = [s for s in remaining if all(d in done_ids for d in s.get("dependsOn", []))]
        if not ready:
            ready = [remaining[0]]
        wave = []
        for cand in ready:
            cand_paths = [norm_posix(p) for p in cand.get("ownedPaths", []) if p]
            overlaps = False
            for chosen in wave:
                for cp in cand_paths:
                    for ep in [norm_posix(p) for p in chosen.get("ownedPaths", []) if p]:
                        if paths_overlap(cp, ep):
                            overlaps = True
                            break
            if not overlaps or not wave:
                wave.append(cand)
        if not wave:
            wave.append(ready[0])
        wave_ids = {w["taskId"] for w in wave}
        waves.append(wave)
        done_ids.update(wave_ids)
        remaining = [s for s in remaining if s["taskId"] not in wave_ids]
    return waves


async def execute_recursive_node(
    run_id,
    task_spec,
    depth=0,
    max_depth=MAX_DEPTH,
    readonly=False,
    model_override=None,
    smoke=False,
    attempt=1,
):
    task_id = task_spec["taskId"]
    layer = task_spec.get("layer", "leaf" if depth >= 2 else "domain")
    role = task_spec.get("role", task_id)
    owned = task_spec.get("ownedPaths", [])
    parent_id = task_spec.get("parentTaskId")
    objective = task_spec.get("objective", "")
    stage = task_spec.get("stage", 0)

    pack_args = [
        run_id,
        "--task", task_id,
        "--layer", layer,
        "--role", role,
        "--depth", str(depth),
        "--stage", str(stage),
        "--objective", objective,
    ]
    if owned:
        pack_args.extend(["--owned", ",".join(owned)])
    if parent_id:
        pack_args.extend(["--parent", parent_id])

    pack_res = bus("pack", *pack_args)
    pack_obj = pack_res["pack"]
    pack_path = pack_res["packPath"]
    allow_split = depth < max_depth and not task_spec.get("forceLeaf", False)
    prompt = build_agent_prompt(pack_path, pack_obj, readonly=readonly, allow_split=allow_split)
    type_name = "research" if readonly else "self"
    model = model_override or ("flash" if smoke else "inherit")

    async def run_one(scope):
        a = agent(role=f"[D{depth}:{layer}] {role}", type_name=type_name, workspace="inherit", model=model)
        res = await a(prompt, schema=TASK_RESULT_SCHEMA)
        tok = tokens_used(scope)
        return res, tok

    budget = layer_budget(layer, smoke=smoke)
    try:
        res, tok = await with_budget(
            run_one,
            max_tokens=budget["max_tokens"],
            max_agents=1,
            max_seconds=budget["max_seconds"],
        )
    except BudgetExceeded:
        raise

    handoff_payload = {
        "taskId": task_id,
        "parentTaskId": parent_id,
        "depth": depth,
        "layer": layer,
        "role": role,
        "status": res["status"],
        "summary": res["summary"],
        "ownedPaths": owned,
        "filesTouched": res.get("filesTouched", []),
        "metrics": {**res.get("metrics", {}), "packBytes": pack_res["bytes"], "attempt": attempt},
        "decisions": res.get("decisions", []),
        "wiringRequests": res.get("wiringRequests", []),
        "spawnRequests": res.get("spawnRequests", []),
        "resolvedFeedbackIds": res.get("resolvedFeedbackIds", []),
        "feedback": res.get("feedback", []),
        "subtasks": res.get("subtasks", []),
        "tokensUsed": tok,
    }
    bus("handoff", run_id, payload=handoff_payload)
    log(f"Recorded handoff {task_id} (D{depth}/{layer}) status={res['status']} pack={pack_res['bytes']}B tokens={tok['total_tokens']}")

    if res["status"] == "NEEDS_SPLIT" and allow_split and res.get("subtasks"):
        subtasks = res["subtasks"][:4]
        disjoint, conflicts = check_disjoint_ownership(subtasks)
        if not disjoint:
            bus(
                "emit-feedback",
                run_id,
                "--from", "stage",
                "--from-task", task_id,
                "--targets", "domain,meta",
                "--severity", "warn",
                "--category", "ownership-overlap",
                "--summary", f"Subtask split from {task_id} had {len(conflicts)} path/root conflicts; serializing safely.",
                "--action", "Ensure disjoint ownedPaths and zero locked roots in splits.",
            )
            waves = [[s] for s in subtasks]
        else:
            waves = group_subtask_waves(subtasks)

        child_ids = []
        child_results = []
        for w_idx, wave in enumerate(waves):
            log(f"Executing wave {w_idx + 1}/{len(waves)} under {task_id}: {[s['taskId'] for s in wave]}")
            child_specs = [
                {
                    "taskId": s["taskId"],
                    "parentTaskId": task_id,
                    "layer": s.get("layer", "leaf"),
                    "role": s["role"],
                    "objective": s["objective"],
                    "ownedPaths": s.get("ownedPaths", []),
                    "stage": stage,
                    "forceLeaf": depth + 1 >= max_depth,
                }
                for s in wave
            ]
            if len(child_specs) > 1:
                wave_out = await parallel(
                    child_specs,
                    lambda cs: execute_recursive_node(
                        run_id, cs, depth=depth + 1, max_depth=max_depth,
                        readonly=readonly, model_override=model_override, smoke=smoke,
                    ),
                )
            else:
                wave_out = [
                    await execute_recursive_node(
                        run_id, child_specs[0], depth=depth + 1, max_depth=max_depth,
                        readonly=readonly, model_override=model_override, smoke=smoke,
                    )
                ]
            child_results.extend(wave_out)
            child_ids.extend([cs["taskId"] for cs in child_specs])

        synth_id = f"{task_id}-synth"
        synth_pack_res = bus(
            "pack", run_id,
            "--task", synth_id,
            "--parent", task_id,
            "--layer", "domain",
            "--role", f"Synthesizer for {role}",
            "--depth", str(depth),
            "--stage", str(stage),
            "--children", ",".join(child_ids),
            "--objective", f"Synthesize {len(child_ids)} completed child leaves, resolve satisfied domain feedback packets, and emit upward stage/meta feedback.",
        )
        synth_prompt = (
            f"You are a fresh Domain Synthesizer (Loop v6.1). Do NOT re-read large source files.\n"
            f"Consume childDecisions and incomingFeedback from the Context Pack below.\n"
            f"1. Verify coherence across children.\n"
            f"2. Put fbIds you have satisfied in resolvedFeedbackIds[].\n"
            f"3. Emit concise feedback[] packets targeting 'stage' or 'meta' for any systemic findings.\n"
            f"4. Return verdict='PASS' if coherent, 'RETRY' if concrete leaf fixes needed, or 'ESCALATE' if blocked.\n\n"
            f"INLINE_CONTEXT_PACK:\n{json.dumps(synth_pack_res['pack'], ensure_ascii=False, indent=2)}\n"
        )

        async def run_synth(scope):
            s_agent = agent(role=f"[D{depth}:domain] Synthesize {role}", type_name="research", workspace="inherit", model=model)
            out_s = await s_agent(synth_prompt, schema=VERIFIER_SCHEMA)
            return out_s, tokens_used(scope)

        synth_res, synth_tok = await with_budget(
            run_synth,
            max_tokens=budget["max_tokens"],
            max_agents=1,
            max_seconds=budget["max_seconds"],
        )
        bus("handoff", run_id, payload={
            "taskId": synth_id,
            "parentTaskId": task_id,
            "depth": depth,
            "layer": "domain",
            "role": f"Synthesizer for {role}",
            "status": "PASS" if synth_res["verdict"] == "PASS" else "BLOCKED",
            "summary": synth_res["summary"],
            "ownedPaths": owned,
            "filesTouched": [],
            "metrics": {"score": synth_res["score"], "packBytes": synth_pack_res["bytes"], "children": len(child_ids)},
            "decisions": [f"verdict={synth_res['verdict']}", f"score={synth_res['score']}"],
            "resolvedFeedbackIds": synth_res.get("resolvedFeedbackIds", []),
            "feedback": synth_res.get("feedback", []),
            "tokensUsed": synth_tok,
        })
        return {"taskId": task_id, "status": synth_res["verdict"], "children": child_results, "synthesis": synth_res}

    return {"taskId": task_id, "status": res["status"], "summary": res["summary"]}


async def run_smoke_mode(node_id):
    run_id = f"{node_id}-smoke"
    phase("Init Context Bus (Smoke)")
    bus("init", run_id, "--reset", "--stage", "1")
    bus("contract-set", run_id, payload={
        "specSummary": "Read-only 3-layer recursive smoke test verifying Context Pack isolation and multi-layer feedback routing.",
        "custom": {"smokeMode": True, "maxPackBytes": 12288},
    })

    phase("Layer 1 -> Layer 2 -> Layer 3 Recursive Execution")
    root_task = {
        "taskId": "f07-audit-root",
        "layer": "domain",
        "role": "F07 Foliage & Terrain Audit Architect",
        "stage": 1,
        "ownedPaths": ["web/src/slices/sandbox/backdrop.ts", "assets/scripts/lib"],
        "objective": (
            "Split this F07 pre-flight audit into EXACTLY 2 disjoint read-only subtasks and return status='NEEDS_SPLIT': "
            "(1) taskId='leaf-backdrop-audit', ownedPaths=['web/src/slices/sandbox/backdrop.ts'], "
            "inspect buildDuneShrubGeo / buildLimestoneOutcropGeo replacement points and emit feedback to ['domain','stage','meta']; "
            "(2) taskId='leaf-helper-audit', ownedPaths=['assets/scripts/lib'], "
            "list reusable Blender/ARM/texture helpers for sculpted shrubs & rocks and emit feedback to ['domain','meta']. "
            "Do NOT edit any files."
        ),
    }

    async def smoke_scope():
        return await execute_recursive_node(
            run_id, root_task, depth=1, max_depth=2,
            readonly=True, model_override="flash", smoke=True,
        )

    exec_out = await with_budget(smoke_scope, max_tokens=3_500_000, max_agents=5, max_seconds=300)

    phase("Validate Context Bus & Multi-Layer Feedback")
    validation = bus("validate-run", run_id)
    status = bus("status", run_id)
    meta_fb = bus("query-feedback", run_id, "--layer", "meta")
    domain_fb = bus("query-feedback", run_id, "--layer", "domain")

    result = {
        "mode": "smoke",
        "runId": run_id,
        "ok": bool(validation.get("ok")),
        "execution": exec_out,
        "status": status,
        "validation": validation,
        "metaFeedbackCount": len(meta_fb),
        "domainFeedbackCount": len(domain_fb),
        "workflowTokens": tokens_used(),
    }
    log(f"SMOKE DONE: ok={result['ok']} handoffs={status['completedTasksCount']} feedback={status['totalFeedbackCount']} meta={len(meta_fb)} tokens={result['workflowTokens']['total_tokens']}")
    return result


async def run_stage_mode(node_id, stage_str):
    bus("init", node_id, "--stage", str(stage_str))
    if str(stage_str) == "4":
        phase("Stage 4: Zero-Token Technical Gate (verify.ps1)")
        rc, out, err = run_cmd(["pwsh", "-File", "verify.ps1"], timeout=1200)
        bus("emit-feedback", node_id,
            "--from", "stage",
            "--targets", "domain,meta" if rc != 0 else "meta",
            "--severity", "blocker" if rc != 0 else "info",
            "--category", "verify-gate",
            "--summary", f"verify.ps1 exited {rc}",
            "--action", "Fix failing step before Stage 5." if rc != 0 else "Gate green.",
        )
        return {"stage": 4, "ok": rc == 0, "exitCode": rc, "tail": (out + "\n" + err)[-2000:]}

    if str(stage_str) == "5":
        phase("Stage 5: Flat Fresh-Context 5-Critic Panel")
        critics = [
            "1. Visual Realism, Silhouette & Architectural Variety",
            "2. Animation, VFX & Tactile Game Feel",
            "3. Gameplay, P2P (100-Player Ready) & 60 FPS Perf",
            "4. Living World & Sub-Feature Completeness",
            "5. Architecture & Reuse",
        ]
        pack_res = bus("pack", node_id, "--task", "stage5-critic-base", "--layer", "critic", "--role", "Critic Base", "--stage", "5", "--objective", "Grade strictly against docs/CRITIC_RUBRIC.md")

        async def run_panel():
            return await parallel(
                critics,
                lambda c: agent(
                    prompt=(
                        f"You are Critic '{c}' for BloodGame Loop v6.1 (read-only, flat, zero build history).\n"
                        f"Read docs/CRITIC_RUBRIC.md and grade node '{node_id}' strictly.\n"
                        f"Inline pack:\n{json.dumps(pack_res['pack'], ensure_ascii=False, indent=2)}\n"
                    ),
                    schema=CRITIC_SCHEMA,
                    role=f"Critic: {c[:28]}",
                    type_name="research",
                ),
            )

        panel = await with_budget(run_panel, max_tokens=4_000_000, max_agents=5, max_seconds=600)
        for c_res in panel:
            for fix in c_res.get("requiredFixes", []):
                bus("emit-feedback", node_id,
                    "--from", "critic",
                    "--targets", "leaf,domain",
                    "--severity", "blocker" if c_res["verdict"] == "FAIL" else "warn",
                    "--category", fix["layer"],
                    "--summary", f"[{c_res['critic']}] {fix['issue']}",
                    "--files", fix["file"],
                    "--action", fix["fix"],
                )
            for mf in c_res.get("metaFeedback", []):
                bus("emit-feedback", node_id,
                    "--from", "critic",
                    "--targets", "meta",
                    "--severity", "info",
                    "--category", "meta-rubric",
                    "--summary", mf,
                    "--action", "Address in Stage 7 FLOW_RETROSPECTIVE.md.",
                )
        return {"stage": 5, "allPass": all(r["verdict"] == "PASS" and r["averageScore"] >= 8.0 and r["minDimension"] >= 7 and not r["criticalDefects"] for r in panel), "panel": panel}

    if str(stage_str) == "7":
        phase("Stage 7: Meta-Retrospective Synthesis")
        meta_packets = bus("query-feedback", node_id, "--layer", "meta")
        prompt = (
            f"You are Stage 7 Meta-Loop Retrospective Lead for '{node_id}'.\n"
            f"Review accumulated meta feedback packets from Stages 0-6:\n"
            f"{json.dumps(meta_packets, ensure_ascii=False, indent=2)}\n"
            f"Produce concrete process/gate/skill improvements for docs/FLOW_RETROSPECTIVE.md."
        )
        res = await agent(prompt=prompt, schema=TASK_RESULT_SCHEMA, role="Stage 7 Meta-Retro", type_name="research")
        return {"stage": 7, "metaPacketsCount": len(meta_packets), "result": res}

    raise ValueError(f"Unsupported stage '{stage_str}'. Supported: 4, 5, 7 (use mode='recursive_task' for Stages 0-3/6).")


mode = str(args.get("mode", "smoke"))
node_id = str(args.get("nodeId") or graph_next().get("node", {}).get("id") or "F07-organic-foliage-and-terrain-props")

if mode == "smoke":
    output = await run_smoke_mode(node_id)
elif mode == "stage":
    output = await run_stage_mode(node_id, args.get("stage", 5))
elif mode == "recursive_task":
    bus("init", node_id, "--stage", str(args.get("stage", 3)))
    output = await execute_recursive_node(
        node_id,
        args["task"],
        depth=int(args.get("depth", 1)),
        max_depth=int(args.get("maxDepth", MAX_DEPTH)),
        readonly=bool(args.get("readonly", False)),
    )
else:
    raise ValueError(f"Unknown workflow mode '{mode}'")

print(json.dumps(output, ensure_ascii=False, indent=2))
