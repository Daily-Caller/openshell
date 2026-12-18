/**
 * Pure / hermetic helpers for project bind mounts and landlock policy injection.
 * Used by buildSandboxConfig and unit tests (no docker/openshell required).
 *
 * Mount order contract (Docker applies binds in order):
 *   1. parent project RW bind at /sandbox/<name>
 *   2. nested RO .git bind at /sandbox/<name>/.git (when present)
 */

import { join } from "jsr:@std/path";

/**
 * Concrete landlock path for nested .git inside the sandbox.
 * @param {string} name sandbox / mount name
 * @returns {string}
 */
export function gitLandlockPathFor(name) {
	return `/sandbox/${name}/.git`;
}

/**
 * RW host project bind mount entry.
 * @param {string} hostSource absolute host project directory
 * @param {string} name sandbox / mount name
 * @returns {{ type: "bind", source: string, target: string, read_only: false }}
 */
export function projectRwBindMount(hostSource, name) {
	return {
		type: "bind",
		source: hostSource,
		target: `/sandbox/${name}`,
		read_only: false,
	};
}

/**
 * Nested RO .git bind mount entry (caller supplies resolved host source).
 * @param {string} gitSource absolute resolved .git path (dir or gitdir file)
 * @param {string} name sandbox / mount name
 * @returns {{ type: "bind", source: string, target: string, read_only: true }}
 */
export function nestedGitRoBindMount(gitSource, name) {
	return {
		type: "bind",
		source: gitSource,
		target: gitLandlockPathFor(name),
		read_only: true,
	};
}

/**
 * Resolve optional nested RO .git bind for a host project tree.
 * - Absent .git → null (skip; no bind error on non-git trees)
 * - Directory or file (.git gitdir pointer) → mount + landlock path
 * - Exists but neither file nor dir, or realPath fails → throw (fail loud)
 *
 * @param {string} absolutePath host project directory
 * @param {string} name sandbox / mount name
 * @returns {Promise<{ mount: { type: "bind", source: string, target: string, read_only: true }, landlockPath: string } | null>}
 */
export async function resolveNestedGitRoBind(absolutePath, name) {
	const gitCandidate = join(absolutePath, ".git");
	let gitInfo;
	try {
		gitInfo = await Deno.stat(gitCandidate);
	} catch (e) {
		if (e instanceof Deno.errors.NotFound) return null;
		throw e;
	}

	if (!gitInfo.isDirectory && !gitInfo.isFile) {
		throw new Error(
			`Host .git exists but is neither a directory nor a file; refusing RO bind and refusing silent RW exposure via parent mount: ${gitCandidate}`,
		);
	}

	let gitSource;
	try {
		gitSource = await Deno.realPath(gitCandidate);
	} catch (e) {
		throw new Error(
			`Host .git exists but could not resolve real path for nested RO bind (create would leave .git RW via parent): ${gitCandidate}: ${
				e instanceof Error ? e.message : String(e)
			}`,
		);
	}

	const landlockPath = gitLandlockPathFor(name);
	return {
		mount: nestedGitRoBindMount(gitSource, name),
		landlockPath,
	};
}

/**
 * Push project RW mount, then optional nested RO .git, onto a mounts array.
 * Order is part of the security contract — do not reorder.
 *
 * @param {object[]} mounts
 * @param {object} projectMount
 * @param {object | null | undefined} gitMount
 * @returns {object[]} the same mounts array
 */
export function pushProjectMounts(mounts, projectMount, gitMount) {
	mounts.push(projectMount);
	if (gitMount) mounts.push(gitMount);
	return mounts;
}

/**
 * Build the ordered project + optional .git mount pair (array of 1 or 2).
 * @param {string} hostSource
 * @param {string} name
 * @param {{ mount: object, landlockPath: string } | null} gitResolved
 * @returns {object[]}
 */
export function buildProjectMountArray(hostSource, name, gitResolved) {
	/** @type {object[]} */
	const mounts = [];
	pushProjectMounts(
		mounts,
		projectRwBindMount(hostSource, name),
		gitResolved?.mount ?? null,
	);
	return mounts;
}

/**
 * Inject concrete .git landlock path into a policy object's filesystem_policy.
 * Returns a deep clone; does not mutate the input. Ensures /sandbox stays in
 * read_write. No globs — NVIDIA schema is absolute paths only.
 *
 * @param {object} policy parsed policy.yaml object
 * @param {string} gitLandlockPath e.g. /sandbox/mybox/.git
 * @returns {object}
 */
export function injectGitLandlockReadOnly(policy, gitLandlockPath) {
	if (!policy || typeof policy !== "object") {
		throw new Error("policy did not parse to an object");
	}
	const out = structuredClone(policy);
	if (!out.filesystem_policy || typeof out.filesystem_policy !== "object") {
		out.filesystem_policy = {};
	}
	const fp = out.filesystem_policy;
	if (!Array.isArray(fp.read_only)) fp.read_only = [];
	if (!fp.read_only.includes(gitLandlockPath)) {
		fp.read_only.push(gitLandlockPath);
	}
	// Preserve project RW root; never strip /sandbox from read_write.
	if (!Array.isArray(fp.read_write)) fp.read_write = [];
	if (!fp.read_write.includes("/sandbox")) {
		fp.read_write.unshift("/sandbox");
	}
	return out;
}
