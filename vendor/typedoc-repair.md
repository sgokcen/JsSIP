# TypeDoc matcher repair

Rebuild: `python3 scripts/build-typedoc.py`; verify after `npm ci` with
`python3 scripts/build-typedoc.py --check`. The deterministic artifact is committed
so standalone installs need neither the parent repository nor a private prototype.
The builder verifies the official 0.28.16 SHA512, rejects unsafe archive members,
patches one exact public partial-match caller and declares minimatch 11.0.10.
Upstream licenses, declarations and all unrelated bytes remain. The official
production JS has no source maps; package metadata records the patch and builder.

Use Node 22.23.4/npm 11.19.1 for this accepted lane. Compare filesystem behavior
with `TOOLING_GLOB_NEGATIVE_ROOT=/isolated/official-fixture node
scripts/test-typedoc-parity.mjs`, where the fixture contains official TypeDoc
0.28.16. It must stay outside maintained dependency locks.

Strict docs checking still reports the nine existing referenced-but-undocumented
module warnings. The config remains strict; this is not a passing docs gate.
Model comparison uses diagnostic emission with warnings-as-errors disabled only
for that oracle. Remove the owned archive when an official supported release
uses fixed matching code and passes the same model/filesystem/build/audit gates.
