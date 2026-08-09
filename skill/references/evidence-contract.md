# Evidence contract

## Claim classes

- `reported`: explicitly stated, measured, tabulated, plotted, or defined by an authorized source.
- `derived`: computed only from reported values; record inputs and derivation.
- `interpretation`: synthesis, mechanism interpretation, limitation, or recommendation added for presentation logic.

## Evidence record

`evidence.json` is an array. Allowed keys are exactly those shown:

```json
{
  "claim_id": "claim-001",
  "claim": "Concise audience-facing claim",
  "kind": "reported",
  "source_id": "paper-01",
  "page": 5,
  "figure_or_table": "Figure 3",
  "value": 0.42,
  "unit": null,
  "derivation": null
}
```

`source_id` references `input-manifest.json`; never place a filesystem path or URI in an evidence record. `source_id` is required for `reported` and `derived` claims. An `interpretation` may omit it. Use `null` rather than guessing optional missing fields. A `derived` record must explain the derivation.

## Fidelity rules

- Write `文献未报告 / not reported` for missing results.
- Do not convert a planned metric into a measured result.
- Label model/simulation output as such; do not call it experimental evidence.
- Label inferred mechanisms as `综合推断 / interpretive synthesis` when not author-reported.
- Preserve original data figures as strict, byte-identical independent assets; never ask imagegen to redraw them.
- Build editable native charts only from evidence-backed values. Record transformations, aggregation, exclusions, and formulas.
- Stop if the authorized strict figure cannot be embedded without crop, recoloring, relabeling, or content change.

## Slide linkage

Every slide has an `evidence_ids` array. Slides with non-trivial values or source claims must reference existing evidence records; a cover or section divider may use an empty array.

Each slide also has a structured `sources` array using `source_id`, page, and figure/table identifier. The assembler writes these to a `[Sources]` block in speaker notes.
