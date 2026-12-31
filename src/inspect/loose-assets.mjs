import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { scriptSections } from "../archive/marshal.mjs";

// A literal archive filename is a reason to flag a game for manual testing.
// Never execute Ruby or infer that an arbitrary launcher accepts loose files.
function archiveReference(bytes) {
  for (const { section, source } of scriptSections(bytes)) {
    const reference = /\.rgss(?:ad|[23]a)\b/iu.exec(source.toString("latin1"));
    if (reference) return { section, extension: reference[0] };
  }
  return null;
}

export async function inspectLooseAssets(game, assets = game) {
  const mode = game.archive
    ? game.looseScripts
      ? "mixed"
      : "archive"
    : "loose";
  const info = {
    mode,
    scriptCheck: "pending",
    archiveReference: null,
    detail: game.archive
      ? `${game.archive} takes priority on desktop and is kept. The web export uses loose files.`
      : `Found ${game.looseScripts} without a game archive.`,
  };
  if (assets.archive) {
    info.detail += " Export to check the archived scripts.";
    return info;
  }
  try {
    const scripts = await readFile(join(assets.root, assets.looseScripts));
    const reference = archiveReference(scripts);
    info.archiveReference = reference;
    info.scriptCheck = reference ? "reference" : "clear";
    info.detail += reference
      ? ` Script section ${reference.section} mentions ${reference.extension}. Test whether this game requires an archive.`
      : " Standard RGSS supports loose assets. No direct archive reference found.";
  } catch {
    info.scriptCheck = "unknown";
    info.detail += " Could not check scripts for archive references.";
  }
  return info;
}
