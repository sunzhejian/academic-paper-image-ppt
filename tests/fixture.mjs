import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])));
  return Buffer.concat([length, typeBytes, data, crc]);
}

export function makePng(width = 160, height = 90) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4 + 1;
  const pixels = Buffer.alloc(stride * height);
  for (let row = 0; row < height; row += 1) pixels[row * stride] = 0;
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(pixels)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

export function digest(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

export async function writeJson(file, value) {
  await fs.writeFile(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export async function readJson(file) {
  return JSON.parse(await fs.readFile(file, "utf8"));
}

export async function mutateJson(root, relative, mutate) {
  const file = path.join(root, ...relative.split("/"));
  const value = await readJson(file);
  mutate(value);
  await writeJson(file, value);
  return value;
}

export async function resetReadyState(root) {
  await writeJson(path.join(root, "state.json"), {
    phase: "editable_deck_spec_ready",
    selected_style_id: 2,
    full_generation_authorized: true,
    requested_slide_count: 1,
  });
}

export async function makeRun(t, mode = "assemble") {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "academic-editable-ppt-"));
  t.after(async () => fs.rm(root, { recursive: true, force: true }));
  for (const directory of ["inputs", "prompts", "generated", "previews", "assets"]) {
    await fs.mkdir(path.join(root, directory));
  }

  const figureBytes = makePng();
  const figureSha = digest(figureBytes);
  const paperBytes = Buffer.from("synthetic paper fixture\n", "utf8");
  const paperSha = digest(paperBytes);
  await fs.writeFile(path.join(root, "inputs", "paper.pdf"), paperBytes);
  await fs.writeFile(path.join(root, "inputs", "reference.png"), figureBytes);
  await fs.writeFile(path.join(root, "inputs", "figure-source.png"), figureBytes);
  await writeJson(path.join(root, "input-manifest.json"), [
    { id: "paper-01", kind: "paper", file: "inputs/paper.pdf", sha256: paperSha, label: "Synthetic paper" },
    { id: "reference-01", kind: "reference_image", file: "inputs/reference.png", sha256: figureSha, label: "Style reference" },
    { id: "figure-source-01", kind: "strict_figure_source", file: "inputs/figure-source.png", sha256: figureSha, label: "Strict Figure 1" },
  ]);

  const previewManifest = [];
  for (let index = 1; index <= 4; index += 1) {
    const id = `theme-${String(index).padStart(2, "0")}`;
    const prompt = `prompts/${id}.txt`;
    const generated = `generated/${id}.png`;
    const copied = `previews/${id}.png`;
    await fs.writeFile(path.join(root, ...prompt.split("/")), `Generate preview ${id}\n`, "utf8");
    await fs.writeFile(path.join(root, ...generated.split("/")), figureBytes);
    await fs.writeFile(path.join(root, ...copied.split("/")), figureBytes);
    previewManifest.push({
      kind: "preview",
      id,
      backend: "built-in-imagegen",
      tool_name: "image_gen",
      model_requested: "gpt-image-2",
      model_reported: "gpt-image-2",
      mode: "edit",
      prompt_file: prompt,
      input_ids: ["paper-01", "reference-01"],
      generated_source: generated,
      copied_to: copied,
      sha256: figureSha,
    });
  }
  await writeJson(path.join(root, "imagegen-manifest.json"), previewManifest);
  await writeJson(path.join(root, "evidence.json"), [
    {
      claim_id: "claim-001",
      claim: "Synthetic treatment increased the reported response.",
      kind: "reported",
      source_id: "paper-01",
      page: 3,
      figure_or_table: "Figure 1",
      value: 42,
      unit: "%",
    },
  ]);

  if (mode === "preview") {
    await writeJson(path.join(root, "state.json"), {
      phase: "awaiting_style_selection",
      selected_style_id: null,
      full_generation_authorized: false,
      requested_slide_count: 1,
    });
    return { root, figureBytes, figureSha, paperSha };
  }

  await fs.writeFile(path.join(root, "assets", "figure-01.png"), figureBytes);
  await writeJson(path.join(root, "asset-manifest.json"), [
    {
      id: "figure-01",
      kind: "strict_figure",
      file: "assets/figure-01.png",
      sha256: figureSha,
      source_input_id: "figure-source-01",
      alt: "Strictly preserved synthetic source figure",
    },
  ]);
  await writeJson(path.join(root, "deck-spec.json"), {
    deck_title: "Synthetic Editable Academic Deck",
    slide_count: 1,
    aspect_ratio: "16:9",
    output_mode: "native-editable",
    selected_style_id: 2,
    theme: {
      background: "F7FAFC",
      primary: "1F4E79",
      accent: "2A9D8F",
      muted: "94A3B8",
      text: "152238",
      font_face: "Arial",
      cjk_font_face: "Microsoft YaHei",
      title_font_size: 36,
      body_font_size: 16,
      show_slide_numbers: true,
    },
    slides: [
      {
        number: 1,
        title: "Synthetic evidence slide",
        section: "Results",
        notes: "Explain the synthetic test slide.",
        sources: [{ source_id: "paper-01", page: 3, figure_or_table: "Figure 1" }],
        evidence_ids: ["claim-001"],
        elements: [
          { id: "title", type: "text", text: "可编辑结果 | Editable result", x: 0.7, y: 0.35, w: 8.5, h: 0.55, font_size: 32, bold: true },
          { id: "finding", type: "shape", shape: "roundRect", x: 0.7, y: 1.2, w: 3.2, h: 0.85, fill: "E6F4F1", line_color: "2A9D8F", text: "Key finding 42%", text_color: "152238", bold: true },
          { id: "arrow", type: "connector", x1: 3.9, y1: 1.63, x2: 4.7, y2: 1.63, color: "2A9D8F", end_arrow: "triangle" },
          { id: "arrow-back", type: "connector", x1: 4.7, y1: 2.1, x2: 3.9, y2: 1.8, color: "1F4E79", dash: "dot", end_arrow: "stealth" },
          { id: "table", type: "table", x: 0.7, y: 2.35, w: 4.2, h: 1.6, header: true, rows: [["Group", "Value"], ["Control", 29], ["Treatment", 42]], header_fill: "1F4E79", body_fill: "FFFFFF" },
          { id: "chart", type: "chart", x: 5.2, y: 1.2, w: 3.45, h: 2.75, chart_type: "column", series: [{ name: "Response", labels: ["Control", "Treatment"], values: [29, 42] }], colors: ["2A9D8F"], show_values: true, category_axis_title: "Group", value_axis_title: "Response" },
          { id: "figure", type: "image", asset_id: "figure-01", x: 9.0, y: 1.2, w: 3.6, h: 3.0, fit: "contain", alt: "Strictly preserved source figure" },
        ],
      },
    ],
  });
  await resetReadyState(root);
  return { root, figureBytes, figureSha, paperSha };
}
