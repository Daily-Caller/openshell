/**
 * Shared agent blackboard: plan, tasks, facts, artifacts. Pure logic, no I/O.
 *
 * Copyright (c) Lee Holdings International
 * Improvements and modifications Copyright (c) The Daily Caller
 *
 * SPDX-License-Identifier: MIT
 */


export type TaskStatus = "pending" | "running" | "done" | "blocked" | "cancelled"
export type TaskAgent = "explore" | "code" | "plan" | "manager-shell" | "test"

export const TASK_STATUSES: readonly TaskStatus[] = [
  "pending",
  "running",
  "done",
  "blocked",
  "cancelled",
] as const

export const TASK_AGENTS: readonly TaskAgent[] = [
  "explore",
  "code",
  "plan",
  "manager-shell",
  "test",
] as const

export type Plan = {
  version: number
  goal: string
  done_criteria: string[]
  blocked_criteria: string[]
  supersede_reason?: string
  /** Board / project id this plan belongs to (opaque; defaults to "default"). */
  project?: string
  updated_at: number
  updated_by: string
}

export type Task = {
  id: string
  plan_version: number
  title: string
  agent: TaskAgent
  status: TaskStatus
  goal: string
  model?: string
  constraints?: string
  acceptance?: string
  inputs?: string
  result_summary?: string
  failure_signature?: string
  blocked_reason?: string
  updated_at: number
  updated_by?: string
  max_steps?: number
  steps_used?: number
}

export type Fact = {
  key: string
  value: string
  source_agent?: string
  task_id?: string
  scope?: string
  created_at: number
}

export type Artifact = {
  id: string
  path: string
  kind: string
  task_id?: string
  notes?: string
  created_at: number
}

export type BusEvent = {
  at: number
  agent?: string
  op: string
  detail: string
}

export type Board = {
  plan: Plan | null
  tasks: Task[]
  facts: Fact[]
  artifacts: Artifact[]
  events: BusEvent[]
  savings?: { totalSavedTokens: number; miningEvents: number }
}

/** Default board id for single-board / legacy storage. */
export const DEFAULT_BOARD_ID = "default"

/**
 * Multi-board registry: named boards plus which one is current.
 * All bus_* ops should resolve against getCurrentBoard(registry).
 * Board ids are opaque strings (e.g. "default", project path, session id).
 */
export type BoardRegistry = {
  /** Id of the active board. */
  current: string
  /** Named boards keyed by id. */
  boards: Record<string, Board>
}

export const EMPTY_BOARD: Board = {
  plan: null,
  tasks: [],
  facts: [],
  artifacts: [],
  events: [],
}

const MAX_EVENTS = 80
export const MAX_EVENT_DETAIL_SIZE = 4096 // 4KB per event detail
/** Security limits to prevent resource exhaustion */
export const MAX_FACTS = 80
export const MAX_ARTIFACTS = 60

function hasImportant(item: any): boolean {
  const s = ((item && (item.value || item.notes || item.detail || item.key)) || "").toString().toLowerCase()
  return s.includes("important")
}
function pruneList<T extends {created_at?: number}>(arr: T[], max: number): T[] {
  if (arr.length <= max) return arr
  const imp = arr.filter(hasImportant)
  const rest = arr.filter((x) => !hasImportant(x)).sort((a,b) => (b.created_at||0)-(a.created_at||0)).slice(0, max - imp.length)
  return [...imp, ...rest].sort((a,b) => (b.created_at||0)-(a.created_at||0)).slice(0, max)
}

/** Agents that are allowed to set privileged source_agent values */
export const TRUSTED_INTERNAL_AGENTS = ["manager", "system"] as const;

/**
 * Spawn contract (Neil): subagents have their own sessions. The parent may
 * reuse a prior child session or create a new one — this desk always creates
 * a new one. Every task()/subagent call is a fresh isolated child session.
 * The only allowed context is the literal string from renderHandoff (or the
 * one-line `task_id: T3` form). Do not pass session_id / child_session_id /
 * fork_session_id / parent transcript. Board state carries work across tasks.
 */


const ALLOWED: Record<TaskStatus, readonly TaskStatus[]> = {
  pending: ["running", "cancelled", "done", "blocked"],
  running: ["done", "blocked", "pending", "cancelled"],
  blocked: ["pending", "running", "cancelled", "done"],
  done: [],
  cancelled: ["pending"],
}

export function emptyBoard(): Board {
  return {
    plan: null,
    tasks: [],
    facts: [],
    artifacts: [],
    events: [],
  }
}

/** Fresh registry with a single empty default board selected. */
export function emptyRegistry(currentId = DEFAULT_BOARD_ID): BoardRegistry {
  const id = currentId.trim() || DEFAULT_BOARD_ID
  return {
    current: id,
    boards: { [id]: emptyBoard() },
  }
}

