---
title: "Identity & keys"
description: "Understand your signing identity, protect local keys, and use encrypted copies."
section: "Getting started"
order: 3
legacyAnchor: "identity"
---

- **`key.json` — identity signing key.** Use this to authorize account and project changes. This is the file to load in the dashboard.
- **`upload-key.json` — separate upload key.** Keep it backed up, but do not load it as your dashboard identity. Native storage also needs a separately configured storage signer; this file alone does not enable uploads.
- **`ed25519:…` — public owner address.** Use this to explore historical public records. It is not an Account ID or a private key.

Only import keys into a trusted Permahub dashboard over HTTPS, or your own local development installation. Key import and encrypted-key unlocking happen locally in the browser. The imported signing identity is held in page memory; use **Forget signing key** when finished. Disconnecting an account is not the same as forgetting its key.

Never commit key files, paste them into support messages, include them in a site build, or upload them as source artifacts. Do not put a passphrase in a command, screenshot, or shared environment file.

## If you have an older plaintext key

The CLI can still read legacy version 1 keys. Set `PERMAHUB_KEY_PASSPHRASE` using the [hidden Bash prompt in local setup](/docs/quickstart/#3-create-encrypted-local-keys), then create an encrypted copy:

```bash
permahub key encrypt key.json
export PERMAHUB_KEY_FILE=key.encrypted.json
```

The original remains unchanged; the CLI will not overwrite an existing destination. `PERMAHUB_KEY_FILE` selects a filename inside `~/.permahub`, not an arbitrary path. Load the encrypted copy in the dashboard if you want to use that copy there. This protects the same identity; it does not create a new owner.
