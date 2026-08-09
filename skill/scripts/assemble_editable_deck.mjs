import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PptxGenJS from "pptxgenjs";
import { validateRun } from "./validate_run.mjs";

const SLIDE_WIDTH = 13.333333;
const SLIDE_HEIGHT = 7.5;
const WINDOWS_RESERVED = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function parseArgs(argv) {
  const args = { force: false };
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--run") args.run = argv[++index];
    else if (argv[index] === "--out") args.out = argv[++index];
    else if (argv[index] === "--force") args.force = true;
    else throw new Error(`Unknown argument: ${argv[index]}`);
  }
  if (!args.run || !args.out) {
    throw new Error("Usage: node assemble_editable_deck.mjs --run <run-dir> --out final/<deck.pptx> [--force]");
  }
  return args;
}

function isWithin(root, target) {
  const relative = path.relative(root, target);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

function validateOutputLeaf(leaf) {
  if (!leaf || /[<>:"|?*\x00-\x1f]/.test(leaf) || /[ .]$/.test(leaf) || WINDOWS_RESERVED.test(leaf)) {
    throw new Error("Output filename is not portable or safe");
  }
  if (path.extname(leaf).toLowerCase() !== ".pptx") throw new Error("Output file must use the .pptx extension");
}

async function ensureContainedDirectory(runRoot, relativeDirectory) {
  const segments = relativeDirectory.split(/[\\/]+/).filter(Boolean);
  let current = runRoot;
  for (const segment of segments) {
    if (segment === "." || segment === "..") throw new Error("Output directory contains an invalid segment");
    const next = path.join(current, segment);
    try {
      const stat = await fs.lstat(next);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`Output parent is not a regular directory: ${segment}`);
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      await fs.mkdir(next);
    }
    const realNext = await fs.realpath(next);
    if (!isWithin(runRoot, realNext)) throw new Error("Output directory resolves outside the run directory");
    current = realNext;
  }
  return current;
}

async function resolveOutput(runRoot, requestedOutput, requestedRunRoot = runRoot) {
  if (typeof requestedOutput !== "string" || requestedOutput.trim() === "") throw new Error("Output must be a non-empty path");
  if (requestedOutput.trim() !== requestedOutput) throw new Error("Output must not contain leading or trailing whitespace");
  if (/^[a-z][a-z0-9+.-]*:/i.test(requestedOutput) && !/^[A-Za-z]:[\\/]/.test(requestedOutput)) {
    throw new Error("Output must not be a URI");
  }
  if (!path.isAbsolute(requestedOutput) && (path.win32.isAbsolute(requestedOutput) || /^[A-Za-z]:/.test(requestedOutput))) {
    throw new Error("Output uses a foreign or drive-relative absolute path");
  }
  let lexical;
  if (path.isAbsolute(requestedOutput)) {
    const absoluteOutput = path.resolve(requestedOutput);
    const lexicalRunRoot = path.resolve(requestedRunRoot);
    let relativeFromRun;
    if (isWithin(lexicalRunRoot, absoluteOutput)) relativeFromRun = path.relative(lexicalRunRoot, absoluteOutput);
    else if (isWithin(runRoot, absoluteOutput)) relativeFromRun = path.relative(runRoot, absoluteOutput);
    else throw new Error("Output must remain inside the run directory");
    lexical = path.resolve(runRoot, relativeFromRun);
  } else {
    lexical = path.resolve(runRoot, requestedOutput);
  }
  if (!isWithin(runRoot, lexical)) throw new Error("Output must remain inside the run directory");

  const relative = path.relative(runRoot, lexical);
  const segments = relative.split(path.sep).filter(Boolean);
  if (segments.length < 2 || segments[0].toLowerCase() !== "final") {
    throw new Error("Output must be placed under the run directory's final/ folder");
  }
  if (segments.includes("..")) throw new Error("Output must not contain '..' segments");
  validateOutputLeaf(segments.at(-1));

  const safeParent = await ensureContainedDirectory(runRoot, segments.slice(0, -1).join(path.sep));
  const output = path.join(safeParent, segments.at(-1));
  if (!isWithin(runRoot, output)) throw new Error("Output resolves outside the run directory");
  return { output, relative: path.relative(runRoot, output).split(path.sep).join("/") };
}

async function assertWritableOutput(output, force) {
  try {
    const stat = await fs.lstat(output);
    if (stat.isSymbolicLink()) throw new Error("Refusing to write through an output symlink");
    if (!stat.isFile()) throw new Error("Output path exists and is not a regular file");
    if (!force) throw new Error("Output already exists; pass --force to replace it");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

async function atomicWriteJson(file, value) {
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${crypto.randomUUID()}.tmp`);
  try {
    await fs.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    await fs.rename(temporary, file);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

async function atomicWritePptx(pptx, output, force) {
  const temporary = path.join(path.dirname(output), `.${path.basename(output, ".pptx")}.${process.pid}.${crypto.randomUUID()}.tmp.pptx`);
  try {
    await pptx.writeFile({ fileName: temporary, compression: true });
    await assertWritableOutput(output, force);
    await fs.rename(temporary, output);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => {});
  }
}

function snapshotDigest(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

async function snapshotAssets(assets) {
  const snapshots = new Map();
  for (const [id, asset] of assets) {
    const bytes = await fs.readFile(asset.file);
    if (snapshotDigest(bytes) !== asset.sha256) throw new Error(`Strict asset changed after validation: ${id}`);
    snapshots.set(id, { ...asset, data: `data:image/png;base64,${bytes.toString("base64")}` });
  }
  return snapshots;
}

function sourceBlock(sources, inputs) {
  if (!sources.length) return "[Sources]\n- No external source required (cover or section slide)";
  const lines = sources.map((source) => {
    const input = inputs.get(source.source_id);
    const page = source.page == null ? "" : `, p. ${source.page}`;
    const figure = source.figure_or_table ? `, ${source.figure_or_table}` : "";
    return `- ${input.relativeFile}${page}${figure}`;
  });
  return `[Sources]\n${lines.join("\n")}`;
}

function narrativeNotes(notes = "") {
  return String(notes).replace(/\n*\[Sources\][\s\S]*$/i, "").trim();
}

function containBox(sourceWidth, sourceHeight, box) {
  const sourceRatio = sourceWidth / sourceHeight;
  const boxRatio = box.w / box.h;
  if (sourceRatio > boxRatio) {
    const h = box.w / sourceRatio;
    return { x: box.x, y: box.y + (box.h - h) / 2, w: box.w, h };
  }
  const w = box.h * sourceRatio;
  return { x: box.x + (box.w - w) / 2, y: box.y, w, h: box.h };
}

function addText(slide, element, theme) {
  slide.addText(element.text, {
    x: element.x, y: element.y, w: element.w, h: element.h,
    fontFace: element.font_face || theme.cjk_font_face,
    fontSize: element.font_size || theme.body_font_size,
    color: element.color || theme.text,
    bold: element.bold || false,
    italic: element.italic || false,
    align: element.align || "left",
    valign: element.valign || "top",
    margin: element.margin ?? 0,
    breakLine: false,
    bullet: element.bullet ? { type: "bullet" } : undefined,
    fit: "shrink",
  });
}

function addShape(slide, element, theme, pptx) {
  const lineWidth = element.line_width ?? 1;
  slide.addShape(pptx.ShapeType[element.shape], {
    x: element.x, y: element.y, w: element.w, h: element.h,
    fill: { color: element.fill, transparency: element.fill_transparency || 0 },
    line: lineWidth === 0 ? { type: "none" } : { color: element.line_color || element.fill, width: lineWidth },
  });
  if (element.text) {
    slide.addText(element.text, {
      x: element.x, y: element.y, w: element.w, h: element.h,
      fontFace: theme.cjk_font_face,
      fontSize: element.font_size || theme.body_font_size,
      color: element.text_color || theme.text,
      bold: element.bold || false,
      align: element.align || "center",
      valign: "middle",
      margin: 0.06,
      fit: "shrink",
    });
  }
}

function addConnector(slide, element, pptx) {
  const dash = element.dash === "dot" ? "sysDot" : (element.dash || "solid");
  const dx = element.x2 - element.x1;
  const dy = element.y2 - element.y1;
  slide.addShape(pptx.ShapeType.line, {
    x: Math.min(element.x1, element.x2),
    y: Math.min(element.y1, element.y2),
    w: Math.abs(dx),
    h: Math.abs(dy),
    flipH: dx < 0,
    flipV: dy < 0,
    line: {
      color: element.color,
      width: element.width || 1.5,
      dashType: dash,
      beginArrowType: element.begin_arrow || "none",
      endArrowType: element.end_arrow || "none",
    },
  });
}

function addTable(slide, element, theme) {
  const rows = element.rows.map((row, rowIndex) => row.map((cell) => ({
    text: String(cell),
    options: {
      bold: element.header && rowIndex === 0,
      color: element.color || theme.text,
      fill: {
        color: element.header && rowIndex === 0
          ? (element.header_fill || theme.primary)
          : (element.body_fill || theme.background),
      },
    },
  })));
  slide.addTable(rows, {
    x: element.x, y: element.y, w: element.w, h: element.h,
    fontFace: theme.cjk_font_face,
    fontSize: element.font_size || theme.body_font_size,
    color: element.color || theme.text,
    border: { type: "solid", color: element.border_color || theme.muted, pt: 0.75 },
    margin: 0.05,
    colW: element.col_widths,
    valign: "middle",
  });
}

function addChart(slide, element, theme, pptx) {
  const chartType = element.chart_type === "column" ? pptx.ChartType.bar : pptx.ChartType[element.chart_type];
  const series = element.series.map((item) => ({
    ...item,
    labels: item.labels.map((label) => String(label)),
  }));
  slide.addChart(chartType, series, {
    x: element.x, y: element.y, w: element.w, h: element.h,
    catAxisLabelFontFace: theme.font_face,
    catAxisLabelFontSize: Math.max(10, theme.body_font_size - 3),
    valAxisLabelFontFace: theme.font_face,
    valAxisLabelFontSize: Math.max(10, theme.body_font_size - 3),
    chartColors: element.colors || [theme.primary, theme.accent, theme.muted],
    showLegend: element.show_legend ?? element.series.length > 1,
    showValue: element.show_values || false,
    showTitle: false,
    showSerName: false,
    showCatAxisTitle: Boolean(element.category_axis_title),
    catAxisTitle: element.category_axis_title,
    showValAxisTitle: Boolean(element.value_axis_title),
    valAxisTitle: element.value_axis_title,
    barDir: element.chart_type === "bar" ? "bar" : "col",
  });
}

function addImage(slide, element, assets) {
  const asset = assets.get(element.asset_id);
  const box = containBox(asset.dimensions.width, asset.dimensions.height, element);
  slide.addImage({
    data: asset.data,
    ...box,
    altText: element.alt || asset.alt,
  });
}

function addElement(slide, element, theme, assets, pptx) {
  if (element.type === "text") addText(slide, element, theme);
  else if (element.type === "shape") addShape(slide, element, theme, pptx);
  else if (element.type === "connector") addConnector(slide, element, pptx);
  else if (element.type === "table") addTable(slide, element, theme);
  else if (element.type === "chart") addChart(slide, element, theme, pptx);
  else if (element.type === "image") addImage(slide, element, assets);
}

export async function assembleEditableDeck({ run, out, force = false }) {
  const validation = await validateRun(run, "assemble", { includeData: true });
  const { root: runRoot, state, stateFile, spec, inputs, assets } = validation.data;
  const { output, relative: relativeOutput } = await resolveOutput(runRoot, out, path.resolve(run));
  await assertWritableOutput(output, force);
  const assetSnapshots = await snapshotAssets(assets);

  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.author = "academic-paper-image-ppt";
  pptx.company = "academic-paper-image-ppt";
  pptx.subject = "Source-grounded editable academic presentation";
  pptx.title = spec.deck_title;
  pptx.theme = {
    headFontFace: spec.theme.cjk_font_face,
    bodyFontFace: spec.theme.cjk_font_face,
  };

  for (const item of spec.slides) {
    const slide = pptx.addSlide();
    slide.background = { color: spec.theme.background };
    for (const element of item.elements) addElement(slide, element, spec.theme, assetSnapshots, pptx);
    if (spec.theme.show_slide_numbers) {
      slide.addText(String(item.number), {
        x: SLIDE_WIDTH - 0.62, y: SLIDE_HEIGHT - 0.34, w: 0.34, h: 0.16,
        fontFace: spec.theme.font_face, fontSize: 9, color: spec.theme.muted,
        align: "right", margin: 0,
      });
    }
    const notes = [narrativeNotes(item.notes), sourceBlock(item.sources, inputs)].filter(Boolean).join("\n\n");
    slide.addNotes(notes);
  }

  await atomicWritePptx(pptx, output, force);
  await atomicWriteJson(stateFile, { ...state, phase: "assembled", assembled_pptx: relativeOutput });
  return { output, output_relative: relativeOutput, slides: spec.slide_count, editable: true };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  assembleEditableDeck(parseArgs(process.argv.slice(2)))
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
