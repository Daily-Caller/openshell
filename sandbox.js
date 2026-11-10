#!/usr/bin/env -S deno run --allow-read --allow-run

import { dirname, fromFileUrl, join } from "jsr:@std/path";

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

	config.docker.mounts.push({
		type: "bind",
		source: absolutePath,
		target: `/sandbox/${name}`,
		read_only: false,
	});

	// Only mount .git if it exists (avoids bind errors on fresh clones or non-git dirs)
	try {
		await Deno.stat(`${absolutePath}/.git`);
		config.docker.mounts.push({
			type: "bind",
			source: `${absolutePath}/.git`,
			target: `/sandbox/${name}/.git`,
			read_only: true,
		});
	} catch {
		// .git absent — skip the mount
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
	// .gitignore, .git). Missing ones (e.g. skills, prompts, optional .git)
	// are skipped. Host-only mutable state (service.json, cli.json) is never
	// mounted so the image's writable layer stays usable.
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
		".git", // never bind a nested gitdir into the sandbox
	];
	for (const item of opencodeStatic) {
		const source = join(opencodeHost, item);
		// Skip optional paths that are absent on the host (skills, prompts, .git).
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

	const jsonString = JSON.stringify(config);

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
		"policy.yaml",
		"--driver-config-json",
		jsonString,
	];

	for (const line of userEnvLines) {
		const trimmed = line.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const eq = trimmed.indexOf("=");
		if (eq === -1) continue;
		const key = trimmed.slice(0, eq).trim();
		const value = trimmed.slice(eq + 1).trim();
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

	// Create already got --env flags, but the OpenCode *service* daemon keeps its
	// own env map. Push user-env via `opencode service set env`, then restart.
	const warmScript = [
		"set -e",
		"UE=/sandbox/.config/opencode/user-env",
		"if [ -f \"$UE\" ]; then",
		"  while IFS= read -r line || [ -n \"$line\" ]; do",
		"    case \"$line\" in ''|\\#*) continue ;; esac",
		"    case \"$line\" in *=*) ;; *) continue ;; esac",
		"    key=${line%%=*}; val=${line#*=}",
		"    key=$(echo \"$key\" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')",
		"    val=$(echo \"$val\" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')",
		"    [ -z \"$key\" ] || [ -z \"$val\" ] && continue",
		"    opencode service set env \"$key\" \"$val\" >/dev/null || true",
		"  done < \"$UE\"",
		"  set -a; . \"$UE\"; set +a",
		"fi",
		"opencode service stop >/dev/null 2>&1 || true",
		"opencode service start",
		"opencode debug agents 2>/dev/null | grep -q '\"id\": \"manager\"' \\",
		"  || opencode debug agents 2>/dev/null | grep -q '\"id\":\"manager\"' \\",
		"  || { echo \"Warning: manager agent not loaded. Check user-env MODEL_*\" >&2; exit 0; }",
		'echo "OpenCode service ready (manager agent loaded)."',
	].join("\n");

	const warm = await new Deno.Command("openshell", {
		args: [
			"sandbox",
			"exec",
			name,
			"--",
			"bash",
			"-lc",
			warmScript,
		],
		stdin: "null",
		stdout: "inherit",
		stderr: "inherit",
	}).output();
	if (warm.code !== 0) {
		console.error(
			`Warning: could not warm-start OpenCode service in sandbox "${name}" (exit ${warm.code}). ` +
				`Inside the sandbox run:\n` +
				`  set -a && . /sandbox/.config/opencode/user-env && set +a && opencode service restart`,
		);
	}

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
