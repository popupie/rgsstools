import { parseArgs } from "node:util";
import pkg from "../package.json" with { type: "json" };
import { buildWeb } from "./web.mjs";
import { inspectGame } from "./inspect.mjs";
import { DEFAULT_PORT } from "./constants.mjs";
import { migrateWebExport } from "./migrate.mjs";
import { serveWeb } from "./serve.mjs";

const usage = `rgsstools — RPG Maker XP, VX, and VX Ace web packaging

Usage:
  rgsstools inspect <input> [--json]
  rgsstools web <input> [output] [runtime] [options]
  rgsstools web <export-or-game-folder> --migrate
  rgsstools serve <export-or-game-folder> [port | --port <port>]
  rgsstools version, --version, -v
  rgsstools help, --help, -h

Use a game folder, Game.exe, Game.ini, or standard Game archive as input.
Inspect checks Game.exe and Game.ini for desktop loose-file support without
running the game. Web exports include the text overlay.

Web options:
  --out, -o <folder>          Choose the export folder.
  --separate, -s <true|false> Use a sibling folder named "<input> web" (default),
                              or copy assets into "<input>/web" with false.
  --runtime, -r <folder>      Use a local URGE build. Defaults to the cached official release.
  --migrate, -m               Update text hooks in an existing export.
  --offline                   Use local and cached files only.
  --cache-dir <folder>        Choose the cache for the runtime and RTP.
  --mapper <file>             Override the runtime's asset mapper.
  --python <executable>       Override the Python interpreter.
  --preload <paths-or-globs>  Mark additional assets for preload.
  --rtp-dir <folder>          Override automatic RTP bundling with local assets.
  --no-rtp                    Skip RTP bundling.

Serve options:
  --port, -p <port>           Choose a local port (default ${DEFAULT_PORT}).

The web command downloads and caches the official RTP when needed.
`;

const commandOptions = {
  inspect: { json: { type: "boolean" } },
  web: {
    runtime: { type: "string", short: "r" },
    out: { type: "string", short: "o" },
    separate: { type: "string", short: "s" },
    migrate: { type: "boolean", short: "m" },
    offline: { type: "boolean" },
    "cache-dir": { type: "string" },
    mapper: { type: "string" },
    python: { type: "string" },
    preload: { type: "string", multiple: true },
    "rtp-dir": { type: "string" },
    "no-rtp": { type: "boolean" },
  },
  serve: { port: { type: "string", short: "p" } },
};

function parseCommand(command, args) {
  if (!Object.hasOwn(commandOptions, command))
    throw new Error(`Unknown command ${command}. See --help.`);
  const { values, positionals, tokens } = parseArgs({
    tokens: true,
    args,
    allowPositionals: true,
    options: {
      ...commandOptions[command],
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });
  if (values.help || values.version) return { values };
  const seen = new Set();
  for (const { kind, name, inlineValue, rawName, value } of tokens) {
    if (kind !== "option") continue;
    if (seen.has(name) && name !== "preload")
      throw new Error(`--${name} may only be specified once.`);
    seen.add(name);
    if (inlineValue && rawName.length === 2 && value.startsWith("="))
      values[name] = value.slice(1);
    if (value === "" || values[name] === "")
      throw new Error(`--${name} requires a value.`);
  }
  const [folder, second, third] = positionals;
  const maximum = { inspect: 1, web: 3, serve: 2 }[command];
  if (!folder || positionals.length > maximum || positionals.includes(""))
    throw new Error(`Invalid arguments for ${command}. See --help.`);
  function positionalOption(name, value) {
    if (value === undefined) return;
    if (seen.has(name)) throw new Error(`Specify --${name} only once.`);
    values[name] = value;
  }
  if (values.migrate) {
    if (positionals.length !== 1 || seen.size !== 1)
      throw new Error(
        "--migrate updates the existing export. Omit --out, --separate and other build options.",
      );
  } else if (command === "web") {
    positionalOption("out", second);
    positionalOption("runtime", third);
    values.separate ??= "true";
    if (values.separate !== "true" && values.separate !== "false") {
      throw new Error("--separate must be true or false.");
    }
  } else if (command === "serve") {
    positionalOption("port", second);
  }
  return { folder, values };
}

function reportBuild(
  { output, game, generatedIni, extracted, rtp, warnings },
  log,
  warn,
) {
  if (warnings) warn(warnings);
  log(`Packaged ${game.engine} (RGSS${game.rgss}) to ${output}`);
  if (generatedIni) log(`Generated Game.ini using ${game.scripts}.`);
  if (game.archive) log(`Unpacked ${extracted} files from ${game.archive}.`);
  if (rtp.bundled) log(`RTP ${rtp.name} is already bundled.`);
  else if (rtp.name) log(`Added ${rtp.files} files from RTP ${rtp.name}.`);
  log("Preview the export with rgsstools serve <web-folder>.");
}

export async function runCli(
  [command, ...args],
  { log = console.log, warn = console.error } = {},
) {
  if (command === "version" || command === "--version" || command === "-v") {
    log(`rgsstools ${pkg.version}`);
    return;
  }
  if (
    !command ||
    command === "help" ||
    command === "--help" ||
    command === "-h"
  ) {
    log(usage);
    return;
  }
  const { folder, values } = parseCommand(command, args);
  if (values.version) {
    log(`rgsstools ${pkg.version}`);
    return;
  }
  if (values.help) {
    log(usage);
    return;
  }
  switch (command) {
    case "inspect":
      log(JSON.stringify(await inspectGame(folder), null, 2));
      break;
    case "web": {
      if (values.migrate) {
        const { output, migrated } = await migrateWebExport(folder);
        log(
          migrated
            ? `Updated web export at ${output}`
            : `Web export is already current at ${output}`,
        );
        break;
      }
      const result = await buildWeb(folder, {
        ...values,
        separate: values.separate === "true",
        cacheDir: values["cache-dir"],
        rtpDir: values["rtp-dir"],
        skipRtp: values["no-rtp"],
        progress: warn,
      });
      reportBuild(result, log, warn);
      break;
    }
    case "serve": {
      const { url, server } = await serveWeb(folder, values.port);
      for (const signal of ["SIGINT", "SIGTERM"])
        process.once(signal, () => server.close());
      log(url);
      break;
    }
  }
}
