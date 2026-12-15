/**
 * Read and write the text chunks in a PNG.
 *
 * A share card is a picture, so nothing in the repository can tell whether the
 * numbers inside it match the site. The card is therefore drawn and labelled
 * with the same figures in one place, and those figures are written into a
 * `tEXt` chunk of the PNG. A later check reads the chunk back and compares it
 * with the figures the site serves, so a card built from older figures is
 * visible as data instead of as a picture nobody reads.
 *
 * The image bytes are untouched: the chunk is added before `IEND`, so every
 * PNG decoder ignores it.
 */

import zlib from 'node:zlib';

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let crcTable = null;

function table() {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    crcTable[index] = value >>> 0;
  }
  return crcTable;
}

/** CRC-32 of a buffer, using node:zlib when the runtime has it. */
export function crc32(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (typeof zlib.crc32 === 'function') return zlib.crc32(bytes) >>> 0;
  const lookup = table();
  let crc = 0xffffffff;
  for (const byte of bytes) crc = lookup[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type, 'latin1');
  const body = Buffer.concat([typeBytes, data]);
  const output = Buffer.alloc(data.length + 12);
  output.writeUInt32BE(data.length, 0);
  typeBytes.copy(output, 4);
  data.copy(output, 8);
  output.writeUInt32BE(crc32(body), data.length + 8);
  return output;
}

/** The chunks of a PNG, in order, with the byte range of each one. */
export function readChunks(png) {
  const buffer = Buffer.isBuffer(png) ? png : Buffer.from(png);
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(SIGNATURE)) {
    throw new Error('not a PNG: the signature is missing');
  }
  const chunks = [];
  let offset = 8;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('latin1');
    const end = offset + 12 + length;
    if (end > buffer.length) throw new Error(`not a PNG: the ${type} chunk runs past the end`);
    chunks.push({
      type,
      data: buffer.subarray(offset + 8, offset + 8 + length),
      start: offset,
      end,
    });
    offset = end;
    if (type === 'IEND') break;
  }
  return chunks;
}

export function isValidKeyword(keyword) {
  const text = String(keyword ?? '');
  return text.length >= 1 && text.length <= 79
    && /^[\x20-\x7e]+$/.test(text)
    && !text.startsWith(' ') && !text.endsWith(' ') && !text.includes('  ');
}

/**
 * Add a `tEXt` chunk, replacing an earlier one with the same keyword.
 *
 * PNG stores the keyword and the text as Latin-1 with a NUL between them, so
 * the text must be ASCII. Card figures are JSON, which is ASCII.
 */
export function addTextChunk(png, keyword, text) {
  if (!isValidKeyword(keyword)) throw new Error(`invalid PNG text keyword: ${keyword}`);
  const value = Buffer.from(String(text ?? ''), 'latin1');
  if (value.some((byte) => byte > 0x7e || byte < 0x20)) {
    throw new Error(`PNG text for ${keyword} must be printable ASCII`);
  }
  const chunks = readChunks(png);
  if (!chunks.some((item) => item.type === 'IEND')) throw new Error('not a PNG: no IEND chunk');

  const out = [png.subarray(0, 8)];
  for (const item of chunks) {
    if (item.type === 'tEXt') {
      const nul = item.data.indexOf(0);
      const existing = nul > 0 ? item.data.subarray(0, nul).toString('latin1') : '';
      if (existing === keyword) continue;
    }
    if (item.type === 'IEND') {
      out.push(chunk('tEXt', Buffer.concat([Buffer.from(keyword, 'latin1'), Buffer.from([0]), value])));
    }
    out.push(png.subarray(item.start, item.end));
  }
  return Buffer.concat(out);
}

/** The text of a `tEXt` chunk, or null when the PNG has no such chunk. */
export function readTextChunk(png, keyword) {
  for (const item of readChunks(png)) {
    if (item.type !== 'tEXt') continue;
    const nul = item.data.indexOf(0);
    if (nul < 0 || item.data.subarray(0, nul).toString('latin1') !== keyword) continue;
    return item.data.subarray(nul + 1).toString('latin1');
  }
  return null;
}