/** True when value has the multi-board shape (current + boards map). */
export function isBoardRegistry(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false
  const raw = value as Record<string, unknown>
  return (
    typeof raw.current === "string" &&
    raw.boards !== null &&
    typeof raw.boards === "object" &&
    !Array.isArray(raw.boards)
  )
}

export function parseBoard(value: unknown): Board {
  if (value === null || typeof value !== "object") return emptyBoard()
  // Avoid treating a registry payload as a bare board.
  if (isBoardRegistry(value)) return emptyBoard()
  const raw = value as Partial<Board>
  const board: Board = {
    plan: null,
    tasks: [],
    facts: [],
    artifacts: [],
    events: [],
  }
  if (raw.plan && typeof raw.plan === "object") {
    const p = raw.plan as Partial<Plan>
    if (typeof p.version === "number" && typeof p.goal === "string") {
      board.plan = {
        version: p.version,
        goal: p.goal,
        done_criteria: Array.isArray(p.done_criteria)
          ? p.done_criteria.filter((x): x is string => typeof x === "string")
          : [],
        blocked_criteria: Array.isArray(p.blocked_criteria)
          ? p.blocked_criteria.filter((x): x is string => typeof x === "string")
          : [],
        updated_at: typeof p.updated_at === "number" ? p.updated_at : 0,
        updated_by: typeof p.updated_by === "string" ? p.updated_by : "unknown",
      }
      if (typeof p.supersede_reason === "string") {
        board.plan.supersede_reason = p.supersede_reason
      }
      if (typeof p.project === "string" && p.project.trim()) {
        board.plan.project = p.project.trim()
      }
    }
  }
  if (Array.isArray(raw.tasks)) {
    for (const t of raw.tasks) {
      const task = coerceTask(t)
      if (task) board.tasks.push(task)
    }
  }
  if (Array.isArray(raw.facts)) {
    for (const f of raw.facts) {
      if (!f || typeof f !== "object") continue
      const item = f as Partial<Fact>
      if (typeof item.key !== "string" || typeof item.value !== "string") continue
      const fact: Fact = {
        key: item.key,
        value: item.value,
        created_at: typeof item.created_at === "number" ? item.created_at : 0,
      }
      if (typeof item.source_agent === "string") fact.source_agent = item.source_agent
      if (typeof item.task_id === "string") fact.task_id = item.task_id
      board.facts.push(fact)
    }
  }
  if (Array.isArray(raw.artifacts)) {
    for (const a of raw.artifacts) {
      if (!a || typeof a !== "object") continue
      const item = a as Partial<Artifact>
      if (typeof item.id !== "string" || typeof item.path !== "string") continue
      const art: Artifact = {
        id: item.id,
        path: item.path,
        kind: typeof item.kind === "string" ? item.kind : "file",
        created_at: typeof item.created_at === "number" ? item.created_at : 0,
      }
      if (typeof item.task_id === "string") art.task_id = item.task_id
      if (typeof item.notes === "string") art.notes = item.notes
      board.artifacts.push(art)
    }
  }
  if (Array.isArray(raw.events)) {
    for (const e of raw.events) {
      if (!e || typeof e !== "object") continue
      const item = e as Partial<BusEvent>
      if (typeof item.at !== "number" || typeof item.op !== "string") continue
      const ev: BusEvent = {
        at: item.at,
        op: item.op,
        detail: typeof item.detail === "string" ? item.detail : "",
      }
      if (typeof item.agent === "string") ev.agent = item.agent
      board.events.push(ev)
    }
  }
  return board
}

/**
 * Parse storage into a BoardRegistry.
 * Backward compatible: a bare Board (plan/tasks/facts/…) becomes the default board.
 */
export function parseRegistry(value: unknown): BoardRegistry {
  if (value === null || typeof value !== "object") return emptyRegistry()

  if (isBoardRegistry(value)) {
    const raw = value as { current: string; boards: Record<string, unknown> }
    const boards: Record<string, Board> = {}
    for (const [id, b] of Object.entries(raw.boards)) {
      const key = id.trim()
      if (!key) continue
      boards[key] = parseBoard(b)
    }
    let current = (raw.current ?? "").trim() || DEFAULT_BOARD_ID
    if (Object.keys(boards).length === 0) {
      return emptyRegistry(current === DEFAULT_BOARD_ID ? DEFAULT_BOARD_ID : current)
    }
    if (!boards[current]) {
      // Stale current pointer: fall back to default if present, else first key.
      current = boards[DEFAULT_BOARD_ID] ? DEFAULT_BOARD_ID : Object.keys(boards).sort()[0]!
    }
    return { current, boards }
  }

  // Legacy single-board payload.
  return {
    current: DEFAULT_BOARD_ID,
    boards: { [DEFAULT_BOARD_ID]: parseBoard(value) },
  }
}

/** Active board; creates an empty board if the current id is missing. */
export function getCurrentBoard(registry: BoardRegistry): Board {
  const id = (registry.current ?? "").trim() || DEFAULT_BOARD_ID
  let board = registry.boards[id]
  if (!board) {
    board = emptyBoard()
    registry.boards[id] = board
    registry.current = id
  }
  return board
}

