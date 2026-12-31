import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { downloadVerified } from "./download.mjs";
import { entryInfo } from "../files.mjs";

const run = promisify(execFile);
const version = "v261107";
const release = `https://github.com/Admenri/urge/releases/download/${version}/urge-emscripten-wasm32.zip`;
const license = `https://raw.githubusercontent.com/Admenri/urge/${version}/LICENSE.txt`;
const releaseSha256 =
  "de7600547954f002209f817235e0362a5e85a9b70a33a7503fdc3af81cfa0f74";
const licenseSha256 =
  "9345414f230157d99b9d503bce32af0f82993ab29d876b336546257c74ac6676";

export const runtimeFiles = [
  "Game.html",
  "Game.js",
  "Game.wasm",
  "urge-helper.js",
];
const cachedFiles = [
  ...runtimeFiles,
  "tools/build_mapping.py",
  "LICENSE.txt",
  "audio-codec-licenses.txt",
  "ruby-encoding-licenses.txt",
];

const noticeFiles = [
  "LICENSE",
  "LICENSE.txt",
  "audio-codec-licenses.txt",
  "ruby-encoding-licenses.txt",
];
async function ready(directory) {
  for (const name of cachedFiles) {
    const file = await entryInfo(join(directory, name));
    if (!file?.isFile() || !file.size) return false;
  }
  return true;
}

export async function cachedRuntime(
  python,
  progress,
  { cacheDir, offline } = {},
) {
  const cache = cacheDir
    ? resolve(cacheDir, "runtime")
    : resolve(
        process.env.XDG_CACHE_HOME || join(homedir(), ".cache"),
        "rgsstools",
        "runtime",
      );
  const directory = join(cache, `urge-${version}`);
  if (await ready(directory)) return directory;
  if (offline)
    throw new Error(
      `URGE is missing from ${directory}. Pass --runtime or omit --offline.`,
    );

  await mkdir(cache, { recursive: true });
  const stage = await mkdtemp(join(cache, ".urge-"));
  try {
    progress(`Downloading URGE web runtime ${version}…`);
    const archive = join(stage, "runtime.zip");
    const extracted = join(stage, "runtime");
    await downloadVerified(release, archive, releaseSha256);
    await run(python, ["-m", "zipfile", "-e", archive, extracted]);
    await downloadVerified(
      license,
      join(extracted, "LICENSE.txt"),
      licenseSha256,
    );
    if (!(await ready(extracted)))
      throw new Error("The release is missing required runtime files.");

    try {
      await rename(extracted, directory);
    } catch (error) {
      // Another process can publish this same version while we are extracting it.
      if (!(await ready(directory))) {
        if (!["EEXIST", "ENOTEMPTY", "EPERM"].includes(error.code)) throw error;
        throw new Error(
          `The cache entry at ${directory} is incomplete. Move it aside and retry.`,
        );
      }
    }
    return directory;
  } catch (error) {
    throw new Error(
      `Could not prepare the URGE web runtime. ${error.stderr?.trim() || error.cause?.message || error.message}`,
    );
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export async function validateRuntime(runtimeRoot) {
  if (await entryInfo(join(runtimeRoot, "Game.data"))) {
    throw new Error(
      "Use a URGE web runtime built without URGE_WEB_EMBED_ASSETS.",
    );
  }
  for (const name of runtimeFiles) {
    if (!(await entryInfo(join(runtimeRoot, name)))?.isFile()) {
      throw new Error(`URGE web runtime is missing ${name} in ${runtimeRoot}`);
    }
  }
}

export async function copyRuntime(runtimeRoot, stage) {
  for (const name of [...runtimeFiles, ...noticeFiles]) {
    const path = join(runtimeRoot, name);
    if ((await entryInfo(path))?.isFile())
      await copyFile(path, join(stage, name));
  }
}
