import { lstat, readdir, realpath } from "node:fs/promises";
import { basename, isAbsolute, join, relative, sep } from "node:path";

export const pathKey = (name) => name.normalize("NFC").toLowerCase();

export async function entryInfo(path) {
  try {
    return await lstat(path);
  } catch (error) {
    if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
    return undefined;
  }
}

export function inside(root, path) {
  const difference = relative(root, path);
  return (
    difference !== ".." &&
    !difference.startsWith(`..${sep}`) &&
    !isAbsolute(difference)
  );
}

export function isAssetName(path) {
  const name = basename(path);
  return (
    !name.startsWith(".") && !/\.(?:exe|dll|rxproj|rvproj2?)$/iu.test(name)
  );
}

// Games authored on Windows can refer to files using different capitalization.
// Keep the real names for the mapper, and reject paths through symlinks.
export async function findGameFile(root, path, include = isAssetName) {
  const parts = path.split("/");
  const names = [];
  let directory = root;
  for (const [index, part] of parts.entries()) {
    const entries = await readdir(directory, { withFileTypes: true });
    const match =
      entries.find(({ name }) => name === part) ??
      entries.find(({ name }) => name.toLowerCase() === part.toLowerCase());
    const last = index === parts.length - 1;
    if (
      !match ||
      !include(match.name) ||
      !(last ? match.isFile() : match.isDirectory())
    )
      return null;
    names.push(match.name);
    directory = join(directory, match.name);
  }
  return names.join("/");
}

export async function isWebExport(path) {
  return (
    (await entryInfo(join(path, "Game.html")))?.isFile() &&
    (await entryInfo(join(path, "async_mapping.js")))?.isFile()
  );
}

export async function resolveWebExport(input) {
  const directory = await realpath(input);
  if (await isWebExport(directory)) return directory;
  const nested = join(directory, "web");
  if ((await entryInfo(nested))?.isDirectory() && (await isWebExport(nested)))
    return nested;
  throw new Error(
    `No URGE web export at ${directory}. Expected Game.html and async_mapping.js.`,
  );
}
