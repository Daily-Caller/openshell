#!/usr/bin/env -S deno run --allow-read --allow-write --allow-run --allow-env

/**
 * agent-desk — one-command desk launch: create sandbox → run opencode as main process → tear down.
 *
 * Usage:
 *   agent-desk [path]              # ephemeral (delete on opencode exit); path defaults to cwd
 *   agent-desk [path] --keep       # retain sandbox after exit
 *   agent-desk --connect <name>    # re-attach opencode on a retained sandbox
 *
 * Launch deletes and recreates if <name> already exists; --connect is attach-only.
 * Sandbox name is derived from the path basename (DNS-1123 safe).
 *
 * Requires: openshell CLI in PATH (runtime), active openshell gateway, docker,
 * user-env at ~/.config/agent-desk/user-env (see user-env.sample).
 */

import {
	createSandbox,
	deleteSandbox,
	ensureUserEnvSeed,
	execOpencode,
	hasOpenshell,
	isValidSandboxName,
	opencodeMainCommand,
	requireGateway,
	resolveProjectPath,
	sandboxExists,
} from "./cli/sandbox.js";

function usage(code = 1) {
	console.error(`Usage:
  agent-desk [path] [--keep] [--rebuild]   Create sandbox from path basename (delete+recreate if exists), run opencode, tear down unless --keep
  agent-desk --connect <name>              Attach opencode to an existing retained sandbox (no delete/recreate)

  [path] defaults to the current working directory when omitted.

Flags:
  --keep       Retain sandbox after opencode exits (use --connect later)
  --connect    Re-run opencode in an existing sandbox (no recreate)
  --rebuild    Force local docker build of the sandbox image (or AGENT_DESK_FORCE_REBUILD=1)

Sandbox name is the path basename, lowercased and sanitized to a DNS-1123 label
(lowercase alphanumeric and '-', max 63, start/end alphanumeric).

Image: $AGENT_DESK_IMAGE or agent-desk-sandbox — pull if missing, else docker build -f share/Dockerfile.

Ephemeral sessions delete the sandbox when opencode exits.
(--no-keep is not used with --expose 9998; openshell forbids that combination —
 teardown uses \`openshell sandbox delete\` instead.)

The project directory is a live host bind; edits persist on the host without
copy-back. Only opencode share + user-env still seed/materialize into the sandbox.
`);
	Deno.exit(code);
}

function parseArgs(argv) {
	const flags = new Set();
	const positional = [];
	for (const a of argv) {
		if (a === "--help" || a === "-h") flags.add("help");
		else if (a === "--keep") flags.add("keep");
		else if (a === "--connect") flags.add("connect");
		else if (a === "--rebuild" || a === "--force-rebuild") {
			flags.add("rebuild");
		} else if (a.startsWith("-")) {
			console.error(`Unknown flag: ${a}`);
			usage(1);
		} else positional.push(a);
	}
	return { flags, positional };
}

/**
 * Derive a DNS-1123 sandbox name from a host path (basename, sanitized).
 * @param {string} pathArg
 * @returns {string}
 */
function nameFromPath(pathArg) {
	let base = String(pathArg).replace(/[/\\]+$/, "");
	const parts = base.split(/[/\\]/);
	base = parts[parts.length - 1] || "";

	let name = base
		.toLowerCase()
		.replace(/[^a-z0-9-]+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-+|-+$/g, "");

	if (name.length > 63) {
		name = name.slice(0, 63).replace(/-+$/g, "");
	}

	return name;
}

async function ensurePrereqs() {
	if (!(await hasOpenshell())) {
		console.error(
			"agent-desk: openshell CLI not found in PATH. Install openshell (runtime dependency) and ensure it is on your PATH.",
		);
		Deno.exit(1);
	}
	try {
		await requireGateway();
	} catch (e) {
		console.error(e instanceof Error ? e.message : String(e));
		Deno.exit(1);
	}
}

/**
 * On first run, seed ~/.config/agent-desk/user-env (legacy keys preferred over
 * blank sample). Never overwrites an XDG file that already holds credentials.
 */
async function ensureUserEnvFirstRun() {
	try {
		const result = await ensureUserEnvSeed();
		if (result.migrated) {
			console.error(
				`agent-desk: migrated credentials → ${result.path}` +
					(result.source ? ` (from ${result.source})` : ""),
			);
		} else if (result.seeded) {
			console.error(
				`agent-desk: seeded ${result.path}` +
					(result.source ? ` from ${result.source}` : " from user-env.sample") +
					` — edit API keys and MODEL_* before agents will load.`,
			);
		}
	} catch (e) {
		// Share root may be unresolved; createSandbox will surface a clearer error.
		console.error(
			`agent-desk: could not seed user-env: ${
				e instanceof Error ? e.message : String(e)
			}`,
		);
	}
}

