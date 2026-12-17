#!/usr/bin/env -S deno run --allow-read --allow-write --allow-run --allow-env

import { dirname, fromFileUrl, join } from "jsr:@std/path";
import { parse as parseYaml, stringify as stringifyYaml } from "jsr:@std/yaml";

async function hasOpenshell() {
	try {
		const cmd = new Deno.Command("which", {
			args: ["openshell"],
			stdout: "null",
			stderr: "null",
		});
		const { code } = await cmd.output();
		return code === 0;
	} catch {
		return false;
	}
}

if (Deno.args.length !== 2) {
	console.error("Usage: sandbox.js <name> <path>");
	Deno.exit(1);
}

const name = Deno.args[0];
const pathArg = Deno.args[1];

if (!(await hasOpenshell())) {
	console.error("openshell not found in PATH. Please install openshell and ensure it is in your PATH.");
	Deno.exit(1);
}

let absolutePath;
try {
	absolutePath = await Deno.realPath(pathArg);
	const info = await Deno.stat(absolutePath);
	if (!info.isDirectory) {
		console.error(`Path is not a directory: ${pathArg}`);
		Deno.exit(1);
	}
} catch (e) {
	if (e instanceof Deno.errors.NotFound) {
		console.error(`Path does not exist: ${pathArg}`);
	} else {
		console.error(e instanceof Error ? e.message : String(e));
	}
	Deno.exit(1);
}

