---
title: "Fullstack Preview"
description: "Manage digest-pinned container releases and explicit Akash Sandbox Previews."
section: "Products"
order: 6
legacyAnchor: "fullstack"
---

Fullstack manages container releases and time-limited Akash Sandbox Preview requests. You need an existing OCI image pinned by digest, such as `registry.example/team/app@sha256:…`. A mutable tag such as `:latest` is not a digest-pinned release.

1. Create and select a **Fullstack** project. Open Fullstack and select **Create Fullstack service** after entering a service name.
2. Expand **Register a digest-pinned OCI release**. Enter a release label, image reference, CPU, memory, ephemeral disk, replicas, runtime port, and platform. Register the service release.
3. Expand **Prepare workload metadata or explicitly request Preview**. Enter the release ID and a future expiry.
4. Choose **Create stopped workload metadata** to record a workload without requesting compute. Choose **Deploy Preview** only when you intend to provision a Preview and the installation has the necessary capabilities.
5. Review the intent and expiry, submit, and inspect **Resource history and evidence** for the operation and observed workload state.

**Deploy Preview is conditional:** it needs approved finite compute and sponsorship policy, verified registry/provenance, and an authorized provider lifecycle executor. The presence of a Preview form or a service record does not establish that these are configured. Mainnet is not enabled by this workflow.

## Check what is actually running

The Sandbox monitor separates the desired state from chain, lease, and runtime observations. A desired state of `running` is not proof that the application is ready. Look for current runtime evidence and an observed endpoint, then open the endpoint to check the application.

Use **Update or explicitly renew a live Preview** for a new release or a deliberate expiry extension. Renewal keeps the current release and rechecks admission. Expired or stopped workloads are not automatically redeployed.

**Stop Preview** requests termination, not suspension. It cannot resume the same deployment later. An accepted stop is not confirmed chain closure or settled escrow; inspect operation and provider observations before assuming compute has ended.
