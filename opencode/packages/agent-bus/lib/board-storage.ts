/**
 * Per-board plugin storage layout (v2).
 *
 * Keys:
 *   agent-bus/v2/meta              → { version: 2, current, boards: string[] }
 *   agent-bus/v2/boards/<id>       → Board JSON (id URI-encoded)
 *
 * Legacy single-blob `agent-bus/board` (full BoardRegistry) migrates on first read.
 *
 * Sibling boards no longer share one write blob: mutating smoke-desk cannot
 * clobber parity by rewriting the whole registry.
 */

import {
  DEFAULT_BOARD_ID,
  boardToJson,
  emptyBoard,
  emptyRegistry,
  parseBoard,
  parseRegistry,
  type Board,
  type BoardRegistry,
} from "./blackboard.ts"

export const LEGACY_REGISTRY_KEY = "agent-bus/board"
export const META_KEY = "agent-bus/v2/meta"

export type BusMetaV2 = {
  version: 2
  current: string
  /** Known board ids (storage inventory). */
  boards: string[]
}

export type PluginStorage = {
  get: (k: string) => Promise<unknown>
  set: (k: string, v: unknown) => Promise<void>
}

/** Storage key for one board. Ids may contain `/`; encode path segment. */
export function boardDataKey(id: string): string {
  const safe = encodeURIComponent((id ?? "").trim() || DEFAULT_BOARD_ID)
  return `agent-bus/v2/boards/${safe}`
}

export function isMetaV2(value: unknown): value is BusMetaV2 {
  if (value === null || typeof value !== "object") return false
  const m = value as Record<string, unknown>
  return (
    m.version === 2 &&
    typeof m.current === "string" &&
    Array.isArray(m.boards) &&
    m.boards.every((x) => typeof x === "string")
  )
}

export function metaFromRegistry(registry: BoardRegistry): BusMetaV2 {
  const boards = Object.keys(registry.boards)
    .map((id) => id.trim())
    .filter(Boolean)
    .sort()
  let current = (registry.current ?? "").trim() || DEFAULT_BOARD_ID
  if (!boards.includes(current)) {
    boards.push(current)
    boards.sort()
  }
  return { version: 2, current, boards }
}

async function readBoard(storage: PluginStorage, id: string): Promise<Board> {
  const raw = await storage.get(boardDataKey(id))
  if (raw == null) return emptyBoard()
  return parseBoard(raw)
}

async function writeBoard(
  storage: PluginStorage,
  id: string,
  board: Board,
): Promise<void> {
  await storage.set(boardDataKey(id), boardToJson(board) as never)
}

async function writeMeta(
  storage: PluginStorage,
  registry: BoardRegistry,
): Promise<void> {
  await storage.set(META_KEY, metaFromRegistry(registry) as never)
}

/**
 * Persist registry in v2 layout. `dirtyIds` limits which board blobs are written
 * (meta always written). Empty dirty → write current only.
 */
export async function saveRegistryV2(
  storage: PluginStorage,
  registry: BoardRegistry,
  dirtyIds?: Iterable<string>,
): Promise<void> {
  const dirty = new Set<string>()
  if (dirtyIds) {
    for (const id of dirtyIds) {
      const t = id?.trim()
      if (t) dirty.add(t)
    }
  }
  if (dirty.size === 0) dirty.add(registry.current || DEFAULT_BOARD_ID)

  // Ensure every dirty id exists on the registry map.
  for (const id of dirty) {
    if (!registry.boards[id]) registry.boards[id] = emptyBoard()
  }

  await writeMeta(storage, registry)
  for (const id of dirty) {
    await writeBoard(storage, id, registry.boards[id]!)
  }
}

async function loadFromMeta(
  storage: PluginStorage,
  meta: BusMetaV2,
): Promise<BoardRegistry> {
  const boards: Record<string, Board> = {}
  const ids = meta.boards.length
    ? meta.boards
    : [meta.current || DEFAULT_BOARD_ID]
  for (const rawId of ids) {
    const id = rawId.trim()
    if (!id) continue
    boards[id] = await readBoard(storage, id)
  }
  let current = (meta.current || "").trim() || DEFAULT_BOARD_ID
  if (!boards[current]) {
    boards[current] = emptyBoard()
  }
  return { current, boards }
}

/**
 * Load registry: prefer v2 keys; else migrate legacy blob once.
 */
export async function loadRegistryV2(
  storage: PluginStorage,
): Promise<BoardRegistry> {
  const metaRaw = await storage.get(META_KEY)
  if (isMetaV2(metaRaw)) {
    return loadFromMeta(storage, metaRaw)
  }

  const legacy = await storage.get(LEGACY_REGISTRY_KEY)
  if (legacy != null) {
    const registry = parseRegistry(legacy)
    // Full write of all boards on migrate so v2 is complete.
    await saveRegistryV2(storage, registry, Object.keys(registry.boards))
    return registry
  }

  return emptyRegistry()
}