/** Sorted board ids. */
export function listBoardIds(registry: BoardRegistry): string[] {
  return Object.keys(registry.boards).sort()
}

/** Ensure a board exists under id; returns it without changing current. */
export function ensureBoard(registry: BoardRegistry, id: string): Board {
  const boardId = id?.trim() || DEFAULT_BOARD_ID
  let board = registry.boards[boardId]
  if (!board) {
    board = emptyBoard()
    registry.boards[boardId] = board
  }
  return board
}

/**
 * Point current at id. Creates an empty board if missing.
 * Does not write a board event (use switchBoard when you need audit opts).
 */
export function switchToBoard(registry: BoardRegistry, id: string): void {
  const boardId = id?.trim()
  if (!boardId) throw new Error("board id required")
  ensureBoard(registry, boardId)
  registry.current = boardId
}

export type SwitchBoardOpts = {
  /** Create board if missing (default true). */
  create?: boolean
  actor?: string
  at?: number
}

/**
 * Switch the current board pointer (returns the board; optional event).
 * Creates an empty board when missing unless create=false.
 */
export function switchBoard(
  registry: BoardRegistry,
  id: string,
  opts?: SwitchBoardOpts,
): Board {
  const boardId = id?.trim()
  if (!boardId) throw new Error("board id required")
  const create = opts?.create !== false
  if (!registry.boards[boardId]) {
    if (!create) throw new Error(`unknown board ${boardId}`)
    registry.boards[boardId] = emptyBoard()
  }
  registry.current = boardId
  const board = registry.boards[boardId]!
  const at = opts?.at ?? Date.now()
  pushEvent(board, "board_switch", `current=${boardId}`, opts?.actor, at)
  return board
}

/**
 * Remove a non-current board. Refuses to delete the active board.
 */
export function removeBoard(registry: BoardRegistry, id: string): void {
  const boardId = id?.trim()
  if (!boardId) throw new Error("board id required")
  if (!registry.boards[boardId]) throw new Error(`unknown board ${boardId}`)
  if (boardId === registry.current) {
    throw new Error(`cannot remove current board ${boardId}; switch first`)
  }
  delete registry.boards[boardId]
}

/** JSON-safe registry snapshot for storage. */
export function registryToJson(registry: BoardRegistry): BoardRegistry {
  const boards: Record<string, Board> = {}
  for (const [id, b] of Object.entries(registry.boards)) {
    boards[id] = boardToJson(b)
  }
  return {
    current: registry.current,
    boards,
  }
}

/** Human-readable board list (* marks current). */
export function renderBoardList(registry: BoardRegistry): string {
  const ids = listBoardIds(registry)
  if (!ids.length) return "(no boards)"
  return ids
    .map((id) => {
      const mark = id === registry.current ? "*" : " "
      const b = registry.boards[id] ?? emptyBoard()
      const plan = b.plan ? `plan v${b.plan.version}` : "no plan"
      const open = listTasks(b, { status: ["pending", "running", "blocked"] }).length
      return `${mark} ${id} (${plan}, open=${open})`
    })
    .join("\n")
}

function coerceTask(value: unknown): Task | null {
  if (!value || typeof value !== "object") return null
  const t = value as Partial<Task>
  if (typeof t.id !== "string" || !t.id.trim()) return null
  if (typeof t.title !== "string" || !t.title.trim()) return null
  if (typeof t.goal !== "string") return null
  if (!TASK_AGENTS.includes(t.agent as TaskAgent)) return null
  if (!TASK_STATUSES.includes(t.status as TaskStatus)) return null
  const task: Task = {
    id: t.id.trim(),
    plan_version: typeof t.plan_version === "number" ? t.plan_version : 1,
    title: t.title.trim(),
    agent: t.agent as TaskAgent,
    status: t.status as TaskStatus,
    goal: t.goal,
    updated_at: typeof t.updated_at === "number" ? t.updated_at : 0,
  }
  if (typeof t.constraints === "string") task.constraints = t.constraints
  if (typeof t.acceptance === "string") task.acceptance = t.acceptance
  if (typeof t.inputs === "string") task.inputs = t.inputs
  if (typeof t.model === "string" && t.model.includes("/")) task.model = t.model
  if (typeof t.result_summary === "string") task.result_summary = t.result_summary
  if (typeof t.failure_signature === "string") task.failure_signature = t.failure_signature
  if (typeof t.blocked_reason === "string") task.blocked_reason = t.blocked_reason
  if (typeof t.updated_by === "string") task.updated_by = t.updated_by
  if (typeof t.max_steps === "number") task.max_steps = t.max_steps
  if (typeof t.steps_used === "number") task.steps_used = t.steps_used
  if (typeof t.model === "string" && t.model.includes("/")) task.model = t.model
  return task
}

