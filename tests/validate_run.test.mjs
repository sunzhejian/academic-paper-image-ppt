import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { resolveRunPath, validateRun } from "../skill/scripts/validate_run.mjs";
import { digest, makePng, makeRun, mutateJson, writeJson } from "./fixture.mjs";

test("accepts a source-grounded preview gate and editable assembly contract", async (t) => {
  const preview = await makeRun(t, "preview");
  assert.deepEqual(await validateRun(preview.root, "preview"), {
    mode: "preview", previews: 4, phase: "awaiting_style_selection",
  });

  const editable = await makeRun(t);
  assert.deepEqual(await validateRun(editable.root, "assemble"), {
    mode: "assemble", slides: 1, editable: true, phase: "editable_deck_spec_ready",
  });
});

test("resolveRunPath rejects empty, URI, absolute, drive-relative, home, and parent traversal paths", async (t) => {
  const { root } = await makeRun(t, "preview");
  for (const candidate of ["", "file:///tmp/a.png", "https://example.test/a.png", "C:outside.png", "C:\\outside.png", "/tmp/a.png", "~/a.png", "previews/../theme.png"]) {
    await assert.rejects(resolveRunPath(root, candidate), /relative path|URI|drive scheme|relative to the run|home-directory|\.\./i);
  }
  assert.equal(await resolveRunPath(root, "future/output.png", { mustExist: false }), path.resolve(root, "future/output.png"));
});

test("validates every declared provenance path and rejects undeclared path-like fields", async (t) => {
  const cases = [
    ["prompt_file", "file:///tmp/prompt.txt"],
    ["generated_source", "../outside.png"],
    ["copied_to", "C:\\outside.png"],
  ];
  for (const [field, value] of cases) {
    const { root } = await makeRun(t, "preview");
    await mutateJson(root, "imagegen-manifest.json", (manifest) => { manifest[0][field] = value; });
    await assert.rejects(validateRun(root, "preview"), /URI|drive scheme|relative|\.\./i);
  }

  const inputRun = await makeRun(t, "preview");
  await mutateJson(inputRun.root, "input-manifest.json", (manifest) => { manifest[0].file = "https://example.test/paper.pdf"; });
  await assert.rejects(validateRun(inputRun.root, "preview"), /URI|drive scheme/);

  const unknownRun = await makeRun(t, "preview");
  await mutateJson(unknownRun.root, "imagegen-manifest.json", (manifest) => { manifest[0].source_file = "inputs/paper.pdf"; });
  await assert.rejects(validateRun(unknownRun.root, "preview"), /unsupported field: source_file/);

  const stateRun = await makeRun(t, "preview");
  await mutateJson(stateRun.root, "state.json", (state) => { state.assembled_pptx = "file:///tmp/deck.pptx"; });
  await assert.rejects(validateRun(stateRun.root, "preview"), /state\.assembled_pptx must not use a URI or drive scheme/);
});

test("rejects run-file and fixed-control symlink escapes", async (t) => {
  const runFile = await makeRun(t, "preview");
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "academic-ppt-outside-"));
  t.after(async () => fs.rm(outside, { recursive: true, force: true }));
  await fs.writeFile(path.join(outside, "escape.png"), makePng());
  try {
    await fs.symlink(outside, path.join(runFile.root, "outside-link"), process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    if (["EPERM", "EACCES", "ENOTSUP"].includes(error?.code)) {
      t.skip(`Symlinks are unavailable: ${error.code}`);
      return;
    }
    throw error;
  }
  await mutateJson(runFile.root, "imagegen-manifest.json", (manifest) => { manifest[0].copied_to = "outside-link/escape.png"; });
  await assert.rejects(validateRun(runFile.root, "preview"), /resolves outside the run directory/);

  const controlRun = await makeRun(t, "preview");
  const externalState = path.join(outside, "state.json");
  await writeJson(externalState, { phase: "awaiting_style_selection", selected_style_id: null, full_generation_authorized: false, requested_slide_count: 1 });
  await fs.rm(path.join(controlRun.root, "state.json"));
  try {
    await fs.symlink(externalState, path.join(controlRun.root, "state.json"), "file");
  } catch (error) {
    if (["EPERM", "EACCES", "ENOTSUP"].includes(error?.code)) {
      t.diagnostic(`File symlinks are unavailable; run-file junction escape was still verified: ${error.code}`);
      return;
    }
    throw error;
  }
  await assert.rejects(validateRun(controlRun.root, "preview"), /state\.json resolves outside the run directory/);
});

test("requires full valid PNG IHDR and matching streaming hashes", async (t) => {
  const invalid = await makeRun(t, "preview");
  const generated = path.join(invalid.root, "generated", "theme-01.png");
  const bad = Buffer.from(invalid.figureBytes);
  bad.write("JHDR", 12, "ascii");
  await fs.writeFile(generated, bad);
  await mutateJson(invalid.root, "imagegen-manifest.json", (manifest) => { manifest[0].sha256 = digest(bad); });
  await assert.rejects(validateRun(invalid.root, "preview"), /Invalid PNG IHDR chunk/);

  const hashRun = await makeRun(t, "preview");
  await mutateJson(hashRun.root, "imagegen-manifest.json", (manifest) => { manifest[0].sha256 = "0".repeat(64); });
  await assert.rejects(validateRun(hashRun.root, "preview"), /SHA256 mismatch/);
});

