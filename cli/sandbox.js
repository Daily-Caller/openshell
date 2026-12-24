#!/usr/bin/env -S deno run --allow-read --allow-write --allow-run --allow-env

import { join } from "jsr:@std/path";
import { parse as parseYaml, stringify as stringifyYaml } from "jsr:@std/yaml";
import {
	configDir,
	envForceRebuild,
	missingUserEnvMessage,
	resolveSandboxImage,
	resolveShareRoot,
	resolveUserEnvPath,
} from "./paths.js";

export {
	defaultSandboxImage,
	ENV_FORCE_REBUILD,
	ENV_IMAGE,
	envForceRebuild,
	resolveSandboxImage,
	configDir,
	ensureUserEnvSeed,
	resolveShareRoot,
	resolveUserEnvPath,
	sharePath,
	userEnvPath,
} from "./paths.js";

/**
 * Persist host paths for a sandbox (diagnostics / tooling). Project is a live
 * host bind — no volume copy-back on session end.
 * @param {string} name
 * @param {{ projectHost: string }} paths
 */
export async function writeDeskSessionMeta(name, paths) {
	const dir = join(configDir(), "sessions");
	await Deno.mkdir(dir, { recursive: true });
	const body = JSON.stringify(
		{
			name,
			projectHost: paths.projectHost,
			updatedAt: Date.now(),
		},
		null,
		2,
	) + "\n";
	await Deno.writeTextFile(join(dir, `${name}.json`), body);
}

/**
 * @param {string} name
 * @returns {Promise<{ name: string, projectHost: string } | null>}
 */
export async function readDeskSessionMeta(name) {
	try {
		const text = await Deno.readTextFile(
			join(configDir(), "sessions", `${name}.json`),
		);
		const j = JSON.parse(text);
		if (!j || typeof j.projectHost !== "string") return null;
		return {
			name: j.name || name,
			projectHost: j.projectHost,
		};
	} catch (e) {
		if (e instanceof Deno.errors.NotFound) return null;
		throw e;
	}
}

/**
 * Project data plane is a live host bind — no volume copy-back.
 * Kept as a meta-only no-op so older callers remain harmless.
 *
 * @param {string} name
 * @param {{ projectHost?: string }} [override]
 * @returns {Promise<{ ok: boolean, projectHost?: string, message?: string }>}
 */
export async function syncDeskSessionToHost(name, override = {}) {
	const meta = await readDeskSessionMeta(name);
	const projectHost = override.projectHost || meta?.projectHost ||
		Deno.env.get("AGENT_DESK_SYNC_PROJECT") || undefined;
	return {
		ok: true,
		projectHost,
		message: projectHost
			? `project is a live host bind at ${projectHost}; no copy-back`
			: `no session meta for sandbox "${name}"; no copy-back needed`,
	};
}

