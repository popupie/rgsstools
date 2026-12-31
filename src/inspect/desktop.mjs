import { open } from "node:fs/promises";
import { join } from "node:path";

// Detect an RGSS launcher without executing it. An executable may include a
// large bundled payload. Only inspect the first 4 MiB for Win32 API names.
async function identifyLauncher(path) {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const buffer = Buffer.alloc(Math.min(size, 4 * 1024 * 1024));
    const { bytesRead } = await file.read(buffer);
    const bytes = buffer.subarray(0, bytesRead);
    if (bytes.length < 64 || bytes.readUInt16LE() !== 0x5a4d) return "unknown";
    const pe = bytes.readUInt32LE(0x3c);
    if (pe + 24 > bytes.length || bytes.readUInt32LE(pe) !== 0x4550)
      return "unknown";
    // Stock XP, VX and VX Ace launchers are 32-bit Windows programs.
    if (bytes.readUInt16LE(pe + 4) !== 0x14c) return "unknown";
    return bytes.includes("RGSSGameMain") &&
      (bytes.includes("RGSSInitialize") || bytes.includes("RGSSSetupRTP"))
      ? "rgss"
      : "unknown";
  } finally {
    await file.close();
  }
}

export async function inspectDesktop(game, executable, looseAssets) {
  const result = {
    executable,
    library: game.library ?? null,
    launcher: "missing",
    looseSupport: "unknown",
    scriptsSource: game.archive ?? game.looseScripts,
    detail: "No Game.exe found.",
  };
  if (!executable) return result;
  try {
    result.launcher = await identifyLauncher(join(game.root, executable));
  } catch {
    result.launcher = "unreadable";
  }
  const library = /^(?:\.\/)?(?:System\/)?RGSS([123])\d\d[a-z]?\.dll$/iu.exec(
    result.library?.replaceAll("\\", "/") ?? "",
  );
  if (result.launcher !== "rgss") {
    result.detail = `Could not confirm an RGSS launcher in ${executable}.`;
  } else if (!game.ini || Number(library?.[1]) !== game.rgss) {
    result.detail = "Game.ini lacks a matching standard RGSS Library setting.";
  } else if (
    looseAssets.scriptCheck === "reference" ||
    looseAssets.scriptCheck === "unknown"
  ) {
    result.detail =
      "RGSS launcher detected. A game-specific archive requirement is possible.";
  } else {
    result.looseSupport = "expected";
    result.detail = game.archive
      ? `RGSS launcher detected. ${game.archive} takes priority while present. Loose files are expected to work with the original ${game.scripts} and assets in the game folder.`
      : `RGSS launcher detected. Expected to load ${game.looseScripts} directly.`;
  }
  return result;
}
