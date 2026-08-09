# Prompt and style-translation contracts

## Bilingual hierarchy

- Use Chinese for takeaways and explanations.
- Use English for concise section labels, paper titles, method names, variables, and technical terms.
- Introduce a term once as `中文术语 (English term)`; do not duplicate paragraphs.
- Preserve equations, chemical names, genes, proteins, materials, abbreviations, and units verbatim.

## Four preview themes

Use the same six-slide audition packet in every preview.

1. `Glacier Blue / 冰川蓝`: white, deep navy, cyan-blue accents; precise grid and restrained scientific linework.
2. `Sage Green / 鼠尾草绿`: ivory, forest green, mint gray; calm editorial rhythm and organic whitespace.
3. `Burgundy Sand / 酒红沙金`: warm white, burgundy, restrained sand-gold; mature journal-club tone.
4. `Indigo Violet / 靛青紫`: pearl gray, indigo, muted lavender; contemporary computational-science tone.

If the user supplies a style reference, inherit layout grammar, spacing, typography mood, density, and line weight while retaining four distinguishable palette families. Learn style only; never copy its text, data, logo, or institution mark.

## Preview prompt skeleton

```text
Use case: productivity-visual
Asset type: academic PowerPoint slide-browser preview
Primary request: create one polished slide-sorter view showing six distinct miniature 16:9 academic slides in a 2 x 3 grid
Subject: <paper topic and common six-slide audition packet>
Style/medium: <theme name and complete visual system>
Composition/framing: wide landscape browser view; even gutters; six visibly different slide silhouettes; coherent deck identity
Text (verbatim): only short titles and supplied key labels
Input roles: authorized reference images are style-only; paper figures are visual context only for this preview
Constraints: Chinese-English academic typography; no invented data; no logo; no watermark; no fake UI chrome; no tiny paragraphs; no duplicated layout
```

Call imagegen four times, once per theme. A single four-quadrant board, one call requesting variants, or programmatic recoloring does not satisfy the gate. Record the exact prompt and tool provenance for each call.

## Selected-preview to native-theme translation

After the user selects one preview, do not generate final slide images. Convert visual observations into explicit editable tokens:

```text
palette: background, primary, accent, muted, text RGB
typography: Latin and CJK font families; title/body sizes; weight hierarchy
grid: outer margins, columns, gutters, title band, footer exclusion zone
shape language: corner radius, line weight, fill transparency, arrow style
density: maximum body lines, chart/table density, whitespace target
motifs: one or two repeatable native-shape motifs only
```

Apply those tokens in `deck-spec.json`. Final visual elements must be native PowerPoint text, shapes, connectors, tables, and charts. Strict paper figures remain independent original PNG objects. The selected preview itself must never be embedded as a final slide or background.

Use varied narrative roles: cover, question, process, data evidence, mechanism, validation, limitation, summary. Avoid repeating adjacent silhouettes and avoid decorative elements that compete with the evidence.
