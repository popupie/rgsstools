import {
  copyFile,
  mkdir,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, join } from "node:path";
import { extractRgssArchive } from "../archive/rgss-archive.mjs";
import { archiveNames } from "../constants.mjs";
import { findGameFile, isAssetName, isWebExport, pathKey } from "../files.mjs";

function includedGamePath(path) {
  return (
    !archiveNames.has(path.toLowerCase()) &&
    !/^(?:sav|autosave|quicksave)[^/]*\.(?:rxdata|rvdata2?|sav)$/iu.test(
      path,
    ) &&
    !/^Save\d+\.png$/iu.test(path) &&
    !/^(?:UserData|Saves?)\/.*\.(?:rxdata|rvdata2?|sav|png)$/iu.test(path) &&
    path.split("/").every(isAssetName)
  );
}

async function copyGameAssets(source, destination) {
  const nestedExport = join(source, "web");
  const hasNestedExport = await isWebExport(nestedExport);

  async function copyDirectory(from, to, prefix = "") {
    await mkdir(to);
    for (const entry of await readdir(from, { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (!includedGamePath(path) || (path === "web" && hasNestedExport))
        continue;
      const input = join(from, entry.name);
      const output = join(to, entry.name);
      if (entry.isDirectory()) {
        await copyDirectory(input, output, `${path}/`);
        continue;
      }
      if (!entry.isFile())
        throw new Error(`Unsupported game file type at ${input}`);
      await copyFile(input, output);
    }
  }

  await copyDirectory(source, destination);
}

async function unpackGameArchive(game, assets) {
  const directories = new Map();
  try {
    return await extractRgssArchive(
      join(game.root, game.archive),
      async (name) => {
        if (!includedGamePath(name)) return;
        let path = assets;
        const parts = name.split("/");
        for (const [index, part] of parts.entries()) {
          let children = directories.get(path);
          if (!children) {
            children = new Map(
              (await readdir(path, { withFileTypes: true })).map((entry) => [
                pathKey(entry.name),
                { name: entry.name, directory: entry.isDirectory() },
              ]),
            );
            directories.set(path, children);
          }
          const key = pathKey(part);
          const existing = children.get(key);
          const directory = index < parts.length - 1;
          if (existing?.archived && (!directory || !existing.directory)) {
            throw new Error(`Conflicting RGSS archive entry ${name}.`);
          }
          const actualName = existing?.name ?? part;
          path = join(path, actualName);
          // URGE mounts the game archive ahead of the loose files.
          if (existing && (!directory || !existing.directory))
            await rm(path, { recursive: existing.directory });
          if (directory && !existing?.directory) await mkdir(path);
          children.set(key, { name: actualName, directory, archived: true });
        }
        return path;
      },
    );
  } catch (error) {
    throw new Error(`Could not unpack ${game.archive}. ${error.message}`);
  }
}

export async function stageAssets(game, stage) {
  const assets = join(stage, "assets");
  await copyGameAssets(game.root, assets);
  const extracted = game.archive ? await unpackGameArchive(game, assets) : 0;
  const exportedIni = game.archive
    ? await findGameFile(assets, "Game.ini")
    : game.ini;
  if (!exportedIni) {
    const title = basename(game.root).replace(/[\0\r\n]/gu, " ");
    const ini = `[Game]\nTitle=${title}\nRGSS=${game.rgss}\nScripts=${game.scripts}\n`;
    await writeFile(join(assets, "Game.ini"), ini, { flag: "wx" });
  } else if (exportedIni !== "Game.ini") {
    // A two-step rename also works on case-insensitive filesystems.
    const iniTemp = join(stage, "game-config.tmp");
    await rename(join(assets, exportedIni), iniTemp);
    await rename(iniTemp, join(assets, "Game.ini"));
  }
  return { assets, extracted, generatedIni: !exportedIni };
}
