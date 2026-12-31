import { randomUUID } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { transformFirstScript } from "../archive/marshal.mjs";
import { WEB_EXPORT_VERSION } from "../constants.mjs";

// URGE loads a classic script before Game.js. Scope the browser
// components together so installing the hook never needs a module loader.
export async function browserHook(saveId = randomUUID()) {
  const sources = await Promise.all(
    ["saves.js", "fonts.js", "text-overlay.js", "transcript.js", "hook.js"].map(
      (name) =>
        readFile(new URL("../browser/" + name, import.meta.url), "utf8"),
    ),
  );
  sources[0] = sources[0].replace(
    "rgsstools-saves:standalone",
    "rgsstools-saves:" + saveId,
  );
  return `// rgsstools web export ${WEB_EXPORT_VERSION}\n(() => {\n${sources.join("\n")}\n})();\n`;
}

function injectRuby(original, bootstrap, migrate) {
  if (original.includes(bootstrap)) return original;

  // Keep the original encoding comments at the top of the script.
  const source = original.toString("latin1");
  const header =
    /^(?:\xef\xbb\xbf)?(?:[\t ]*(?:#[^\r\n]*)?(?:\r\n|\n|\r))*/u.exec(source)[0]
      .length;
  const previous =
    /^BEGIN \{ eval\(\["[0-9a-f]+"\]\.pack\("H\*"\), TOPLEVEL_BINDING, "rgsstools\/text-hook\.rb", 1\) \}\n/u.exec(
      source.slice(header),
    );
  if (migrate && !previous)
    throw new Error("Cannot identify the existing rgsstools Ruby hook.");
  return Buffer.concat([
    original.subarray(0, header),
    bootstrap,
    original.subarray(header + (previous?.[0].length ?? 0)),
  ]);
}

function injectBrowser(helper, browser, migrate) {
  const start = "\n// rgsstools text hook\n";
  const end = "// End rgsstools text hook\n";
  const legacy =
    "\n(() => {\n  const module = window.Module;\n  if (!module || module.rgsstoolsTextHook) return;";
  const block = start + browser + end;
  for (const [open, close] of [
    [start, end],
    [legacy, "\n})();\n"],
  ]) {
    const from = helper.lastIndexOf(open);
    if (from < 0) continue;
    const to = helper.indexOf(close, from + open.length);
    if (to < 0) throw new Error("Incomplete rgsstools browser hook.");
    const version = /^\/\/ rgsstools web export (\d+)$/mu.exec(
      helper.slice(from, to),
    );
    if (version && Number(version[1]) > WEB_EXPORT_VERSION)
      throw new Error(
        `Web export version ${version[1]} is newer than this tool supports.`,
      );
    return helper.slice(0, from) + block + helper.slice(to + close.length);
  }
  if (migrate)
    throw new Error("Cannot identify the existing rgsstools browser hook.");
  return helper + block;
}

export async function prepareTextHook(
  scriptsPath,
  helperPath,
  migrate = false,
) {
  const [ruby, scripts, helper] = await Promise.all([
    readFile(new URL("../browser/capture.rb", import.meta.url)),
    readFile(scriptsPath),
    readFile(helperPath, "utf8"),
  ]);
  const bootstrap = Buffer.from(
    `BEGIN { eval(["${ruby.toString("hex")}"].pack("H*"), TOPLEVEL_BINDING, "rgsstools/text-hook.rb", 1) }\n`,
  );
  const saveId = /"rgsstools-saves:([0-9a-f-]{36})"/u.exec(helper)?.[1];
  const browser = await browserHook(saveId);
  const updated = injectBrowser(helper, browser, migrate);
  const patched = transformFirstScript(scripts, (original) =>
    injectRuby(original, bootstrap, migrate),
  );
  return { scripts, patched, helper, updated };
}

export async function installTextHook(scriptsPath, helperPath) {
  const { scripts, patched, updated } = await prepareTextHook(
    scriptsPath,
    helperPath,
  );
  if (patched !== scripts) {
    // Replace the staged copy even if the original scripts were read-only.
    await unlink(scriptsPath);
    await writeFile(scriptsPath, patched, { flag: "wx" });
  }
  await writeFile(helperPath, updated);
}
