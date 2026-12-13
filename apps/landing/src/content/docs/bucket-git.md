---
title: "Bucket & Git"
description: "Organize repository records, content generations, and public Git history."
section: "Products"
order: 4
legacyAnchor: "git"
---

Select a Bucket project, open **Bucket**, enter a Bucket name, and select **Create Bucket**. Select that Bucket to access repository and generation actions.

A project groups resources; a Bucket groups repository records and content generations. Creating either one does not create a Git repository. Under **Create repository metadata**, enter a repository name and default branch, then select **Create repository**. This creates a record only: it does not upload Git objects, create an initial commit, move existing refs, or import a repository. New names require 1–63 lowercase ASCII letters, digits or internal hyphens, such as `my-repo`. An older record with an incompatible name remains visible in metadata and may have no clone URL.

The managed repository's default branch controls checkout. Pushing a feature branch or tag does not change it. Push a commit to the configured default branch before expecting a normal checkout.

## Find the correct remote

The remote format is `permahub://<canonical-owner>/<repository>`. The owner is `ed25519:` followed by 64 lowercase hexadecimal characters. It is not a username, project slug, or Bucket name. For example, `permahub://hackonteam/hackonteam` fails with `Invalid owner identity` before any API request.

Use the API origin and signing environment of the dashboard where you created the repository. The CLI and Git helper default to `https://api.permahub.click`. For the public beta, use:

```bash
export PERMAHUB_API_URL=https://permahub-api-beta.hackonteam.workers.dev
export PERMAHUB_ENVIRONMENT=sandbox
```

Unlock an existing encrypted CLI key using the hidden prompt in [local setup](/docs/quickstart/), then connect the CLI to the same account as the dashboard:

```bash
permahub login --environment "$PERMAHUB_ENVIRONMENT"
permahub bucket list --environment "$PERMAHUB_ENVIRONMENT"
permahub bucket repos --environment "$PERMAHUB_ENVIRONMENT"
```

Login asks you to approve this device in the browser. Reuse the account that owns the project; a newly generated key alone does not grant access to it. In the repository query result, find the record with the intended `bucket_id` and `name`, then copy its `legacy_owner`. Repository records are also visible under the selected Bucket's **Resource history and evidence** → **bucket/repos**. If the list is empty, check the selected account/API/environment and create repository metadata if it is missing.

`legacy_owner` is the canonical owner for the URL. It remains stable across collaborators, additional device keys, and key rotation. `permahub git-identity` reports the selected local signing key; that can differ from the canonical repository owner.

## Clone a repository

Install both local tools first. Replace `OWNER_PUBLIC_KEY` with the 64-character public-key hex from the record's `legacy_owner`, and `my-repo` with its `name`:

```bash
git clone permahub://ed25519:OWNER_PUBLIC_KEY/my-repo
```

Run this from the directory where you want the clone to be created. The `permahub://` URL uses the Git helper; it is not a browser URL. A repository with no published refs clones as an empty repository. Creating repository metadata does not create files to download.

Current account-aware CLI/helper builds discover managed repositories through the signed API. Authorized members can clone private repositories; viewers can read but cannot push. Public repositories support anonymous clone. Use matching API/helper versions: older deployments may still expose only historical public Git behavior, and a `visibility_enforcement:metadata-only` response is not evidence of private access control. Private access through Permahub does not encrypt content already uploaded to permanent storage; use non-sensitive test content.

## Before attempting a push

Publishing new objects requires the configured native storage uploader, signer, approved policy, and server-side acceptance. A default installation is not a ready-to-use public write service. Confirm these capabilities before using push as a live acceptance test.

On a configured installation, use the same canonical remote copied above, including when a collaborator signs with their own key:

```bash
git remote add permahub permahub://ed25519:OWNER_PUBLIC_KEY/my-repo
git push -u permahub main
```

Use your actual branch if it is not `main`, and unlock your encrypted signing key in the terminal first. A push does not run your framework's build or automatically deploy a website. If a provider or activation check fails, inspect the error and operation history before retrying; do not assume your objects or refs were published. See the [MVP testing guide](/docs/mvp-testing-vi/) for expected outcomes and the clone → commit → push → clone → pull checklist.
