# Permahub

Permahub manages Git repositories, static sites, Fullstack services and AppForge manifests through a Cloudflare Worker, CLI and dashboard. The control plane and Git workflows have been tested locally. Production publication and compute remain blocked pending configuration and provider verification.

New storage flows target renewable Irys Devnet generations. Historical Turbo and Arweave objects retain a compatibility read path. No new Turbo fallback is enabled. A private repository restricts API access but cannot make previously published bytes confidential.

[Current capabilities and quotas](CAPABILITIES.md) · [Local verification](DEVELOPMENT.md) · [Deployment checks](audit/engineering/provider-readiness.md)

**User documentation:** [Quickstart](https://github.com/permahub-click/documentation/blob/main/quickstart.md) · [Identity and key safety](https://github.com/permahub-click/documentation/blob/main/identity.md) · [Git repositories](https://github.com/permahub-click/documentation/blob/main/git.md) · [Deployments](https://github.com/permahub-click/documentation/blob/main/deployments.md) · [FlashNS](https://github.com/permahub-click/documentation/blob/main/flashns.md) · [Dashboard](https://github.com/permahub-click/documentation/blob/main/dashboard.md) · [CLI reference](https://github.com/permahub-click/documentation/blob/main/reference.md)

## Domain security configuration

FlashNS accepts bare labels under `permahub.click` and only the custom namespaces `.bernie`, `.hackon`, `.web3`, and `.permahub`. `normalizeDomain` validates syntax only; authorization is separate. Other suffixes, including public DNS names, are rejected even if currently nonexistent. There is no DNS TXT ownership challenge or public-domain registration support.

Custom namespaces require a fresh independent HTTPS DNS query to `1.1.1.1` for the TLD NS record on registration and routing (including cloud aliases). Only a DNSSEC-authenticated NXDOMAIN with a root SOA is accepted. Delegated TLDs, errors, timeouts, and malformed responses fail closed. Allow outbound HTTPS to this resolver when operating the service. This uses live root delegation data rather than a static public-suffix denylist; the custom suffix list expresses product scope. Adding a namespace requires a reviewed code change. Public queries without eligible records continue upstream. The local resolver requires an allowed namespace and an authoritative marker from the trusted Permahub API before redirecting to loopback; a marker is not ownership verification.

Before deployment, set Worker `vars.PERMAHUB_SYSTEM_OWNER` to the authorized **public** identity (`ed25519:` plus 64 lowercase hexadecimal characters). No default owner exists. Only that identity may create/update `permahub.click` and `www.permahub.click`. `api.permahub.click` and `dashboard.permahub.click` reject all registration/deploy writes, including updates to existing records.

Operators must inspect the existing apex/www owners through their authorized administration process before deployment. If both records belong to the intended identity, configure that exact identity; no pre-provisioning is required. If either differs, stop and arrange a separately reviewed, backed-up administrative ownership migration: this patch deliberately refuses to overwrite it, even for the configured owner. It performs no ownership migration or provisioning. Legacy public-domain records and apex/www records without the configured owner are ignored by routing; existing dashboard hosting remains readable. Audit old records and coordinate any cleanup separately. DNS caches may retain pre-deployment answers until their TTL expires.

Before uploading, read the [permanence and privacy warnings](https://github.com/permahub-click/documentation#before-you-upload). Do not publish secrets or private content.
