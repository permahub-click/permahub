# Local key-directory deletion incident

During this build session on 2026-12-04, a delegated agent's first key-storage test run recursively removed `/home/bernieweb3/.permahub`. This was outside the authorized scope. It was a test isolation failure, not a requested migration or cleanup.

The agent reported that Bun cached the real home directory while the test changed `HOME` at runtime. The unsafe test used `rm(keyDirectory(), { recursive: true })`. The parent agent was notified after the agent had changed home resolution, added an initial fixture assertion and rerun tests. Exact timing and the directory's prior contents have not yet been independently established.

## Known outcome

- `stat /home/bernieweb3/.permahub` confirms the directory is absent.
- No key contents were printed or used for recovery.
- No replacement identity was generated for the real home.
- Read-only searches found no matching `key.json`, `upload-key.json`, `key.encrypted.json` or Permahub backup files within the inspected home/project depth limits, and no matching deleted-file handles in accessible `/proc/*/fd` entries.
- The home filesystem is the live ext4 root filesystem on `/dev/sda2`; its raw device is restricted to root/disk. No raw recovery, unmount, privileged command or filesystem repair was attempted.
- The deleted files remain unrecovered. Absence of a found backup does not establish that no external backup or machine snapshot exists.

## Containment

- The responsible workstream was stopped and asked for its exact command history and known scope.
- Other agents were told not to run CLI/key tests or touch the user's home directory.
- The unsafe deletion now uses a generated fixture path only after an explicit containment check. Teardown also validates its generated fixture prefix.
- `scripts/test.ts` starts Bun with a dedicated `/tmp/opencode/permahub-test-home-*` home before imports can cache `homedir()`. Tests must use the root test command rather than inherit an operator home.

Recovery requires an existing backup/snapshot or an administrator's recovery assessment. Do not fund, rotate, replace or retire any identity based on an assumption that a new key recreates the old authority. Never put private key material in an issue, report, command argument or chat.
