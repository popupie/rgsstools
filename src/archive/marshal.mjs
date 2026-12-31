import { deflateSync, inflateSync } from "node:zlib";

function marshalReader(bytes) {
  let offset = 0;
  function take(length) {
    if (length < 0 || length > bytes.length - offset)
      throw new Error("Truncated Ruby Marshal data.");
    const value = bytes.subarray(offset, offset + length);
    offset += length;
    return value;
  }
  const tag = () => String.fromCharCode(take(1)[0]);
  function integer() {
    const marker = take(1).readInt8();
    if (!marker) return 0;
    if (marker >= 5) return marker - 5;
    if (marker <= -5) return marker + 5;
    const width = Math.abs(marker);
    const value = take(width).readUIntLE(0, width);
    return marker < 0 ? value - 2 ** (8 * width) : value;
  }
  function count() {
    const length = integer();
    if (length < 0 || length > bytes.length - offset)
      throw new Error("Invalid Ruby Marshal length.");
    return length;
  }
  function readValue(depth = 0) {
    if (depth > 16) throw new Error("Invalid Ruby Marshal metadata nesting.");
    const type = tag();
    switch (type) {
      case "I": {
        const value = readValue(depth + 1);
        const attributes = count();
        for (let index = 0; index < attributes; index++) {
          readValue(depth + 1);
          readValue(depth + 1);
        }
        return value;
      }
      case "l":
        take(1); // Sign of a large section ID.
        take(count() * 2);
        return;
      case '"': {
        const start = offset;
        const value = take(count());
        return { value, start, end: offset };
      }
      case ":":
        take(count());
        return;
      case "i":
      case "@":
      case ";":
        integer();
        return;
      case "0":
      case "T":
      case "F":
        return;
      default:
        throw new Error(
          `Unexpected Ruby Marshal type ${JSON.stringify(type)} in the script section.`,
        );
    }
  }
  return { take, tag, count, readValue };
}

// Decode just the section metadata and zlib strings. Offsets cover the
// compressed payload and its length, excluding any Ruby encoding metadata.
export function* scriptSections(bytes) {
  const reader = marshalReader(bytes);
  if (!reader.take(2).equals(Buffer.from([4, 8])) || reader.tag() !== "[")
    throw new Error("Invalid script data.");
  const sections = reader.count();
  let remaining = 64 * 1024 * 1024;
  for (let section = 1; section <= sections; section++) {
    if (reader.tag() !== "[" || remaining <= 0)
      throw new Error("Unsupported script section.");
    const fields = reader.count();
    if (fields < 3) throw new Error("Incomplete script section.");
    reader.readValue(); // ID
    reader.readValue(); // Name
    const payload = reader.readValue();
    if (!payload) throw new Error("Expected compressed script text.");
    const source = inflateSync(payload.value, { maxOutputLength: remaining });
    remaining -= source.length;
    yield { section, source, start: payload.start, end: payload.end };
    for (let i = 3; i < fields; i++) reader.readValue();
  }
}

function marshalLength(length) {
  if (length < 123) return Buffer.from([length ? length + 5 : 0]);
  const bytes = Buffer.alloc(5);
  const width = Math.ceil(Math.log2(length + 1) / 8);
  bytes[0] = width;
  bytes.writeUIntLE(length, 1, width);
  return bytes.subarray(0, width + 1);
}

export function transformFirstScript(bytes, transform) {
  const first = scriptSections(bytes).next().value;
  if (!first)
    throw new Error("Expected at least one RPG Maker script section.");
  const updated = transform(first.source);
  if (updated === first.source) return bytes;
  const compressed = deflateSync(updated);
  return Buffer.concat([
    bytes.subarray(0, first.start),
    marshalLength(compressed.length),
    compressed,
    bytes.subarray(first.end),
  ]);
}
