/**
 * Install-prefix / dev asset resolution for agent-desk.
 *
 * Shared assets (Dockerfile, policy.yaml, driver-config.json, opencode/,
 * user-env.sample) resolve from, in order:
 *   1. $AGENT_DESK_HOME (if set and looks like a share root)
 *   2. exec-path-relative share/agent-desk (installed launcher layout)
 *   3. directory next to the process / exec dir
 *   4. module root (parent of this cli/ — checkout or installed share)
 *
 * Runtime is always `deno run desk.js` (no compiled binary).
 *
 * User secrets live only under XDG config: ~/.config/agent-desk/user-env
 * (or $XDG_CONFIG_HOME/agent-desk/user-env). Never required under the share tree.
 */

import { dirname, fromFileUrl, join } from "jsr:@std/path";

export const PRODUCT = "agent-desk";
export const ENV_HOME = "AGENT_DESK_HOME";
/** Override sandbox image ref (default: agent-desk-sandbox). */
export const ENV_IMAGE = "AGENT_DESK_IMAGE";
/** When truthy (1/true/yes), force local docker build instead of pull/reuse. */
export const ENV_FORCE_REBUILD = "AGENT_DESK_FORCE_REBUILD";

/**
 * Default local/prebuilt sandbox image name (no per-sandbox suffix).
 * @returns {string}
 */
export function defaultSandboxImage() {
	return `${PRODUCT}-sandbox`;
}

/**
 * Resolve image used for `openshell sandbox create --from`.
 * Order: explicit override → $AGENT_DESK_IMAGE → agent-desk-sandbox.
 * @param {string} [override]
 * @returns {string}
 */
export function resolveSandboxImage(override) {
	if (override != null && String(override).trim() !== "") {
		return String(override).trim();
	}
	const fromEnv = Deno.env.get(ENV_IMAGE);
	if (fromEnv != null && fromEnv.trim() !== "") {
		return fromEnv.trim();
	}
	return defaultSandboxImage();
}

/**
 * Whether env requests a forced local image rebuild.
 * @returns {boolean}
 */
export function envForceRebuild() {
	const v = Deno.env.get(ENV_FORCE_REBUILD);
	if (v == null) return false;
	const s = v.trim().toLowerCase();
	return s === "1" || s === "true" || s === "yes" || s === "on";
}

/** Directory containing this module (…/cli). */
function moduleDir() {
	return dirname(fromFileUrl(import.meta.url));
}

/**
 * Dev checkout root when running from source (parent of cli/).
 * @returns {string}
 */
export function devRepoRoot() {
	return dirname(moduleDir());
}

/**
 * XDG config directory for agent-desk (~/.config/agent-desk).
 * @returns {string}
 */
export function configDir() {
	const xdg = Deno.env.get("XDG_CONFIG_HOME");
	if (xdg && xdg.length > 0) {
		return join(xdg, PRODUCT);
	}
	const home = Deno.env.get("HOME");
	if (!home) {
		throw new Error(
			"HOME is unset; cannot resolve ~/.config/agent-desk. Set HOME or XDG_CONFIG_HOME.",
		);
	}
	return join(home, ".config", PRODUCT);
}

/**
 * Canonical path for user secrets / model env (not in the share tree).
 * @returns {string}
 */
export function userEnvPath() {
	return join(configDir(), "user-env");
}

/**
 * @param {string} path
 * @returns {Promise<boolean>}
 */
async function isDir(path) {
	try {
		const st = await Deno.stat(path);
		return st.isDirectory;
	} catch {
		return false;
	}
}

/**
 * @param {string} path
 * @returns {Promise<boolean>}
 */
async function isFile(path) {
	try {
		const st = await Deno.stat(path);
		return st.isFile;
	} catch {
		return false;
	}
}

/**
 * A valid share/asset root must contain the runtime policy + driver config.
 * @param {string} dir
 * @returns {Promise<boolean>}
 */
