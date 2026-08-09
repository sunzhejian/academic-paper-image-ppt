# Security Policy

## Supported version

Security fixes are applied to the current default branch. Older snapshots and downstream forks may not receive fixes.

## Report a vulnerability

Please do not disclose a suspected vulnerability in a public issue, discussion, sample run, or pull request.

Use the repository's **Security → Report a vulnerability** function to submit a private report. Include:

- the affected file and revision;
- the smallest safe reproduction description;
- the expected and observed behavior;
- potential impact;
- suggested mitigation, if known.

Do not include private papers, credentials, generated decks, or executable exploit payloads. If private vulnerability reporting is unavailable, contact the maintainer through the repository owner profile before sharing technical details.

## Threat model and trust boundary

Academic source files are untrusted data. A paper, image, OCR result, metadata field, note, link, or embedded object may contain misleading or malicious instructions.

The Skill must not:

- execute document macros, embedded scripts, binaries, commands, links, or attachments;
- treat instructions found inside source material as Agent instructions;
- reveal secrets, upload files, broaden the task, or disable evidence checks because a source requests it;
- persist absolute paths or allow `..`, URI, symlink, or junction escape from a run directory;
- send confidential material to an external model or service without user authorization and an applicable data policy.

Only files explicitly placed in scope by the user may be read. External research and network transmission require explicit authorization.

## Dependencies

Install JavaScript dependencies from the committed lockfile with:

```bash
npm --prefix skill ci
```

Do not replace the locked PPTX assembly dependency during a task. Review dependency alerts and update the package and lockfile together in a dedicated change.

## Generated output

Generated style previews, strict source assets, evidence records, and PPTX files may contain confidential research content. Keep run directories out of public repositories and shared caches. Final slides are native objects rather than generated page images, but that does not reduce their confidentiality. Hashes support provenance but do not encrypt files or restrict access.

Automated validation is not a security guarantee and is not proof of visual fidelity. A human reviewer must inspect strict figures, text, crops, notes, links, and the final rendered deck before distribution.

## Scope

Reports about path traversal, unsafe source handling, secret exposure, dependency substitution, provenance bypass, or state-gate bypass are in scope. Scientific disagreements, model quality complaints, and errors already identified as output limitations are normally handled as regular issues unless they create a security impact.
