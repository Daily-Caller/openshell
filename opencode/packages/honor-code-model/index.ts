/**
 * honor-code-model — OpenCode plugin.
 *
 * Child (subagent) sessions often inherit the parent session model. This plugin
 * forces the model declared on the agent (opencode.json / agent md) so plan/code
 * use MODEL_PLAN / MODEL_CODE instead of manager's MODEL_MANAGER.
 *
 * Primary path: session.hook("experimental.model.resolve") — runs before each
 * generation and mutates the request model.
 * Backup: session.created → session.switchModel for UI/session selection.
 *
 * Debug: HONOR_CODE_MODEL_DEBUG=1
 */
import { Plugin } from "@opencode/plugin"
import { modelsEqual, normalizeModel, type NormalizedModel } from "./lib/model-normalize.ts"

const LOG = process.env.HONOR_CODE_MODEL_DEBUG === "1"

function log(...args: unknown[]) {
	if (LOG) console.log("[honor-code-model]", ...args)
}

function asRecord(v: unknown): Record<string, unknown> | undefined {
	return v && typeof v === "object" ? (v as Record<string, unknown>) : undefined
}

/** Pull sessionID / parent / agent off v2 event shapes (flat, data, properties, info). */
function sessionCreatedFields(event: unknown): {
	sessionID?: string
	parentID?: string
	agentID?: string
	model?: unknown
} {
	const root = asRecord(event) ?? {}
	const data = asRecord(root.data) ?? {}
	const props = asRecord(root.properties) ?? {}
	const info =
		asRecord(data.info) ??
		asRecord(props.info) ??
		asRecord(root.info) ??
		{}

	const pick = (...keys: string[]): string | undefined => {
		for (const bag of [data, props, info, root]) {
			for (const k of keys) {
				const v = bag[k]
				if (typeof v === "string" && v.length > 0) return v
			}
		}
		return undefined
	}

	const sessionID = pick("sessionID", "id")
	const parentID = pick("parentID")
	const agentID = pick("agent", "agentID")
	const model =
		data.model ?? props.model ?? info.model ?? root.model

	return { sessionID, parentID, agentID, model }
}

function agentModel(agent: unknown): NormalizedModel | undefined {
	if (!agent || typeof agent !== "object") return undefined
	const root = agent as Record<string, unknown>
	const info = (root.data as Record<string, unknown> | undefined) ?? root

	const model =
		info.model ??
		info.modelID ??
		(info.config as Record<string, unknown> | undefined)?.model ??
		(info.settings as Record<string, unknown> | undefined)?.model

	if (!model) return undefined
	return normalizeModel(
		model as string | { providerID: string; modelID?: string; id?: string; model?: string; variant?: string },
	)
}

function toRef(m: NormalizedModel): { providerID: string; id: string; variant?: string } {
	const ref: { providerID: string; id: string; variant?: string } = {
		providerID: m.providerID,
		id: m.id,
	}
	if (m.variant !== undefined) ref.variant = m.variant
	return ref
}

async function desiredModelForAgent(
	ctx: {
		agent: { get: (input: { agentID: string }) => Promise<unknown> }
		config?: { get?: () => Promise<unknown> }
	},
	agentID: string,
): Promise<NormalizedModel | undefined> {
	try {
		const agentResp = await ctx.agent.get({ agentID })
		if (LOG) console.log("[honor-code-model] agent.get", agentID, JSON.stringify(agentResp))
		let desired = agentModel(agentResp)
		if (desired?.id && desired.providerID) return desired

		const cfg = (await ctx.config?.get?.()) as
			| { agents?: Record<string, { model?: unknown }> }
			| undefined
		const entry = cfg?.agents?.[agentID]
		if (entry?.model) {
			desired = normalizeModel(
				entry.model as string | { providerID: string; modelID?: string; id?: string; model?: string },
			)
			if (desired?.id && desired.providerID) return desired
		}
	} catch (err) {
		log("desiredModelForAgent failed", agentID, err)
	}
	return undefined
}

export default Plugin.define({
	id: "honor-code-model",
	async setup(ctx) {
		const disposers: Array<() => void | Promise<void>> = []

		// --- Primary: rewrite model on every agent generation ---
		try {
			const reg = await ctx.session.hook(
				"experimental.model.resolve",
				async (input) => {
					// Only the main agent loop (not title/compaction helpers).
					if (input.kind !== "primary") return
					const agentID = String(input.agent ?? "")
					if (!agentID) return

					const desired = await desiredModelForAgent(ctx, agentID)
					if (!desired?.id || !desired.providerID) {
						log("model.resolve: no agent model", { agentID })
						return
					}

					const current = normalizeModel(
						input.model as {
							providerID: string
							id?: string
							modelID?: string
							model?: string
						},
					)
					if (modelsEqual(current, desired)) {
						log("model.resolve: already correct", { agentID, model: desired })
						return
					}

					log("model.resolve: override", {
						agentID,
						from: current,
						to: desired,
					})
					input.model = toRef(desired)
				},
			)
			disposers.push(() => reg.dispose())
		} catch (err) {
			console.warn(
				"[honor-code-model] experimental.model.resolve hook unavailable:",
				err,
			)
		}

		// --- Backup: switch session model when a child session is created ---
		const controller = new AbortController()
		disposers.push(() => controller.abort())

		void (async () => {
			try {
				for await (const event of ctx.event.subscribe({
					signal: controller.signal,
				})) {
					if (event.type !== "session.created") continue

					const { sessionID, parentID, agentID, model: createdModel } =
						sessionCreatedFields(event)

					log("session.created", { sessionID, parentID, agentID, createdModel })

					// Child sessions have a parent; still try switch when agent is set.
					if (!sessionID) continue
					if (!parentID && !agentID) continue

					try {
						let resolvedAgent = agentID
						let currentModel: NormalizedModel | undefined

						if (createdModel) {
							currentModel = normalizeModel(
								createdModel as string | {
									providerID: string
									id?: string
									modelID?: string
									model?: string
								},
							)
						}

						const info = await ctx.session.get({ sessionID })
						const infoRec = asRecord(info) ?? {}
						resolvedAgent =
							resolvedAgent ??
							(typeof infoRec.agent === "string" ? infoRec.agent : undefined) ??
							(typeof infoRec.agentID === "string" ? infoRec.agentID : undefined)
						if (infoRec.model && !currentModel) {
							currentModel = normalizeModel(
								infoRec.model as string | {
									providerID: string
									id?: string
									modelID?: string
								},
							)
						}

						if (!resolvedAgent) {
							log("skip: no agent on child session", { sessionID })
							continue
						}

						const desired = await desiredModelForAgent(ctx, resolvedAgent)
						if (!desired?.id || !desired.providerID) {
							log("skip: agent has no model", { agent: resolvedAgent })
							continue
						}

						if (currentModel && modelsEqual(currentModel, desired)) {
							log("already on agent model", { sessionID, model: desired })
							continue
						}

						log("switchModel", { sessionID, model: desired })
						await ctx.session.switchModel({
							sessionID,
							model: toRef(desired),
						})
					} catch (err) {
						console.error("[honor-code-model] failed to honor agent model", err)
					}
				}
			} catch (err) {
				if (!controller.signal.aborted) {
					console.error("[honor-code-model] event loop error", err)
				}
			}
		})()

		return async () => {
			for (const d of disposers.splice(0)) {
				await d()
			}
		}
	},
})

export { normalizeModel, modelsEqual } from "./lib/model-normalize.ts"
export type { NormalizedModel } from "./lib/model-normalize.ts"
