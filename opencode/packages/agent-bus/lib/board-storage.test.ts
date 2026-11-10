import { describe, it, expect } from "vitest"
import {
  DEFAULT_BOARD_ID,
  emptyBoard,
  emptyRegistry,
  putFact,
  setPlan,
} from "./blackboard.ts"
import {
  LEGACY_REGISTRY_KEY,
  META_KEY,
  boardDataKey,
  isMetaV2,
  loadRegistryV2,
  saveRegistryV2,
  type PluginStorage,
} from "./board-storage.ts"

function memStorage(initial: Record<string, unknown> = {}): PluginStorage & {
  data: Record<string, unknown>
} {
  const data = { ...initial }
  return {
    data,
    async get(k) {
      return data[k]
    },
    async set(k, v) {
      data[k] = v
    },
  }
}

describe("board storage v2", () => {
  it("saves each board under its own key", async () => {
    const storage = memStorage()
    const registry = emptyRegistry("smoke")
    putFact(registry.boards.smoke!, {
      key: "a",
      value: "1",
      source_agent: "manager",
    })
    registry.boards.parity = emptyBoard()
    putFact(registry.boards.parity, {
      key: "b",
      value: "2",
      source_agent: "manager",
    })

    await saveRegistryV2(storage, registry, ["smoke", "parity"])

    expect(isMetaV2(storage.data[META_KEY])).toBe(true)
    expect((storage.data[META_KEY] as { current: string }).current).toBe("smoke")
    expect(storage.data[boardDataKey("smoke")]).toMatchObject({
      facts: [{ key: "a", value: "1" }],
    })
    expect(storage.data[boardDataKey("parity")]).toMatchObject({
      facts: [{ key: "b", value: "2" }],
    })
    // No legacy blob
    expect(storage.data[LEGACY_REGISTRY_KEY]).toBeUndefined()
  })

  it("writing one board does not rewrite sibling blobs", async () => {
    const storage = memStorage()
    const registry = emptyRegistry("smoke")
    registry.boards.parity = emptyBoard()
    putFact(registry.boards.smoke!, { key: "s", value: "1", source_agent: "m" })
    putFact(registry.boards.parity, { key: "p", value: "1", source_agent: "m" })
    await saveRegistryV2(storage, registry, ["smoke", "parity"])

    const parityBlob = JSON.stringify(storage.data[boardDataKey("parity")])

    // Only dirty smoke
    putFact(registry.boards.smoke!, { key: "s", value: "2", source_agent: "m" })
    await saveRegistryV2(storage, registry, ["smoke"])

    expect(JSON.stringify(storage.data[boardDataKey("parity")])).toBe(parityBlob)
    expect(storage.data[boardDataKey("smoke")]).toMatchObject({
      facts: [{ key: "s", value: "2" }],
    })
  })

  it("migrates legacy registry blob on first load", async () => {
    const legacy = emptyRegistry("old-proj")
    setPlan(legacy.boards["old-proj"]!, {
      goal: "legacy goal",
      tasks: [{ title: "t", agent: "explore", goal: "g" }],
      actor: "manager",
    })
    const storage = memStorage({
      [LEGACY_REGISTRY_KEY]: {
        current: "old-proj",
        boards: {
          "old-proj": legacy.boards["old-proj"],
          default: emptyBoard(),
        },
      },
    })

    const loaded = await loadRegistryV2(storage)
    expect(loaded.current).toBe("old-proj")
    expect(loaded.boards["old-proj"]?.plan?.goal).toBe("legacy goal")
    expect(isMetaV2(storage.data[META_KEY])).toBe(true)
    expect(storage.data[boardDataKey("old-proj")]).toBeDefined()
    expect(storage.data[boardDataKey(DEFAULT_BOARD_ID)]).toBeDefined()
  })

  it("encodes board ids that contain slashes", async () => {
    const storage = memStorage()
    const id = "path/to/project"
    const registry = emptyRegistry(id)
    await saveRegistryV2(storage, registry, [id])
    expect(storage.data[boardDataKey(id)]).toBeDefined()
    expect(boardDataKey(id)).toBe(
      `agent-bus/v2/boards/${encodeURIComponent(id)}`,
    )
    const loaded = await loadRegistryV2(storage)
    expect(loaded.current).toBe(id)
    expect(loaded.boards[id]).toBeDefined()
  })
})
