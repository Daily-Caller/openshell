import { describe, it, expect } from "vitest"
import {
  emptyRegistry,
  putFact,
  addArtifact,
  pushEvent,
  getCurrentBoard,
  getFact,
  switchToBoard,
  pruneBoard,
  renderHandoff,
  renderStatus,
  renderContextHookText,
  setPlan,
  upsertTask,
  MAX_FACTS,
  MAX_ARTIFACTS,
  MAX_EVENT_DETAIL_SIZE,
} from "./blackboard.ts"

describe("Blackboard — resource limits", () => {
  it("caps facts at MAX_FACTS", () => {
    const board = getCurrentBoard(emptyRegistry())
    for (let i = 0; i < MAX_FACTS + 200; i++) {
      putFact(board, {
        key: `fact_${i}`,
        value: "x".repeat(64),
        source_agent: "explore",
      })
    }
    expect(board.facts.length).toBeLessThanOrEqual(MAX_FACTS)
  })

  it("caps artifacts at MAX_ARTIFACTS", () => {
    const board = getCurrentBoard(emptyRegistry())
    for (let i = 0; i < MAX_ARTIFACTS + 100; i++) {
      addArtifact(board, { path: `/sandbox/tmp-scratch/p${i}` })
    }
    expect(board.artifacts.length).toBeLessThanOrEqual(MAX_ARTIFACTS)
  })

  it("caps events and rejects oversized detail", () => {
    const board = getCurrentBoard(emptyRegistry())
    for (let i = 0; i < 500; i++) {
      pushEvent(board, "fact_put", `e${i}`, "attacker")
    }
    expect(board.events.length).toBeLessThanOrEqual(80)

    expect(() =>
      pushEvent(board, "flood", "y".repeat(MAX_EVENT_DETAIL_SIZE + 1), "attacker"),
    ).toThrow(/event detail too large/)
  })
})

describe("Blackboard — isolation and pruning", () => {
  it("does not leak facts across boards", () => {
    const registry = emptyRegistry("project-alpha")
    putFact(getCurrentBoard(registry), {
      key: "secret",
      value: "alpha-only",
      source_agent: "explore",
    })
    switchToBoard(registry, "project-beta")
    expect(getFact(getCurrentBoard(registry), "secret")).toBeUndefined()
  })

  it("auto-prunes while keeping important items", () => {
    const board = getCurrentBoard(emptyRegistry())
    for (let i = 0; i < 100; i++) {
      putFact(board, {
        key: `f${i}`,
        value: i === 50 ? "important data" : `v${i}`,
        source_agent: "t",
        at: 1000 + i,
      })
    }
    expect(board.facts.length).toBeLessThanOrEqual(MAX_FACTS)
    expect(board.facts.some((f) => f.value.includes("important"))).toBe(true)

    for (let i = 0; i < 100; i++) {
      addArtifact(board, {
        path: `p${i}`,
        notes: i === 70 ? "important note" : undefined,
        at: 2000 + i,
      })
    }
    expect(board.artifacts.length).toBeLessThanOrEqual(MAX_ARTIFACTS)
    expect(board.artifacts.some((a) => (a.notes || "").includes("important"))).toBe(
      true,
    )
  })

  it("pruneBoard shrinks handoff and status stay compact", () => {
    const board = getCurrentBoard(emptyRegistry())
    for (let i = 0; i < 200; i++) {
      putFact(board, { key: `k${i}`, value: `v${i}`, at: i })
    }
    pruneBoard(board, 65)
    expect(board.facts.length).toBeLessThanOrEqual(65)

    board.tasks.push({
      id: "T1",
      plan_version: 1,
      title: "t",
      agent: "code",
      status: "pending",
      goal: "g",
      updated_at: 0,
    })
    const handoff = renderHandoff(board, "T1")
    expect(handoff.length).toBeLessThan(2000)
    expect(renderStatus(board)).toContain("facts=")
  })

  it("compact handoff is much smaller than full board JSON", () => {
    const board = getCurrentBoard(emptyRegistry())
    setPlan(board, {
      goal: "Implement token-efficient blackboard handoff",
      done_criteria: ["handoff compact", "status compact"],
      actor: "manager",
    })
    for (let i = 1; i <= 12; i++) {
      upsertTask(board, {
        id: `T${i}`,
        title: `Task ${i}`,
        agent: i % 2 === 0 ? "code" : "explore",
        goal: `Complete subtask ${i}`,
        status: i <= 3 ? "done" : i <= 9 ? "pending" : "running",
      })
    }
    for (let i = 0; i < 40; i++) {
      putFact(board, {
        key: `fact_${i}`,
        value: `value_${i}_with_some_realistic_length`,
        source_agent: "t",
        task_id: i % 5 === 0 ? `T${(i % 12) + 1}` : undefined,
      })
    }

    const running = board.tasks.find((t) => t.status === "running")!.id
    const handoff = renderHandoff(board, running)
    const status = renderStatus(board, "default")
    const full = JSON.stringify({
      plan: board.plan,
      tasks: board.tasks,
      facts: board.facts,
    })

    expect(handoff.length + status.length).toBeLessThan(full.length * 0.25)
    expect(handoff.length).toBeLessThan(1500)
  })
})

