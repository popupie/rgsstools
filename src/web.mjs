import { mkdtemp, realpath, rename, rm } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { WEB_EXPORT_VERSION } from "./constants.mjs";
import { entryInfo, inside, isAssetName } from "./files.mjs";
import { inspectLayout, resolveGame, readGame } from "./inspect.mjs";
import { bundleRtp } from "./runtime/rtp.mjs";
import {
  cachedRuntime,
  copyRuntime,
  validateRuntime,
} from "./runtime/urge.mjs";
import { stageAssets } from "./web/assets.mjs";
import { buildMapping, findMapper } from "./web/mapping.mjs";
import { installTextHook } from "./web/text-hook.mjs";

// Preserve existing imports from the original packaging module.
export { inside } from "./files.mjs";
export { inspectGame } from "./inspect.mjs";

async function requireNewOutput(output) {
  if (await entryInfo(output))
    throw new Error(
      `Output already exists at ${output}. Choose a new folder with --out.`,
    );
}

export async function buildWeb(
  input,
  {
    runtime,
    out,
    separate = true,
    cacheDir,
    offline,
    mapper,
    python,
    preload = [],
    rtpDir,
    skipRtp,
    progress = () => {},
  } = {},
) {
  if (rtpDir && skipRtp)
    throw new Error("Choose either --rtp-dir or --no-rtp.");
  const source = await resolveGame(input);
  const combined = join(source.root, "web");
  const sibling = `${source.root} web`;
  const target =
    out === undefined ? (separate ? sibling : combined) : resolve(out);
  const output = join(await realpath(dirname(target)), basename(target));
  if (separate && inside(source.root, output))
    throw new Error("The output must be outside the game and runtime folders.");
  if (!separate && output !== combined)
    throw new Error(
      "With --separate=false, use the web folder inside the game as the output.",
    );
  await requireNewOutput(output);

  const interpreter =
    python || (process.platform === "win32" ? "python" : "python3");
  const executable = /[\\/]/u.test(interpreter)
    ? resolve(interpreter)
    : interpreter;
  const runtimeRoot = await realpath(
    runtime ??
      (await cachedRuntime(executable, progress, { cacheDir, offline })),
  );
  if (inside(runtimeRoot, output))
    throw new Error("The output must be outside the game and runtime folders.");
  await validateRuntime(runtimeRoot);
  const mapperPath = await findMapper(runtimeRoot, mapper);

  const stage = await mkdtemp(join(dirname(output), ".rgsstools-"));
  try {
    await copyRuntime(runtimeRoot, stage);
    const { assets, generatedIni, extracted } = await stageAssets(
      source,
      stage,
    );
    const exportedGame = source.archive ? await readGame(assets) : source;
    const game = await inspectLayout(source, exportedGame);
    const { warnings = [], ...rtp } = await bundleRtp(exportedGame, assets, {
      directory: rtpDir,
      skip: skipRtp,
      cacheDir,
      offline,
      python: executable,
      progress,
      includes: isAssetName,
      previousExports: [combined, sibling].filter((path) => path !== output),
    });
    try {
      await installTextHook(
        join(assets, exportedGame.looseScripts),
        join(stage, "urge-helper.js"),
      );
    } catch (error) {
      throw new Error(
        `Could not install the text hook in ${exportedGame.looseScripts}. ${error.message}`,
      );
    }
    const warning = await buildMapping(stage, {
      executable,
      mapperPath,
      preload,
      scripts: exportedGame.looseScripts,
    });
    if (warning) warnings.push(warning);
    await requireNewOutput(output);
    await rename(stage, output);
    return {
      output,
      version: WEB_EXPORT_VERSION,
      game,
      generatedIni,
      extracted,
      rtp,
      warnings: warnings.join("\n"),
    };
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
