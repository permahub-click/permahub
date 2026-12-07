---
title: "Build from source"
description: "Prepare immutable source builds and understand builder availability."
section: "Guides"
order: 8
legacyAnchor: "builds"
---

Static Sites and Fullstack include **Build from an immutable source**. This is an advanced workflow for installations with an isolated builder, trusted source verifier, approved recipes and limits, and a publisher or registry.

1. Register source snapshot metadata using an owned archive reference, digests, and sizes. The archive reference is an opaque storage ID, not a URL. Registration does not fetch, upload, or certify the archive.
2. Register an immutable build configuration with its definition and lockfile digests, recipe version and digest, and pinned builder image digest.
3. Request a source build using the snapshot ID, configuration ID, and deadline.
4. Refresh source and build history. Use the build ID to query logs or request cancellation.

Accepted means the request was admitted or queued, not that an image or site is ready. A completed build does not automatically deploy, publish a Site channel, or start a Preview. Continue with the appropriate product workflow after verifying the output.

Build logs and runtime logs are separate. Treat logs as sensitive and review them before sharing. An accepted cancellation prevents late completion from being adopted, but does not by itself prove the external builder stopped or released its reservation.
