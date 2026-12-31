// Increment when the browser export format changes independently of the CLI.
export const WEB_EXPORT_VERSION = 4;
export const DEFAULT_PORT = "4183";

export const formats = [
  { engine: "RPG Maker XP", data: ".rxdata", archive: "Game.rgssad" },
  { engine: "RPG Maker VX", data: ".rvdata", archive: "Game.rgss2a" },
  { engine: "RPG Maker VX Ace", data: ".rvdata2", archive: "Game.rgss3a" },
];
export const archiveNames = new Set(
  formats.map(({ archive }) => archive.toLowerCase()),
);
