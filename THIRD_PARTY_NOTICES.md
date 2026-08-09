# Third-Party Notices

This repository's original code and documentation are licensed under the [MIT License](LICENSE). Third-party software, services, fonts, papers, and images remain subject to their own licenses and terms.

## PptxGenJS

- Package: `pptxgenjs`
- Version: `4.0.1`
- License: MIT
- Upstream: <https://github.com/gitbrent/PptxGenJS>

PptxGenJS creates native editable text, shapes, connectors, tables, charts, independent strict-figure images, and speaker notes. Its license text and package metadata are available from the installed package and upstream repository. The dependency version is resolved from the committed lockfile; install it with `npm --prefix skill ci`.

PptxGenJS 4.0.1 declares an `image-size` dependency. Inspection of this pinned distribution did not find a runtime import from its published Node bundle, but the declared dependency still affects installation and audit results. The upstream parser has denial-of-service advisories for formats this Skill does not accept. As a defense-in-depth dependency constraint, this repository overrides it with the local MIT-licensed `skill/vendor/image-size-safe/` compatibility adapter. The adapter recognizes only PNG inputs with a valid signature and IHDR structure/CRC and rejects every other format. Direct adapter tests and end-to-end assembly tests exercise this boundary; the run validator independently verifies strict assets before assembly.

## Node.js and npm

Node.js and npm are required development/runtime tools and are not bundled with this repository. Their respective licenses apply.

## Image-generation backends

No image model weights or hosted model service are distributed by this repository. Image generation is used only for the four style-preview auditions. Codex may provide an integrated image backend; other Agents require an equivalent preview backend. Each provider's service terms, data-processing policy, usage limits, and output terms apply independently.

Do not claim a specific model version unless the selected backend reports it directly.

## Source documents, figures, fonts, and trademarks

Papers, figures, screenshots, fonts, logos, and reference images supplied by users are not relicensed by this project. Users are responsible for copyright, confidentiality, attribution, trademark, and redistribution compliance.

Microsoft PowerPoint and other rendering applications are not bundled. Their names and trademarks belong to their respective owners.
