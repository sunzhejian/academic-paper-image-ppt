import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const required = [
  "README.md",
  "README.en.md",
  "LICENSE",
  "SECURITY.md",
  "THIRD_PARTY_NOTICES.md",
  "skill/SKILL.md",
  "skill/package.json",
  "skill/package-lock.json",
  "skill/agents/openai.yaml",
  "skill/references/evidence-contract.md",
  "skill/references/prompt-contracts.md",
  "skill/references/run-contract.md",
  "skill/scripts/validate_run.mjs",
  "skill/scripts/assemble_editable_deck.mjs",
  "skill/vendor/image-size-safe/package.json",
  "skill/vendor/image-size-safe/index.cjs",
  "skill/vendor/image-size-safe/README.md",
  "tests/fixture.mjs",
  "tests/validate_run.test.mjs",
  "tests/assemble_editable_deck.test.mjs",
  "tests/image_size_safe.test.mjs",
  "examples/input-manifest.example.json",
  "examples/imagegen-manifest.example.json",
  "examples/evidence.example.json",
  "examples/asset-manifest.example.json",
  "examples/deck-spec.example.json",
  "examples/state.preview.example.json",
  "examples/state.editable.example.json",
  "showcase/workflow.svg",
  "showcase/theme-preview.svg",
];
const reviewedSvgAllowlist = new Set(["showcase/workflow.svg", "showcase/theme-preview.svg"]);
const forbiddenExtensions = new Set([
  ".ppt", ".pptx", ".pdf", ".doc", ".docx", ".xls", ".xlsx", ".key",
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".tif", ".tiff", ".ico",
  ".zip", ".7z", ".rar", ".tar", ".gz", ".exe", ".dll", ".so", ".dylib",
  ".pem", ".p12", ".pfx", ".cookie", ".sqlite", ".db",
]);
const forbiddenText = [
  { label: "Windows user profile", pattern: /[A-Za-z]:[\\/]Users[\\/][^\\/\s]+/i },
  { label: "private PPTX assembly dependency", pattern: /@oai\/artifact-tool/i },
  { label: "machine-specific npm mirror", pattern: /registry\.npmmirror\.com/i },
  { label: "GitHub token", pattern: /\b(?:gho_|ghp_|github_pat_)[A-Za-z0-9_]+\b/ },
  { label: "OpenAI-style secret", pattern: /\bsk-[A-Za-z0-9_-]{16,}\b/ },
  { label: "AWS access key", pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: "private key material", pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

async function walk(directory) {
  const files = [];
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    if ([".git", "node_modules", "temp", "tmp", "deliver"].includes(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) files.push({ file: full, symlink: true });
    else if (entry.isDirectory()) files.push(...(await walk(full)));
    else files.push({ file: full, symlink: false });
  }
  return files;
}

function decodeUtf8(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

for (const relative of required) await fs.access(path.join(root, relative));

const files = await walk(root);
const findings = [];
for (const { file, symlink } of files) {
  const relative = path.relative(root, file).replaceAll("\\", "/");
  if (symlink) {
    findings.push(`${relative}: symbolic links are not allowed in the public package`);
    continue;
  }
  const extension = path.extname(file).toLowerCase();
  if (forbiddenExtensions.has(extension)) {
    findings.push(`${relative}: binary/run-output extension is not allowlisted`);
    continue;
  }
  if (extension === ".svg" && !reviewedSvgAllowlist.has(relative)) {
    findings.push(`${relative}: SVG is not on the reviewed asset allowlist`);
    continue;
  }

  const bytes = await fs.readFile(file);
  if (bytes.includes(0)) {
    findings.push(`${relative}: unallowlisted binary content`);
    continue;
  }
  const content = decodeUtf8(bytes);
  if (content == null) {
    findings.push(`${relative}: non-UTF-8 content is not allowlisted`);
    continue;
  }
  if (extension === ".svg" && /<script\b|<foreignObject\b|\son[a-z]+\s*=|(?:href|xlink:href)\s*=\s*["'](?:https?:|data:|\/\/)/i.test(content)) {
    findings.push(`${relative}: reviewed SVG contains active or external content`);
  }
  for (const rule of forbiddenText) if (rule.pattern.test(content)) findings.push(`${relative}: ${rule.label}`);
}

const skill = await fs.readFile(path.join(root, "skill", "SKILL.md"), "utf8");
const frontmatter = skill.match(/^---\n([\s\S]*?)\n---/);
if (!frontmatter) findings.push("skill/SKILL.md: missing YAML frontmatter");
else {
  const keys = frontmatter[1].split(/\r?\n/).map((line) => line.match(/^([a-zA-Z0-9_-]+):/)?.[1]).filter(Boolean);
  const unexpected = keys.filter((key) => !["name", "description"].includes(key));
  if (!keys.includes("name") || !keys.includes("description")) findings.push("skill/SKILL.md: missing name or description");
  if (unexpected.length) findings.push(`skill/SKILL.md: unexpected frontmatter keys: ${unexpected.join(", ")}`);
}

if (findings.length) {
  console.error(JSON.stringify({ ok: false, findings }, null, 2));
  process.exitCode = 1;
} else {
  console.log(JSON.stringify({
    ok: true,
    files_scanned: files.length,
    required_files: required.length,
    reviewed_svg_assets: [...reviewedSvgAllowlist],
    binary_files_allowed: 0,
  }, null, 2));
}
