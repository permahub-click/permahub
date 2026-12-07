---
title: "AppForge"
description: "Version application metadata, immutable manifests, and artifact references."
section: "Products"
order: 7
legacyAnchor: "appforge"
---

AppForge stores application descriptions and typed references to artifacts. It is not a general-purpose binary uploader or an automatic deployment service.

## Edit application metadata

1. Create and select an **AppForge** project and application, using [Create project](/docs/workspace/#4-create-a-project-for-the-product-you-need) or the product’s creation form.
2. Open **Edit versioned metadata and artifact references**. Enter the display name, description, and homepage as needed.
3. Use the artifact-reference fields to add each **path**, **kind**, locator or immutable OCI digest, SHA-256, and byte size. Supported kinds are `document`, `source`, `archive`, and digest-pinned `oci-image`. Storage references use Irys Devnet.
4. Review **Current draft version** and select **Save metadata draft**. The editor loads the current version; after a conflict, reload and review the current draft before saving again. Raw JSON remains available for advanced editing.

## Publish an immutable release

Under **Publish an immutable release**, enter a unique release version and the exact draft version to freeze, then select **Publish release metadata**. Inspect history for the new release. Later draft edits do not change this snapshot.

## Verify references and backups

Saving an artifact reference does not prove its bytes exist. **Verify references or request a scoped backup** requires the installation’s trusted verification or backup capabilities. A backup of metadata, manifests, and supported references is not a complete backup of every referenced binary.

If a release contains a supported, verified OCI artifact, you can use **Link a verified OCI release to Fullstack Preview**. You must select an owned Fullstack service, the exact artifact path, resource specification, and expiry. This still goes through normal Fullstack admission; publishing AppForge metadata alone never starts compute.
