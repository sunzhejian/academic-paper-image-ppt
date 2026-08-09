# PNG-only image-size compatibility adapter

PptxGenJS 4.0.1 declares `image-size`. Inspection of the pinned published Node bundle did not find a runtime import, but the dependency remains part of installation and security-audit resolution. This local MIT-licensed compatibility package constrains that slot to the only format accepted for strict figures.

The adapter reads at most the first 33 bytes, checks the complete PNG signature, IHDR length/type/CRC, dimensions, color-type/bit-depth combination, and PNG methods, then returns width and height. It rejects non-PNG formats and is directly covered by `tests/image_size_safe.test.mjs`.

This is a narrow compatibility adapter, not a general image decoder. The run validator separately checks every declared strict asset and its streaming SHA256 before assembly.