export function pushEvent(
  board: Board,
  op: string,
  detail: string,
  agent?: string,
  at = Date.now(),
): void {
  if (detail.length > MAX_EVENT_DETAIL_SIZE) {
    throw new Error(`event detail too large (max ${MAX_EVENT_DETAIL_SIZE} bytes)`)
  }
  board.events.push({ at, op, detail, ...(agent ? { agent } : {}) })
  if (board.events.length > MAX_EVENTS) {
    board.events = pruneList(board.events as any, MAX_EVENTS)
  }
}

export type PlanSetInput = {
  goal: string
  done_criteria?: string[]
  blocked_criteria?: string[]
  supersede_reason?: string
  /**
   * Board id to place this plan on. When using setPlanOnRegistry, switches
   * current board to this id (creates if missing). Empty/omitted → "default".
   */
  project?: string
  tasks?: Array<{
    id?: string
    title: string
    agent: TaskAgent
    goal: string
    constraints?: string
    acceptance?: string
    inputs?: string
    max_steps?: number
    model?: string
  }>
  actor?: string
  at?: number
}

/** Normalize project/board id; empty or missing → DEFAULT_BOARD_ID. */
export function resolveProjectId(project?: string | null): string {
  const id = project?.trim()
  return id || DEFAULT_BOARD_ID
}

/**
 * Switch/create board from input.project (default "default"), then setPlan
 * on the current board. Prefer this from bus_plan_set over bare setPlan.
 */
export function setPlanOnRegistry(registry: BoardRegistry, input: PlanSetInput): Board {
  const boardId = resolveProjectId(input.project)
  switchToBoard(registry, boardId)
  const board = getCurrentBoard(registry)
  return setPlan(board, { ...input, project: boardId })
}

/** Set or supersede the active plan. Existing plan requires supersede_reason. */
export function setPlan(board: Board, input: PlanSetInput): Board {
  const goal = input.goal?.trim()
  if (!goal) throw new Error("bus_plan_set requires non-empty goal")
  const at = input.at ?? Date.now()
  const actor = input.actor ?? "unknown"

  if (board.plan && !input.supersede_reason?.trim()) {
    throw new Error(
      `active plan v${board.plan.version} exists; pass supersede_reason to replace it (do not silently rewrite)`,
    )
  }

  const version = board.plan ? board.plan.version + 1 : 1
  const plan: Plan = {
    version,
    goal,
    done_criteria: (input.done_criteria ?? []).map((s) => String(s).trim()).filter(Boolean),
    blocked_criteria: (input.blocked_criteria ?? [])
      .map((s) => String(s).trim())
      .filter(Boolean),
    project: resolveProjectId(input.project),
    updated_at: at,
    updated_by: actor,
  }
  if (input.supersede_reason?.trim()) {
    plan.supersede_reason = input.supersede_reason.trim()
  }

  // Seed first so we know which ids the new plan owns.
  const seed = input.tasks ?? []
  const seedIds = new Set(
    seed.map((s, i) => (s.id?.trim() || `T${i + 1}`).toUpperCase()),
  )

  // Keep completed/cancelled history from prior plans, but never retain a task
  // whose id collides with a new seed id. getTask/updateTask resolve by id and
  // would otherwise hit the stale row first (smoke: T4 "Cron" vs T4 explore).
  const retained = board.tasks.filter(
    (t) =>
      (t.status === "done" || t.status === "cancelled") &&
      t.plan_version !== version &&
      !seedIds.has(t.id),
  )

  const nextTasks: Task[] = [...retained]
  seed.forEach((s, i) => {
    if (!TASK_AGENTS.includes(s.agent)) {
      throw new Error(`task #${i + 1}: invalid agent (expected ${TASK_AGENTS.join("|")})`)
    }
    const title = s.title?.trim()
    const tgoal = s.goal?.trim()
    if (!title) throw new Error(`task #${i + 1}: title required`)
    if (!tgoal) throw new Error(`task #${i + 1}: goal required`)
    const id = (s.id?.trim() || `T${i + 1}`).toUpperCase()
    if (nextTasks.some((t) => t.id === id && t.plan_version === version)) {
      throw new Error(`duplicate task id ${id} in new plan`)
    }
    const task: Task = {
      id,
      plan_version: version,
      title,
      agent: s.agent,
      status: "pending",
      goal: tgoal,
      updated_at: at,
      updated_by: actor,
    }
    if (s.constraints?.trim()) task.constraints = s.constraints.trim()
    if (s.acceptance?.trim()) task.acceptance = s.acceptance.trim()
    if (s.inputs?.trim()) task.inputs = s.inputs.trim()
    if (typeof s.max_steps === "number" && Number.isInteger(s.max_steps) && s.max_steps > 0) task.max_steps = s.max_steps
    if (s.model) task.model = s.model
    nextTasks.push(task)
  })

  board.plan = plan
  board.tasks = nextTasks
  pushEvent(
    board,
    "plan_set",
    `v${version}: ${goal.slice(0, 120)}${seed.length ? ` (+${seed.length} tasks)` : ""}`,
    actor,
    at,
  )
  return board
}