export async function hasOpenshell() {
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

/**
 * Resolve a host project path to an absolute directory.
 * @returns {Promise<string>}
 */
export async function resolveProjectPath(pathArg) {
	try {
		const absolutePath = await Deno.realPath(pathArg);
		const info = await Deno.stat(absolutePath);
		if (!info.isDirectory) {
			throw new Error(`Path is not a directory: ${pathArg}`);
		}
		return absolutePath;
	} catch (e) {
		if (e instanceof Deno.errors.NotFound) {
			throw new Error(`Path does not exist: ${pathArg}`);
		}
		throw e instanceof Error ? e : new Error(String(e));
	}
}

/**
 * Docker volume name for a desk sandbox role (opencode / user-env share seeds).
 * Project uses a live host bind (not a volume). Legacy `project` role names are
 * still removed best-effort on delete.
 * @param {string} sandboxName
 * @param {string} role
 * @returns {string}
 */
export function deskVolumeName(sandboxName, role) {
	return `agent-desk-${sandboxName}-${role}`;
}

/**
 * RW bind mount for the host project directory at `/sandbox/<name>`.
 * @param {string} absolutePath resolved host project directory
 * @param {string} name sandbox name
 * @returns {{ type: "bind", source: string, target: string, read_only: false }}
 */
export function projectBindMount(absolutePath, name) {
	return {
		type: "bind",
		source: absolutePath,
		target: `/sandbox/${name}`,
		read_only: false,
	};
}

/**
 * Nested RO `.git` bind. Caller must push this *after* {@link projectBindMount}
 * so Docker's ordered binds overlay RO on the parent RW tree.
 * @param {string} gitSource resolved host `.git` path (dir or gitfile)
 * @param {string} name sandbox name
 * @returns {{ type: "bind", source: string, target: string, read_only: true }}
 */
export function nestedGitBindMount(gitSource, name) {
	return {
		type: "bind",
		source: gitSource,
		target: `/sandbox/${name}/.git`,
		read_only: true,
	};
}

/**
 * Landlock target path for nested RO `.git` inside the sandbox.
 * @param {string} name
 * @returns {string}
 */
export function gitLandlockTarget(name) {
	return `/sandbox/${name}/.git`;
}

/**
 * Clone policy and ensure `gitLandlockPath` is listed under
 * `filesystem_policy.read_only`. Preserves `/sandbox` on `read_write`.
 * Pure helper (no I/O) for unit tests.
 *
 * @param {object} policy parsed policy.yaml object
 * @param {string} gitLandlockPath absolute sandbox path e.g. `/sandbox/foo/.git`
 * @returns {object} deep-cloned policy with injection applied
 */
export function injectGitLandlockReadOnly(policy, gitLandlockPath) {
	if (!gitLandlockPath || typeof gitLandlockPath !== "string") {
		throw new Error("gitLandlockPath must be a non-empty string");
	}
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

/**
 * Resolve a nested RO `.git` bind for the host project, or `null` when absent.
 * Fail-loud if `.git` exists but the RO mount object cannot be built (would
 * leave metadata writable through the parent RW project bind).
 *
 * @param {string} absolutePath host project directory
 * @param {string} name sandbox name
 * @returns {Promise<{ mount: ReturnType<typeof nestedGitBindMount>, gitLandlockPath: string } | null>}
 */
export async function resolveNestedGitBind(absolutePath, name) {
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
	const gitLandlockPath = gitLandlockTarget(name);
	return {
		mount: nestedGitBindMount(gitSource, name),
		gitLandlockPath,
	};
}

/**
 * Load base policy.yaml; when `gitLandlockPath` is set, write a temp clone with
 * that concrete path injected into `filesystem_policy.read_only`.
 *
 * @param {string} basePolicyPath
 * @param {string} name sandbox name (temp file prefix)
 * @param {string | null} gitLandlockPath
 * @returns {Promise<{ policyPath: string, generated: boolean }>}
 */
export async function resolvePolicyFileForCreate(
	basePolicyPath,
	name,
	gitLandlockPath,
) {
	if (!gitLandlockPath) {
		return { policyPath: basePolicyPath, generated: false };
	}
	let policy;
	try {
		const policyText = await Deno.readTextFile(basePolicyPath);
		policy = parseYaml(policyText);
	} catch (e) {
		throw new Error(
			`Failed to load policy.yaml for landlock .git injection: ${
				e instanceof Error ? e.message : String(e)
			}`,
		);
	}
	const injected = injectGitLandlockReadOnly(policy, gitLandlockPath);
	const generatedPolicyPath = await Deno.makeTempFile({
		prefix: `openshell-policy-${name}-`,
		suffix: ".yaml",
	});
	await Deno.writeTextFile(generatedPolicyPath, stringifyYaml(injected));
	return { policyPath: generatedPolicyPath, generated: true };
}

/**
 * @param {string[]} excludes basename or relative path segments for rsync --exclude
 * @returns {string} shell-safe rsync exclude flags
 */
function rsyncExcludeFlags(excludes) {
	return excludes
		.map((e) => {
			const name = String(e).replace(/[^a-zA-Z0-9._/*?-]/g, "");
			return name ? `--exclude ${name}` : "";
		})
		.filter(Boolean)
		.join(" ");
}

/**
 * Create (or recreate) a docker volume and copy hostPath into it.
 * Used for opencode share + user-env only — the project tree is a live host bind.
 * @param {string} volumeName
 * @param {string} hostPath absolute file or directory
 * @param {{ fileName?: string, excludes?: string[] }} [opts]
 *   fileName: when hostPath is a file, copy as this name under the volume root.
 *   excludes: optional rsync --exclude names (opencode/user-env seeds only).
 * @returns {Promise<void>}
 */
export async function seedDockerVolumeFromHost(volumeName, hostPath, opts = {}) {
	const st = await Deno.stat(hostPath);
	const excludes = Array.isArray(opts.excludes) ? opts.excludes : [];
	const rm = await new Deno.Command("docker", {
		args: ["volume", "rm", "-f", volumeName],
		stdout: "null",
		stderr: "null",
	}).output();
	void rm;
	const create = await new Deno.Command("docker", {
		args: ["volume", "create", volumeName],
		stdout: "piped",
		stderr: "piped",
	}).output();
	if (create.code !== 0) {
		const err = new TextDecoder().decode(create.stderr).trim();
		throw new Error(
			`docker volume create ${volumeName} failed: ${err || create.code}`,
		);
	}

	/** @type {string[]} */
	let runArgs;
	// Own as sandbox uid/gid 998 so openshell workload can write the volume.
	const own = "chown -R 998:998 /vol && chmod -R u+rwX,go+rX /vol";
	if (st.isFile) {
		const destName = opts.fileName || hostPath.split("/").pop() || "file";
		// Mount parent dir and copy the single file to volume root.
		const parent = hostPath.slice(0, hostPath.lastIndexOf("/")) || "/";
		const base = hostPath.slice(hostPath.lastIndexOf("/") + 1);
		runArgs = [
			"run",
			"--rm",
			"-v",
			`${volumeName}:/vol`,
			"-v",
			`${parent}:/src:ro`,
			"alpine:3.20",
			"sh",
			"-c",
			`cp -a /src/${base} /vol/${destName} && ${own}`,
		];
	} else {
		const ex = rsyncExcludeFlags(excludes);
		const seedCmd = excludes.length > 0
			? `apk add --no-cache rsync >/dev/null && rsync -a --no-owner --no-group ${ex} /src/ /vol/ && ${own}`
			: `cp -a /src/. /vol/ && ${own}`;
		runArgs = [
			"run",
			"--rm",
			"-v",
			`${volumeName}:/vol`,
			"-v",
			`${hostPath}:/src:ro`,
			"alpine:3.20",
			"sh",
			"-c",
			seedCmd,
		];
	}
	const copy = await new Deno.Command("docker", {
		args: runArgs,
		stdout: "inherit",
		stderr: "inherit",
	}).output();
	if (copy.code !== 0) {
		throw new Error(
			`failed to seed docker volume ${volumeName} from ${hostPath} (exit ${copy.code})`,
		);
	}
}

/**
 * Remove desk volumes for a sandbox (best-effort).
 * Includes legacy `agent-desk-*-project` names from the old volume data plane,
 * plus opencode / user-env share volumes that still seed+materialize.
 * @param {string} sandboxName
 * @returns {Promise<void>}
 */
export async function removeDeskVolumes(sandboxName) {
	for (const role of [
		"project",
		"opencode",
		"opencode-agents",
		"opencode-instructions",
		"user-env",
	]) {
		await new Deno.Command("docker", {
			args: ["volume", "rm", "-f", deskVolumeName(sandboxName, role)],
			stdout: "null",
			stderr: "null",
		}).output();
	}
}

/**
 * Build docker mounts + env flags for desk launch.
 * Does not run docker build or openshell.
 *
 * Project: live host bind RW at `/sandbox/<name>`, plus nested RO `.git` when
 * present (order: parent then git). Gateway needs `enable_bind_mounts = true`.
 * OpenCode share + user-env: still seed docker volumes then materialize (do not
 * bind-mount entire host opencode/ over `.config`).
 *
 * @param {string} absolutePath host project directory
 * @param {string} name sandbox / mount name
 * @returns {Promise<{
 *   config: object,
 *   userEnvLines: string[],
 *   userEnvPath: string | null,
 *   missingUserEnv: boolean,
 *   gitLandlockPath: string | null,
 *   policyPath: string,
 * }>}
 */
export async function buildSandboxConfig(absolutePath, name) {
	const shareRoot = await resolveShareRoot();

	let config;
	try {
		const text = await Deno.readTextFile(join(shareRoot, "driver-config.json"));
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

	console.error(
		`agent-desk: binding host project into sandbox "${name}" (RW + nested RO .git when present) …`,
	);

	// Project tree → live host bind (RW). Nested RO .git MUST be pushed after.
	config.docker.mounts.push(projectBindMount(absolutePath, name));

	// Nested RO .git bind — primary write control for git metadata inside the
	// sandbox. MUST be pushed strictly AFTER the parent project RW mount above:
	// Docker applies binds in order; the nested read_only overlay is what makes
	// .git non-writable. Do not reorder under the parent or .git is exposed RW
	// via the project mount alone. Supports a .git directory or a .git file
	// (worktree/gitdir pointer). Absent .git: skip. If .git exists but the RO
	// mount cannot be built, fail create loudly rather than silent RW exposure.
	const nestedGit = await resolveNestedGitBind(absolutePath, name);
	/** @type {string | null} */
	let gitLandlockPath = null;
	if (nestedGit) {
		gitLandlockPath = nestedGit.gitLandlockPath;
		config.docker.mounts.push(nestedGit.mount);
	}

	// OpenCode share tree: seed once into a volume, mount the needed subtrees.
	// Avoid bind-mounting host opencode/ over .config — keep seed+materialize so
	// service.json stays writable and `{env:MODEL_*}` agents load.
	// Never bind opencode/.git — this tree is desk assets, not a nested gitdir.
	const opencodeHost = join(shareRoot, "opencode");
	const opencodeVolume = deskVolumeName(name, "opencode");
	await seedDockerVolumeFromHost(opencodeVolume, opencodeHost);
	// Mount the seeded opencode volume at a side path, then materialize into the
	// writable image layer under /sandbox/.config/opencode (and discovery dirs).
	// Direct volume mounts on .config/opencode would hide service.json.
	config.docker.mounts.push({
		type: "volume",
		source: opencodeVolume,
		target: "/sandbox/.opencode-share",
		read_only: true,
	});

	// user-env → volume file (also injected via create --env).
	const userEnv = await resolveUserEnvPath();
	let userEnvLines = [];
	const missingUserEnv = userEnv.missing;
	/** @type {string | null} */
	let resolvedUserEnvPath = null;
	if (!missingUserEnv) {
		const userEnvText = await Deno.readTextFile(userEnv.path);
		userEnvLines = userEnvText.split("\n");
		resolvedUserEnvPath = userEnv.path;
		const userEnvVolume = deskVolumeName(name, "user-env");
		await seedDockerVolumeFromHost(userEnvVolume, userEnv.path, {
			fileName: "user-env",
		});
		config.docker.mounts.push({
			type: "volume",
			source: userEnvVolume,
			target: "/sandbox/.user-env-share",
			read_only: true,
		});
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

	// Policy: base policy.yaml, or temp clone with concrete .git landlock RO path.
	const basePolicyPath = join(shareRoot, "policy.yaml");
	const { policyPath } = await resolvePolicyFileForCreate(
		basePolicyPath,
		name,
		gitLandlockPath,
	);

	return {
		config,
		userEnvLines,
		userEnvPath: resolvedUserEnvPath,
		missingUserEnv,
		gitLandlockPath,
		policyPath,
	};
}

/**
 * Bash script body for materializeOpenCodeConfig (no sandbox name).
 * Writes only to CFG (/sandbox/.config/opencode) and /sandbox/.opencode.
 * Never touches /sandbox/<name>/.opencode (live project bind).
 * Exported so unit tests can assert destinations without running openshell.
 * @returns {string}
 */
export function buildMaterializeOpenCodeScript() {
	return [
		"set -e",
		"SHARE=/sandbox/.opencode-share",
		"CFG=/sandbox/.config/opencode",
		// Discovery dirs OpenCode reads — never /sandbox/<project>/.opencode
		// (that path is the live host project bind and must stay untouched).
		'mkdir -p "$CFG" /sandbox/.opencode',
		'if [ -d "$SHARE" ]; then',
		'  for item in agents plugins themes skills prompts instructions packages opencode.json cli.json AGENTS.md .gitignore; do',
		'    if [ -e "$SHARE/$item" ]; then',
		'      rm -rf "$CFG/$item"',
		'      cp -a "$SHARE/$item" "$CFG/$item"',
		"    fi",
		"  done",
		'  for item in agents instructions; do',
		'    if [ -e "$SHARE/$item" ]; then',
		'      rm -rf /sandbox/.opencode/$item 2>/dev/null || true',
		'      cp -a "$SHARE/$item" /sandbox/.opencode/$item',
		"    fi",
		"  done",
		"fi",
		"if [ -f /sandbox/.user-env-share/user-env ]; then",
		'  cp -a /sandbox/.user-env-share/user-env "$CFG/user-env"',
		'  chmod 600 "$CFG/user-env" || true',
		"fi",
		'chmod -R u+rwX,go+rX "$CFG" /sandbox/.opencode 2>/dev/null || true',
		'test -f "$CFG/opencode.json"',
		'test -f "$CFG/user-env" || test ! -d /sandbox/.user-env-share',
		'echo "OpenCode config materialized under $CFG and /sandbox/.opencode"',
		'ls -la "$CFG" | head -20',
	].join("\n");
}

/**
 * Copy seeded share volumes (opencode + user-env) into image-layer paths
 * OpenCode reads: /sandbox/.config/opencode and /sandbox/.opencode only.
 * Runs inside the sandbox after create / on connect. Never writes under
 * /sandbox/<name>/ (live project bind); project + RO .git mounts are unchanged.
 * @param {string} name sandbox name for `openshell sandbox exec -n`
 * @returns {Promise<number>}
 */
export async function materializeOpenCodeConfig(name) {
	const script = buildMaterializeOpenCodeScript();

	const out = await new Deno.Command("openshell", {
		args: [
			"sandbox",
			"exec",
			"-n",
			name,
			"--",
			"bash",
			"-lc",
			script,
		],
		stdin: "null",
		stdout: "inherit",
		stderr: "inherit",
	}).output();
	if (out.code !== 0) {
		console.error(
			`Warning: could not materialize OpenCode config in sandbox "${name}" (exit ${out.code}).`,
		);
	}
	return out.code;
}

/**
 * @typedef {object} CreateSandboxOptions
 * @property {boolean} [tty] allocate a PTY for the canonical main process
 * @property {boolean} [noKeep] pass --no-keep (incompatible with --expose)
 * @property {boolean} [expose=true] expose port 9998 (skipped when noKeep)
 * @property {string[]} [mainCommand] trailing main process after `--`
 * @property {boolean} [requireUserEnv=false] fail if user-env is missing
 * @property {boolean} [warnUserEnv=true] warn if user-env is missing
 * @property {string} [image] docker image ref (default: $AGENT_DESK_IMAGE or agent-desk-sandbox)
 * @property {boolean} [forceRebuild] force local `docker build` (also $AGENT_DESK_FORCE_REBUILD)
 */

/**
 * True when `docker image inspect` finds the ref locally.
 * @param {string} image
 * @returns {Promise<boolean>}
 */
export async function sandboxImageExists(image) {
	try {
		const cmd = new Deno.Command("docker", {
			args: ["image", "inspect", image],
			stdout: "null",
			stderr: "null",
		});
		const { code } = await cmd.output();
		return code === 0;
	} catch {
		return false;
	}
}

/**
 * Build the sandbox image from share assets:
 *   docker build -t <image> -f Dockerfile .
 * (cwd = share root; Dockerfile ships next to policy.yaml).
 *
 * @param {string} image
 * @param {string} shareRoot
 * @returns {Promise<number>} docker exit code
 */
export async function buildSandboxImage(image, shareRoot) {
	const dockerfile = join(shareRoot, "Dockerfile");
	console.error(
		`agent-desk: building sandbox image "${image}" from ${dockerfile} …`,
	);
	const build = await new Deno.Command("docker", {
		args: ["build", "-t", image, "-f", dockerfile, "."],
		cwd: shareRoot,
		stdin: "inherit",
		stdout: "inherit",
		stderr: "inherit",
	}).output();
	return build.code;
}

/**
 * Ensure the sandbox image is available locally.
 * Order (unless forceRebuild):
 *   1. reuse local image if present
 *   2. docker pull <image>
 *   3. fallback: docker build -f Dockerfile (share root)
 *
 * @param {string} image
 * @param {string} shareRoot
 * @param {{ forceRebuild?: boolean }} [opts]
 * @returns {Promise<number>} 0 on success, else docker exit code
 */
export async function ensureSandboxImage(image, shareRoot, opts = {}) {
	const forceRebuild = opts.forceRebuild === true || envForceRebuild();

	if (forceRebuild) {
		return await buildSandboxImage(image, shareRoot);
	}

	if (await sandboxImageExists(image)) {
		return 0;
	}

	console.error(
		`agent-desk: image "${image}" not found locally; trying docker pull …`,
	);
	const pull = await new Deno.Command("docker", {
		args: ["pull", image],
		stdin: "inherit",
		stdout: "inherit",
		stderr: "inherit",
	}).output();
	if (pull.code === 0) {
		return 0;
	}

	console.error(
		`agent-desk: pull failed (exit ${pull.code}); falling back to local docker build …`,
	);
	return await buildSandboxImage(image, shareRoot);
}

/**
 * Build/pull image (if needed) and run `openshell sandbox create` with desk mounts/env.
 *
 * @param {string} absolutePath
 * @param {string} name
 * @param {CreateSandboxOptions} [options]
 * @returns {Promise<number>} process exit code
 */
export async function createSandbox(absolutePath, name, options = {}) {
	const {
		tty = false,
		noKeep = false,
		expose = true,
		mainCommand,
		requireUserEnv = false,
		warnUserEnv = true,
		image: imageOpt,
		forceRebuild = false,
	} = options;

	const shareRoot = await resolveShareRoot();
	const image = resolveSandboxImage(imageOpt);
	const ensureCode = await ensureSandboxImage(image, shareRoot, {
		forceRebuild,
	});
	if (ensureCode !== 0) return ensureCode;

	const {
		config,
		userEnvLines,
		missingUserEnv,
		policyPath,
	} = await buildSandboxConfig(absolutePath, name);

	// Session meta for diagnostics (project is a live host bind; no copy-back).
	await writeDeskSessionMeta(name, {
		projectHost: absolutePath,
	});
	Deno.env.set("AGENT_DESK_SYNC_PROJECT", absolutePath);

	if (missingUserEnv) {
		const msg = await missingUserEnvMessage();
		if (requireUserEnv) {
			throw new Error(msg);
		}
		if (warnUserEnv) {
			console.error(`Warning: ${msg}`);
		}
	}

	const jsonString = JSON.stringify(config);

	// OpenShell rejects combining --expose with --no-keep.
	const useExpose = expose && !noKeep;

	// Desk TTY path runs opencode as the main process and blocks until exit.
	// Materialize config + warm-start must happen before that main process, so
	// create with a short-lived placeholder when mainCommand is set, then exec.
	const deferMain = mainCommand && mainCommand.length > 0;

	const args = [
		"sandbox",
		"create",
		"--name",
		name,
		"--from",
		image,
	];

	if (useExpose) {
		args.push("--expose", "9998");
	}

	// policyPath is base policy.yaml, or a temp clone with concrete RO .git path.
	args.push(
		"--policy",
		policyPath,
		"--driver-config-json",
		jsonString,
	);

	if (tty && !deferMain) {
		args.push("--tty");
	}

	if (noKeep) {
		args.push("--no-keep");
	}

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

	if (!deferMain && mainCommand && mainCommand.length > 0) {
		args.push("--", ...mainCommand);
	} else if (deferMain) {
		// Keep sandbox alive until we materialize + attach opencode.
		args.push("--detach");
	}

	const cmd = new Deno.Command("openshell", {
		args,
		cwd: shareRoot,
		stdin: "inherit",
		stdout: "inherit",
		stderr: "inherit",
	});

	const { code } = await cmd.output();
	if (code !== 0) {
		await removeDeskVolumes(name).catch(() => {});
		return code;
	}

	// Copy opencode.json / agents / user-env from volume share → image layer
	// paths OpenCode reads (project remains a live host bind).
	const mat = await materializeOpenCodeConfig(name);
	if (mat !== 0) {
		console.error(
			`agent-desk: OpenCode config materialize failed in "${name}"; models may not load.`,
		);
	}

	await warmStartOpenCodeService(name);

	if (deferMain) {
		const run = await new Deno.Command("openshell", {
			args: [
				"sandbox",
				"exec",
				"-n",
				name,
				...(tty ? ["--tty"] : []),
				"--",
				...mainCommand,
			],
			stdin: "inherit",
			stdout: "inherit",
			stderr: "inherit",
		}).output();

		// Project is a live host bind — no volume copy-back before tear-down.
		return run.code;
	}

	return 0;
}

/**
 * Push mounted ~/.config/opencode/user-env into the OpenCode service daemon
 * and restart it so `{env:MODEL_*}` / `{env:KEY_*}` in opencode.json resolve.
 * Without this, agents.manager/code/… are dropped as invalid and no models load.
 *
 * @param {string} name sandbox name
 * @returns {Promise<number>} remote warm-script exit code (0 on success)
 */
export async function warmStartOpenCodeService(name) {
	const warmScript = [
		"set -e",
		"UE=/sandbox/.config/opencode/user-env",
		'if [ -f "$UE" ]; then',
		'  while IFS= read -r line || [ -n "$line" ]; do',
		"    case \"$line\" in ''|\\#*) continue ;; esac",
		'    case "$line" in *=*) ;; *) continue ;; esac',
		"    key=${line%%=*}; val=${line#*=}",
		"    key=$(echo \"$key\" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')",
		"    val=$(echo \"$val\" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')",
		'    [ -z "$key" ] || [ -z "$val" ] && continue',
		'    opencode service set env "$key" "$val" >/dev/null || true',
		'  done < "$UE"',
		'  set -a; . "$UE"; set +a',
		"fi",
		"opencode service stop >/dev/null 2>&1 || true",
		"opencode service start",
		'opencode debug agents 2>/dev/null | grep -q \'"id": "manager"\' \\',
		'  || opencode debug agents 2>/dev/null | grep -q \'"id":"manager"\' \\',
		'  || { echo "Warning: manager agent not loaded. Check user-env MODEL_*" >&2; exit 0; }',
		'echo "OpenCode service ready (manager agent loaded)."',
	].join("\n");

	const warm = await new Deno.Command("openshell", {
		args: [
			"sandbox",
			"exec",
			"-n",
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
	return warm.code;
}

/**
 * @returns {Promise<boolean>}
 */
export async function sandboxExists(name) {
	const listCmd = new Deno.Command("openshell", {
		args: ["sandbox", "list", "-o", "json"],
		stdout: "piped",
		stderr: "piped",
	});
	const listOutput = await listCmd.output();
	if (listOutput.code !== 0) {
		const errText = new TextDecoder().decode(listOutput.stderr).trim();
		throw new Error(
			errText || `agent-desk: openshell sandbox list failed with code ${listOutput.code}`,
		);
	}
	const listText = new TextDecoder().decode(listOutput.stdout);
	let sandboxes;
	try {
		sandboxes = JSON.parse(listText);
	} catch {
		return false;
	}
	// Newer CLI may wrap as { sandboxes: [...] }
	if (sandboxes && !Array.isArray(sandboxes) && Array.isArray(sandboxes.sandboxes)) {
		sandboxes = sandboxes.sandboxes;
	}
	if (!Array.isArray(sandboxes)) {
		return false;
	}
	return sandboxes.some((s) => s.name === name || s.id === name);
}

/**
 * Delete a sandbox by name. Returns openshell exit code (0 if gone/success).
 * Project is a live host bind (no copy-back). Best-effort removeDeskVolumes
 * cleans leftover share volumes and legacy agent-desk-*-project names.
 * @param {string} name
 * @param {{ projectHost?: string }} [_unused] retained for call-site compat
 * @returns {Promise<number>}
 */
export async function deleteSandbox(name, _unused = {}) {
	void _unused;
	const cmd = new Deno.Command("openshell", {
		args: ["sandbox", "delete", name],
		stdin: "null",
		stdout: "inherit",
		stderr: "inherit",
	});
	const { code } = await cmd.output();
	await removeDeskVolumes(name).catch(() => {});
	return code;
}

/**
 * Bash -lc body: push mounted user-env into the OpenCode service daemon, then
 * exec opencode in /sandbox/<name>. `{env:MODEL_*}` in opencode.json only
 * resolves once the service has those vars.
 * @param {string} name
 * @returns {string}
 */
export function opencodeBootScript(name) {
	return [
		"set -e",
		"UE=/sandbox/.config/opencode/user-env",
		'if [ -f "$UE" ]; then',
		'  while IFS= read -r line || [ -n "$line" ]; do',
		"    case \"$line\" in ''|\\#*) continue ;; esac",
		'    case "$line" in *=*) ;; *) continue ;; esac',
		"    key=${line%%=*}; val=${line#*=}",
		"    key=$(echo \"$key\" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')",
		"    val=$(echo \"$val\" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')",
		'    [ -z "$key" ] || [ -z "$val" ] && continue',
		'    opencode service set env "$key" "$val" >/dev/null 2>&1 || true',
		'  done < "$UE"',
		'  set -a; . "$UE"; set +a',
		"fi",
		"opencode service stop >/dev/null 2>&1 || true",
		"opencode service start >/dev/null 2>&1 || true",
		`cd /sandbox/${name}`,
		"exec opencode",
	].join("\n");
}

/**
 * Main process argv for `openshell sandbox create -- …` (desk TTY path).
 * @param {string} name
 * @returns {string[]}
 */
export function opencodeMainCommand(name) {
	return ["bash", "-lc", opencodeBootScript(name)];
}

/**
 * Run opencode inside an existing sandbox (foreground, TTY).
 * Used by desk --connect after a retained session.
 * @param {string} name
 * @returns {Promise<number>}
 */
export async function execOpencode(name) {
	// Re-materialize from share volumes (covers connect after host opencode.json edits).
	await materializeOpenCodeConfig(name);
	await warmStartOpenCodeService(name);

	const cmd = new Deno.Command("openshell", {
		args: [
			"sandbox",
			"exec",
			"-n",
			name,
			"--tty",
			"--",
			...opencodeMainCommand(name),
		],
		stdin: "inherit",
		stdout: "inherit",
		stderr: "inherit",
	});
	const { code } = await cmd.output();
	// Project is a live host bind — no copy-back after --connect.
	return code;
}

/**
 * Probe gateway via sandbox list. Throws with a clear message on failure.
 */
export async function requireGateway() {
	const listCmd = new Deno.Command("openshell", {
		args: ["sandbox", "list", "-o", "json"],
		stdout: "piped",
		stderr: "piped",
	});
	const listOutput = await listCmd.output();
	if (listOutput.code !== 0) {
		const errText = new TextDecoder().decode(listOutput.stderr).trim();
		throw new Error(
			"agent-desk: openshell gateway not available (sandbox list failed). " +
				"Install/start the openshell gateway and select it " +
				"(e.g. `openshell gateway add … --local` then `openshell gateway select …`).\n" +
				(errText || `exit code ${listOutput.code}`),
		);
	}
}

/** DNS-1123-ish sandbox name (lowercase alnum / hyphen, ≤63). */
export function isValidSandboxName(name) {
	return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(name);
}
