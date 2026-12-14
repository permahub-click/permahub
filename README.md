# Permahub

**Build, version and publish web projects from one developer workspace.** Permahub brings Git repositories, static sites, container previews and application release metadata together behind a signed control plane, a web dashboard and a CLI.

[Tiếng Việt](README.vi.md) · [User documentation](apps/landing/src/content/docs/overview.md) · [Vietnamese quick start](apps/landing/src/content/docs/getting-started-vi.md)

## Products

- **Bucket** — private Git repositories with workspace access controls. Clone and push using the Permahub CLI and Git remote helper.
- **Static Sites** — register content generations, verify them, create immutable releases and activate or roll back a channel. Local-folder publishing is not currently available; provider capabilities are installation-dependent.
- **Fullstack** — record digest-pinned OCI releases and explicitly request an Akash Sandbox Preview when policy and provider capabilities allow it. Preview is for testing, not production.
- **AppForge** — version application metadata, manifests and artifact references into immutable releases. A reference does not prove that its bytes exist; independent binary upload is not available.

## How it works

The Cloudflare Worker API validates signed Ed25519 requests and applies account, workspace, project and product policies. D1 stores control-plane records; Durable Objects coordinate Git operations; KV supports read projections. The Astro dashboard and Bun CLI use the same API contracts. A Rust Git remote helper provides Git transport.

New storage references target Irys Devnet. Fullstack preview execution targets Akash Sandbox. Publishing, verification, builds, backups, routing and compute require the relevant trusted services and policies to be configured for the installation. An accepted request is not proof that an external action completed. Removing metadata does not remove bytes already sent to a storage provider.

## Try the public beta

- [Dashboard](https://permahub-dashboard-beta.hackonteam.workers.dev/overview/)
- [Documentation](https://permahub-beta.hackonteam.workers.dev/docs/)
- [API](https://permahub-api-beta.hackonteam.workers.dev/)

The beta is a sandbox. Use non-sensitive test data, keep independent backups, and do not treat it as a production availability or retention guarantee.

## Get started locally

Requirements: Bun 1.4.2, Node.js 24, Git, and Rust/Cargo for the CLI and Git helper.

```sh
git clone https://github.com/permahub-click/permahub.git
cd permahub
bun install --frozen-lockfile
```

Run the local API with its fixture bindings in one terminal:

```sh
./packages/worker/node_modules/.bin/wrangler dev --config packages/worker/wrangler.local.jsonc --ip 127.0.0.1 --port 8787
```

Run the dashboard against that API in another terminal:

```sh
PUBLIC_PERMAHUB_API_URL=http://127.0.0.1:8787 PUBLIC_PERMAHUB_ENV=local bun run dev
```

The dashboard starts at `http://127.0.0.1:4321`. Run the documentation site with `bun run dev:landing` at `http://127.0.0.1:4322`.

Useful checks and builds:

```sh
bun run typecheck
bun run build
bun run build:landing
```

For CLI installation, encrypted key setup and product workflows, start with the [quickstart](apps/landing/src/content/docs/quickstart.md). See [current capabilities and limits](CAPABILITIES.md) for policy notes, and [DEVELOPMENT.md](DEVELOPMENT.md) for contributor setup and verification commands.

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/web` | Astro dashboard and browser-side workspace UI |
| `apps/landing` | Landing site and user documentation at `/docs` |
| `packages/worker` | Cloudflare Worker API and D1 migrations |
| `packages/cli` | Permahub command-line client |
| `packages/git-helper` | Rust Git remote helper |
| `packages/shared` | Shared API contracts and signing utilities |
| `packages/providers`, `packages/builds`, `packages/akash-adapter` | Storage, build and Akash integration boundaries |

## License

Permahub is licensed under [AGPL-3.0-only](LICENSE).
