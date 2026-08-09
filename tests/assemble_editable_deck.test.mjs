import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { assembleEditableDeck } from "../skill/scripts/assemble_editable_deck.mjs";
import { makeRun, resetReadyState } from "./fixture.mjs";

const require = createRequire(new URL("../skill/package.json", import.meta.url));
const JSZip = require("jszip");

function digest(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

test("assembles a 16:9 deck with native editable objects and one strict source figure", async (t) => {
  const { root, figureSha } = await makeRun(t);
  const result = await assembleEditableDeck({ run: root, out: "final/deck.pptx" });
  assert.deepEqual({ slides: result.slides, relative: result.output_relative, editable: result.editable }, {
    slides: 1, relative: "final/deck.pptx", editable: true,
  });

  const state = JSON.parse(await fs.readFile(path.join(root, "state.json"), "utf8"));
  assert.equal(state.phase, "assembled");
  assert.equal(state.assembled_pptx, "final/deck.pptx");
  assert.equal(path.isAbsolute(state.assembled_pptx), false);

  const zip = await JSZip.loadAsync(await fs.readFile(path.join(root, "final", "deck.pptx")));
  const presentation = await zip.file("ppt/presentation.xml").async("string");
  const slide = await zip.file("ppt/slides/slide1.xml").async("string");
  const notes = await zip.file("ppt/notesSlides/notesSlide1.xml").async("string");
  assert.match(presentation, /<p:sldSz[^>]+cx="12192000"[^>]+cy="6858000"/);
  assert.match(slide, /可编辑结果/);
  assert.match(slide, /<p:sp>/);
  assert.match(slide, /<a:tbl>/);
  assert.match(slide, /<c:chart/);
  assert.doesNotMatch(slide, /anchor="mid"/, "PptxGenJS requires valign=middle so PowerPoint receives anchor=ctr");
  assert.match(slide, /anchor="ctr"/);
  assert.doesNotMatch(slide, /\b(?:cx|cy)="-/, "connector extents must be normalized before PPTX export");
  assert.match(notes, /Explain the synthetic test slide/);
  assert.match(notes, /\[Sources\]/);
  assert.match(notes, /inputs\/paper\.pdf/);

  const chartNames = Object.keys(zip.files).filter((name) => /^ppt\/charts\/chart\d+\.xml$/.test(name));
  assert.equal(chartNames.length, 1);
  const chart = await zip.file(chartNames[0]).async("string");
  assert.match(chart, />Group</);
  assert.match(chart, />Response</);
  const mediaNames = Object.keys(zip.files).filter((name) => /^ppt\/media\/.*\.png$/.test(name));
  assert.equal(mediaNames.length, 1, "preview imagery must not be embedded as final slides");
  assert.equal(digest(await zip.file(mediaNames[0]).async("nodebuffer")), figureSha, "strict figure bytes must remain unchanged");
});

test("refuses overwrite by default and permits --force for a regular run-owned file", async (t) => {
  const { root } = await makeRun(t);
  const out = path.join(root, "final", "deck.pptx");
  await assembleEditableDeck({ run: root, out });

  await resetReadyState(root);
  await assert.rejects(assembleEditableDeck({ run: root, out }), /already exists/);

  await resetReadyState(root);
  const result = await assembleEditableDeck({ run: root, out, force: true });
  assert.equal(result.output_relative, "final/deck.pptx");
});

test("accepts an absolute output under a lexical run alias after realpath canonicalization", async (t) => {
  const { root } = await makeRun(t);
  const aliasParent = await fs.mkdtemp(path.join(os.tmpdir(), "academic-ppt-alias-"));
  t.after(async () => fs.rm(aliasParent, { recursive: true, force: true }));
  const alias = path.join(aliasParent, "run-alias");
  try {
    await fs.symlink(root, alias, process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    if (["EPERM", "EACCES", "ENOTSUP"].includes(error?.code)) {
      t.skip(`Run aliases are unavailable: ${error.code}`);
      return;
    }
    throw error;
  }
  const result = await assembleEditableDeck({ run: alias, out: path.join(alias, "final", "deck.pptx") });
  assert.equal(result.output_relative, "final/deck.pptx");
});

test("contains outputs under final and rejects URI, unsafe names, and paths outside the run", async (t) => {
  const { root } = await makeRun(t);
  await assert.rejects(assembleEditableDeck({ run: root, out: "deck.pptx" }), /final\/ folder/);
  await assert.rejects(assembleEditableDeck({ run: root, out: "file:///tmp/deck.pptx" }), /URI/);
  await assert.rejects(assembleEditableDeck({ run: root, out: "final/CON.pptx" }), /portable or safe/);
  const outside = path.join(os.tmpdir(), `outside-${crypto.randomUUID()}.pptx`);
  await assert.rejects(assembleEditableDeck({ run: root, out: outside }), /inside the run directory/);
});

test("rejects an output symlink or junction escape", async (t) => {
  const { root } = await makeRun(t);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "academic-ppt-output-outside-"));
  t.after(async () => fs.rm(outside, { recursive: true, force: true }));
  try {
    await fs.symlink(outside, path.join(root, "final"), process.platform === "win32" ? "junction" : "dir");
  } catch (error) {
    if (["EPERM", "EACCES", "ENOTSUP"].includes(error?.code)) {
      t.skip(`Symlinks are unavailable: ${error.code}`);
      return;
    }
    throw error;
  }
  await assert.rejects(assembleEditableDeck({ run: root, out: "final/deck.pptx" }), /not a regular directory|outside the run directory/);
});