export async function createSandbox(absolutePath, name) {
	let config;
	try {
		const text = await Deno.readTextFile("driver-config.json");
		config = JSON.parse(text);
	} catch (e) {
		throw new Error(e instanceof Error ? e.message : String(e));
	}

	if (!config.docker || !Array.isArray(config.docker.mounts)) {
		throw new Error("Invalid driver-config.json: missing docker.mounts array");
	}

	// Drop doc-only keys (e.g. _comment_*) so the gateway only sees runtime config.
	for (const key of Object.keys(config)) {
		if (key.startsWith("_")) delete config[key];
	}

	config.docker.mounts.push({
		type: "bind",
		source: absolutePath,
		target: `/sandbox/${name}`,
		read_only: false,
	});

	// Nested RO .git bind — primary write control for git metadata inside the
	// sandbox. MUST be pushed strictly AFTER the parent project RW mount above:
	// Docker applies binds in order; the nested read_only overlay is what makes
	// .git non-writable. Do not reorder under the parent or .git is exposed RW
	// via the project mount alone. Supports a .git directory or a .git file
	// (worktree/gitdir pointer) — bind whichever path exists after realPath.
	// Absent .git: skip (no bind error on non-git trees). If .git exists but the
	// RO mount object cannot be built, fail create loudly rather than silently
	// leaving metadata writable through the parent RW bind.
	//
	// Defense-in-depth: when the RO bind is added, also inject the concrete
	// landlock path /sandbox/<name>/.git into a cloned policy.yaml (see below).
	// Do not restore /sandbox/**/.git/** globs — unsupported by NVIDIA schema
	// (removed in dd176d6).
	let gitLandlockPath = null;
	{
		const gitCandidate = join(absolutePath, ".git");
		let gitInfo;
		try {
			gitInfo = await Deno.stat(gitCandidate);
		} catch (e) {
			if (!(e instanceof Deno.errors.NotFound)) throw e;
			// .git absent — skip the mount
		}
		if (gitInfo) {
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
			gitLandlockPath = `/sandbox/${name}/.git`;
			config.docker.mounts.push({
				type: "bind",
				source: gitSource,
				target: gitLandlockPath,
				read_only: true,
			});
		}
	}

	// OpenCode config: do NOT bind-mount the whole host opencode/ directory over
	// /sandbox/.config/opencode/. That path is created in the image as a
	// sandbox-owned writable directory so the runtime can write service.json,
	// cli.json, and themes/ inside the container. A whole-dir bind would hide
	// that writable layer and either force host ownership of those files or
	// make them read-only with the rest of the tree.
	//
	// Instead, bind each listed static item read-only only if the host path
	// exists (agents/, plugins/, themes/, skills/, prompts/, opencode.json,
	// .gitignore, …). Missing ones (e.g. skills, prompts) are skipped.
	// Never bind opencode/.git — this tree is part of the openshell repo, not a
	// nested gitdir/submodule; a nested gitdir must not be mounted here.
	// Host-only mutable state (service.json) is never mounted so the image's
	// writable layer stays usable.
	//
	// Tracked opencode.json (and agents/, packages/, …) bind-mounted read-only.
	const opencodeHost = join(dirname(fromFileUrl(import.meta.url)), "opencode");
	const opencodeTarget = "/sandbox/.config/opencode";
	const opencodeStatic = [
		"agents",
		"plugins",
		"themes",
		"skills",
		"prompts",
		"instructions",
		"packages",
		"opencode.json",
		"cli.json",
		".gitignore",
		// intentionally omit .git — never bind a nested gitdir into opencode config
	];
	for (const item of opencodeStatic) {
		const source = join(opencodeHost, item);
		// Skip optional paths that are absent on the host (skills, prompts, …).
		try {
			await Deno.stat(source);
		} catch (e) {
			if (e instanceof Deno.errors.NotFound) continue;
			throw e;
		}
		config.docker.mounts.push({
			type: "bind",
			source,
			target: `${opencodeTarget}/${item}`,
			read_only: true,
		});
	}

	// Discovery surface (agents + instructions) at every path OpenCode merges:
	//   ~/.config/opencode/     (already mounted above via opencodeStatic)
	//   /sandbox/<project>/.opencode/   (cwd when user runs opencode in the project)
	//   /sandbox/.opencode/             (home-root discovery; must match mounts,
	//                                   not a stale image bake)
	// Do not mount packages/ or opencode.json under project/.opencode — that
	// double-loads plugins ("failed, local" duplicates).
	const discoveryItems = ["agents", "instructions"];
	const discoveryTargets = [
		`/sandbox/${name}/.opencode`,
		"/sandbox/.opencode",
	];
	for (const targetRoot of discoveryTargets) {
		for (const item of discoveryItems) {
			const source = join(opencodeHost, item);
			try {
				await Deno.stat(source);
			} catch (e) {
				if (e instanceof Deno.errors.NotFound) continue;
				throw e;
			}
			config.docker.mounts.push({
				type: "bind",
				source,
				target: `${targetRoot}/${item}`,
				read_only: true,
			});
		}
	}

	// user-env must reach OpenCode *before* the background service resolves
	// opencode.json. Unresolved `{env:MODEL_*}` marks agents.manager/code/… as
	// invalid → manager never loads → no subagent spawns.
	const userEnvPath = join(dirname(fromFileUrl(import.meta.url)), "user-env");
	let userEnvLines = [];
	try {
		const userEnvText = await Deno.readTextFile(userEnvPath);
		userEnvLines = userEnvText.split("\n");
		// Mount the file so warm-start / interactive shells can `source` it.
		config.docker.mounts.push({
			type: "bind",
			source: userEnvPath,
			target: `${opencodeTarget}/user-env`,
			read_only: true,
		});
	} catch (e) {
		if (!(e instanceof Deno.errors.NotFound)) throw e;
		console.error(
			"Warning: no user-env at repo root. Copy user-env.sample → user-env and set MODEL_*/KEY_*. " +
				"Without it, manager/code agents will not load and subagents will not spawn.",
		);
	}

	const dockerSock = "/var/run/docker.sock";
	try {
		await Deno.stat(dockerSock);
		config.docker.mounts.push({
			type: "bind",
			source: dockerSock,
			target: "/var/run/docker.sock",
			read_only: false,
		});
	} catch (e) {
		if (e instanceof Deno.errors.NotFound) {
			console.error(
				`Warning: host ${dockerSock} not found; skipping Docker socket bind. ` +
					`Start the host Docker engine and recreate the sandbox for DooD.`,
			);
		} else {
			throw e;
		}
	}

	const jsonString = JSON.stringify(config);

	// Policy for openshell: static policy.yaml by default. When a nested RO .git
	// mount is present, clone the base policy and append the concrete landlock
	// path /sandbox/<name>/.git to filesystem_policy.read_only (no globs —
	// schema absolute paths only; dd176d6). read_write stays /sandbox.
	const scriptDir = dirname(fromFileUrl(import.meta.url));
	const basePolicyPath = join(scriptDir, "policy.yaml");
	let policyFileForCreate = basePolicyPath;
	if (gitLandlockPath) {
		let policy;
		try {
			const policyText = await Deno.readTextFile(basePolicyPath);
			policy = structuredClone(parseYaml(policyText));
		} catch (e) {
			throw new Error(
				`Failed to load policy.yaml for landlock .git injection: ${
					e instanceof Error ? e.message : String(e)
				}`,
			);
		}
		if (!policy || typeof policy !== "object") {
			throw new Error("policy.yaml did not parse to an object");
		}
		if (!policy.filesystem_policy || typeof policy.filesystem_policy !== "object") {
			policy.filesystem_policy = {};
		}
		const fp = policy.filesystem_policy;
		if (!Array.isArray(fp.read_only)) fp.read_only = [];
		if (!fp.read_only.includes(gitLandlockPath)) {
			fp.read_only.push(gitLandlockPath);
		}
		// Preserve project RW root; never strip /sandbox from read_write.
		if (!Array.isArray(fp.read_write)) fp.read_write = [];
		if (!fp.read_write.includes("/sandbox")) {
			fp.read_write.unshift("/sandbox");
		}
		const generatedPolicyPath = await Deno.makeTempFile({
			prefix: `openshell-policy-${name}-`,
			suffix: ".yaml",
		});
		await Deno.writeTextFile(generatedPolicyPath, stringifyYaml(policy));
		policyFileForCreate = generatedPolicyPath;
	}

	const image = `openshell-sandbox-${name}`;
	const build = await new Deno.Command("docker", {
		args: ["build", "-t", image, "."],
		stdin: "inherit",
		stdout: "inherit",
		stderr: "inherit",
	}).output();
	if (build.code !== 0) Deno.exit(build.code);

	const args = [
		"sandbox",
		"create",
		"--name",
		name,
		"--from",
		image,
		"--expose",
		"9998",
		"--policy",
		policyFileForCreate,
		"--driver-config-json",
		jsonString,
	];

	for (const line of userEnvLines) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=") ) continue;

		const results = trimmed.match(/([^=]+)=(.+)/);
		if(!results) continue;

		const key = results[1];
		const value = results[2];
		if (!key) continue;

		args.push("--env", `${key}=${value}`);
	}

	const cmd = new Deno.Command("openshell", {
		args,
		stdin: "inherit",
		stdout: "inherit",
		stderr: "inherit",
	});

	const { code } = await cmd.output();
	if (code !== 0) return code;

	return 0;
}

export async function sandboxExists(name) {
	const listCmd = new Deno.Command("openshell", {
		args: ["sandbox", "list", "-o", "json"],
		stdout: "piped",
		stderr: "piped",
	});
	const listOutput = await listCmd.output();
	if (listOutput.code !== 0) {
		const errText = new TextDecoder().decode(listOutput.stderr).trim();
		throw new Error(errText || `openshell sandbox list failed with code ${listOutput.code}`);
	}
	const listText = new TextDecoder().decode(listOutput.stdout);
	let sandboxes;
	try {
		sandboxes = JSON.parse(listText);
	} catch {
		return false;
	}
	if (!Array.isArray(sandboxes)) {
		return false;
	}
	return sandboxes.some((s) => s.name === name || s.id === name);
}

try {
	if (await sandboxExists(name)) {
		console.error(`Sandbox "${name}" already exists`);
		Deno.exit(1);
	}
} catch (e) {
	console.error(e instanceof Error ? e.message : String(e));
	Deno.exit(1);
}

try {
	const code = await createSandbox(absolutePath, name);
	Deno.exit(code);
} catch (e) {
	console.error(e instanceof Error ? e.message : String(e));
	Deno.exit(1);
}