export type TaskUpsertInput = {
  id?: string
  title: string
  agent: TaskAgent
  goal: string
  model?: string
  status?: TaskStatus
  constraints?: string
  acceptance?: string
  inputs?: string
  actor?: string
  at?: number
  max_steps?: number
  model?: string
}

export function upsertTask(board: Board, input: TaskUpsertInput): Task {
  if (!TASK_AGENTS.includes(input.agent)) {
    throw new Error(`invalid agent (expected ${TASK_AGENTS.join("|")})`)
  }
  const title = input.title?.trim()
  const goal = input.goal?.trim()
  if (!title) throw new Error("title required")
  if (!goal) throw new Error("goal required")
  const at = input.at ?? Date.now()
  const actor = input.actor ?? "unknown"
  const planVersion = board.plan?.version ?? 1

  let id = input.id?.trim().toUpperCase()
  if (!id) {
    const nums = board.tasks
      .map((t) => /^T(\d+)$/i.exec(t.id)?.[1])
      .filter(Boolean)
      .map((n) => Number(n))
    const next = (nums.length ? Math.max(...nums) : 0) + 1
    id = `T${next}`
  }

  const existing =
    board.tasks.find((t) => t.id === id && t.plan_version === planVersion) ??
    board.tasks.find((t) => t.id === id)
  if (existing) {
    existing.title = title
    existing.agent = input.agent
    existing.goal = goal
    if (typeof input.model === "string" && input.model.includes("/")) existing.model = input.model
    existing.plan_version = planVersion
    existing.updated_at = at
    existing.updated_by = actor
    if (input.constraints !== undefined) {
      existing.constraints = input.constraints.trim() || undefined
    }
    if (input.acceptance !== undefined) {
      existing.acceptance = input.acceptance.trim() || undefined
    }
    if (input.inputs !== undefined) {
      existing.inputs = input.inputs.trim() || undefined
    }
    if (input.max_steps !== undefined) {
      if (typeof input.max_steps === "number" && Number.isInteger(input.max_steps) && input.max_steps > 0) {
        existing.max_steps = input.max_steps
      } else {
        delete existing.max_steps
      }
    }
    if (input.model !== undefined && (typeof input.model !== "string" || !input.model.includes("/") || input.model.split("/").length !== 2)) {
      existing.model = input.model || undefined
    } else if (input.model) {
      pushEvent(board, "task_model", `${id} non-default model ${input.model}`, actor, at)
    }
    if (input.status) {
      applyStatus(existing, input.status, { actor, at })
    }
    pushEvent(board, "task_upsert", `${id} updated`, actor, at)
    return existing
  }

  const status = input.status ?? "pending"
  if (!TASK_STATUSES.includes(status)) throw new Error(`invalid status ${status}`)
  const task: Task = {
    id,
    plan_version: planVersion,
    title,
    agent: input.agent,
    status,
    goal,
    updated_at: at,
    updated_by: actor,
  }
  if (input.constraints?.trim()) task.constraints = input.constraints.trim()
  if (input.acceptance?.trim()) task.acceptance = input.acceptance.trim()
  if (input.inputs?.trim()) task.inputs = input.inputs.trim()
  if (typeof input.max_steps === "number" && Number.isInteger(input.max_steps) && input.max_steps > 0) task.max_steps = input.max_steps
  if (input.model && input.model.includes("/")) task.model = input.model
  board.tasks.push(task)
  pushEvent(board, "task_upsert", `${id} created (${status})`, actor, at)
  return task
}

export type TaskUpdateInput = {
  id: string
  status?: TaskStatus
  result_summary?: string
  failure_signature?: string
  blocked_reason?: string
  title?: string
  goal?: string
  constraints?: string
  acceptance?: string
  inputs?: string
  actor?: string
  at?: number
}

function applyStatus(
  task: Task,
  next: TaskStatus,
  opts: { actor: string; at: number; blocked_reason?: string },
): void {
  if (task.status === next) return
  const allowed = ALLOWED[task.status]
  if (!allowed.includes(next)) {
    throw new Error(
      `illegal status transition ${task.id}: ${task.status} -> ${next} (allowed: ${allowed.join(", ") || "none"})`,
    )
  }
  if (next === "blocked" && !opts.blocked_reason?.trim() && !task.blocked_reason) {
    throw new Error(`${task.id}: blocked_reason required when status=blocked`)
  }
  task.status = next
  task.updated_at = opts.at
  task.updated_by = opts.actor
  if (next === "blocked" && opts.blocked_reason?.trim()) {
    task.blocked_reason = opts.blocked_reason.trim()
  }
  if (next === "done" || next === "cancelled") {
    // keep blocked_reason for history if any
  }
  if (next === "pending" || next === "running") {
    if (next === "running") task.blocked_reason = undefined
  }
}

