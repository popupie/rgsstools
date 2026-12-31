import { execFile } from "node:child_process";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { entryInfo } from "../files.mjs";

const run = promisify(execFile);
const preloadPatterns = [
  "*.ini",
  "*.acs",
  "*.rgssad",
  "*.rgss2a",
  "*.rgss3a",
  "Data/Scripts.*",
];

export async function findMapper(runtime, explicit) {
  const candidates = explicit
    ? [resolve(explicit)]
    : [
        join(runtime, "tools", "build_mapping.py"),
        join(runtime, "build_mapping.py"),
      ];
  for (const path of candidates) {
    if ((await entryInfo(path))?.isFile()) return path;
  }
  throw new Error(
    "URGE's build_mapping.py is missing. Use the matching runtime artifact or pass --mapper.",
  );
}

export async function buildMapping(
  stage,
  { executable, mapperPath, preload, scripts },
) {
  let warning;
  const mapping = join(stage, "async_mapping.js");
  const patterns = [...preloadPatterns, ...preload];
  if (scripts && !/[,;]/u.test(scripts)) patterns.push(scripts);
  try {
    const { stderr } = await run(
      executable,
      [
        mapperPath,
        "--input",
        "assets",
        "--output",
        "async_mapping.js",
        "--preload",
        patterns.join(","),
      ],
      { cwd: stage },
    );
    warning = stderr.trim();
  } catch (error) {
    throw new Error(
      `URGE asset indexing failed. ${error.stderr?.trim() || error.message}`,
    );
  }
  const index = await entryInfo(mapping);
  if (!index?.isFile() || !index.size)
    throw new Error("URGE's mapper did not produce async_mapping.js.");
  return warning;
}

// Preserve custom preload choices and never execute a game's mapping as JS.
export function updateScriptSize(mapping, path, before, after) {
  const key = '"path": ' + JSON.stringify(path) + ', "size": ';
  const index = mapping.indexOf(key);
  if (index < 0) {
    if (/"size"\s*:/u.test(mapping))
      throw new Error("Cannot locate the scripts entry in async_mapping.js.");
    return mapping;
  }
  const start = index + key.length;
  const size = /^\d+/u.exec(mapping.slice(start))?.[0];
  if (Number(size) !== before)
    throw new Error("The scripts size differs from async_mapping.js.");
  const result =
    mapping.slice(0, start) + after + mapping.slice(start + size.length);
  return result.replace(
    /^(\/\/ \d+ files, )(\d+)( bytes, )/mu,
    (_, prefix, total, suffix) =>
      prefix + (Number(total) + after - before) + suffix,
  );
}
