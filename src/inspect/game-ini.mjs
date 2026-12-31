import { extname } from "node:path";
import { formats } from "../constants.mjs";

const rtpKeys = ["rtp", "rtp1", "rtp2", "rtp3"];

function gameSettings(text) {
  const settings = new Map();
  let gameSection = false;
  for (const line of text.split(/\r?\n|\r/u)) {
    const section = /^\s*\[([^\]]+)\]\s*/u.exec(line);
    if (section) {
      gameSection = section[1].trim().toLowerCase() === "game";
      continue;
    }
    if (!gameSection) continue;
    const entry = /^\s*([^=;#]+?)\s*=\s*(.*?)\s*$/u.exec(line);
    if (entry) settings.set(entry[1].toLowerCase(), entry[2]);
  }
  return settings;
}

function decodeIni(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe)
    return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff)
    return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    const declared = gameSettings(bytes.toString("latin1"))
      .get("iniencoding")
      ?.toLowerCase();
    const encoding = declared === "cp932" ? "shift_jis" : declared || "gb18030";
    return new TextDecoder(encoding).decode(bytes);
  }
}

export function parseGameIni(bytes) {
  const settings = gameSettings(decodeIni(bytes));
  const scripts = (settings.get("scripts") || "Data/Scripts.rxdata")
    .replaceAll("\\", "/")
    .replace(/^\.\//u, "");
  if (
    /[:\0]/u.test(scripts) ||
    scripts.split("/").some((part) => !part || part === "." || part === "..")
  ) {
    throw new Error(
      `Scripts in Game.ini must be a relative game path. Found ${scripts}`,
    );
  }
  const fromExtension =
    formats.findIndex(({ data }) => data === extname(scripts).toLowerCase()) +
    1;
  const configured = settings.get("rgss") || "0";
  if (!/^[0-3]$/u.test(configured))
    throw new Error(`Unsupported RGSS setting ${configured}`);
  const rgss = Number(configured) || fromExtension;
  if (!rgss)
    throw new Error(
      `Cannot identify the RGSS version for ${scripts} from Game.ini`,
    );
  const { engine, archive } = formats[rgss - 1];
  const rtp = [
    ...new Set(rtpKeys.map((key) => settings.get(key)).filter(Boolean)),
  ];
  const hasRtpSetting = rtpKeys.some((key) => settings.has(key));
  return {
    engine,
    rgss,
    library: settings.get("library") ?? null,
    scripts,
    archive,
    rtp,
    hasRtpSetting,
  };
}