export function updateTask(board: Board, input: TaskUpdateInput): Task {
  const id = input.id?.trim().toUpperCase()
  if (!id) throw new Error("id required")
  const task = getTask(board, id)
  if (!task) throw new Error(`unknown task ${id}`)
  const at = input.at ?? Date.now()
  const actor = input.actor ?? "unknown"

  if (input.title?.trim()) task.title = input.title.trim()
  if (input.goal?.trim()) task.goal = input.goal.trim()
  if (input.constraints !== undefined) {
    task.constraints = input.constraints.trim() || undefined
  }
  if (input.acceptance !== undefined) {
    task.acceptance = input.acceptance.trim() || undefined
  }
  if (input.inputs !== undefined) {
    task.inputs = input.inputs.trim() || undefined
  }
  if (input.result_summary !== undefined) {
    task.result_summary = input.result_summary.trim() || undefined
    if (board.facts.length > 40 || board.events.length > 50) {
      if (!board.savings) board.savings = { totalSavedTokens: 0, miningEvents: 0 }
      board.savings.miningEvents += 1
      board.savings.totalSavedTokens += 300 // heuristic: each mine ~200-400 tokens saved
    }
  }
  if (input.failure_signature !== undefined) {
    task.failure_signature = input.failure_signature.trim() || undefined
  }
  if (input.blocked_reason !== undefined) {
    task.blocked_reason = input.blocked_reason.trim() || undefined
  }
  if (input.status) {
    applyStatus(task, input.status, {
      actor,
      at,
      blocked_reason: input.blocked_reason ?? task.blocked_reason,
    })
  } else {
    task.updated_at = at
    task.updated_by = actor
  }
  pushEvent(
    board,
    "task_update",
    `${id} -> ${task.status}${task.result_summary ? `: ${task.result_summary.slice(0, 80)}` : ""}${task.status === "done" ? " (result_summary eligible for MemPalace mining)" : ""}`,
    actor,
    at,
  )
  return task
}

export function putFact(
  board: Board,
  input: {
    key: string
    value: string
    source_agent?: string
    task_id?: string
    scope?: string
    at?: number
  },
): Fact {
  const key = input.key?.trim()
  if (!key) throw new Error("key required")
  if (typeof input.value !== "string") throw new Error("value required")

  // source_agent is stamped by the plugin from the real session actor
  // (bus_fact_put tool schema does not accept a client-supplied source_agent).
  // Do not reject manager/system here — that blocked Manager from writing facts
  // (smoke: Error: source_agent "manager" is reserved). Impersonation defense
  // is the tool boundary, not a ban on legitimate manager/system stamps.

  if (board.facts.length >= MAX_FACTS) { board.facts = pruneList(board.facts as any, MAX_FACTS - 1) }
  const at = input.at ?? Date.now()
  const existing = board.facts.find((f) => f.key === key)
  if (existing) {
    existing.value = input.value
    existing.created_at = at
    if (input.source_agent) existing.source_agent = input.source_agent
    if (input.task_id) existing.task_id = input.task_id
    if (input.scope) existing.scope = input.scope
    pushEvent(board, "fact_put", `update ${key}`, input.source_agent, at)
    return existing
  }
  const fact: Fact = {
    key,
    value: input.value,
    created_at: at,
  }
  if (input.source_agent) fact.source_agent = input.source_agent
  if (input.task_id) fact.task_id = input.task_id
  if (input.scope) fact.scope = input.scope
  board.facts.push(fact)
  pushEvent(board, "fact_put", `add ${key}`, input.source_agent, at)
  return fact
}

export function getFact(board: Board, key: string): Fact | undefined {
  return board.facts.find((f) => f.key === key.trim())
}

export function addArtifact(
  board: Board,
  input: {
    path: string
    kind?: string
    task_id?: string
    notes?: string
    actor?: string
    at?: number
  },
): Artifact {
  const path = input.path?.trim()
  if (!path) throw new Error("path required")
  if (board.artifacts.length >= MAX_ARTIFACTS) { board.artifacts = pruneList(board.artifacts as any, MAX_ARTIFACTS - 1) }
  const at = input.at ?? Date.now()
  const n = board.artifacts.length + 1
  const art: Artifact = {
    id: `A${n}`,
    path,
    kind: (input.kind?.trim() || "file") as string,
    created_at: at,
  }
  if (input.task_id?.trim()) art.task_id = input.task_id.trim().toUpperCase()
  if (input.notes?.trim()) art.notes = input.notes.trim()
  board.artifacts.push(art)
  pushEvent(board, "artifact_add", `${art.id} ${path}`, input.actor, at)
  return art
}

