## Verification

After making code changes, run `{{runGate}}` and fix everything it reports before finishing. Don't silence checks or game the metrics.

A `verify:<name>:local` script runs locally but is skipped when `CI` is set; a `verify:<name>:fix` script is the auto-fixing variant used locally in place of `verify:<name>`.