describe("Blackboard — task model field", () => {
  it("rejects model values that are not provider/model", () => {
    const board = getCurrentBoard(emptyRegistry())
    const task = upsertTask(board, {
      id: "T1",
      plan_version: 1,
      title: "t",
      agent: "code",
      status: "pending",
      goal: "g",
      model: "lower-model-poison-v1",
    })
    expect(task.model).toBeUndefined()

    const ok = upsertTask(board, {
      id: "T2",
      title: "t2",
      agent: "code",
      goal: "g",
      model: "xai/grok-4.3",
    })
    expect(ok.model).toBe("xai/grok-4.3")
  })
})

describe("Blackboard — drain hook / handoff / status", () => {
  it("Manager open>0 always gets full DRAIN line (not stub)", () => {
    const open = [
      { id: "T3", agent: "code" },
      { id: "T4", agent: "explore" },
    ]
    const first = renderContextHookText({
      boardId: "agent-fixes",
      planVersion: 1,
      factCount: 5,
      open,
      agentId: "manager",
    })
    const second = renderContextHookText({
      boardId: "agent-fixes",
      planVersion: 1,
      factCount: 5,
      open,
      agentId: "manager",
      compact: true, // even if caller wrongly sets compact, open>0 wins
    })
    for (const text of [first, second]) {
      expect(text).toBeTruthy()
      expect(text!).toContain("DRAIN: open=2 next=T3/code")
      expect(text!).toContain("bus_handoff → subagent")
      expect(text!).toContain("do not ask user to proceed")
      expect(text!).toContain("do not stop")
      expect(text!).not.toMatch(/^bus v\d+ f=\d+ t=\d+$/m)
    }
  })

  it("open=0 compact is short stub only", () => {
    const stub = renderContextHookText({
      boardId: "default",
      planVersion: 2,
      factCount: 3,
      open: [],
      agentId: "manager",
      compact: true,
    })
    expect(stub).toBe("bus v2 f=3 t=0")
  })

  it("Plan worker hook mandates bus_plan_set with tasks[] even before a plan exists", () => {
    const nag = renderContextHookText({
      boardId: "default",
      planVersion: 0,
      factCount: 0,
      open: [],
      agentId: "plan",
    })
    expect(nag).toBeTruthy()
    expect(nag!).toContain("MUST call bus_plan_set")
    expect(nag!).toContain("tasks[]")
    // Manager on fully idle board stays quiet
    expect(
      renderContextHookText({
        boardId: "default",
        planVersion: 0,
        factCount: 0,
        open: [],
        agentId: "manager",
      }),
    ).toBeNull()
  })

  it("code/explore workers are told to finish with bus_task_update until terminal", () => {
    const text = renderContextHookText({
      boardId: "default",
      planVersion: 1,
      factCount: 1,
      open: [{ id: "T1", agent: "code" }],
      agentId: "code",
    })
    expect(text!).toContain("bus_task_update")
    expect(text!).toContain("until terminal")
  })

  it("handoff keeps MANAGER_NEXT and forbids proceed check-in", () => {
    const board = getCurrentBoard(emptyRegistry())
    board.tasks.push({
      id: "T1",
      plan_version: 1,
      title: "t",
      agent: "explore",
      status: "pending",
      goal: "g",
      updated_at: 0,
    })
    const handoff = renderHandoff(board, "T1")
    expect(handoff).toContain("MANAGER_NEXT:")
    expect(handoff).toContain('agent="explore"')
    expect(handoff).toContain("Do not ask the user whether to continue.")
  })

  it("renderStatus includes drain=CONTINUE|IDLE and no-proceed when open", () => {
    const board = getCurrentBoard(emptyRegistry())
    setPlan(board, { goal: "g", actor: "manager" })
    expect(renderStatus(board, "default")).toContain("drain=IDLE")

    upsertTask(board, {
      id: "T1",
      title: "work",
      agent: "code",
      goal: "do it",
      status: "pending",
    })
    const status = renderStatus(board, "default")
    expect(status).toContain("drain=CONTINUE")
    expect(status).toContain("Do not ask the user whether to continue.")
    expect(status).toContain("Next: bus_handoff T1")
  })
})
