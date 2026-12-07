---
title: "CLI & API reference"
description: "Find the source of truth for signed commands, product contracts, and installation configuration."
section: "Reference"
order: 13
---

## CLI commands

Install the CLI and Git helper using the [local setup guide](/docs/quickstart/). Use `permahub --help` and the help for the command you need before preparing an advanced payload.

```bash
permahub --help
```

Use the same API installation and signing environment in the terminal and workspace. The [connection guide](/docs/workspace/#point-the-cli-at-the-same-installation) explains how to select them. Loading a key in the browser does not configure the terminal.

## API contracts

The contracts in the source repository describe supported payloads and authorization. A contract does not establish that an installation has every external provider configured.

- [Product API contracts](https://github.com/permahub-click/permahub/blob/main/packages/worker/src/modules/products/API.md) — Bucket, Sites, Fullstack, and AppForge.
- [Build API contracts](https://github.com/permahub-click/permahub/blob/main/packages/worker/src/modules/builds/API.md) — source snapshots, configurations, build requests, logs, and cancellation.
- [Development guide](https://github.com/permahub-click/permahub/blob/main/DEVELOPMENT.md) — local setup, installation configuration, and deployment boundaries.
- [Documentation repository](https://github.com/permahub-click/documentation) — additional guides and Vietnamese documentation.

## Safe retries

An accepted asynchronous request is a starting point. Inspect the operation and resource history to confirm the result. If a request times out, query its original operation before sending another intent. Reuse the same idempotency identity for a retry of the same intent.

Expected versions prevent stale writes. Refresh the resource after a conflict and review the current state before signing another change. See [Usage & operations](/docs/operations/) for the details.

## Report a documentation issue

[Open an issue](https://github.com/permahub-click/permahub/issues/new) with the page URL, the action you tried, the software version, and the exact error or operation ID. Review logs and screenshots before sharing them. Keep private keys, passphrases, tokens, and sensitive content out of the report.
