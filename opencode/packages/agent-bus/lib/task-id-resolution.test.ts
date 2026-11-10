import { describe, it, expect } from "vitest"
import { emptyBoard, setPlan, getTask, listTasks, updateTask } from "./blackboard.ts"

describe("task id resolution across plan versions", () => {
  it("setPlan drops history rows whose ids collide with the new seed", () => {
    const board = emptyBoard()
    setPlan(board, {
      goal: "first",
      tasks: [{ title: "cron", agent: "explore", goal: "cron work" }],
      actor: "manager",
    })
    const old = getTask(board, "T1")!
    old.status = "done"
    old.result_summary = "old cron done"

    setPlan(board, {
      goal: "second",
      supersede_reason: "new goal",
      tasks: [{ title: "spawn contract", agent: "explore", goal: "verify spawn" }],
      actor: "manager",
    })

    const t1 = getTask(board, "T1")
    expect(t1?.title).toBe("spawn contract")
    expect(t1?.plan_version).toBe(2)
    expect(t1?.status).toBe("pending")

    const listed = listTasks(board)
    expect(listed).toHaveLength(1)
    expect(listed[0]!.title).toBe("spawn contract")
  })

  it("updateTask mutates the active plan row when a stale same-id row exists first", () => {
    const board = emptyBoard()
    board.plan = {
      version: 2,
      goal: "active",
      done_criteria: [],
      blocked_criteria: [],
      updated_at: 1,
      updated_by: "m",
    }
    // Pre-fix shape: stale done T1 before active pending T1
    board.tasks = [
      {
        id: "T1",
        plan_version: 1,
        title: "stale cron",
        agent: "explore",
        status: "done",
        goal: "old",
        updated_at: 1,
      },
      {
        id: "T1",
        plan_version: 2,
        title: "spawn contract",
        agent: "explore",
        status: "pending",
        goal: "verify",
        updated_at: 2,
      },
    ]

    updateTask(board, { id: "T1", status: "running", actor: "m" })
    updateTask(board, {
      id: "T1",
      status: "done",
      result_summary: "spawn ok",
      actor: "m",
    })

    const active = getTask(board, "T1")
    expect(active?.plan_version).toBe(2)
    expect(active?.result_summary).toBe("spawn ok")
    expect(active?.title).toBe("spawn contract")
    const stale = board.tasks.find((t) => t.plan_version === 1 && t.id === "T1")
    expect(stale?.status).toBe("done")
    expect(stale?.result_summary).toBeUndefined()
  })
})
