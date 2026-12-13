---
title: "Usage & operations"
description: "Read quotas, track requests, and recover from unknown outcomes."
section: "Guides"
order: 9
legacyAnchor: "usage"
---

Open **Usage** for the connected account to inspect plan quotas, observed meters, reservations, and policy status. Storage, build execution, compute, and provider funding are separate measurements. Use the values returned for your account rather than assuming a fixed allowance from the Free label.

- **Used:** recorded usage for the displayed meter and window.
- **Reserved:** capacity held for an admitted operation; it is not necessarily settled consumption.
- **Plan limits not configured:** affected chargeable operations remain blocked. It does not mean unlimited capacity.
- **No usage meters observed:** no observations were returned. It is not proof of zero external usage.

## Storage across renewals

Each verified generation counts toward lifetime storage. Eight verified generations of 60 MiB use 480 MiB even when only the latest 60 MiB is active. A rollback setting of three generations does not reduce that total. Preparing bytes are shown separately and also count during admission. A pending publication can hold space until its outcome is reconciled. The 30-day attribution setting does not reset verified storage.

## Track an operation

Open **Activity** and the relevant resource history to inspect operations. Save any operation ID or request ID shown with a failure. Refresh after an accepted asynchronous request and check the resulting resource evidence as well as the command response.

If a request times out or returns an unknown outcome, do not immediately submit a new intent. The server may already have accepted the first request. Inspect operation history first. Advanced CLI mutations use an explicit idempotency key in the input JSON; retain the same command file when retrying the same intent.

Forms that ask for an **expected version** protect against stale edits. Use the current version from the resource or channel history, not an arbitrary higher number. After a version conflict, refresh and review the current state before signing again.