export async function looksLikeShareRoot(dir) {
	return (
		(await isFile(join(dir, "policy.yaml"))) &&
		(await isFile(join(dir, "driver-config.json")))
	);
}

/**
 * Ordered candidate directories for shared install assets.
 * @returns {string[]}
 */
export function shareRootCandidates() {
	/** @type {string[]} */
	const out = [];

	const productHome = Deno.env.get(ENV_HOME);
	if (productHome && productHome.length > 0) {
		out.push(productHome);
	}

	// Deno binary path is usually useless; keep relative candidates for odd layouts.
	try {
		const execPath = Deno.execPath();
		const execDir = dirname(execPath);
		out.push(join(execDir, "..", "share", PRODUCT));
		out.push(join(execDir, "share", PRODUCT));
		out.push(join(execDir, "share"));
		out.push(execDir);
	} catch {
		// execPath unavailable
	}

	// deno run desk.js: parent of cli/ is checkout root or installed share root
	out.push(devRepoRoot());

	return out;
}

/** @type {string | null} */
let cachedShareRoot = null;

/**
 * Clear cached share root (tests / rare re-resolve).
 */
export function clearShareRootCache() {
	cachedShareRoot = null;
}

/**
 * Resolve the directory that holds Dockerfile, policy.yaml, driver-config.json,
 * opencode/, and user-env.sample. Independent of process cwd.
 * @returns {Promise<string>} absolute path
 */
export async function resolveShareRoot() {
	if (cachedShareRoot) return cachedShareRoot;

	const tried = [];
	for (const candidate of shareRootCandidates()) {
		tried.push(candidate);
		try {
			if (!(await isDir(candidate))) continue;
			const resolved = await Deno.realPath(candidate);
			if (await looksLikeShareRoot(resolved)) {
				cachedShareRoot = resolved;
				return resolved;
			}
		} catch {
			continue;
		}
	}

	throw new Error(
		`Cannot locate agent-desk share assets (need policy.yaml and driver-config.json). ` +
			`Set ${ENV_HOME} to the asset directory, run ./agent-desk from a checkout, ` +
			`or install with make install / scripts/install.sh. Tried: ${tried.join(", ")}`,
	);
}

/**
 * Join path segments onto the resolved share root.
 * @param {...string} parts
 * @returns {Promise<string>}
 */
export async function sharePath(...parts) {
	return join(await resolveShareRoot(), ...parts);
}

/**
 * Legacy repo/share-root user-env (gitignored). Used only for migration.
 * @returns {Promise<string | null>}
 */
async function legacyUserEnvPath() {
	try {
		const root = await resolveShareRoot();
		const legacyPath = join(root, "user-env");
		if (await isFile(legacyPath)) return legacyPath;
	} catch {
		// share root unresolved
	}
	return null;
}

/**
 * True when a user-env file has at least one non-empty KEY_* value.
 * Empty sample seeds (KEY_XAI=) do not count as loaded credentials.
 * @param {string} path
 * @returns {Promise<boolean>}
 */
export async function userEnvHasCredentials(path) {
	try {
		const text = await Deno.readTextFile(path);
		for (const line of text.split("\n")) {
			const trimmed = line.trim();
			if (!trimmed || trimmed.startsWith("#")) continue;
			const eq = trimmed.indexOf("=");
			if (eq === -1) continue;
			const key = trimmed.slice(0, eq).trim();
			const value = trimmed.slice(eq + 1).trim();
			if (key.startsWith("KEY_") && value.length > 0) return true;
		}
		return false;
	} catch {
		return false;
	}
}

/**
 * Resolve the host path for user-env.
 * Prefers XDG ~/.config/agent-desk/user-env when it has credentials; falls back to
 * legacy share-root/user-env for older dev checkouts (and when XDG is an empty
 * sample seed that would shadow real keys). When missing, `path` is still the
 * canonical XDG location so callers can point users at the agent-desk config path.
 *
 * @returns {Promise<{ path: string, missing: boolean, legacy: boolean }>}
 */
