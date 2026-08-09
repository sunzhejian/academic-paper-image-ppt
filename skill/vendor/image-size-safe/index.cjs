"use strict";

const fs = require("node:fs");

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function firstPngHeader(input) {
  if (Buffer.isBuffer(input) || input instanceof Uint8Array) return Buffer.from(input).subarray(0, 33);
  if (typeof input !== "string") throw new TypeError("Expected a PNG path, Buffer, or Uint8Array");
  const header = Buffer.alloc(33);
  const descriptor = fs.openSync(input, "r");
  try {
    let offset = 0;
    while (offset < header.length) {
      const bytesRead = fs.readSync(descriptor, header, offset, header.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    return header.subarray(0, offset);
  } finally {
    fs.closeSync(descriptor);
  }
}

function imageSize(input) {
  const bytes = firstPngHeader(input);
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw new TypeError("Only validated PNG images are supported");
  if (bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR") throw new TypeError("Invalid PNG IHDR chunk");
  if (crc32(bytes.subarray(12, 29)) !== bytes.readUInt32BE(29)) throw new TypeError("Invalid PNG IHDR CRC");

  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const bitDepth = bytes[24];
  const colorType = bytes[25];
  const allowedDepths = new Map([
    [0, new Set([1, 2, 4, 8, 16])],
    [2, new Set([8, 16])],
    [3, new Set([1, 2, 4, 8])],
    [4, new Set([8, 16])],
    [6, new Set([8, 16])],
  ]);
  if (width === 0 || height === 0) throw new TypeError("PNG dimensions must be positive");
  if (!allowedDepths.get(colorType)?.has(bitDepth)) throw new TypeError("Invalid PNG color type or bit depth");
  if (bytes[26] !== 0 || bytes[27] !== 0 || ![0, 1].includes(bytes[28])) throw new TypeError("Invalid PNG IHDR methods");
  return { width, height, type: "png" };
}

imageSize.imageSize = imageSize;
imageSize.default = imageSize;
imageSize.types = ["png"];
imageSize.disableTypes = () => {};

module.exports = imageSize;
