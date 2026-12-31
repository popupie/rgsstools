import { execFile } from "node:child_process";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { downloadVerified } from "./download.mjs";
import { entryInfo, isWebExport, pathKey } from "../files.mjs";

const run = promisify(execFile);
const extractor = fileURLToPath(new URL("./rtp-extract.py", import.meta.url));
const assetDirectories = ["Audio", "Graphics", "Fonts"];

// The installer layouts in rtp-extract.py match these pinned archives.
// Official packages from https://rpgmakerofficial.com/support/rtp/.
const packages = {
  1: {
    name: "Standard",
    zip: "xp_rtp103",
    sha256: "96f00a114c541f527171b4f581cba1b3aa321468e3417e68e6cd6edecb95736f",
  },
  2: {
    name: "RPGVX",
    zip: "vx_rtp202",
    sha256: "ac668cd1ea09abd6fcd66fc67f8203a2ae8a0c4e696389241549973dcdde42d0",
  },
  3: {
    name: "RPGVXAce",
    zip: "vxace_rtp100",
    sha256: "b3dad56dc143ed3ccd911f73a706a5707484e70c89dca67a55a70c3fabe00730",
  },
};

function cacheRoot() {
  let platformCache = join(homedir(), ".cache");
  if (process.platform === "darwin")
    platformCache = join(homedir(), "Library", "Caches");
  if (process.platform === "win32") {
    platformCache =
      process.env.LOCALAPPDATA || join(homedir(), "AppData", "Local");
  }
  return resolve(
    process.env.XDG_CACHE_HOME || platformCache,
    "rgsstools",
    "rtp",
  );
}

async function completeRtp(path) {
  return (
    (await entryInfo(join(path, "Graphics")))?.isDirectory() &&
    (await entryInfo(join(path, "Audio")))?.isDirectory()
  );
}

