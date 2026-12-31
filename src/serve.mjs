import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { inside, resolveWebExport } from "./files.mjs";
import { DEFAULT_PORT } from "./constants.mjs";

const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ogg": "audio/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
};

export async function serveWeb(input, port = DEFAULT_PORT) {
  if (!/^\d+$/u.test(port) || Number(port) > 65535)
    throw new Error(`Invalid port ${port}`);
  const root = await resolveWebExport(input);

  const server = createServer(async (request, response) => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    try {
      const path = decodeURIComponent(
        new URL(request.url, "http://localhost").pathname,
      );
      const local = resolve(root, path === "/" ? "Game.html" : `.${path}`);
      if (/[\\\0]/u.test(path) || !inside(root, local)) {
        response.writeHead(404).end();
        return;
      }
      const file = await realpath(local);
      if (!inside(root, file)) {
        response.writeHead(404).end();
        return;
      }
      const info = await stat(file);
      if (!info.isFile()) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, {
        "Cache-Control": "no-cache",
        "Content-Type":
          types[extname(file).toLowerCase()] ?? "application/octet-stream",
        "Content-Length": info.size,
      });
      if (request.method === "HEAD" || !info.size) response.end();
      else await pipeline(createReadStream(file), response);
    } catch (error) {
      if (response.headersSent) response.destroy();
      else
        response
          .writeHead(
            error.code === "ENOENT" ||
              error.code === "ENOTDIR" ||
              error instanceof URIError
              ? 404
              : 500,
          )
          .end();
    }
  });

  await new Promise((ready, failed) => {
    server.once("error", failed);
    server.listen(Number(port), "127.0.0.1", () => {
      server.off("error", failed);
      ready();
    });
  });
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}
