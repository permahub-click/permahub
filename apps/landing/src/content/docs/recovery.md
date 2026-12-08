---
title: "Account recovery"
description: "Enroll an independent recovery key and understand the 14-day recovery process."
section: "Guides"
order: 10
legacyAnchor: "recovery"
---

Account recovery is separate from decrypting a lost key file. It requires an independent recovery key enrolled while you still control the account. It cannot recover a forgotten passphrase or reconstruct deleted private-key bytes.

1. Connect with your current owner key and open **Settings**.
2. In **Account recovery (1-of-1 · 14-day timelock)**, inspect the current policy.
3. If no key is enrolled, enter an independent recovery key’s 64-character public-key hex and select **Enroll recovery key**. Do not enter the `ed25519:` prefix or private-key material.
4. Keep that recovery key’s private file and passphrase securely backed up, separately from the owner key. The key must be independent and not already registered. Do not overwrite your existing identity to create it; arrange a separate identity through an isolated setup.

## If the owner key is lost

Load the already-enrolled recovery key in the dashboard, enter the target **Account ID** in Account and workspace, and select the matching signing environment. In Settings, expand **Recovery key actions (if owner key is lost)**, enter the current **Expected auth version**, then select **Request recovery**.

Recovery has a 14-day waiting period. The current owner can veto a pending request with **Cancel pending recovery (Owner veto)**; some requests also need administrator review. After the waiting period and any required review, use **Finalize recovery** with the current auth version. Finalization makes the enrolled recovery key an active owner and revokes the previously active owner keys.

Reconnect using the target account’s ID and the newly active key’s ID; the default Account ID derived from the recovery key is not the recovered account. Do not assume recovery transfers historical `ed25519:`-addressed records, provider wallets, or external credentials. Without an enrolled recovery key or a usable owner-key backup, creating a new identity does not restore old authority.
