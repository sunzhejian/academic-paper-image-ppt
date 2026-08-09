# Run contract

## Directory layout

```text
<run-root>/
├── inputs/
├── input-manifest.json
├── source-notes.txt
├── evidence.json
├── outline.draft.md
├── preview-prompts/
├── generated/
├── previews/
├── imagegen-manifest.json
├── assets/
├── asset-manifest.json
├── deck-spec.json
├── state.json
├── qa-ledger.txt
├── render/
└── final/
```

There is intentionally no final `slides/` image directory. Image generation ends at the four style previews.

## Path and provenance safety

Every filesystem reference in every JSON contract must be a non-empty path relative to `<run-root>`.

- Reject URI schemes, absolute POSIX paths, Windows drive/UNC paths, drive-relative paths, leading `~`, NUL bytes, and every `..` segment.
- Resolve existing files with `realpath`; reject a symlink or junction whose canonical target escapes the canonical run root.
- Fixed control files (`state.json`, `input-manifest.json`, `imagegen-manifest.json`, `evidence.json`, `asset-manifest.json`, and `deck-spec.json`) receive the same containment check.
- Unknown fields are rejected. Do not hide new path or provenance fields outside these schemas.
- SHA256 is mandatory for every input, preview output, and strict asset. Hash file contents with a streaming digest.

## Input manifest

`input-manifest.json` is an array. Allowed keys are exactly `id`, `kind`, `file`, `sha256`, and optional `label`.

```json
[
  {
    "id": "paper-01",
    "kind": "paper",
    "file": "inputs/paper.pdf",
    "sha256": "64-lowercase-or-uppercase-hex-characters",
    "label": "Primary paper"
  }
]
```

Allowed kinds are `paper`, `data`, `reference_image`, and `strict_figure_source`. IDs are lowercase ASCII identifiers and must be unique.

## Preview state and provenance

After generating and reviewing four previews, write:

```json
{
  "phase": "awaiting_style_selection",
  "selected_style_id": null,
  "full_generation_authorized": false,
  "requested_slide_count": 12
}
```

`requested_slide_count` may be `null` at the preview gate but must be a positive integer before assembly. Display all four previews and end the turn; placeholders and vague preferences do not authorize assembly.

`imagegen-manifest.json` must contain exactly four entries, with IDs `theme-01` through `theme-04`. Final-slide generations and extra IDs are forbidden.

```json
[
  {
    "kind": "preview",
    "id": "theme-01",
    "backend": "agent image backend",
    "tool_name": "image_gen",
    "model_requested": "gpt-image-2",
    "model_reported": null,
    "mode": "edit",
    "prompt_file": "preview-prompts/theme-01.txt",
    "input_ids": ["paper-01", "reference-01"],
    "generated_source": "generated/theme-01.png",
    "copied_to": "previews/theme-01.png",
    "sha256": "64-hex-characters"
  }
]
```

Allowed keys are exactly those shown. `input_ids` references `input-manifest.json`; it never contains paths. `generated_source` and `copied_to` must both be valid PNGs whose hashes equal the recorded SHA256. Keep `model_reported` as `null` unless the backend explicitly reports it.

## Evidence and strict assets

Evidence uses `source_id`, never a source path. See `evidence-contract.md`.

`asset-manifest.json` contains only strict original figures:

```json
[
  {
    "id": "figure-01",
    "kind": "strict_figure",
    "file": "assets/figure-01.png",
    "sha256": "64-hex-characters",
    "source_input_id": "figure-source-01",
    "alt": "Figure 1 from the authorized paper"
  }
]
```

The source input must have kind `strict_figure_source`. The asset SHA256 must equal both the file digest and the source input SHA256. Strict assets are PNG only, embedded independently with `fit: contain`, and never cropped or transformed.

## Editable deck spec

Top-level `deck-spec.json` keys are exactly:

```json
{
  "deck_title": "Example Academic Presentation",
  "slide_count": 1,
  "aspect_ratio": "16:9",
  "output_mode": "native-editable",
  "selected_style_id": 2,
  "theme": {
    "background": "F7FAFC",
    "primary": "1F4E79",
    "accent": "2A9D8F",
    "muted": "94A3B8",
    "text": "152238",
    "font_face": "Arial",
    "cjk_font_face": "Microsoft YaHei",
    "title_font_size": 36,
    "body_font_size": 16,
    "show_slide_numbers": true
  },
  "slides": []
}
```

Each slide contains `number`, `title`, optional `section` and `notes`, `sources`, `evidence_ids`, and `elements`. Slide sources use `source_id`, optional positive `page`, and optional `figure_or_table`.

Allowed native element types:

- `text`: editable text box with `text`, `x`, `y`, `w`, `h` and optional font/alignment settings;
- `shape`: editable native shape and optional editable text overlay;
- `connector`: editable line with endpoints and optional arrows;
- `table`: editable native table with rectangular `rows`;
- `chart`: editable native bar, column, line, pie, or doughnut chart with inline evidence-backed series;
- `image`: independent strict figure referenced by `asset_id`; `fit` must be `contain`.

All coordinates are in inches inside a 13.333333 x 7.5 canvas. Element IDs must be unique per slide. Full-slide image fields, arbitrary media paths, HTML, SVG, videos, macros, and executable objects are not supported.

Before assembly, write:

```json
{
  "phase": "editable_deck_spec_ready",
  "selected_style_id": 2,
  "full_generation_authorized": true,
  "requested_slide_count": 12
}
```

`selected_style_id` must be 1–4 and match the deck spec. `requested_slide_count` must match `slide_count`.

## Public assembly runtime

Install only lockfile-resolved public dependencies:

```bash
npm --prefix skill ci
node skill/scripts/validate_run.mjs --run <run-root> --mode assemble
node skill/scripts/assemble_editable_deck.mjs --run <run-root> --out <run-root>/final/<deck>.pptx
```

The assembler writes only under `final/`, refuses overwrite by default, snapshots validated strict image bytes, writes through a same-directory temporary PPTX, and atomically updates `state.json` to:

```json
{
  "phase": "assembled",
  "assembled_pptx": "final/deck.pptx"
}
```

Use `--force` only for an explicitly intended replacement of an existing regular file.

## QA boundary

Render every slide, inspect a montage and full-size pages, and open the deck in a compatible editor. Confirm object editability, font substitution, overflow, contrast, chart values, notes, and strict-figure fidelity. Automated checks support but do not replace human review. Record repairs and limitations in `qa-ledger.txt` before setting `phase: qa_passed`.
