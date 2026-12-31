import { open } from "node:fs/promises";

const maxNameLength = 4096;
const chunkSize = 1024 * 1024;
const nextKey = (key) => (key * 7 + 3) >>> 0;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

async function readExactly(file, buffer, count, position) {
  for (let offset = 0; offset < count; ) {
    const { bytesRead } = await file.read(
      buffer,
      offset,
      count - offset,
      position + offset,
    );
    if (!bytesRead) throw new Error("Truncated RGSS archive.");
    offset += bytesRead;
  }
}

function entryName(bytes) {
  const name = utf8.decode(bytes).replaceAll("\\", "/");
  const parts = name.split("/");
  if (
    parts.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        /[:\u0000-\u001f]/u.test(part),
    )
  ) {
    throw new Error(`Invalid RGSS archive path ${JSON.stringify(name)}.`);
  }
  if (
    process.platform === "win32" &&
    parts.some(
      (part) =>
        /[<>"|?*]|[. ]$/u.test(part) ||
        /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(part),
    )
  ) {
    throw new Error(
      `RGSS archive path is unavailable on Windows ${JSON.stringify(name)}.`,
    );
  }
  return name;
}

// Version 1 interleaves file data with metadata. Version 3 puts the directory first.
async function* archiveEntries(file, size) {
  let position = 0;
  let limit = size;
  async function read(count) {
    if (position + count > limit)
      throw new Error("Truncated RGSS archive directory.");
    const buffer = Buffer.allocUnsafe(count);
    await readExactly(file, buffer, count, position);
    position += count;
    return buffer;
  }

  const header = await read(8);
  const version = header[7];
  if (
    header.toString("latin1", 0, 7) !== "RGSSAD\0" ||
    (version !== 1 && version !== 3)
  ) {
    throw new Error("Unsupported RGSS archive header.");
  }

  if (version === 1) {
    let key = 0xdeadcafe;
    while (position < size) {
      const count = ((await read(4)).readUInt32LE() ^ key) >>> 0;
      if (!count || count > maxNameLength)
        throw new Error("Invalid RGSS archive filename length.");
      const entry = await read(count + 4);
      for (let index = 0; index < count; index++) {
        key = nextKey(key);
        entry[index] ^= key & 0xff;
      }
      key = nextKey(key);
      const length = (entry.readUInt32LE(count) ^ key) >>> 0;
      key = nextKey(key);
      const name = entryName(entry.subarray(0, count));
      if (length > size - position)
        throw new Error(`Truncated RGSS archive entry ${name}.`);
      yield { name, offset: position, length, key };
      position += length;
    }
    return;
  }

  const mask = ((await read(4)).readUInt32LE() * 9 + 3) >>> 0;
  while (true) {
    const offset = ((await read(4)).readUInt32LE() ^ mask) >>> 0;
    if (!offset) return;
    limit = Math.min(limit, offset);
    const entry = await read(12);
    const length = (entry.readUInt32LE() ^ mask) >>> 0;
    const key = (entry.readUInt32LE(4) ^ mask) >>> 0;
    const count = (entry.readUInt32LE(8) ^ mask) >>> 0;
    if (!count || count > maxNameLength)
      throw new Error("Invalid RGSS archive filename length.");
    const bytes = await read(count);
    for (let index = 0; index < count; index++)
      bytes[index] ^= (mask >>> ((index % 4) * 8)) & 0xff;
    const name = entryName(bytes);
    if (length > size - offset)
      throw new Error(`Truncated RGSS archive entry ${name}.`);
    yield { name, offset, length, key };
  }
}

async function writeEntry(file, entry, destination, buffer) {
  const output = await open(destination, "w");
  try {
    let { key } = entry;
    for (let position = 0; position < entry.length; position += buffer.length) {
      const count = Math.min(buffer.length, entry.length - position);
      await readExactly(file, buffer, count, entry.offset + position);
      const aligned = count - (count % 4);
      for (let index = 0; index < aligned; index += 4) {
        buffer.writeUInt32LE((buffer.readUInt32LE(index) ^ key) >>> 0, index);
        key = nextKey(key);
      }
      for (let index = aligned; index < count; index++) {
        buffer[index] ^= (key >>> ((index - aligned) * 8)) & 0xff;
      }
      await output.writeFile(buffer.subarray(0, count));
    }
  } finally {
    await output.close();
  }
}

export async function extractRgssArchive(path, destinationFor) {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    const buffer = Buffer.allocUnsafe(chunkSize);
    let extracted = 0;
    for await (const entry of archiveEntries(file, size)) {
      const destination = await destinationFor(entry.name);
      if (!destination) continue;
      await writeEntry(file, entry, destination, buffer);
      extracted++;
    }
    return extracted;
  } finally {
    await file.close();
  }
}
