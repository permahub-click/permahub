---
title: "Bucket & Git"
description: "Create Git buckets, clone, push, and manage access."
section: "Products"
order: 4
legacyAnchor: "git"
---

A **bucket is a Git repository**. Select a Bucket project, open **Bucket**, enter a bucket name, and select **Create Bucket**. Personal buckets can be created directly without a project. Each new bucket is private, with default branch `main`; it is immediately cloneable as an empty repository. Use **Git settings** to change its visibility or default branch. No nested repository needs to be created.

The managed repository's default branch controls checkout. Pushing a feature branch or tag does not change it. Push a commit to the configured default branch before expecting a normal checkout. Visibility metadata does not replace the workspace and bucket access policies; private reads and writes require an authorized CLI account/device.

## Find the correct remote

Copy the bucket's **Clone URL** from the dashboard. The formats are:

```text
permahub://<owner-handle>/<bucket-name>
permahub://<workspace-handle>/<project-slug>/<bucket-name>
```

For example, a personal bucket can use `permahub://agenticbernie/nasa-2026`. A workspace bucket can use `permahub://hackonteam/research/nasa-2026`. Handles are distinct from display names. Spaces and Unicode in bucket names are percent-encoded in the copied URL.

Use the API origin and signing environment of the dashboard where you created the repository. The CLI and Git helper default to `https://api.permahub.click`. For another installation, configure its API origin and sandbox/production environment as provided by its operator:

```bash
export PERMAHUB_API_URL=https://YOUR_API_HOST
export PERMAHUB_ENVIRONMENT=sandbox
```

Unlock an existing encrypted CLI key using the hidden prompt in [local setup](/docs/quickstart/), then connect the CLI to the same account as the dashboard:

```bash
permahub login --environment "$PERMAHUB_ENVIRONMENT"
permahub bucket list --environment "$PERMAHUB_ENVIRONMENT"
permahub bucket remotes --environment "$PERMAHUB_ENVIRONMENT"
```

Login asks you to approve this device in the browser. Use the account that owns the bucket or has been granted access. Copy `clone_url` from the bucket list or the remotes query. Browser login does not automatically connect the CLI.

Legacy `permahub://ed25519:<public-key>/<transport-name>` remotes remain supported and keep their immutable Git storage identity across handle changes, ownership transfers and migration. Prefer the human clone URL for new remotes.

## Clone a repository

Install both local tools first, then use the copied clone URL:

```bash
git clone permahub://agenticbernie/nasa-2026
```

Run this from the directory where you want the clone created. A newly created bucket has no commits and clones as an empty repository; push your first commit to publish files.

Current account-aware CLI/helper builds discover managed repositories through the signed API. Authorized members can clone private repositories; viewers can read but cannot push. Public repositories support anonymous clone. Use matching API/helper versions: older deployments may still expose only historical public Git behavior, and a `visibility_enforcement:metadata-only` response is not evidence of private access control. Private access through Permahub does not encrypt content already uploaded to permanent storage; use non-sensitive test content.

## Before attempting a push

Publishing new objects requires the configured native storage uploader, signer, approved policy, and server-side acceptance. A default installation is not a ready-to-use public write service. Confirm these capabilities before using push as a live acceptance test.

On a configured installation, use the same canonical remote copied above, including when a collaborator signs with their own key:

```bash
git remote add permahub permahub://agenticbernie/nasa-2026
git push -u permahub main
```

Use your actual branch if it is not `main`, and unlock your encrypted signing key in the terminal first. A push does not run your framework's build or automatically deploy a website. If a provider or activation check fails, inspect the error and operation history before retrying; do not assume your objects or refs were published.
