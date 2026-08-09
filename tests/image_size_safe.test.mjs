import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

import { crc32, makePng } from "./fixture.mjs";

const require = createRequire(new URL("../skill/package.json", import.meta.url));
const imageSize = require("../skill/vendor/image-size-safe/index.cjs");

test("safe image-size adapter accepts a complete valid PNG IHDR", () => {
  assert.deepEqual(imageSize(makePng(320, 180)), { width: 320, height: 180, type: "png" });
});

test("safe image-size adapter rejects malformed signature, type, CRC, and IHDR methods", () => {
  const signature = Buffer.from(makePng());
  signature[0] = 0;
  assert.throws(() => imageSize(signature), /validated PNG/);

  const type = Buffer.from(makePng());
  type.write("JHDR", 12, "ascii");
  assert.throws(() => imageSize(type), /IHDR chunk/);

  const crc = Buffer.from(makePng());
  crc[29] ^= 0xff;
  assert.throws(() => imageSize(crc), /IHDR CRC/);

  const method = Buffer.from(makePng());
  method[26] = 1;
  method.writeUInt32BE(crc32(method.subarray(12, 29)), 29);
  assert.throws(() => imageSize(method), /IHDR methods/);
});

test("safe image-size adapter refuses non-PNG formats", () => {
  assert.throws(() => imageSize(Buffer.from("GIF89a", "ascii")), /validated PNG/);
  assert.throws(() => imageSize(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), /validated PNG/);
});
