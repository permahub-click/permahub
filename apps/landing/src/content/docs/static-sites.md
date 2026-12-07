---
title: "Static Sites"
description: "Prepare content, verify a generation, and activate a Site release."
section: "Products"
order: 5
legacyAnchor: "deploy"
---

A static site is a folder of browser-ready HTML, CSS, JavaScript, and assets. Build your application locally with its own framework command, and locate the output folder, often `dist`. It must contain `index.html` at its root. Apps that need a server process belong in Fullstack instead.

> **Local-folder CLI deployment is currently blocked**
>
> The command `permahub deploy ./dist --project my-site` exists, but this codebase stops new Site uploads with `NATIVE_ACTIVATION_UNAVAILABLE`. Native publication must be connected to verified-generation activation before this path can work. Rebuilding the folder or choosing another name will not remove that blocker.

## Publish existing verified content

Use the guided release flow when your Site already has a verified content generation:

1. Open **Static Sites**, select your Site, and choose **Publish release**.
2. **Content:** choose a verified **Content generation**. New local-folder publication remains unavailable. If no verified generation is listed, prepare and verify existing references below before continuing.
3. **Release:** enter a **Release label** and **Channel**, such as `main`.
4. **Review:** check the Site, generation, and channel alongside the current active content. Confirm that you understand the content is public, then submit.
5. Read the operation result and refresh the Site’s history. Release creation and channel activation are separate signed operations. Check routing and TLS independently at the assigned HTTPS address.

A failed check keeps the existing active content in place. If the outcome is unknown, inspect the original operation before retrying. See [Usage & operations](/docs/operations/).

## Prepare content and an address

The advanced forms manage Site records and references. To serve new content, your installation also needs working storage publication, verification, gateway access, and hostname routing. If these are not configured, stop at project and Site setup; you have not published a site.

1. Create and select a **Static Sites** project. On Static Sites, enter a name and select **Create Site**.
2. When an authorized publisher has uploaded your files, use **Register a generation of existing Devnet references**. Supply each file’s path, existing locator, SHA-256, and byte size. Include `index.html`. This form records references; it is not a file uploader.
3. Use **Verify or renew storage** to request verification for the generation. Refresh resource history and wait for verified evidence before proceeding.
4. Use **Create a release from a verified generation**, entering a label and the verified generation ID.
5. Under **Activate or roll back a Site channel**, choose a branch such as `main`, enter the release ID and current channel version, review the confirmation, then select **Sign channel change**. Use version `0` only when the channel has no active pointer.
6. For the active `main` channel, open **Assigned Site hostname**, enter an available subdomain, and select **Bind assigned hostname**. The assigned address is under `permahub.click`.
7. Refresh the history and binding state, then open the assigned HTTPS address. Confirm that it serves the intended release; release creation alone is not a live-site check.

Hostname serving depends on that installation’s routing and gateway configuration. A beta dashboard URL does not imply that it owns production hostnames or has provider access.

## Update or roll back

For an update, prepare a new verified generation and release, then activate it on the same channel using the latest channel version. For a rollback, choose **Roll back to a previously active release** and supply a release previously activated on that branch. Neither action deletes older content.

Historical deployments remain in the public owner explorer. Their **Signed rollback** action requires the matching owner key and changes the historical route. Historical manifests and new Site generations are different record formats; do not interchange their IDs.