async function downloadRtp(rtp, cached, manifest, python, progress) {
  if (await completeRtp(cached)) return cached;

  const root = dirname(cached);
  await mkdir(root, { recursive: true });
  const stage = await mkdtemp(join(root, ".rtp-"));
  try {
    progress(`Downloading official RTP ${rtp.name}…`);
    const archive = join(stage, "rtp.zip");
    await downloadVerified(
      `https://cdn.tkool.jp/updata/rtp/${rtp.zip}.zip`,
      archive,
      rtp.sha256,
    );

    progress(`Extracting RTP ${rtp.name}…`);
    const assets = join(stage, "assets");
    await run(python, [extractor, archive, rtp.zip, assets]);
    const folders = await readdir(assets, { withFileTypes: true });
    if (!(await hasBundledRtp(manifest, assets, folders))) {
      throw new Error("The installer is missing expected RTP assets.");
    }
    try {
      await rename(assets, cached);
    } catch (error) {
      // Another build may have published the same RTP while this one extracted it.
      if (!(await completeRtp(cached))) throw error;
    }
    return cached;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

function findAssetDirectory(entries, name) {
  return entries.find(
    (entry) => entry.isDirectory() && pathKey(entry.name) === pathKey(name),
  );
}

async function readRtpManifest(rtp) {
  // These lists contain the runtime asset paths from the pinned installers.
  const manifest = await readFile(
    new URL(`./rtp-files/${rtp.zip}.txt`, import.meta.url),
    "utf8",
  );
  return manifest.trimEnd().split(/\r?\n/u);
}

async function hasBundledRtp(manifest, assets, targets) {
  const available = new Set();
  for (const entry of targets) {
    if (
      !entry.isDirectory() ||
      !assetDirectories.some((name) => pathKey(name) === pathKey(entry.name))
    )
      continue;
    const files = await readdir(join(assets, entry.name), {
      recursive: true,
      withFileTypes: true,
    });
    for (const file of files) {
      if (!file.isFile()) continue;
      const path = relative(assets, join(file.parentPath, file.name))
        .split(sep)
        .join("/");
      available.add(pathKey(path));
    }
  }
  return manifest.every((path) => available.has(path));
}

async function findRtpInExports(manifest, previousExports) {
  for (const root of previousExports) {
    try {
      const assets = join(root, "assets");
      if (!(await entryInfo(root))?.isDirectory() || !(await isWebExport(root)))
        continue;
      if (!(await entryInfo(assets))?.isDirectory()) continue;
      const entries = await readdir(assets, { withFileTypes: true });
      const folders = assetDirectories
        .map((name) => findAssetDirectory(entries, name))
        .filter(Boolean);
      if (await hasBundledRtp(manifest, assets, folders)) return assets;
    } catch (error) {
      if (!["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(error.code))
        throw error;
    }
  }
}

function filterRtpPaths(manifest, includes) {
  const allowed = new Set(manifest);
  for (const file of manifest) {
    for (
      let slash = file.indexOf("/");
      slash !== -1;
      slash = file.indexOf("/", slash + 1)
    ) {
      allowed.add(file.slice(0, slash + 1));
    }
  }
  return (path, entry) =>
    includes(entry.name) &&
    allowed.has(pathKey(path) + (entry.isDirectory() ? "/" : ""));
}

async function mergeDirectory(source, target, includes, prefix) {
  await mkdir(target, { recursive: true });
  const existing = new Map(
    (await readdir(target, { withFileTypes: true })).map((entry) => [
      pathKey(entry.name),
      entry,
    ]),
  );
  let copied = 0;
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const path = `${prefix}/${entry.name}`;
    if (!includes(path, entry)) continue;
    const key = pathKey(entry.name);
    const match = existing.get(key);
    const from = join(source, entry.name);
    const to = join(target, match?.name ?? entry.name);
    if (entry.isDirectory() && (!match || match.isDirectory())) {
      copied += await mergeDirectory(from, to, includes, path);
      existing.set(key, match ?? entry);
    } else if (entry.isFile() && !match) {
      await copyFile(from, to);
      existing.set(key, entry);
      copied++;
    }
  }
  return copied;
}

export async function bundleRtp(
  game,
  assets,
  {
    directory,
    skip,
    cacheDir,
    offline,
    python,
    progress,
    includes,
    previousExports = [],
  },
) {
  if (skip) return {};
  const official = packages[game.rgss];
  const useOfficial =
    !game.hasRtpSetting ||
    game.rtp.some((name) => pathKey(name) === pathKey(official.name));
  const warnings = directory
    ? []
    : game.rtp
        .filter((name) => pathKey(name) !== pathKey(official.name))
        .map(
          (name) =>
            `Unknown ${game.engine} RTP ${name}. Use --rtp-dir to supply its extracted assets.`,
        );
  if (!directory && !useOfficial) return { warnings };

  const targets = await readdir(assets, { withFileTypes: true });
  let source;
  let includePath = (_, entry) => includes(entry.name);
  if (directory) {
    source = resolve(directory);
  } else {
    const manifest = await readRtpManifest(official);
    if (await hasBundledRtp(manifest, assets, targets))
      return { name: official.name, bundled: true, warnings };

    try {
      const cached = join(
        cacheDir ? resolve(cacheDir, "rtp") : cacheRoot(),
        official.zip,
      );
      if (await completeRtp(cached)) {
        source = cached;
      } else {
        source = await findRtpInExports(manifest, previousExports);
        if (source) {
          progress(
            `Using RTP ${official.name} from the web export at ${dirname(source)}.`,
          );
          includePath = filterRtpPaths(manifest, includes);
        } else {
          if (offline)
            throw new Error(
              `RTP is missing from ${cached} and --offline is set.`,
            );
          source = await downloadRtp(
            official,
            cached,
            manifest,
            python,
            progress,
          );
        }
      }
    } catch (error) {
      const detail =
        error.stderr?.trim() || error.cause?.message || error.message;
      throw new Error(
        `Could not prepare RTP ${official.name}. ${detail} Use --rtp-dir with an extracted RTP, or --no-rtp if the game includes its assets.`,
      );
    }
  }

  const entries = await readdir(source, { withFileTypes: true });
  let found = false;
  let files = 0;
  for (const name of assetDirectories) {
    const entry = findAssetDirectory(entries, name);
    if (!entry) continue;
    found = true;
    const target = targets.find(
      (entry) => pathKey(entry.name) === pathKey(name),
    );
    if (target && !target.isDirectory()) continue;
    files += await mergeDirectory(
      join(source, entry.name),
      join(assets, target?.name ?? name),
      includePath,
      entry.name,
    );
  }
  if (!found)
    throw new Error(
      `Expected an extracted RTP with a Graphics, Audio, or Fonts folder at ${source}.`,
    );
  return { name: directory ? source : official.name, files, warnings };
}