async function runConnect(name) {
	if (!isValidSandboxName(name)) {
		console.error(
			`Invalid sandbox name "${name}". Use a DNS-1123 label: lowercase alphanumeric and '-', max 63, must start/end alphanumeric.`,
		);
		Deno.exit(1);
	}

	await ensurePrereqs();
	await ensureUserEnvFirstRun();

	let exists;
	try {
		exists = await sandboxExists(name);
	} catch (e) {
		console.error(e instanceof Error ? e.message : String(e));
		Deno.exit(1);
	}

	if (!exists) {
		console.error(
			`Sandbox "${name}" not found. Create with: agent-desk <path>`,
		);
		Deno.exit(1);
	}

	console.error(`Connecting opencode in sandbox "${name}" …`);
	// --connect is attach-only: keep the sandbox; project is a live host bind.
	const code = await execOpencode(name);
	Deno.exit(code);
}

async function runLaunch(pathArg, keep, forceRebuild = false) {
	const name = nameFromPath(pathArg);
	if (!name || !isValidSandboxName(name)) {
		console.error(
			`Could not derive a valid sandbox name from path "${pathArg}".` +
				(name
					? ` Got "${name}", which is not a DNS-1123 label.`
					: ` Basename must yield lowercase alphanumeric and optional '-'.`),
		);
		Deno.exit(1);
	}

	await ensurePrereqs();
	await ensureUserEnvFirstRun();

	let absolutePath;
	try {
		absolutePath = await resolveProjectPath(pathArg);
	} catch (e) {
		console.error(e instanceof Error ? e.message : String(e));
		Deno.exit(1);
	}

	let exists;
	try {
		exists = await sandboxExists(name);
	} catch (e) {
		console.error(e instanceof Error ? e.message : String(e));
		Deno.exit(1);
	}

	if (exists) {
		console.error(
			`Sandbox "${name}" already exists — tearing down before recreate …`,
		);
		try {
			const delCode = await deleteSandbox(name);
			if (delCode !== 0) {
				console.warn(
					`Warning: failed to delete sandbox "${name}" (exit ${delCode}). ` +
						`Proceeding to create anyway …`,
				);
			}
		} catch (e) {
			console.warn(
				`Warning: failed to delete sandbox "${name}": ${
					e instanceof Error ? e.message : String(e)
				}. Proceeding to create anyway …`,
			);
		}
	}

	// Prefer OpenShell --no-keep when we can. It cannot combine with --expose,
	// and we keep --expose 9998 for parity with create-only — so default
	// teardown is an explicit delete after the main process exits.
	const useNoKeep = false;
	let created = false;
	let exitCode = 1;

	/** @type {Promise<void> | null} */
	let sessionEndOnce = null;
	const sessionEnd = async () => {
		if (sessionEndOnce) return sessionEndOnce;
		sessionEndOnce = (async () => {
			// Project is a live host bind — no copy-back. Ephemeral tears down;
			// --keep retains the sandbox for later --connect.
			if (!keep && created && !useNoKeep) {
				console.error(`Removing sandbox "${name}" …`);
				try {
					await deleteSandbox(name);
				} catch (e) {
					console.error(
						`Warning: failed to delete sandbox "${name}": ${
							e instanceof Error ? e.message : String(e)
						}`,
					);
				}
			}
		})();
		return sessionEndOnce;
	};

	// Best-effort cleanup on signal (Deno.Command may not return).
	const onSignal = () => {
		sessionEnd().finally(() => Deno.exit(130));
	};
	Deno.addSignalListener("SIGINT", onSignal);
	try {
		Deno.addSignalListener("SIGTERM", onSignal);
	} catch {
		// SIGTERM may be unavailable on some platforms
	}

	try {
		console.error(
			keep
				? `Starting sandbox "${name}" (kept after you quit) …`
				: `Starting sandbox "${name}" (temporary — removed when you quit) …`,
		);

		// Mark created once create is invoked; if create fails before the
		// sandbox exists, delete is harmless / no-ops with non-zero.
		created = true;
		exitCode = await createSandbox(absolutePath, name, {
			tty: true,
			noKeep: useNoKeep,
			expose: true,
			mainCommand: opencodeMainCommand(name),
			requireUserEnv: true,
			warnUserEnv: false,
			forceRebuild,
		});
	} catch (e) {
		console.error(e instanceof Error ? e.message : String(e));
		exitCode = 1;
	} finally {
		Deno.removeSignalListener("SIGINT", onSignal);
		try {
			Deno.removeSignalListener("SIGTERM", onSignal);
		} catch {
			/* ignore */
		}
		await sessionEnd();
	}

	if (keep && exitCode === 0) {
		console.error(
			`Sandbox "${name}" kept. Reconnect with: agent-desk --connect ${name}`,
		);
	}

	Deno.exit(exitCode);
}

if (import.meta.main) {
	const { flags, positional } = parseArgs(Deno.args);

	if (flags.has("help")) usage(0);

	if (flags.has("connect")) {
		if (positional.length !== 1 || flags.has("keep") || flags.has("rebuild")) {
			usage(1);
		}
		await runConnect(positional[0]);
	} else {
		// Optional path: no positional → cwd; exactly one path otherwise.
		if (positional.length > 1) usage(1);
		const pathArg = positional.length === 0 ? Deno.cwd() : positional[0];
		await runLaunch(
			pathArg,
			flags.has("keep"),
			flags.has("rebuild"),
		);
	}
}
