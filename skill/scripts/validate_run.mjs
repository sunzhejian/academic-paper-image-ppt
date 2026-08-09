import crypto from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const SHA256_PATTERN = /^[0-9a-f]{64}$/i;
const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const URI_PATTERN = /^[a-z][a-z0-9+.-]*:/i;
const COLOR_PATTERN = /^[0-9a-f]{6}$/i;
const XML_FORBIDDEN_CONTROL_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/;
const FONT_XML_UNSAFE_PATTERN = /[\u0000-\u001F\u007F<>&"']/;
const SLIDE_WIDTH = 13.333333;
const SLIDE_HEIGHT = 7.5;
const INPUT_KINDS = new Set(["paper", "data", "reference_image", "strict_figure_source"]);
const CLAIM_KINDS = new Set(["reported", "derived", "interpretation"]);
const SHAPE_TYPES = new Set(["rect", "roundRect", "ellipse", "chevron", "hexagon", "parallelogram", "pentagon"]);
const CHART_TYPES = new Set(["bar", "column", "line", "pie", "doughnut"]);

function fail(message) {
  throw new Error(message);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function ensureRecord(value, label) {
  if (!isRecord(value)) fail(`${label} must be an object`);
  return value;
}

function ensureOnlyKeys(value, allowed, label) {
  ensureRecord(value, label);
  for (const key of Object.keys(value)) if (!allowed.has(key)) fail(`${label} contains unsupported field: ${key}`);
}

function requireString(value, label) {
  if (typeof value !== "string" || value.trim() === "") fail(`${label} must be a non-empty string`);
  rejectInvalidXmlCharacters(value, label);
  return value;
}

function rejectInvalidXmlCharacters(value, label) {
  if (typeof value === "string" && XML_FORBIDDEN_CONTROL_PATTERN.test(value)) {
    fail(`${label} contains a character forbidden by XML 1.0`);
  }
}

function requireFontFace(value, label) {
  const face = requireString(value, label);
  if (face.trim() !== face || face.length > 128 || FONT_XML_UNSAFE_PATTERN.test(face)) {
    fail(`${label} is not a safe font family name`);
  }
  return face;
}

function optionalString(value, label) {
  if (value == null) return null;
  return requireString(value, label);
}

function requireId(value, label) {
  const id = requireString(value, label);
  if (!ID_PATTERN.test(id)) fail(`${label} must use lowercase letters, digits, dots, underscores, or hyphens`);
  return id;
}

function requireColor(value, label) {
  const color = requireString(value, label);
  if (!COLOR_PATTERN.test(color)) fail(`${label} must be a six-digit RGB hex color without '#'`);
  return color.toUpperCase();
}

function requireFiniteNumber(value, label, { min = -Infinity, max = Infinity, exclusiveMin = false } = {}) {
  if (!Number.isFinite(value)) fail(`${label} must be a finite number`);
  if ((exclusiveMin ? value <= min : value < min) || value > max) fail(`${label} is outside the allowed range`);
  return value;
}

async function readJson(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

function isWithin(root, target) {
  const relative = path.relative(root, target);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

function validateRelativePath(relative, label) {
  if (typeof relative !== "string" || relative.trim() === "") fail(`${label} must be a non-empty relative path`);
  rejectInvalidXmlCharacters(relative, label);
  if (relative.trim() !== relative) fail(`${label} must not contain leading or trailing whitespace`);
  if (relative.includes("\0")) fail(`${label} contains a NUL byte`);
  if (URI_PATTERN.test(relative)) fail(`${label} must not use a URI or drive scheme`);
  if (path.isAbsolute(relative) || path.posix.isAbsolute(relative) || path.win32.isAbsolute(relative) || /^[A-Za-z]:/.test(relative)) {
    fail(`${label} must be relative to the run directory`);
  }
  const segments = relative.split(/[\\/]+/);
  if (segments.includes("..")) fail(`${label} must not contain '..' segments`);
  if (segments[0] === "~") fail(`${label} must not use a home-directory shortcut`);
}

/**
 * Resolve a run-owned path without allowing absolute paths, traversal, URIs,
 * or symlink escapes. Existing targets are returned as real paths.
 */
export async function resolveRunPath(root, relative, { mustExist = true, label = "path" } = {}) {
  validateRelativePath(relative, label);
  const lexicalRoot = path.resolve(root);
  const lexicalTarget = path.resolve(lexicalRoot, relative);
  if (!isWithin(lexicalRoot, lexicalTarget)) fail(`${label} escapes the run directory`);
  if (!mustExist) return lexicalTarget;

  let realRoot;
  let realTarget;
  try {
    realRoot = await fs.realpath(lexicalRoot);
  } catch (error) {
    if (error?.code === "ENOENT") fail(`Run directory does not exist: ${lexicalRoot}`);
    throw error;
  }
  try {
    realTarget = await fs.realpath(lexicalTarget);
  } catch (error) {
    if (error?.code === "ENOENT") fail(`${label} does not exist: ${relative}`);
    throw error;
  }
  if (!isWithin(realRoot, realTarget)) fail(`${label} resolves outside the run directory`);
  return realTarget;
}

export async function resolveRunFile(root, relative, label = "file") {
  const file = await resolveRunPath(root, relative, { label });
  if (!(await fs.stat(file)).isFile()) fail(`${label} is not a file: ${relative}`);
  return file;
}

async function readRunJson(root, relative) {
  const file = await resolveRunFile(root, relative, relative);
  return { file, value: await readJson(file) };
}

export async function sha256(file) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export async function pngInfo(file) {
  const header = Buffer.alloc(33);
  const handle = await fs.open(file, "r");
  let offset = 0;
  try {
    while (offset < header.length) {
      const { bytesRead } = await handle.read(header, offset, header.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
  } finally {
    await handle.close();
  }

  if (offset < header.length || !header.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) fail(`Invalid PNG signature: ${file}`);
  if (header.readUInt32BE(8) !== 13 || header.toString("ascii", 12, 16) !== "IHDR") fail(`Invalid PNG IHDR chunk: ${file}`);
  if (crc32(header.subarray(12, 29)) !== header.readUInt32BE(29)) fail(`Invalid PNG IHDR CRC: ${file}`);

  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  const bitDepth = header[24];
  const colorType = header[25];
  const allowedDepths = new Map([
    [0, new Set([1, 2, 4, 8, 16])],
    [2, new Set([8, 16])],
    [3, new Set([1, 2, 4, 8])],
    [4, new Set([8, 16])],
    [6, new Set([8, 16])],
  ]);
  if (width === 0 || height === 0) fail(`Invalid PNG dimensions: ${file}`);
  if (!allowedDepths.get(colorType)?.has(bitDepth)) fail(`Invalid PNG IHDR color type or bit depth: ${file}`);
  if (header[26] !== 0 || header[27] !== 0 || ![0, 1].includes(header[28])) fail(`Invalid PNG IHDR methods: ${file}`);
  return { width, height };
}

function requiredSha256(entry, label) {
  if (typeof entry.sha256 !== "string" || !SHA256_PATTERN.test(entry.sha256)) fail(`${label} requires a 64-character SHA256 digest`);
  return entry.sha256.toLowerCase();
}

function requireArray(value, label) {
  if (!Array.isArray(value)) fail(`${label} must be an array`);
  return value;
}

function uniqueIds(entries, label) {
  const ids = new Set();
  for (const entry of entries) {
    ensureRecord(entry, `${label} entry`);
    const id = requireId(entry.id, `${label}.id`);
    if (ids.has(id)) fail(`Duplicate ${label} id: ${id}`);
    ids.add(id);
  }
  return ids;
}

async function validateInputManifest(root, rawInputs) {
  const entries = requireArray(rawInputs, "input-manifest.json");
  uniqueIds(entries, "input");
  const inputs = new Map();
  for (const entry of entries) {
    ensureOnlyKeys(entry, new Set(["id", "kind", "file", "sha256", "label"]), `input ${entry.id || "<unknown>"}`);
    const id = requireId(entry.id, "input.id");
    if (!INPUT_KINDS.has(entry.kind)) fail(`input ${id}.kind is unsupported`);
    optionalString(entry.label, `input ${id}.label`);
    const file = await resolveRunFile(root, entry.file, `input ${id}.file`);
    const expectedSha = requiredSha256(entry, `input ${id}`);
    if ((await sha256(file)) !== expectedSha) fail(`Input SHA256 mismatch: ${id}`);
    inputs.set(id, { ...entry, file, relativeFile: entry.file, sha256: expectedSha });
  }
  return inputs;
}

function exactPreviewEntries(manifest) {
  const entries = requireArray(manifest, "imagegen-manifest.json");
  if (entries.length !== 4) fail("imagegen-manifest.json must contain exactly four preview entries and no final-slide generations");
  const expectedIds = Array.from({ length: 4 }, (_, index) => `theme-${String(index + 1).padStart(2, "0")}`);
  const expected = new Set(expectedIds);
  const indexed = new Map();
  for (const entry of entries) {
    if (!isRecord(entry) || entry.kind !== "preview") fail("imagegen-manifest.json may contain preview entries only");
    const id = requireId(entry.id, "preview.id");
    if (indexed.has(id)) fail(`Duplicate preview manifest id: ${id}`);
    if (!expected.has(id)) fail(`Unexpected preview manifest id: ${id}`);
    indexed.set(id, entry);
  }
  for (const id of expectedIds) if (!indexed.has(id)) fail(`Missing preview manifest entry: ${id}`);
  return { indexed, expectedIds };
}

async function validatePreviews(root, manifest, inputs) {
  const { indexed, expectedIds } = exactPreviewEntries(manifest);
  const allowed = new Set([
    "kind", "id", "backend", "tool_name", "model_requested", "model_reported", "mode",
    "prompt_file", "input_ids", "generated_source", "copied_to", "sha256",
  ]);
  for (const id of expectedIds) {
    const entry = indexed.get(id);
    ensureOnlyKeys(entry, allowed, `preview ${id}`);
    requireString(entry.backend, `preview ${id}.backend`);
    requireString(entry.tool_name, `preview ${id}.tool_name`);
    optionalString(entry.model_requested, `preview ${id}.model_requested`);
    optionalString(entry.model_reported, `preview ${id}.model_reported`);
    if (!["generate", "edit"].includes(entry.mode)) fail(`preview ${id}.mode must be generate or edit`);
    const promptFile = await resolveRunFile(root, entry.prompt_file, `preview ${id}.prompt_file`);
    const generatedFile = await resolveRunFile(root, entry.generated_source, `preview ${id}.generated_source`);
    const copiedFile = await resolveRunFile(root, entry.copied_to, `preview ${id}.copied_to`);
    if (path.extname(promptFile).toLowerCase() !== ".txt") fail(`preview ${id}.prompt_file must be a .txt file`);
    await pngInfo(generatedFile);
    await pngInfo(copiedFile);
    const expectedSha = requiredSha256(entry, id);
    if ((await sha256(generatedFile)) !== expectedSha) fail(`Generated preview SHA256 mismatch: ${id}`);
    if ((await sha256(copiedFile)) !== expectedSha) fail(`Copied preview SHA256 mismatch: ${id}`);
    const inputIds = requireArray(entry.input_ids, `preview ${id}.input_ids`);
    const seenInputs = new Set();
    for (const rawInputId of inputIds) {
      const inputId = requireId(rawInputId, `preview ${id}.input_ids[]`);
      if (!inputs.has(inputId)) fail(`preview ${id} references unknown input id ${inputId}`);
      if (seenInputs.has(inputId)) fail(`preview ${id} repeats input id ${inputId}`);
      seenInputs.add(inputId);
    }
  }
  return indexed;
}

function validateEvidence(rawEvidence, inputs) {
  const entries = requireArray(rawEvidence, "evidence.json");
  const allowed = new Set(["claim_id", "claim", "kind", "source_id", "page", "figure_or_table", "value", "unit", "derivation"]);
  const evidence = new Map();
  for (const entry of entries) {
    ensureRecord(entry, "evidence entry");
    const claimId = requireId(entry.claim_id, "evidence.claim_id");
    if (evidence.has(claimId)) fail(`Duplicate claim id: ${claimId}`);
    ensureOnlyKeys(entry, allowed, `evidence ${claimId}`);
    requireString(entry.claim, `evidence ${claimId}.claim`);
    if (!CLAIM_KINDS.has(entry.kind)) fail(`evidence ${claimId}.kind is unsupported`);
    if (entry.source_id != null) {
      const sourceId = requireId(entry.source_id, `evidence ${claimId}.source_id`);
      if (!inputs.has(sourceId)) fail(`evidence ${claimId} references unknown source id ${sourceId}`);
    } else if (entry.kind !== "interpretation") {
      fail(`evidence ${claimId}.source_id is required for reported or derived claims`);
    }
    if (entry.page != null && (!Number.isInteger(entry.page) || entry.page < 1)) fail(`evidence ${claimId}.page must be a positive integer or null`);
    optionalString(entry.figure_or_table, `evidence ${claimId}.figure_or_table`);
    if (entry.value != null && !["string", "number"].includes(typeof entry.value)) fail(`evidence ${claimId}.value must be a string, number, or null`);
    if (typeof entry.value === "string") rejectInvalidXmlCharacters(entry.value, `evidence ${claimId}.value`);
    optionalString(entry.unit, `evidence ${claimId}.unit`);
    optionalString(entry.derivation, `evidence ${claimId}.derivation`);
    if (entry.kind === "derived" && entry.derivation == null) fail(`evidence ${claimId}.derivation is required for derived claims`);
    evidence.set(claimId, entry);
  }
  return evidence;
}

async function validateAssetManifest(root, rawAssets, inputs) {
  const entries = requireArray(rawAssets, "asset-manifest.json");
  uniqueIds(entries, "asset");
  const allowed = new Set(["id", "kind", "file", "sha256", "source_input_id", "alt"]);
  const assets = new Map();
  for (const entry of entries) {
    const id = requireId(entry.id, "asset.id");
    ensureOnlyKeys(entry, allowed, `asset ${id}`);
    if (entry.kind !== "strict_figure") fail(`asset ${id}.kind must be strict_figure`);
    const sourceInputId = requireId(entry.source_input_id, `asset ${id}.source_input_id`);
    const sourceInput = inputs.get(sourceInputId);
    if (!sourceInput) fail(`asset ${id} references unknown source input id ${sourceInputId}`);
    if (sourceInput.kind !== "strict_figure_source") fail(`asset ${id} source input must have kind strict_figure_source`);
    const file = await resolveRunFile(root, entry.file, `asset ${id}.file`);
    const expectedSha = requiredSha256(entry, `asset ${id}`);
    const actualSha = await sha256(file);
    if (actualSha !== expectedSha) fail(`Asset SHA256 mismatch: ${id}`);
    if (expectedSha !== sourceInput.sha256) fail(`Strict asset ${id} must retain the source input SHA256`);
    const dimensions = await pngInfo(file);
    const alt = requireString(entry.alt, `asset ${id}.alt`);
    assets.set(id, { ...entry, alt, file, relativeFile: entry.file, sha256: expectedSha, dimensions });
  }
  return assets;
}

function validateTheme(theme) {
  const allowed = new Set([
    "background", "primary", "accent", "muted", "text", "font_face", "cjk_font_face",
    "title_font_size", "body_font_size", "show_slide_numbers",
  ]);
  ensureOnlyKeys(theme, allowed, "deck-spec.theme");
  for (const key of ["background", "primary", "accent", "muted", "text"]) requireColor(theme[key], `deck-spec.theme.${key}`);
  requireFontFace(theme.font_face, "deck-spec.theme.font_face");
  requireFontFace(theme.cjk_font_face, "deck-spec.theme.cjk_font_face");
  requireFiniteNumber(theme.title_font_size, "deck-spec.theme.title_font_size", { min: 35, max: 60 });
  requireFiniteNumber(theme.body_font_size, "deck-spec.theme.body_font_size", { min: 16, max: 36 });
  if (typeof theme.show_slide_numbers !== "boolean") fail("deck-spec.theme.show_slide_numbers must be boolean");
}

function validateBox(element, label) {
  const x = requireFiniteNumber(element.x, `${label}.x`, { min: 0, max: SLIDE_WIDTH });
  const y = requireFiniteNumber(element.y, `${label}.y`, { min: 0, max: SLIDE_HEIGHT });
  const w = requireFiniteNumber(element.w, `${label}.w`, { min: 0, max: SLIDE_WIDTH, exclusiveMin: true });
  const h = requireFiniteNumber(element.h, `${label}.h`, { min: 0, max: SLIDE_HEIGHT, exclusiveMin: true });
  if (x + w > SLIDE_WIDTH + 0.001 || y + h > SLIDE_HEIGHT + 0.001) fail(`${label} exceeds the 16:9 slide bounds`);
}

function validateTextElement(element, label) {
  ensureOnlyKeys(element, new Set([
    "id", "type", "text", "x", "y", "w", "h", "font_size", "font_face", "color",
    "bold", "italic", "align", "valign", "margin", "bullet",
  ]), label);
  validateBox(element, label);
  requireString(element.text, `${label}.text`);
  if (element.font_size != null) requireFiniteNumber(element.font_size, `${label}.font_size`, { min: 10, max: 72 });
  if (element.font_face != null) requireFontFace(element.font_face, `${label}.font_face`);
  if (element.color != null) requireColor(element.color, `${label}.color`);
  for (const key of ["bold", "italic", "bullet"]) if (element[key] != null && typeof element[key] !== "boolean") fail(`${label}.${key} must be boolean`);
  if (element.align != null && !["left", "center", "right", "justify"].includes(element.align)) fail(`${label}.align is unsupported`);
  if (element.valign != null && !["top", "middle", "bottom"].includes(element.valign)) fail(`${label}.valign is unsupported`);
  if (element.margin != null) requireFiniteNumber(element.margin, `${label}.margin`, { min: 0, max: 24 });
}

function validateShapeElement(element, label) {
  ensureOnlyKeys(element, new Set([
    "id", "type", "shape", "x", "y", "w", "h", "fill", "fill_transparency", "line_color",
    "line_width", "text", "font_size", "text_color", "bold", "align",
  ]), label);
  validateBox(element, label);
  if (!SHAPE_TYPES.has(element.shape)) fail(`${label}.shape is unsupported`);
  requireColor(element.fill, `${label}.fill`);
  if (element.fill_transparency != null) requireFiniteNumber(element.fill_transparency, `${label}.fill_transparency`, { min: 0, max: 100 });
  if (element.line_color != null) requireColor(element.line_color, `${label}.line_color`);
  if (element.line_width != null) requireFiniteNumber(element.line_width, `${label}.line_width`, { min: 0, max: 8 });
  optionalString(element.text, `${label}.text`);
  if (element.font_size != null) requireFiniteNumber(element.font_size, `${label}.font_size`, { min: 10, max: 48 });
  if (element.text_color != null) requireColor(element.text_color, `${label}.text_color`);
  if (element.bold != null && typeof element.bold !== "boolean") fail(`${label}.bold must be boolean`);
  if (element.align != null && !["left", "center", "right"].includes(element.align)) fail(`${label}.align is unsupported`);
}

function validateConnectorElement(element, label) {
  ensureOnlyKeys(element, new Set([
    "id", "type", "x1", "y1", "x2", "y2", "color", "width", "dash", "begin_arrow", "end_arrow",
  ]), label);
  for (const key of ["x1", "x2"]) requireFiniteNumber(element[key], `${label}.${key}`, { min: 0, max: SLIDE_WIDTH });
  for (const key of ["y1", "y2"]) requireFiniteNumber(element[key], `${label}.${key}`, { min: 0, max: SLIDE_HEIGHT });
  requireColor(element.color, `${label}.color`);
  if (element.width != null) requireFiniteNumber(element.width, `${label}.width`, { min: 0.25, max: 8 });
  if (element.dash != null && !["solid", "dash", "dot"].includes(element.dash)) fail(`${label}.dash is unsupported`);
  for (const key of ["begin_arrow", "end_arrow"]) {
    if (element[key] != null && !["none", "triangle", "stealth", "diamond", "oval"].includes(element[key])) fail(`${label}.${key} is unsupported`);
  }
}

function validateImageElement(element, label, assets, referencedAssets) {
  ensureOnlyKeys(element, new Set(["id", "type", "asset_id", "x", "y", "w", "h", "fit", "alt"]), label);
  validateBox(element, label);
  const assetId = requireId(element.asset_id, `${label}.asset_id`);
  if (!assets.has(assetId)) fail(`${label} references unknown asset id ${assetId}`);
  if (element.fit !== "contain") fail(`${label}.fit must be contain for strict figures`);
  optionalString(element.alt, `${label}.alt`);
  referencedAssets.add(assetId);
}

function validateTableElement(element, label) {
  ensureOnlyKeys(element, new Set([
    "id", "type", "x", "y", "w", "h", "rows", "header", "font_size", "color", "header_fill",
    "body_fill", "border_color", "col_widths",
  ]), label);
  validateBox(element, label);
  const rows = requireArray(element.rows, `${label}.rows`);
  if (rows.length === 0) fail(`${label}.rows must not be empty`);
  const width = requireArray(rows[0], `${label}.rows[0]`).length;
  if (width === 0) fail(`${label}.rows must contain at least one column`);
  rows.forEach((row, rowIndex) => {
    const cells = requireArray(row, `${label}.rows[${rowIndex}]`);
    if (cells.length !== width) fail(`${label}.rows must use a consistent column count`);
    for (const [cellIndex, cell] of cells.entries()) {
      if (!["string", "number"].includes(typeof cell)) fail(`${label}.rows cells must be strings or numbers`);
      if (typeof cell === "string") rejectInvalidXmlCharacters(cell, `${label}.rows[${rowIndex}][${cellIndex}]`);
    }
  });
  if (typeof element.header !== "boolean") fail(`${label}.header must be boolean`);
  if (element.font_size != null) requireFiniteNumber(element.font_size, `${label}.font_size`, { min: 10, max: 28 });
  for (const key of ["color", "header_fill", "body_fill", "border_color"]) if (element[key] != null) requireColor(element[key], `${label}.${key}`);
  if (element.col_widths != null) {
    const colWidths = requireArray(element.col_widths, `${label}.col_widths`);
    if (colWidths.length !== width) fail(`${label}.col_widths must match the column count`);
    const total = colWidths.reduce((sum, value, index) => sum + requireFiniteNumber(value, `${label}.col_widths[${index}]`, { min: 0, max: SLIDE_WIDTH, exclusiveMin: true }), 0);
    if (Math.abs(total - element.w) > 0.05) fail(`${label}.col_widths must sum to the table width`);
  }
}

function validateChartElement(element, label) {
  ensureOnlyKeys(element, new Set([
    "id", "type", "x", "y", "w", "h", "chart_type", "series", "colors", "show_legend", "show_values",
    "category_axis_title", "value_axis_title",
  ]), label);
  validateBox(element, label);
  if (!CHART_TYPES.has(element.chart_type)) fail(`${label}.chart_type is unsupported`);
  const series = requireArray(element.series, `${label}.series`);
  if (series.length === 0) fail(`${label}.series must not be empty`);
  if (["pie", "doughnut"].includes(element.chart_type) && series.length !== 1) fail(`${label} pie and doughnut charts require exactly one series`);
  series.forEach((item, seriesIndex) => {
    const seriesLabel = `${label}.series[${seriesIndex}]`;
    ensureOnlyKeys(item, new Set(["name", "labels", "values"]), seriesLabel);
    requireString(item.name, `${seriesLabel}.name`);
    const labels = requireArray(item.labels, `${seriesLabel}.labels`);
    const values = requireArray(item.values, `${seriesLabel}.values`);
    if (labels.length === 0 || labels.length !== values.length) fail(`${seriesLabel} labels and values must have the same non-zero length`);
    labels.forEach((value, index) => {
      if (!["string", "number"].includes(typeof value)) fail(`${seriesLabel}.labels[${index}] must be a string or number`);
      if (typeof value === "string") rejectInvalidXmlCharacters(value, `${seriesLabel}.labels[${index}]`);
    });
    values.forEach((value, index) => requireFiniteNumber(value, `${seriesLabel}.values[${index}]`));
  });
  if (element.colors != null) {
    const colors = requireArray(element.colors, `${label}.colors`);
    if (colors.length === 0) fail(`${label}.colors must not be empty when provided`);
    colors.forEach((value, index) => requireColor(value, `${label}.colors[${index}]`));
  }
  for (const key of ["show_legend", "show_values"]) if (element[key] != null && typeof element[key] !== "boolean") fail(`${label}.${key} must be boolean`);
  optionalString(element.category_axis_title, `${label}.category_axis_title`);
  optionalString(element.value_axis_title, `${label}.value_axis_title`);
}

function validateDeckSpec(spec, state, inputs, evidence, assets) {
  ensureOnlyKeys(spec, new Set(["deck_title", "slide_count", "aspect_ratio", "output_mode", "selected_style_id", "theme", "slides"]), "deck-spec.json");
  requireString(spec.deck_title, "deck-spec.deck_title");
  if (!Number.isInteger(spec.slide_count) || spec.slide_count < 1) fail("deck-spec.slide_count must be a positive integer");
  if (spec.aspect_ratio !== "16:9") fail("deck-spec.aspect_ratio must be 16:9");
  if (spec.output_mode !== "native-editable") fail("deck-spec.output_mode must be native-editable");
  if (spec.selected_style_id !== state.selected_style_id) fail("deck-spec.selected_style_id must match state.selected_style_id");
  validateTheme(spec.theme);
  const slides = requireArray(spec.slides, "deck-spec.slides");
  if (slides.length !== spec.slide_count) fail("Deck slide count mismatch");
  if (state.requested_slide_count != null && state.requested_slide_count !== spec.slide_count) fail("state.requested_slide_count must match deck-spec.slide_count");

  const referencedAssets = new Set();
  slides.forEach((slide, slideIndex) => {
    const number = slideIndex + 1;
    ensureOnlyKeys(slide, new Set(["number", "title", "section", "notes", "sources", "evidence_ids", "elements"]), `slide ${number}`);
    if (slide.number !== number) fail(`Slide numbering is not continuous at ${number}`);
    requireString(slide.title, `slide ${number}.title`);
    optionalString(slide.section, `slide ${number}.section`);
    optionalString(slide.notes, `slide ${number}.notes`);
    const sources = requireArray(slide.sources, `slide ${number}.sources`);
    sources.forEach((source, sourceIndex) => {
      const sourceLabel = `slide ${number}.sources[${sourceIndex}]`;
      ensureOnlyKeys(source, new Set(["source_id", "page", "figure_or_table"]), sourceLabel);
      const sourceId = requireId(source.source_id, `${sourceLabel}.source_id`);
      if (!inputs.has(sourceId)) fail(`${sourceLabel} references unknown source id ${sourceId}`);
      if (source.page != null && (!Number.isInteger(source.page) || source.page < 1)) fail(`${sourceLabel}.page must be a positive integer or null`);
      optionalString(source.figure_or_table, `${sourceLabel}.figure_or_table`);
    });
    const evidenceIds = requireArray(slide.evidence_ids, `slide ${number}.evidence_ids`);
    const seenEvidence = new Set();
    evidenceIds.forEach((rawId) => {
      const id = requireId(rawId, `slide ${number}.evidence_ids[]`);
      if (!evidence.has(id)) fail(`Slide ${number} references unknown evidence id ${id}`);
      if (seenEvidence.has(id)) fail(`Slide ${number} repeats evidence id ${id}`);
      seenEvidence.add(id);
    });
    const elements = requireArray(slide.elements, `slide ${number}.elements`);
    const elementIds = new Set();
    elements.forEach((element, elementIndex) => {
      ensureRecord(element, `slide ${number}.elements[${elementIndex}]`);
      const id = requireId(element.id, `slide ${number}.elements[${elementIndex}].id`);
      if (elementIds.has(id)) fail(`Slide ${number} repeats element id ${id}`);
      elementIds.add(id);
      const label = `slide ${number} element ${id}`;
      if (element.type === "text") validateTextElement(element, label);
      else if (element.type === "shape") validateShapeElement(element, label);
      else if (element.type === "connector") validateConnectorElement(element, label);
      else if (element.type === "image") validateImageElement(element, label, assets, referencedAssets);
      else if (element.type === "table") validateTableElement(element, label);
      else if (element.type === "chart") validateChartElement(element, label);
      else fail(`${label}.type is unsupported`);
    });
  });

  for (const assetId of assets.keys()) if (!referencedAssets.has(assetId)) fail(`Asset manifest contains unused strict figure: ${assetId}`);
  return referencedAssets;
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--run") args.run = argv[++index];
    else if (argv[index] === "--mode") args.mode = argv[++index];
    else fail(`Unknown argument: ${argv[index]}`);
  }
  if (!args.run || !["preview", "assemble"].includes(args.mode)) fail("Usage: node validate_run.mjs --run <run-dir> --mode <preview|assemble>");
  return args;
}

export async function validateRun(runDir, mode, { includeData = false } = {}) {
  if (!["preview", "assemble"].includes(mode)) fail("Validation mode must be preview or assemble");
  const root = await fs.realpath(path.resolve(runDir));
  const stateRecord = await readRunJson(root, "state.json");
  const inputRecord = await readRunJson(root, "input-manifest.json");
  const manifestRecord = await readRunJson(root, "imagegen-manifest.json");
  const evidenceRecord = await readRunJson(root, "evidence.json");
  const state = stateRecord.value;
  ensureOnlyKeys(state, new Set(["phase", "selected_style_id", "full_generation_authorized", "requested_slide_count", "assembled_pptx"]), "state.json");
  if (state.assembled_pptx != null) {
    validateRelativePath(state.assembled_pptx, "state.assembled_pptx");
    fail("state.assembled_pptx must be absent before assembly");
  }
  const inputs = await validateInputManifest(root, inputRecord.value);
  const previews = await validatePreviews(root, manifestRecord.value, inputs);
  const evidence = validateEvidence(evidenceRecord.value, inputs);

  if (mode === "preview") {
    if (state.phase !== "awaiting_style_selection") fail(`Expected awaiting_style_selection, got ${state.phase}`);
    if (state.selected_style_id !== null) fail("selected_style_id must be null before selection");
    if (state.full_generation_authorized !== false) fail("Full generation must remain unauthorized at preview gate");
    if (state.requested_slide_count != null && (!Number.isInteger(state.requested_slide_count) || state.requested_slide_count < 1)) fail("requested_slide_count must be a positive integer or null");
    const summary = { mode, previews: 4, phase: state.phase };
    return includeData ? { ...summary, data: { root, state, stateFile: stateRecord.file, inputs, previews, evidence } } : summary;
  }

  if (state.phase !== "editable_deck_spec_ready") fail(`Expected editable_deck_spec_ready, got ${state.phase}`);
  if (!Number.isInteger(state.selected_style_id) || state.selected_style_id < 1 || state.selected_style_id > 4) fail("Select style 1..4 before assembly");
  if (state.full_generation_authorized !== true) fail("Full generation is not authorized");
  if (!Number.isInteger(state.requested_slide_count) || state.requested_slide_count < 1) fail("requested_slide_count must be a positive integer before assembly");
  const assetRecord = await readRunJson(root, "asset-manifest.json");
  const specRecord = await readRunJson(root, "deck-spec.json");
  const assets = await validateAssetManifest(root, assetRecord.value, inputs);
  validateDeckSpec(specRecord.value, state, inputs, evidence, assets);
  const summary = { mode, slides: specRecord.value.slide_count, editable: true, phase: state.phase };
  return includeData
    ? { ...summary, data: { root, state, stateFile: stateRecord.file, spec: specRecord.value, inputs, previews, evidence, assets } }
    : summary;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const args = parseArgs(process.argv.slice(2));
    console.log(JSON.stringify(await validateRun(args.run, args.mode), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
