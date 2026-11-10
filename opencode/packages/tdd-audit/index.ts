/**
 * tdd-audit — OpenCode plugin.
 *
 * Registers the TDD Remediation Protocol skill. Default export is `{ id, setup }`
 * (same shape as other skill plugins on this machine). Do not bundle
 * `@opencode/plugin` under this package’s node_modules — the host supplies it.
 *
 * Also list skills in opencode.json:
 *   "skills": ["./packages/tdd-audit/skills"]
 * or skills.paths — so discovery works if transform is unavailable.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const PACKAGE_ROOT = dirname(fileURLToPath(import.meta.url))
const SKILL_DIR = join(PACKAGE_ROOT, "skills", "tdd-audit")
const SKILL_PATH = join(SKILL_DIR, "SKILL.md")
const PROMPTS_DIR = join(SKILL_DIR, "prompts")
const SKILLS_ROOT = join(PACKAGE_ROOT, "skills")

const SKILL_ID = "tdd-audit"
const DEFAULT_NAME = "TDD Remediation Protocol"
const DEFAULT_DESCRIPTION =
	"Apply Red-Green-Refactor to prove and fix security vulnerabilities (exploit test → patch → regression → hardening)."

type ParsedSkill = {
	name: string
	description: string
	content: string
}

type SkillInfo = {
	id: string
	name: string
	description?: string
	autoinvoke?: boolean
	path: string
	content: string
}

type SkillEditor = {
	list?: () => readonly SkillInfo[]
	get?: (id: string) => SkillInfo | undefined
	add?: (skill: SkillInfo) => void
	update?: (id: string, update: (skill: SkillInfo) => void) => void
	remove?: (id: string) => void
	/** Draft / older runtimes */
	source?: (source: { type: "directory"; path: string }) => void
}

type PluginCtx = {
	skill?: {
		transform: (
			fn: (editor: SkillEditor) => void | Promise<void>,
		) => Promise<unknown> | unknown
	}
}

export function parseSkillMarkdown(raw: string): ParsedSkill {
	const text = raw.replace(/^\uFEFF/, "")
	const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
	if (!match) {
		return {
			name: DEFAULT_NAME,
			description: DEFAULT_DESCRIPTION,
			content: text.trim(),
		}
	}
	const front = match[1]
	const body = text.slice(match[0].length)
	const read = (key: string): string | undefined => {
		const line = front.split(/\r?\n/).find((l) => l.trim().startsWith(key + ":"))
		if (!line) return undefined
		let value = line.slice(line.indexOf(":") + 1).trim()
		if (
			(value.startsWith('"') && value.endsWith('"')) ||
			(value.startsWith("'") && value.endsWith("'"))
		) {
			value = value.slice(1, -1)
		}
		return value || undefined
	}
	return {
		name: read("name") || DEFAULT_NAME,
		description: read("description") || DEFAULT_DESCRIPTION,
		content: body.trim(),
	}
}

function loadMainSkill(): SkillInfo {
	const raw = readFileSync(SKILL_PATH, "utf8")
	const parsed = parseSkillMarkdown(raw)
	return {
		id: SKILL_ID,
		name: parsed.name,
		description: parsed.description,
		path: SKILL_PATH,
		content: parsed.content,
	}
}

function loadPhaseSkills(): SkillInfo[] {
	if (!existsSync(PROMPTS_DIR)) return []
	const names = readdirSync(PROMPTS_DIR).filter((n) => n.endsWith(".md"))
	const out: SkillInfo[] = []
	for (const file of names) {
		const path = join(PROMPTS_DIR, file)
		const raw = readFileSync(path, "utf8")
		const parsed = parseSkillMarkdown(raw)
		const base = file.replace(/\.md$/, "")
		const id = `${SKILL_ID}-${base}`
		const label = base.replace(/-/g, " ")
		const heading = /^#\s+(.+)$/m.exec(parsed.content)?.[1]?.trim()
		const description =
			parsed.description && parsed.description !== DEFAULT_DESCRIPTION
				? parsed.description
				: `TDD Remediation guide: ${label}`
		out.push({
			id,
			name: heading || label,
			description,
			path,
			content: parsed.content,
			autoinvoke: false,
		})
	}
	return out
}

function registerSkills(editor: SkillEditor) {
	if (typeof editor.source === "function") {
		editor.source({ type: "directory", path: SKILLS_ROOT })
		return
	}
	const existing = new Set((editor.list?.() ?? []).map((s) => s.id))
	const main = loadMainSkill()
	if (editor.add && !existing.has(main.id)) {
		editor.add(main)
	}
	if (editor.add) {
		for (const phase of loadPhaseSkills()) {
			if (existing.has(phase.id)) continue
			editor.add(phase)
		}
	}
}

const plugin = {
	id: "tdd-audit",

	async setup(ctx: PluginCtx) {
		if (!existsSync(SKILL_PATH)) {
			console.warn(`[tdd-audit] missing skill file: ${SKILL_PATH}`)
			return
		}
		if (!ctx.skill?.transform) {
			console.warn(
				`[tdd-audit] ctx.skill.transform unavailable; rely on config skills path: ${SKILLS_ROOT}`,
			)
			return
		}
		await ctx.skill.transform((editor) => {
			registerSkills(editor)
		})
	},
}

export default plugin
export { plugin as TddAuditPlugin, SKILL_ID, SKILLS_ROOT }
