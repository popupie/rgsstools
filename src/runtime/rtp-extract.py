"""Read the asset payload from the three SHA-256-pinned official RTP archives."""

import hashlib
import io
import lzma
import struct
import sys
import zipfile
import zlib
from pathlib import Path
from typing import NamedTuple


class Installer(NamedTuple):
    setup: str
    metadata_offset: int
    file_table_offset: int
    payload_base: int
    encoding: str
    legacy_records: bool = False
    external_payload: str = ""


class Asset(NamedTuple):
    path: Path
    offset: int
    size: int
    checksum: bytes
    chunk_offset: int
    chunk_size: int


# Offsets are specific to the archives pinned in rtp.mjs. The file table
# offset is relative to the decoded primary metadata stream.
INSTALLERS = {
    "xp_rtp103": Installer(
        "RPGXP_RTP103/Setup.exe", 21280710, 13079, 52736, "cp932", True
    ),
    "vx_rtp202": Installer(
        "RPGVX_RTP202/setup.exe", 36573850, 12171, 54272, "cp932"
    ),
    "vxace_rtp100": Installer(
        "RPGVXAce_RTP100/Setup.exe",
        140800,
        35341,
        0,
        "utf-16le",
        external_payload="RPGVXAce_RTP100/Setup-1.bin",
    ),
}
ASSET_DIRECTORIES = {"Audio", "Graphics", "Fonts"}
UINT32 = struct.Struct("<I")
LOCATION = struct.Struct("<IIIQQQ")


def read_exact(stream, size):
    data = stream.read(size)
    if len(data) != size:
        raise ValueError("Truncated RTP installer.")
    return data


def lzma_options(stream):
    properties, dictionary_size = struct.unpack("<BI", read_exact(stream, 5))
    return {
        "format": lzma.FORMAT_RAW,
        "filters": [{
            "id": lzma.FILTER_LZMA1,
            "lc": properties % 9,
            "lp": properties // 9 % 5,
            "pb": properties // 45,
            "dict_size": dictionary_size,
        }],
    }


def read_metadata(stream):
    expected_crc, = UINT32.unpack(read_exact(stream, 4))
    header = read_exact(stream, 5)
    if zlib.crc32(header) != expected_crc:
        raise ValueError("Invalid RTP metadata header checksum.")
    size, compressed = struct.unpack("<IB", header)
    blocks = bytearray()
    while size:
        block_size = min(size, 4100)
        expected_crc, = UINT32.unpack(read_exact(stream, 4))
        block = read_exact(stream, block_size - 4)
        if zlib.crc32(block) != expected_crc:
            raise ValueError("Invalid RTP metadata block checksum.")
        blocks.extend(block)
        size -= block_size
    if not compressed:
        return blocks
    with io.BytesIO(blocks) as raw:
        return lzma.LZMADecompressor(**lzma_options(raw)).decompress(raw.read())


def read_string(stream):
    size, = UINT32.unpack(read_exact(stream, 4))
    return read_exact(stream, size)


def asset_locations(installer, names, locations):
    digest_size = 16 if installer.legacy_records else 20
    # Location fields, digest, timestamp/version fields, then one or two flag bytes.
    record_size = LOCATION.size + digest_size + 16 + (1 if installer.legacy_records else 2)
    file_count, remainder = divmod(len(locations), record_size)
    if remainder:
        raise ValueError("Unexpected RTP file location table size.")

    names.seek(installer.file_table_offset)
    for _ in range(file_count):
        read_string(names)  # Source name.
        destination = read_string(names).decode(installer.encoding)
        # Font name, optional assembly name, and six condition strings.
        for _ in range(7 if installer.legacy_records else 8):
            read_string(names)
        record = read_exact(names, 43)
        location, = UINT32.unpack_from(record, 20)  # After the Windows version range.

        root, *parts = destination.split("\\")
        if root != "{app}" or len(parts) < 2 or parts[0] not in ASSET_DIRECTORIES:
            continue
        if any(part in ("", ".", "..") or any(c in part for c in ":/\x00") for part in parts):
            raise ValueError(f"Invalid RTP asset path {destination!r}.")
        if location >= file_count:
            raise ValueError(f"Invalid RTP file location for {destination!r}.")

        start = location * record_size
        first_slice, last_slice, chunk, offset, size, packed_size = LOCATION.unpack_from(locations, start)
        flags = locations[start + LOCATION.size + digest_size + 16]
        # The official assets occupy one unencrypted LZMA1 chunk and use no
        # executable instruction filter.
        if first_slice or last_slice or (flags & 0xD0) != 0x80:
            raise ValueError(f"Unsupported RTP compression flags for {destination!r}.")
        checksum_start = start + LOCATION.size
        checksum = locations[checksum_start:checksum_start + digest_size]
        yield Asset(Path(*parts), offset, size, checksum, chunk, packed_size)


def extract(archive, installer, output):
    with zipfile.ZipFile(archive) as package:
        with package.open(installer.setup) as setup:
            setup.seek(installer.metadata_offset + 64)  # Skip the setup version identifier.
            names = read_metadata(setup)
            locations = read_metadata(setup)
        files = list(asset_locations(installer, io.BytesIO(names), locations))
        chunks = {(asset.chunk_offset, asset.chunk_size) for asset in files}
        if len(chunks) != 1:
            raise ValueError("Expected one RTP asset data chunk.")
        (chunk, packed_size), = chunks
        payload = installer.external_payload or installer.setup
        start = installer.payload_base + chunk
        if start + 4 + packed_size > package.getinfo(payload).file_size:
            raise ValueError("Truncated RTP asset data chunk.")

        digest = hashlib.md5 if installer.legacy_records else hashlib.sha1
        digest_options = {"usedforsecurity": False} if sys.version_info >= (3, 9) else {}
        with package.open(payload) as raw:
            raw.seek(start)
            if read_exact(raw, 4) != b"zlb\x1a":
                raise ValueError("Invalid RTP asset data chunk.")
            options = lzma_options(raw)
            with lzma.LZMAFile(raw, **options) as data:
                for asset in sorted(files, key=lambda asset: asset.offset):
                    data.seek(asset.offset)
                    contents = read_exact(data, asset.size)
                    if digest(contents, **digest_options).digest() != asset.checksum:
                        raise ValueError(f"Invalid RTP asset checksum for {asset.path}.")
                    target = output / asset.path
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with target.open("xb") as file:
                        file.write(contents)


if __name__ == "__main__":
    archive, name, output = sys.argv[1:]
    try:
        extract(archive, INSTALLERS[name], Path(output))
    except (OSError, ValueError, EOFError, zipfile.BadZipFile) as error:
        sys.exit(str(error))
