# Free plan beta verification — 2026-12-13

Deployed Worker version `2bc37f68-b3f2-4cc0-a1be-5e990a1bc338` to `permahub-api-beta.hackonteam.workers.dev`. The tested CLI and Git helper were installed in `~/.local/bin` and checksums match the build artifacts.

A fresh isolated account with an encrypted, unfunded upload signer pushed and cloned a private workspace bucket. No uploader configuration, funding, wallet setup, or paid fallback was supplied. The remote and cloned commit are `3ae8dcb549ab76d78696cd452c5e84ab14dbe332`. Files of 270,005 and 95,001 bytes match byte-for-byte after cloning; Git fsck passed and the cloned working tree is clean.

All 11 storage uploads have verified receipt signatures and content readback. The largest payload was 90,000 bytes and the largest signed envelope was 90,386 bytes. The upload balance was zero before and after. Backend state is committed, the Free byte allowance is 536,870,912 bytes, used bytes are 365,402, and reserved bytes returned to zero. See [machine-readable evidence](free-plan-beta-evidence-2026-12-13.json).

The initial full Worker regression found two failures (Free bootstrap consumed a nonce twice; native gateway errors lost their HTTP status). Both were fixed; targeted reruns passed: 16 Git push tests and 12 native/access tests. The final readback/products rerun passed 48 tests. CLI/provider regression passed 79 tests; subsequent targeted uploader/gateway tests passed 15 tests. Native Git helper passed 21 tests. Workspace typecheck passed; provider/Worker typecheck also passed after the reconciliation changes.

Two earlier isolated synthetic tests stopped conservatively during upload verification. Their journals were retained, pending writes were not blindly repeated, and no user repository was changed. Read-only reconciliation verified the first interrupted chunk existed; the second pending transaction had no retrievable receipt. The successful run used a distinct isolated account and distinct synthetic Git objects. These interrupted test accounts remain separate from user accounts.

Reproduce only with explicit beta-write authorization:

```sh
bun scripts/beta-free-push-clone.ts --allow-beta-write
```

The script creates its own isolated account, encrypted test keys, private bucket, synthetic files, and local clone in `/tmp`. It verifies byte hashes, Git integrity, backend-independent zero upload balance, and no funding calls. It does not use the user's account keys or modify the NASA repository. Its local signed journals must be retained if a run is interrupted.
