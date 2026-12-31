import {
  lstat,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { resolveWebExport } from "./files.mjs";
import { prepareTextHook } from "./web/text-hook.mjs";
import { updateScriptSize } from "./web/mapping.mjs";
import { readGame } from "./inspect.mjs";
import { WEB_EXPORT_VERSION } from "./constants.mjs";

export async function migrateWebExport(input) {
  const output = await resolveWebExport(input);
  const assets = join(output, "assets");
  const helperPath = join(output, "urge-helper.js");
  if (
    !(await lstat(assets)).isDirectory() ||
    !(await lstat(helperPath)).isFile()
  )
    throw new Error("Expected a local assets folder and urge-helper.js.");
  const game = await readGame(assets);
  if (!game.looseScripts || game.archive)
    throw new Error("Migration requires an export with loose scripts.");
  const scriptsPath = join(assets, game.looseScripts);
  const { scripts, patched, helper, updated } = await prepareTextHook(
    scriptsPath,
    helperPath,
    true,
  );
  const changes = [];
  if (scripts !== patched) {
    changes.push([scriptsPath, patched, scripts]);
    const index = join(output, "async_mapping.js");
    const mapping = await readFile(index, "utf8");
    const next = updateScriptSize(
      mapping,
      game.looseScripts,
      scripts.length,
      patched.length,
    );
    if (mapping !== next) changes.push([index, next, mapping]);
  }
  if (helper !== updated) changes.push([helperPath, updated, helper]);
  if (!changes.length)
    return { output, version: WEB_EXPORT_VERSION, migrated: false };

  // Stage replacements and backups before changing the existing export.
  const stage = await mkdtemp(join(output, ".rgsstools-"));
  const applied = [];
  try {
    for (const [i, [, next, original]] of changes.entries()) {
      await writeFile(join(stage, "next-" + i), next);
      await writeFile(join(stage, "old-" + i), original);
    }
    for (const [i, [path]] of changes.entries()) {
      await rename(join(stage, "next-" + i), path);
      applied.push([i, path]);
    }
  } catch (error) {
    for (const [i, path] of applied.reverse())
      await rename(join(stage, "old-" + i), path);
    throw error;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
  return { output, version: WEB_EXPORT_VERSION, migrated: true };
}