export function listTasks(
  board: Board,
  filter?: { status?: TaskStatus | TaskStatus[]; plan_version?: number },
): Task[] {
  let tasks = board.tasks
  // Default to the active plan so history rows (same T-ids, older versions)
  // do not show up as open work.
  const planVersion =
    filter?.plan_version != null
      ? filter.plan_version
      : board.plan?.version != null
        ? board.plan.version
        : undefined
  if (planVersion != null) {
    tasks = tasks.filter((t) => t.plan_version === planVersion)
  }
  if (filter?.status) {
    const set = new Set(Array.isArray(filter.status) ? filter.status : [filter.status])
    tasks = tasks.filter((t) => set.has(t.status))
  }
  return tasks
}

/**
 * Resolve a task by id. Prefers the active plan version so supersede history
 * that reuses T1/T2/… ids cannot steal updates from the current plan.
 */
export function getTask(board: Board, id: string): Task | undefined {
  const tid = id.trim().toUpperCase()
  const ver = board.plan?.version
  if (ver != null) {
    const onPlan = board.tasks.find((t) => t.id === tid && t.plan_version === ver)
    if (onPlan) return onPlan
  }
  return board.tasks.find((t) => t.id === tid)
}

export function clearBoard(board: Board, actor = "unknown", at = Date.now()): Board {
  board.plan = null
  board.tasks = []
  board.facts = []
  board.artifacts = []
  pushEvent(board, "clear", "board cleared", actor, at)
  return board
}

export function renderTask(task: Task): string {
  const lines = [`## ${task.id} [${task.status}] ${task.title}`, `a:${task.agent} v${task.plan_version}${task.model ? ` m:${task.model}` : ""}`, `g:${task.goal}`]
  if (task.model) lines.push(`m:${task.model}`)
  if (task.constraints) lines.push(`c:${task.constraints}`)
  if (task.acceptance) lines.push(`acc:${task.acceptance}`)
  if (task.inputs) lines.push(`i:${task.inputs}`)
  if (task.result_summary) lines.push(`r:${task.result_summary.slice(0,60)}`)
  if (task.failure_signature) lines.push(`f:${task.failure_signature.slice(0,40)}`)
  if (task.blocked_reason) lines.push(`b:${task.blocked_reason.slice(0,40)}`)
  return lines.join("\n")
}

export function renderHandoff(board: Board, taskId: string): string {
  const task = getTask(board, taskId)
  if (!task) throw new Error(`unknown task ${taskId}`)
  return [
    `task_id: ${task.id}`,
    `agent: ${task.agent}`,
    `title: ${task.title}`,
    `goal: ${task.goal}`,
    task.acceptance ? `acceptance: ${task.acceptance}` : "",
    task.constraints ? `constraints: ${task.constraints}` : "",
    `Load via bus_task_get + bus_fact_list. Do the goal.`,
    // Single evidence contract for every spawn — stops path/quote invention.
    `Evidence: every path and quote must come from grep/glob/read in THIS session.`,
    `If a required string is missing after search, bus_task_update blocked (say what you searched) — never invent paths or package names.`,
    `End with bus_task_update done|blocked + result_summary. bus_fact_put durable findings.`,
    // Explicit next action for Manager (models skip spawn when this is only prose elsewhere).
    `---`,
    `MANAGER_NEXT: call tool subagent with agent="${task.agent}" and prompt=this entire handoff text.`,
    `Do not pass model or session ids. New child session only. bus_* alone does not run this task.`,
    `Do not ask the user whether to continue.`,
  ]
    .filter(Boolean)
    .join("\n")
}

/**
 * Human-readable status for one board.
 * Optional boardId prefixes the output (used by bus_status / multi-board).
 * Includes drain=CONTINUE|IDLE so Manager can see whether DRAIN is still active.
 */
export function renderStatus(board: Board, boardId?: string): string {
  const lines: string[] = []
  if (boardId) lines.push(`Board: ${boardId}`)
  if (board.plan) {
    lines.push(`Plan v${board.plan.version}: ${board.plan.goal.slice(0,50)}`)
  } else lines.push("No plan")
  const open = listTasks(board, { status: ["pending", "running", "blocked"] })
  lines.push(
    open.length
      ? `Open: ${open.map((t) => `${t.id}(${t.agent}/${t.status})`).join(" ")}`
      : "Open: none",
  )
  lines.push(`drain=${open.length > 0 ? "CONTINUE" : "IDLE"}`)
  if (open[0]) {
    lines.push(
      `Next: bus_handoff ${open[0].id} → subagent agent=${open[0].agent}`,
    )
    lines.push(`Do not ask the user whether to continue.`)
  }
  const done = listTasks(board, { status: "done" }).length
  lines.push(`Done:${done} facts=${board.facts.length}`)
  return lines.join("\n")
}

export type ContextHookOpenTask = { id: string; agent: string }

export type ContextHookParams = {
  boardId: string
  planVersion: number
  factCount: number
  open: ContextHookOpenTask[]
  agentId?: string
  hasAudit?: boolean
  auditFactCount?: number
  auditCandidates?: number
  auditFixed?: number
  needsDeltaAudit?: boolean
  hasDeltaPaths?: boolean
  /**
   * Compact one-liner. Only valid when open===0 for non-workers.
   * Callers must never set compact while open>0 (DRAIN must not collapse to stub).
   */
  compact?: boolean
}

