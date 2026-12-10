---
title: "Troubleshooting"
description: "Resolve setup, signing, publishing, naming, and operation errors."
section: "Reference"
order: 12
legacyAnchor: "limits"
---

## The terminal says “command not found”

Confirm installation completed and add `~/.local/bin` to PATH. Check both `command -v permahub` and `command -v git-remote-permahub`. Git clone needs the helper as well as the CLI.

## Git clone says “Invalid owner identity”

Use `permahub://ed25519:<64-lowercase-hex-owner-public-key>/<repository>`. A project slug, Bucket name, or account display name cannot replace the owner identity. This error is local URL validation; the Git helper has not called the API yet.

For example, `permahub://hackonteam/hackonteam` is invalid. Find the repository's `legacy_owner` and `name` in **Bucket** → **Resource history and evidence** → **bucket/repos**, or run `permahub bucket repos --environment sandbox` after logging in to the correct API and account. See [Bucket & Git](/docs/bucket-git/#find-the-correct-remote) for API/environment selection, and the [MVP testing guide](/docs/mvp-testing-vi/) for an end-to-end checklist. Keep the canonical repository owner in the URL when using a collaborator or additional device key.

## Clone is empty, or authenticated repository access fails

Creating a project, Bucket, or repository metadata does not upload Git objects or create an initial commit. An empty clone is expected until a successful push has published refs. A successful empty clone alone does not prove that the requested repository metadata exists; confirm it in the signed repository query.

Use the same API as the dashboard. The CLI defaults to production; the public beta uses `PERMAHUB_API_URL=https://permahub-api-beta.hackonteam.workers.dev` and `PERMAHUB_ENVIRONMENT=sandbox`. For managed private repositories, use a current CLI/helper, unlock the intended key, run `permahub login --environment sandbox`, and approve this device in the account with access. Browser login does not automatically bind a terminal key. A 404 or permission error alone does not distinguish a missing repository from restricted access.

## The CLI requires a passphrase or cannot decrypt a key

Set `PERMAHUB_KEY_PASSPHRASE` using the hidden Bash prompt in [local setup](/docs/quickstart/). Check that you are opening the intended file and using its passphrase. A corrupted file or wrong passphrase cannot be fixed by claiming the account again. Do not delete your key directory or regenerate your identity to troubleshoot.

## The CLI rejects key-file permissions

On non-Windows systems, the CLI requires the key directory to be mode `0700` and key files to be `0600`. It rejects symlinks. Check the specific path in the error and correct permissions only on your own intended key directory and files.

## The dashboard will not connect, or a form is disabled

Load the identity key, not the upload key. Check the API signing environment and assigned Account ID and Key ID. Claim once if this identity has never claimed an account. For product forms, select a workspace, a project of the matching product type, and, when needed, a resource.

## A request says policy or provider capability is unavailable

This is an installation prerequisite, not a missing form field. The operator must configure the approved policy and trusted backend service. Do not bypass verification, switch to Mainnet, or assume changing the signing environment enables it.

## Deploy returns NATIVE_ACTIVATION_UNAVAILABLE

New local-folder Site publication is intentionally blocked in the current CLI. Keep your build output locally and use the configured verified-generation workflow when available. There is no client-side flag that turns this error into a successful deployment.

## A name is unavailable, or a link does not open

Choose an eligible, available name; another owner’s active name cannot be taken over. For FlashNS, use the exact **Live HTTPS** alias and check record expiry. For Sites, inspect the active release, generation evidence, and assigned binding. An active name cannot make unavailable content retrievable.

## A version conflict or unknown outcome appears

Refresh resource and operation history. For a version conflict, review the latest version before signing a new change. For an unknown outcome, determine whether the original intent was accepted before retrying; preserve the same idempotency key for the same CLI intent.

## Understand upload and retention limits

Do not confuse a direct-upload threshold with a plan allowance. The CLI uses a 95,000-byte direct-content threshold and chunks larger content; its generated manifests must also fit that threshold. Legacy retrieval applies a 64 MiB reconstructed-item bound. Provider policy, approved quotas, and the selected workflow can impose additional limits. None of these numbers means new Site publishing is enabled.

Historical permanent-storage records and current native Irys Devnet generations have different retention models. The generation workflow targets 56 days with renewal preparation around day 52; it is not a provider-retention guarantee. A non-expiring binding does not make Devnet content permanent. Inspect renewal and verification evidence before relying on availability.

## Ask for help safely

Report the product, action, exact error code, time, relevant software version, and any request or operation ID at [the issue tracker](https://github.com/permahub-click/permahub/issues). Review screenshots and logs first. Never attach key files, passphrases, tokens, private source, or sensitive build output.

For advanced command payloads and installation details, consult the [development guide](https://github.com/permahub-click/permahub/blob/main/DEVELOPMENT.md), [product API contracts](https://github.com/permahub-click/permahub/blob/main/packages/worker/src/modules/products/API.md), and [build API contracts](https://github.com/permahub-click/permahub/blob/main/packages/worker/src/modules/builds/API.md). These describe interfaces; they are not a guarantee that a deployed installation has every external capability configured.
