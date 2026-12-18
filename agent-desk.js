#!/usr/bin/env -S deno run --allow-read --allow-write --allow-run --allow-env

/**
 * agent-desk top-level pure Deno launcher.
 * Forwards to desk.js with required Deno permissions and inherited stdio.
 */

import { dirname, fromFileUrl, join } from "jsr:@std/path";

function die(msg) {
  console.error(`agent-desk: ${msg}`);
  Deno.exit(1);
}

function main() {
  let scriptDir;
  try {
    const thisFile = import.meta.url;
    const realThis = Deno.realPathSync(fromFileUrl(thisFile));
    scriptDir = dirname(realThis);
  } catch {
    scriptDir = dirname(fromFileUrl(import.meta.url));
  }

  // Resolve desk.js:
  // 1. $AGENT_DESK_HOME/desk.js
  // 2. scriptDir/desk.js (checkout)
  // 3. dirname(scriptDir)/share/agent-desk/desk.js or similar installed layout
  const candidates = [];
  const envHome = Deno.env.get("AGENT_DESK_HOME");
  if (envHome) {
    candidates.push(join(envHome, "desk.js"));
  }
  candidates.push(join(scriptDir, "desk.js"));
  candidates.push(join(scriptDir, "..", "share", "agent-desk", "desk.js"));

  let desk = null;
  for (const c of candidates) {
    try {
      const stat = Deno.statSync(c);
      if (stat.isFile) {
        desk = c;
        break;
      }
    } catch {}
  }

  if (!desk) {
    die(`desk.js not found. Tried:\n  ` + candidates.join("\n  "));
  }

  const cmd = new Deno.Command("deno", {
    args: [
      "run",
      "--allow-read",
      "--allow-write",
      "--allow-run",
      "--allow-env",
      desk,
      ...Deno.args,
    ],
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });

  const { code } = cmd.outputSync();
  Deno.exit(code);
}

main();