/**
 * Pure session context-hook body.
 * - Manager + open>0: full DRAIN line every turn (never stub).
 * - Manager + open=0: short stub when compact; otherwise brief idle guidance.
 * - Plan worker: MUST bus_plan_set with tasks[] before exit.
 * - code/explore workers: finish with bus_task_update until terminal.
 * Returns null when the board is fully idle (no plan, open, or audit work).
 */
export function renderContextHookText(p: ContextHookParams): string | null {
  const open = p.open
  const oc = open.length
  const hasAudit = !!p.hasAudit
  const needsDeltaAudit = !!p.needsDeltaAudit
  const agentId = p.agentId
  const isPlan = agentId === "plan"
  const isWorker = agentId === "code" || agentId === "explore" || isPlan
  // Idle boards stay quiet — except plan/workers who still need finish nags
  // (plan often runs before any bus_plan_set exists).
  if (
    p.planVersion === 0 &&
    oc === 0 &&
    !hasAudit &&
    !needsDeltaAudit &&
    !isWorker
  ) {
    return null
  }

  const auditSig = hasAudit
    ? `a=${p.auditFactCount ?? 0}/${p.auditCandidates ?? 0}/${p.auditFixed ?? 0}${
        needsDeltaAudit ? "/needΔ" : ""
      }`
    : needsDeltaAudit
      ? "a=needΔ"
      : ""

  // Short stub only when open=0 (and caller asked compact). Never while draining.
  if (!isWorker && oc === 0 && p.compact) {
    return `bus v${p.planVersion} f=${p.factCount} t=0${auditSig ? ` ${auditSig}` : ""}`
  }

  const header = `bus board=${p.boardId} v${p.planVersion} facts=${p.factCount} open=${oc}${
    hasAudit
      ? ` audit_facts=${p.auditFactCount ?? 0} candidates=${p.auditCandidates ?? 0} fixed=${p.auditFixed ?? 0}`
      : ""
  }${needsDeltaAudit ? " delta_audit=REQUIRED" : ""}`

  let guidance: string
  if (isPlan) {
    guidance =
      "Plan: MUST call bus_plan_set with goal, done_criteria, blocked_criteria, and tasks[] before exit. Board is source of truth; markdown summary is optional only."
  } else if (isWorker) {
    guidance =
      "Worker: load task via bus_task_get; use bus_* for board state; end every turn path with bus_task_update done|blocked + result_summary until terminal. No further subagents."
  } else if (oc > 0) {
    const next = open[0]!
    guidance = `DRAIN: open=${oc} next=${next.id}/${next.agent} — bus_handoff → subagent; do not ask user to proceed; do not stop.`
  } else {
    guidance =
      "Manager: Open: none. Verify done_criteria or re-plan. Do not ask the user whether to continue unless Blocked."
  }

  if (needsDeltaAudit && !isWorker) {
    guidance +=
      " AUTO DELTA AUDIT: code tasks finished without audit/delta/complete. List change paths (git diff/status), spawn explore with tdd-audit-delta-audit, write audit/delta/* + candidates, report before final done."
  } else if (hasAudit && !isWorker) {
    guidance +=
      " Audit board active: explore-first discovery; AUDIT report then user confirm before any code patch; keys audit/stack|entrypoints|guidance|candidate/N|fixed/N|delta/*. Skill tdd-audit."
  } else if (hasAudit && agentId === "explore") {
    guidance += p.hasDeltaPaths
      ? " Delta hunt: audit only audit/delta/paths; write audit/candidate/N and audit/delta/complete."
      : " Audit hunt: write audit/stack, audit/entrypoints, audit/guidance, audit/candidate/N with path evidence only."
  } else if (hasAudit && agentId === "code") {
    guidance +=
      " Audit fix: one Red or Green goal; read audit/candidate/N; no prod edits in Red."
  }

  return `${header}\n${guidance}`
}

/** Prune a board to keepRecent newest + important items (facts/artifacts/events). */
export function pruneBoard(board: Board, keepRecent = 30): void {
  board.facts = pruneList(board.facts as any, keepRecent)
  board.artifacts = pruneList(board.artifacts as any, keepRecent)
  board.events = pruneList(board.events as any, keepRecent)
}

/** JSON-safe snapshot for storage. */
export function boardToJson(board: Board): Board {
  return {
    plan: board.plan ? { ...board.plan } : null,
    tasks: board.tasks.map((t) => ({ ...t })),
    facts: board.facts.map((f) => ({ ...f })),
    artifacts: board.artifacts.map((a) => ({ ...a })),
    events: board.events.map((e) => ({ ...e })),
  }
}

export function getContextSavings(board: Board): { totalSavedTokens: number; miningEvents: number } {
  return board.savings || { totalSavedTokens: 0, miningEvents: 0 }
}
