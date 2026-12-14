---
title: "Build with Permahub."
description: "From your first local identity to a verified release. Find the concepts, product guides, and references you need to build in one workspace."
section: "Getting started"
order: 0
legacyAnchor: "start"
---

## Start building

Your first milestone is a connected workspace and a project. You can reach it without configuring storage providers or starting compute.

1. **[Install the CLI](/docs/quickstart/)** — check prerequisites, create an encrypted local identity, and back up your keys.
2. **[Connect your workspace](/docs/workspace/)** — sign in or load a CLI identity, connect or claim an account, and choose a project.
3. **Choose a product below** — follow the guide for the task you want to complete.

## Explore the products

Permahub brings four products into the Free workspace. Availability, storage, builds, and compute depend on the approved limits and services configured for your installation.

<div class="docs-product-grid">
  <a href="/docs/bucket-git/"><span class="docs-product-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16l-2 13H6L4 7z M4 7c0-2 16-2 16 0 M9 3h6" /></svg></span><strong>Bucket &amp; Git <span aria-hidden="true">↗</span></strong><span>Store files, organize repositories, and explore public Git.</span></a>
  <a href="/docs/static-sites/"><span class="docs-product-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18v16H3z M3 9h18 M7 6.5h.01 M10 6.5h.01" /></svg></span><strong>Static Sites <span aria-hidden="true">↗</span></strong><span>Move from verified content to a website release.</span></a>
  <a href="/docs/fullstack/"><span class="docs-product-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7l9-5 9 5v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10" /></svg></span><strong>Fullstack <span aria-hidden="true">↗</span></strong><span>Prepare containers and request a Sandbox Preview.</span></a>
  <a href="/docs/appforge/"><span class="docs-product-icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v6H6z M6 15h12v6H6z M12 9v6 M3 6h3 M18 6h3 M3 18h3 M18 18h3" /></svg></span><strong>AppForge <span aria-hidden="true">↗</span></strong><span>Version application metadata and artifact references.</span></a>
</div>

## Understand the workspace

You authorize changes with a local Ed25519 signing identity. Its public owner address starts with `ed25519:`. Your **account** defines the authorization boundary; a **workspace** groups **projects**, each assigned to one product.

A **generation** records stored-content references. A **release** is a snapshot, and a Site **channel** selects the active release. An **operation** tracks a request and its outcome.

Creating a record does not upload bytes. An accepted request does not prove that content is verified, a Preview is ready, or compute has stopped. Read the evidence alongside the [operation status](/docs/operations/).

> **Provider availability**
>
> Storage, publishing, builds, verification, routing, and compute depend on the capabilities and policies enabled for your installation. Storage references use Irys Devnet and Fullstack previews use Akash Sandbox. A dashboard form or accepted operation does not prove a provider action completed. Never publish secrets or rely on repository metadata visibility as a substitute for access control. Removing a record does not erase content already uploaded to external storage.

## Find the next step

- **New to the terminology?** Read [Identity & keys](/docs/identity/) and [Usage & operations](/docs/operations/).
- **A workflow is blocked?** Look up the error in [Troubleshooting](/docs/troubleshooting/).
- **Building an integration?** Open the [CLI & API reference](/docs/reference/).
- **Prefer Vietnamese?** Select **Tiếng Việt** in the dashboard language menu. Product guides are available in English; selected onboarding material is also available in Vietnamese.
