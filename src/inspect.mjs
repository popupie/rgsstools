import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { formats, archiveNames } from "./constants.mjs";
import { findGameFile } from "./files.mjs";
import { parseGameIni } from "./inspect/game-ini.mjs";
import { inspectLooseAssets } from "./inspect/loose-assets.mjs";
import { inspectDesktop } from "./inspect/desktop.mjs";

async function inspectWithoutIni(root) {
  const matches = await Promise.all(
    formats.map(async ({ engine, data, archive: archiveName }, index) => {
      const scripts = `Data/Scripts${data}`;
      const [looseScripts, archive] = await Promise.all([
        findGameFile(root, scripts),
        findGameFile(root, archiveName),
      ]);
      return {
        root,
        engine,
        rgss: index + 1,
        ini: null,
        scripts: looseScripts ?? scripts,
        looseScripts,
        archive,
        rtp: [],
        hasRtpSetting: false,
      };
    }),
  );
  const candidates = matches.filter(
    ({ looseScripts, archive }) => looseScripts || archive,
  );
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    const engines = candidates.map(({ engine }) => engine).join(", ");
    throw new Error(
      `Game.ini is missing and files match multiple engines (${engines}). Use a game folder with files for a single engine.`,
    );
  }
  throw new Error(
    `Game.ini is missing from ${root}. Include a standard Data/Scripts file, a Game.rgss archive, or the original Game.ini.`,
  );
}

export async function resolveGame(input) {
  const path = await realpath(input);
  const info = await lstat(path);
  const name = basename(path).toLowerCase();
  const archive = archiveNames.has(name);
  if (
    !info.isDirectory() &&
    !(info.isFile() && (archive || name === "game.ini" || name === "game.exe"))
  )
    throw new Error(
      `Expected a game folder, Game.exe, Game.ini or Game archive at ${path}`,
    );
  const game = await readGame(info.isDirectory() ? path : dirname(path));
  if (info.isFile() && archive && game.archive?.toLowerCase() !== name)
    throw new Error(`${path} does not match the game's configured engine.`);
  return game;
}

export async function inspectGame(input) {
  return inspectLayout(await resolveGame(input));
}

// For archived games the browser build can check the staged scripts while
// keeping the desktop executable and configuration from the original folder.
export async function inspectLayout(game, assets = game) {
  const executable = await findGameFile(game.root, "Game.exe", () => true);
  const looseAssets = await inspectLooseAssets(game, assets);
  const desktop = await inspectDesktop(game, executable, looseAssets);
  return { ...game, looseAssets, desktop };
}

export async function readGame(root) {
  const ini = await findGameFile(root, "Game.ini");
  if (!ini) return inspectWithoutIni(root);
  const config = parseGameIni(await readFile(join(root, ini)));
  const { scripts, archive: archiveName } = config;
  const looseScripts = await findGameFile(root, scripts);
  const archive = await findGameFile(root, archiveName);
  if (!looseScripts && !archive)
    throw new Error(`Missing ${scripts} and ${archiveName} in ${root}`);
  return {
    root,
    engine: config.engine,
    rgss: config.rgss,
    ini,
    library: config.library,
    scripts,
    looseScripts,
    archive,
    rtp: config.rtp,
    hasRtpSetting: config.hasRtpSetting,
  };
}
