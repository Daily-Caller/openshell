/**
 * docker — thin OpenCode plugin; registers skill id `docker` (DooD).
 * No codemode tools — agents use shell → /usr/bin/docker.
 */
import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const PACKAGE_ROOT = dirname(fileURLToPath(import.meta.url))
const SKILLS_ROOT = join(PACKAGE_ROOT, "skills")
const SKILL_DIR = join(SKILLS_ROOT, "docker")
const SKILL_PATH = join(SKILL_DIR, "SKILL.md")

const SKILL_ID = "docker"
const DEFAULT_NAME = "Docker"
const DEFAULT_DESCRIPTION =
	"Docker-outside-of-Docker (DooD) on the openshell desk — safety and preferred docker CLI usage."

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
}

const plugin = {
	id: "docker",

	async setup(ctx: PluginCtx) {
		if (!existsSync(SKILL_PATH)) {
			console.warn(`[docker] missing skill file: ${SKILL_PATH}`)
			return
		}
		if (!ctx.skill?.transform) {
			console.warn(
				`[docker] ctx.skill.transform unavailable; rely on config skills path: ${SKILLS_ROOT}`,
			)
			return
		}
		await ctx.skill.transform((editor) => {
			registerSkills(editor)
		})
	},
}

export default plugin
export { plugin as DockerPlugin, SKILL_ID, SKILLS_ROOT }
