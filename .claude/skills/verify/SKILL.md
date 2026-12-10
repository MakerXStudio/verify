---
name: verify
description: Run this project's code verifications and fix what they report. Use after making code changes, or when asked to "verify", "run checks", or "run verify".
---

Run `npm run verify` (or `npx verifyx` — the CLI binary is `verifyx`, since `verify` is a Windows builtin). If it fails, fix every error and run again until it passes. Don't silence checks or game the metrics.

To add a check that is worth running locally but repeats work CI already does (e.g. one that runs a production build CI already runs), name its script `verify:<name>:local`: it runs locally (even under `--check`) and is skipped when `CI` is set, alongside the `verify:<name>:fix` convention for a locally auto-fixing variant.