test("permits exactly four preview-only imagegen records with complete hashes", async (t) => {
  const duplicate = await makeRun(t, "preview");
  await mutateJson(duplicate.root, "imagegen-manifest.json", (manifest) => { manifest[1].id = "theme-01"; });
  await assert.rejects(validateRun(duplicate.root, "preview"), /Duplicate preview manifest id/);

  const extra = await makeRun(t, "preview");
  await mutateJson(extra.root, "imagegen-manifest.json", (manifest) => { manifest[3].id = "theme-05"; });
  await assert.rejects(validateRun(extra.root, "preview"), /Unexpected preview manifest id/);

  const slideRecord = await makeRun(t, "preview");
  await mutateJson(slideRecord.root, "imagegen-manifest.json", (manifest) => { manifest[0].kind = "slide"; });
  await assert.rejects(validateRun(slideRecord.root, "preview"), /preview entries only/);

  const missingHash = await makeRun(t, "preview");
  await mutateJson(missingHash.root, "imagegen-manifest.json", (manifest) => { delete manifest[0].sha256; });
  await assert.rejects(validateRun(missingHash.root, "preview"), /requires a 64-character SHA256/);
});

test("strict figures must be independent PNG assets byte-identical to authorized source inputs", async (t) => {
  const { root } = await makeRun(t);
  const changed = makePng(320, 180);
  await fs.writeFile(path.join(root, "assets", "figure-01.png"), changed);
  await mutateJson(root, "asset-manifest.json", (manifest) => { manifest[0].sha256 = digest(changed); });
  await assert.rejects(validateRun(root, "assemble"), /must retain the source input SHA256/);

  const pathRun = await makeRun(t);
  await mutateJson(pathRun.root, "asset-manifest.json", (manifest) => { manifest[0].file = "file:///tmp/figure.png"; });
  await assert.rejects(validateRun(pathRun.root, "assemble"), /URI|drive scheme/);
});

test("editable deck schema rejects full-slide images, invalid references, and out-of-bounds objects", async (t) => {
  const raster = await makeRun(t);
  await mutateJson(raster.root, "deck-spec.json", (spec) => { spec.slides[0].image = "slides/slide-01.png"; });
  await assert.rejects(validateRun(raster.root, "assemble"), /unsupported field: image/);

  const unknownAsset = await makeRun(t);
  await mutateJson(unknownAsset.root, "deck-spec.json", (spec) => { spec.slides[0].elements.find((item) => item.type === "image").asset_id = "missing"; });
  await assert.rejects(validateRun(unknownAsset.root, "assemble"), /unknown asset id/);

  const outside = await makeRun(t);
  await mutateJson(outside.root, "deck-spec.json", (spec) => { spec.slides[0].elements[0].w = 13; });
  await assert.rejects(validateRun(outside.root, "assemble"), /exceeds the 16:9 slide bounds/);

  const sourceUri = await makeRun(t);
  await mutateJson(sourceUri.root, "deck-spec.json", (spec) => { spec.slides[0].sources[0].file = "https://example.test/paper.pdf"; });
  await assert.rejects(validateRun(sourceUri.root, "assemble"), /unsupported field: file/);
});

test("rejects XML-breaking controls, unsafe font names, and empty chart palettes", async (t) => {
  const themeFont = await makeRun(t);
  await mutateJson(themeFont.root, "deck-spec.json", (spec) => { spec.theme.font_face = 'Bad"Face'; });
  await assert.rejects(validateRun(themeFont.root, "assemble"), /safe font family name/);

  const runFont = await makeRun(t);
  await mutateJson(runFont.root, "deck-spec.json", (spec) => { spec.slides[0].elements[0].font_face = "Bad&Face"; });
  await assert.rejects(validateRun(runFont.root, "assemble"), /safe font family name/);

  const visibleText = await makeRun(t);
  await mutateJson(visibleText.root, "deck-spec.json", (spec) => { spec.slides[0].elements[0].text = "Bad\u0001Text"; });
  await assert.rejects(validateRun(visibleText.root, "assemble"), /forbidden by XML 1\.0/);

  const evidenceValue = await makeRun(t);
  await mutateJson(evidenceValue.root, "evidence.json", (evidence) => { evidence[0].value = "Bad\u0001Value"; });
  await assert.rejects(validateRun(evidenceValue.root, "assemble"), /forbidden by XML 1\.0/);

  const tableCell = await makeRun(t);
  await mutateJson(tableCell.root, "deck-spec.json", (spec) => {
    spec.slides[0].elements.find((item) => item.type === "table").rows[1][0] = "Bad\u0001Cell";
  });
  await assert.rejects(validateRun(tableCell.root, "assemble"), /forbidden by XML 1\.0/);

  const emptyPalette = await makeRun(t);
  await mutateJson(emptyPalette.root, "deck-spec.json", (spec) => {
    spec.slides[0].elements.find((item) => item.type === "chart").colors = [];
  });
  await assert.rejects(validateRun(emptyPalette.root, "assemble"), /colors must not be empty/);
});
