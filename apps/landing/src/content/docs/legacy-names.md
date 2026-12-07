---
title: "Legacy names & links"
description: "Use FlashNS names with historical manifests and their exact HTTPS aliases."
section: "Reference"
order: 11
legacyAnchor: "flashns"
---

FlashNS maps an accepted name to content referenced by a historical path manifest. It does not upload your website or register a domain with a public DNS registrar. Use this workflow when you already have a compatible manifest transaction ID, not a new Site release or generation ID.

With your identity unlocked in the terminal, replace `MANIFEST_ID` with that manifest’s 43-character transaction ID:

```bash
permahub flashns link myapp.bernie --manifest MANIFEST_ID --mode permanent
permahub flashns link preview.permahub --manifest MANIFEST_ID --mode ephemeral --ttl 3600
```

- **Permanent mode:** the name has no expiry. This is a routing setting, not a storage-retention guarantee.
- **Ephemeral mode:** the route expires after the TTL in seconds. The example lasts one hour. Allowed TTLs are 60–31,536,000 seconds; the default is 86,400 seconds, or 24 hours.

**Expected result:** the CLI prints **Custom FQDN** and **Live HTTPS**. Share the exact Live HTTPS URL with visitors. A name such as `myapp.bernie` is a FlashNS name, not a universally resolvable public DNS address; visitors should use the cloud HTTPS alias.

Accepted custom namespaces are `.bernie`, `.hackon`, `.web3`, and `.permahub`; eligible names under `.permahub.click` are also supported. A bare name such as `myapp` is normalized under `permahub.click`. Names must pass syntax, availability, ownership, and reserved-name checks.

Public or delegated DNS suffixes are not supported, and adding a TXT record does not establish ownership here. Custom-suffix registration and routing check live DNS delegation and refuse the route if that check fails or the suffix is delegated.

You can also manage historical bindings in Static Sites: explore the owner, load the matching identity key, enter the name and manifest in **Site bindings**, then select **Sign binding update**. Expiring or replacing a name never erases the referenced content.
