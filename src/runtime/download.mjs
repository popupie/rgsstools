import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";

export async function downloadVerified(url, destination, sha256) {
  const response = await fetch(url, { signal: AbortSignal.timeout(300_000) });
  if (!response.ok)
    throw new Error(`Download returned HTTP ${response.status}.`);
  await pipeline(response.body, createWriteStream(destination));
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(destination)) hash.update(chunk);
  if (hash.digest("hex") !== sha256)
    throw new Error("The download failed its SHA-256 check.");
}