export async function resolveUserEnvPath() {
	const canonical = userEnvPath();
	const legacy = await legacyUserEnvPath();
	const xdgExists = await isFile(canonical);

	if (xdgExists && (await userEnvHasCredentials(canonical))) {
		return { path: canonical, missing: false, legacy: false };
	}

	// Empty XDG sample must not shadow a legacy file that still holds keys.
	if (legacy && (await userEnvHasCredentials(legacy))) {
		return { path: legacy, missing: false, legacy: true };
	}

	if (xdgExists) {
		return { path: canonical, missing: false, legacy: false };
	}

	return { path: canonical, missing: true, legacy: false };
}

/**
 * Path to the sample env file in the share tree (may be missing on partial installs).
 * @returns {Promise<string>}
 */
export async function userEnvSamplePath() {
	return await sharePath("user-env.sample");
}

/**
 * @param {string} dest
 * @param {string} source
 */
async function copyUserEnvFile(dest, source) {
	await Deno.copyFile(source, dest);
	try {
		await Deno.chmod(dest, 0o600);
	} catch {
		// chmod may fail on some FS; non-fatal
	}
}

/**
 * First-run / install helper: ensure XDG config dir exists and seed
 * ~/.config/agent-desk/user-env.
 *
 * Order when XDG is missing:
 *   1. legacy share/repo user-env (preserves existing API keys)
 *   2. share user-env.sample (empty KEY_* placeholders)
 *
 * If XDG already exists but has no KEY_* values and legacy still has keys,
 * migrate legacy → XDG once (repairs the empty-sample seed that shadows keys).
 * Never overwrites an XDG file that already holds credentials.
 *
 * @returns {Promise<{ path: string, seeded: boolean, migrated: boolean, missing: boolean, source: string | null }>}
 */
export async function ensureUserEnvSeed() {
	const dest = userEnvPath();
	const legacy = await legacyUserEnvPath();

	try {
		await Deno.mkdir(configDir(), { recursive: true });
	} catch (e) {
		if (!(e instanceof Deno.errors.AlreadyExists)) {
			throw e;
		}
	}

	if (await isFile(dest)) {
		// Repair: empty sample seed left KEY_*= blank while legacy still has keys.
		if (
			!(await userEnvHasCredentials(dest)) &&
			legacy &&
			(await userEnvHasCredentials(legacy))
		) {
			await copyUserEnvFile(dest, legacy);
			return {
				path: dest,
				seeded: false,
				migrated: true,
				missing: false,
				source: legacy,
			};
		}
		return {
			path: dest,
			seeded: false,
			migrated: false,
			missing: false,
			source: null,
		};
	}

	// Prefer legacy keys over blank sample on first seed.
	if (legacy) {
		await copyUserEnvFile(dest, legacy);
		return {
			path: dest,
			seeded: true,
			migrated: true,
			missing: false,
			source: legacy,
		};
	}

	/** @type {string | null} */
	let sample = null;
	try {
		sample = await userEnvSamplePath();
		if (!(await isFile(sample))) sample = null;
	} catch {
		sample = null;
	}

	if (!sample) {
		return {
			path: dest,
			seeded: false,
			migrated: false,
			missing: true,
			source: null,
		};
	}

	await copyUserEnvFile(dest, sample);
	return {
		path: dest,
		seeded: true,
		migrated: false,
		missing: false,
		source: sample,
	};
}

/**
 * Human-readable hint when user-env is absent.
 * @returns {Promise<string>}
 */
export async function missingUserEnvMessage() {
	const dest = userEnvPath();
	let sampleHint = "user-env.sample";
	try {
		const sample = await userEnvSamplePath();
		if (await isFile(sample)) sampleHint = sample;
	} catch {
		// share root may be missing in the same failure mode
	}
	return (
		`no user-env at ${dest}. Copy ${sampleHint} → ${dest} and set MODEL_*/KEY_*. ` +
		`Without it, manager/code agents will not load and subagents will not spawn.`
	);
}
