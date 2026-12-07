---
title: "Bucket & Git"
description: "Organize repository records, content generations, and public Git history."
section: "Products"
order: 4
legacyAnchor: "git"
---

Select a Bucket project, open **Bucket**, enter a Bucket name, and select **Create Bucket**. Select that Bucket to access repository and generation actions.

Under **Create repository metadata**, enter a repository name and default branch, then select **Create repository**. This creates a record only: it does not upload Git objects, move existing refs, or import a repository.

> **“Private” is not private Git hosting**
>
> The requested visibility field records metadata intent. The historical Git transport remains public. Do not push confidential code or rely on this field for access control.

## Clone an existing public repository

Install both local tools first. Replace `OWNER_PUBLIC_KEY` with the owner’s 64-character public-key hex and `my-repo` with the existing repository name:

```bash
git clone permahub://ed25519:OWNER_PUBLIC_KEY/my-repo
```

Run this from the directory where you want the clone to be created. The `permahub://` URL uses the Git helper; it is not a browser URL.

## Before attempting a push

The Git helper supports signed push workflows, but publishing new objects requires the configured native storage uploader, signer, policy, and server-side acceptance. A default installation is not a ready-to-use public write service. Confirm availability with the installation operator before relying on it.

On a configured installation, add a remote from inside your local repository, using the public key of your own signing identity:

```bash
git remote add permahub permahub://ed25519:YOUR_PUBLIC_KEY/my-repo
git push permahub main
```

Use your actual branch if it is not `main`, and unlock your encrypted signing key in the terminal first. The remote owner must match that key. A push does not run your framework’s build or automatically deploy a website. If a provider or activation check fails, inspect the error; do not assume your objects or refs were published.
