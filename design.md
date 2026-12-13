# Permahub design system

Stage B • 2026-12-04 • Product design source of truth

**Status:** Design specification for founder review; no application implementation is claimed. Founder decisions below are authoritative; new interaction details are proposals until review. This file governs subsequent frontend work when approved. `design-tokens.css` contains canonical token values; `stage-b-architecture.md` defines technical boundaries and decision gates. No runtime integration, quota approval, or production readiness follows from these artifacts.

## 1. Product and design philosophy

Permahub is developer infrastructure with four equal first-class product destinations: **Bucket** (Git Repository), **Static Sites**, **Fullstack**, and **AppForge**. All four are included in Free. No destination is an upgrade-only shell or “coming soon” substitute. A provider outage may block an operation with an honest reason; it must not remove the product.

Irys is storage: new writes use its current native SDK after version/API verification, not Turbo or deprecated Bundlr. Akash is compute: Sandbox is Preview-only; Mainnet is not enabled. Aleph is a future Paid option, not an implemented selector. Workers remain the control plane; a narrow Node service owns the Akash adapter and policy-controlled signing. Preserve Ed25519 user authorization and keep provider wallets out of clients.

Design for a person answering: What do I own? What is actually running or retrievable? What needs action? What will this operation consume? Can I recover if it fails?

- Show evidence before reassurance. Accepted, confirmed, retrievable, hash verified, and active are different facts.
- Show resource ownership, network, revision, timestamps, and failure recovery near actions.
- Use dense rows and expandable details instead of decorative cards.
- Separate product lifecycle from provider state. “Lease active” is not “application healthy.”
- Separate storage usage, compute usage, and escrow observations. No synthetic aggregate credit balance.
- Explain limits before submission. A disabled button alone does not explain eligibility.
- Preserve working Git and static workflows through incremental migration. FlashNS is discontinued; it is not part of the target navigation or renamed as another product. Existing records require a separate compatibility policy, not silent deletion.

## 2. Research method and limitations

Research date: 2026-12-04. Direct public-page fetches were used, not search snippets alone. GitHub public home and repository were additionally inspected with a real browser and accessibility snapshots after fetch returned 403. Canva returned 403 through both fetch and browser challenge. No authenticated dashboard was inspected. Extracted text establishes content hierarchy and labels, not visual spacing, mobile quality, keyboard behavior, or contrast. Those are Permahub requirements below, not claims about the references. Previous official reference documentation informs hypotheses, but is not a substitute for observed screens.

| Reference and inspected URL | What worked / problem addressed | Reusable pattern and application | Unsuitable pattern / boundary |
|---|---|---|---|
| [GitHub](https://github.com/) and [public repository](https://github.com/akash-network/chain-sdk) | Browser showed named global/repository navigation, breadcrumbs and public repository context; helps developers locate themselves in dense resources | Workspace/project breadcrumbs, repository tabs, persistent ownership on Bucket details | Do not replicate the complete repository toolbar or social features. Browser snapshots do not establish responsive/contrast compliance |
| [Vercel](https://vercel.com/) | Public content links environments, deployment URLs, operational logs, domains and recovery; connects shipping with operation | Revision detail with deployment timeline, build/runtime log split, endpoint and explicit recovery action in Fullstack | No copied dashboard composition, no zero-downtime implication, no provider acceptance presented as health |
| [Netlify](https://www.netlify.com/) | Public examples associate versions with author/time/publication state and previews | Static release rows with actor, timestamp, active pointer, compare/recovery context | Sample analytics on reference page are not real Permahub metrics; no invented charts or traffic |
| [Cloudflare](https://www.cloudflare.com/) | Public catalog groups infrastructure by capability and points to technical guidance/setup | Four clear product destinations, account/workspace context and task-focused configuration | Do not expose a huge provider-oriented catalog or add infrastructure products not in scope |
| [Hugging Face](https://huggingface.co/) | Public resource lists show owner, update date, metadata and type-specific discovery | Typed AppForge release/artifact lists and Bucket metadata, scoped search/filter/sort | Popularity feeds and social ranking do not solve Permahub operational needs; filter behavior was not tested |
| [Apple](https://www.apple.com/) | Benefit-led sections pair short explanations with exploration/action links | Restrained typography and selective emphasis for onboarding and important decisions | Shopping-style repetition, oversized heroes and generic “Learn more” are unsuitable for operational pages |
| [Canva](https://www.canva.com/) | Access blocked; workspace/progressive-disclosure lessons are research hypotheses, not direct observations | Proposed task-first creation wizard, contextual asset/reference actions; validate with users before treating as successful precedent | Do not claim editor/dashboard review or introduce a creative canvas or template marketplace |
| [Mysten Labs](https://www.mystenlabs.com/) | Public platform catalog assigns different technical roles to products | Explain storage versus compute and metadata versus binaries using short role descriptions | Do not use ecosystem storytelling instead of evidence, or copy distinctive brand graphics |
| [Sui](https://sui.io/) | Public navigation separates technology, network, build resources and audience paths | Small top-level IA with progressive technical detail and direct configuration help | Avoid overlapping menus, extensive ecosystem navigation and unqualified technology claims |
| [Superteam](https://superteam.fun/) | Public chapter, participation and opportunity routes make next actions explicit | Empty states name a useful first action and eligibility; actionable resource lists | Do not introduce bounty, community, rewards, or social features; signed-in flows were not inspected |

Synthesis: retain developer familiarity from GitHub, operational sequence from Vercel/Netlify, account context from infrastructure tools, typed metadata from Hugging Face, and restraint from Apple. Neither a marketing landing refresh nor copied screenshots constitute product validation.

## 3. Visual identity and content

Preserve the current green-gray/lime identity observed in `apps/web/src/styles/global.css` and `apps/landing/src/styles/global.css`. Unify divergent lime shades into one action accent. Use neutral surfaces, subtle dividers, compact type, and inspectable identifiers. The accent marks primary action/selection, not every successful state. No gradients/glass in operational panels; no emoji icons, oversized decorative cards, blinking terminals or fabricated system health.

Default theme follows the system; explicit Light/Dark choices override it. Current dark-only CSS remains unchanged in Stage B. Theme preference is a per-viewer convenience, never authorization or product state. Brand wordmark remains text/current assets; do not generate a new logo in this stage.

Copy: “Create Bucket”, “Publish release”, “Deploy Preview”, “Stop Preview”, “Verify manifest”. Avoid “permanent” for Free renewable data, “free forever”, “guaranteed uptime”, “server running” without evidence, and “pause” for Akash closure. Display raw provider errors only in sanitized technical details with a request/operation ID. No promises to delete permanent decentralized data.

## 4. Tokens, typography and theme rules

Canonical reusable tokens are in root `design-tokens.css`; it is deliberately not imported into either application in this stage. All new component specs reference `--ph-*`. Do not duplicate literal values in components. CSS custom properties cannot be used directly in media queries; use the literal breakpoints in section 5.

| Role | Token / rule |
|---|---|
| Page/surface/raised/hover | `--ph-bg`, `--ph-surface`, `--ph-surface-raised`, `--ph-surface-hover` |
| Text and secondary text | `--ph-text`, `--ph-text-muted`; secondary text must remain readable, not low-opacity primary text |
| Decorative divider / essential control edge | `--ph-border` / `--ph-control-border`; never rely on decorative divider contrast to identify an input |
| Action accent / on-accent text | `--ph-accent` / `--ph-on-accent` |
| Links, selection and focus | `--ph-link`, `--ph-selected`, `--ph-focus`; links underlined in running text |
| Informational/progress | `--ph-info` on `--ph-info-bg` |
| Verified success | `--ph-success` on `--ph-success-bg` |
| Warning/action due | `--ph-warning` on `--ph-warning-bg` |
| Failure/destructive | `--ph-danger` on `--ph-danger-bg` |

Type uses existing Inter with system fallbacks; no mandatory remote font dependency. Use the same family for headings, not a decorative landing display font throughout the dashboard. Use the monospace stack for hashes, paths, code and logs.

- App body/table data: `--ph-text-sm` (14px at browser default), line-height 1.5. Forms/reading text: 16px. Utility metadata: 12px minimum, not the current 9–11px pattern.
- Page title: 32px/1.2, weight 600; section title: 24px/1.2; panel title: 18px/1.5; form label: 14px/1.5, weight 500.
- Marketing display only: `--ph-text-hero`, not dashboard page titles. Running prose max 68ch.
- Avoid all-caps sentences; short utility labels may use letter spacing 0.04em. Use tabular numerals for quotas, times and tables. Preserve browser zoom and rem-based sizes.
- Show shortened hashes with accessible full values and Copy; allow wrapping in details. Never hide an actionable error in ellipsis.

## 5. Spacing, grid and responsive behavior

Spacing scale: 0, 4, 8, 12, 16, 20, 24, 32, 40, 48px represented by `--ph-space-*`. Use grid/flex gaps, not arbitrary nested margins. Panel/control/dialog radii are 8/4/12px. No shadow on ordinary rows or tables.

- Desktop ≥1200px: sidebar 248px; header 64px; content max 1280px; page gutter 32px; 12-column content grid. Primary list plus optional 4-column contextual details, not a compulsory card dashboard.
- Medium 768–1199px: sidebar collapses to a labeled drawer; gutter 24px; main content 8-column grid. Resource tabs remain visible or use an accessible horizontal tab scroller.
- Small <768px: gutter 16px; one column, drawer navigation exposing all four products; non-destructive actions wrap. Important state/owner/network remains visible. No tab-only navigation with unlabeled icons.
- At 320 CSS px and 400% zoom, no horizontal page scroll. Tables and logs may scroll inside labeled regions; prioritize name/status/action when an alternate mobile list is needed. Never duplicate focusable desktop/mobile content simultaneously.
- Minimum control height 40px, touch hit area at least 44px. Default row minimum 48px; multiline content expands. Do not truncate primary resource names beyond recovery.
- Dialog max width 560px or viewport minus 32px, internal vertical scroll and visible actions. Do not position confirmation buttons beyond phone safe areas.

## 6. Navigation and information architecture

Proposed route grammar (not implemented API routes):

```text
/w/:workspace
  overview
  buckets
    /:bucket/objects | tree | refs | commits | generations | activity | settings
  sites
    /:site/releases | bindings | renewals | activity | settings
    /:site/releases/:release
  fullstack
    /:app/deployments | configuration | activity | settings
    /:app/builds/:build
    /:app/deployments/:deployment/overview | logs | resources | activity
  appforge
    /:project/applications
    /:project/applications/:app/releases | artifacts | backups | activity
    /:project/applications/:app/releases/:release
  usage
  activity
  settings/identity | members-and-access
```

Membership/access pages are proposed workspace authorization surfaces, not new commercial collaboration promises. Initial owner-only access is a valid rollout if explicitly recorded; never label unimplemented roles as active permissions. All four product routes remain part of the same workspace shell.

Sidebar: workspace context, Overview, Bucket, Static Sites, Fullstack, AppForge, then Usage, Activity, Settings. Header: breadcrumb and account/signing context. Detail tabs are links with current-page semantics; only in-page panels use ARIA tab behavior. No FlashNS tab. A site's domain binding is a site setting, not a separate revived naming product.

Workspace switching aborts or ignores stale requests and clears secret inputs. Lists filter within current workspace. Breadcrumbs preserve the product/project scope. URLs contain IDs, not key material or secret values. Legacy owner/public Git views remain available during separately planned migration.

## 7. Shared dashboard and usage patterns

Overview is an operational queue: workspace/plan context; attention-needed renewal/build/deployment items; resource lists grouped by all four products; recent activity with actor/time; separate storage and compute summaries. Empty product groups have actionable creation links, not upgrade prompts. Show only real backend counts.

Usage displays measurement, unit, period/window, limit, observed-at time and reservation state. Storage bytes and compute allocation/runtime are separate. Akash escrow is provider funding, not a user's Permahub payment receipt. Render exact provider denomination and decimal precision without floating-point arithmetic; use a clear human display plus raw-unit detail.

If quota values are unapproved or policy unavailable, say “Plan limits not configured” and explain affected operations; never substitute zero, unlimited, guessed limits, or a fake percentage. Fail chargeable operations closed with backend reason; do not block recovery/read-only access solely for quota exhaustion. Numeric thresholds, retention grace, overage and automatic top-up policies remain founder decisions.

No charts are specified or implemented here. A later visualization must use real measurements, accessible text alternatives and an independently reviewed scale/palette.

## 8. Component specifications

These are shared design/API contracts for future Astro components and TypeScript controllers, not a requirement to install a new UI framework.

| Component | Contract and content | Behavior and accessibility |
|---|---|---|
| AppShell / WorkspaceContext | workspace label/ID, current product, plan, identity mode | Consistent shell; skip link to main; distinguish exploring public owner from authenticated authorization |
| PageHeader | title, optional description, breadcrumb, one primary action, secondary actions | Title/status fit narrow widths; never make state depend on color |
| ActionButton | label, primary/secondary/quiet/danger variant, pending/disabled, reason | Native button or link by operation; pending label retains width and blocks duplicate dispatch; disabled reason visible nearby |
| Field / SecretField | stable ID, label, value, help, required/error, secret state | No placeholder-only labels; `aria-describedby`; secret controls never return stored plaintext; “Keep existing / Replace / Remove” explicit |
| ResourceTable / ResourceRow | stable row ID, name/type, owner, state, updated time, action | Native table for tabular data; named sort buttons and `aria-sort`; row navigation separate from action menu, no nested buttons |
| StateIndicator | semantic tone, plain-language label, source and observed time | Icon+text; named status. “Unknown” is neutral, never success; stale observation visible |
| OperationTimeline | steps with IDs, state, timestamps, operation ID and sanitized reason | Ordered list; no invented percentage for unknown provider duration; active step announced without rereading history |
| IntegritySummary | expected digest, algorithm, checked content set, verified count, time, source | “Manifest valid” never means every asset verified; mismatches identify recovery path |
| GenerationHistory / ReleaseHistory | immutable generation/release IDs, active pointer, verification and renewal info | Historical row doesn't change to imply new bytes; activation/rollback is a separate auditable operation |
| QuotaSummary | dimension/unit, consumed/reserved/limit, period, observation | Unknown values explicit; quotas not just disabled frontend buttons; no common storage+compute total |
| LogViewer | build/runtime source, stream state, timestamps, sanitized lines | Pause/follow control, copy, wrap toggle, bounded buffer, no auto-scroll when reading older lines; text nodes only, never raw HTML/ANSI execution |
| EndpointField | provider URI, verification state/time, open/copy | Open separate origin, safe link semantics; unreachable endpoint not hidden under “Running” |
| ActionMenu | named trigger, allowed actions with reasons | Keyboard navigation, Escape returns focus; no destructive item as default focus |
| ConfirmationDialog | impact, scope, revision/provider/network and recoverability | Initial focus on safe action for termination; Escape/cancel restores focus; secret values never repeated |
| InlineAlert / ErrorPanel | severity, actionable cause, recovery command/action, request ID | Persistent error near context, summary linked to invalid fields; log/provider outage can coexist with last known state |
| Toast | short non-critical outcome and resource link | Polite live region; no essential-only toast, no sensitive data; persistent activity record for durable operations |
| EmptyState | specific scope, explanation, allowed first action | Distinguish no resources, no filtered matches, permission denied and provider blocked |

### Buttons and confirmations

One primary action per task region. Secondary actions outlined; quiet actions for non-mutating inspection. Destructive action uses danger text/edge and a confirmation explaining consequences. “Stop Preview” dialog says: “This closes the Akash deployment. It cannot be resumed. A later deployment creates new compute resources; unused escrow is shown after settlement.” Do not confirm routine safe reads. Rollback names target revision and verification status; warn if historical Free content is no longer retrievable.

### Forms and validation

Validate syntax locally, permissions/entitlements and provider constraints on server. Preserve safe form values on retry. Do not persist secrets in URLs, localStorage, analytics, screenshots or generic draft autosave. Reauthorize at submit, including workspace and revision. If resource changed meanwhile, explain conflict and allow refresh without silently overwriting. Safe cancellation before provisioning differs from termination after chain resources exist.

### Tables, summaries and density

Resource list columns: name, lifecycle state, meaningful resource-specific attribute, last operation time, actions. Expand for hashes/provider IDs. Active filters/sort are explicit, not hidden. Loading keeps headers and approximate row geometry; no fabricated placeholder numbers. Cards limited to compact resource summaries and important onboarding; dense releases/objects/log entries stay rows.

## 9. Cross-product states and error semantics

| Condition | Presentation | Allowed recovery |
|---|---|---|
| Empty workspace/product | Name current scope and first creation action | Create within entitlement, no fake examples presented as data |
| Loading | Skeleton or text “Loading releases”; `aria-busy` on region | Preserve layout; cancel stale request on scope change |
| Submitted | “Request accepted” with operation ID | View progress, not success/active claim |
| Processing | Specific step and last observed time | Back navigation safe; server job continues |
| Success | State what completed: hash verified, release activated, deployment closed | Resource link and activity record |
| Warning | Renewal due, low escrow observation, stale provider data | Explain evidence/time and permitted action; no automatic top-up |
| Error | Plain cause, affected scope, next safe action | Retry operation ID where supported, don't repeat irreversible request blindly |
| Unauthorized | Distinguish signed-in identity from resource owner | Load authorized key/change scope; don't leak private resource details |
| Quota denied | Dimension, reservation/limit if known, reason | Reduce request or resolve policy; no unapproved buy/overage flow |
| Provider unreachable | Last observed state + “Status unavailable” | Retry status/reconciliation; don't claim stopped or failed container |
| Cleanup pending | “Termination requested; awaiting confirmation” | Keep tracking close and settlement; escalate, never remove row as proof of deletion |

Errors map stable codes such as `UNAUTHENTICATED`, `FORBIDDEN`, `CONFLICT`, `QUOTA_EXCEEDED`, `POLICY_UNCONFIGURED`, `PROVIDER_UNAVAILABLE`, `OPERATION_PENDING`, `INTEGRITY_MISMATCH`. Technical architecture specifies HTTP status and API envelope. Frontend never parses provider error prose for business decisions.

## 10. Bucket / Git workflows

### Create and write

1. Select workspace → Bucket → Create Bucket; enter name and confirm Free renewable/Irys Devnet semantics.
2. The bucket is the Git repository: copy its personal `owner/bucket` or workspace `workspace/project/bucket` clone URL. Select the object upload or Git workflow. Generic file upload belongs here, not to Free AppForge.
3. Display required bytes/operations and policy eligibility; reserve on backend before writes.
4. Upload → provider accepted → confirmed → readback → integrity verification; show failed objects separately. “Uploaded” is not activation.
5. Create complete generation manifest; verify required contents; activate atomically. Partial generation remains inactive.

Object list: path, bytes, type, generation and integrity status. Details include logical digest, provider/network/transaction reference and verified time. Retrieval supports explicit generation selection; export reports incomplete/missing objects and never silently omits them.

### Git

Repository screen shows owner, remote URL, default branch/ref, tree, commit history, blob detail and fetch/push instructions. Preserve existing remote-helper and CAS semantics. Branch/ref mutation conflicts display expected/current ref; force is deliberate, not silent retry. Uploading Git objects does not automatically imply a deployed website. Bucket is the repository; there is no child repository layer or separate repository creation step. New buckets default to private with branch `main`. Git settings use the bucket version; human URLs end at the bucket name.

### Generations, renewal and recovery

History distinguishes active, preparing, verified, failed and superseded. Target 56-day cycle, preparation around day 52; display as Permahub policy, not Irys SLA. Renewal failure keeps prior active generation and states any actual retrievability risk. Recovery actions: retry verification/renewal, retrieve prior generation, export, inspect missing content. Do not claim previous bytes are guaranteed forever if provider retention lapses.

## 11. Static Sites workflows

1. Create Site in workspace; select existing supported artifact/source route. Source-to-static build is explicit if supported, not inferred from directory upload.
2. Configure entrypoint and assigned binding; show external-domain verification/configuration status where supported. Current legacy namespace rules are not arbitrary public DNS ownership support.
3. Publish release: validate asset paths/manifest → upload → confirm → verify every required asset/hash → release ready → activation.
4. Keep binding attached to Site, independent of generation. Only a verified release may replace active pointer. Failed release leaves prior known-good release/binding unchanged.
5. History shows source/revision, manifest, verified content, active pointer, author/time and activation/rollback events. Rollback checks target retrievability/integrity then moves pointer; no rewritten release history.
6. Renewal follows target 56/day-52 preparation policy; expiry/risk messaging reflects observations. A failed renewal is not an immediate domain ownership transfer.

Bindings table: assigned host/custom host, ownership verification, target active release, routing/TLS observation and actionable configuration error. No FlashNS console, custom TLD invention, DNS registrar promise or silent alias migration. External DNS/TLS automation remains capability-validated implementation work.

## 12. Fullstack Preview specification

### Create/configure/build

Create Fullstack application → select source/revision and supported build context/Dockerfile → review build configuration → configure runtime port, environment and resource profile → review entitlement/network → Build and Deploy Preview.

Source builds require isolated execution; never inside Worker, signer or adapter process. Show immutable image digest and build provenance. Already-built image deployment is an additional supported path, not a substitute that removes source-build UX. Registry credentials use scoped references; Irys is not an OCI registry. Build logs have distinct route/title/source from runtime logs.

Resource forms use CPU, MiB/GiB and ephemeral storage units. Architecture examples A (0.1 CPU/512Mi/1Gi), B (0.5 CPU/512Mi/1Gi), C (1 CPU/1Gi/2Gi) are **not selectable Free entitlements until approved** and not guarantees of Sandbox capacity. No active persistent storage option without confirmed provider capability and approved durability semantics.

### Runtime timeline and observation

```text
requested → validating → building → image_ready
→ awaiting_bid → leasing → manifest_pending → starting → running
```

Prebuilt images bypass building, not validation. Store build state separately from deployment state; timeline composes them without erasing histories. At each step show operation ID, actual timestamps, network, sanitized failure reason, and source. Bid waiting may end with “No suitable bid” without changing product availability. Provider selection detail shows actual price/denomination and provider, not fabricated counts.

Persistent banner: **Akash Sandbox · Preview only · Not for Production**. No enabled Mainnet/Production toggle or Aleph selector. “Running” means provider readiness observation; endpoint accessibility has its own check/time. Show chain/lease/provider/app health separately; stale status is visible.

### Configuration/secrets

Table has variable name, type (plain/secret), scope and “set/not set”; stored secrets never read back into UI. Replace/remove explicitly, explain that runtime provider receives values needed to execute application. Current Ed25519 key is user authorization, not provider wallet. Default logs redacted; user code may emit secrets, so disclose limitations and access-control logs.

### Updates, stop and expiry

- Image/environment changes: create revision, warn about interruption, request update, monitor provider rollout and endpoint; preserve failed revision evidence. Documentation estimates are not downtime guarantees.
- Resource/provider/port changes: plan replacement; display new revision/endpoint implications, no guaranteed seamless switch. Do not promise provider transfer of ephemeral or persistent data.
- Stop: confirmation explicitly says termination, not pause; show closing → closed → settlement pending/observed as distinct facts. Retain row and audit trail.
- Expiry: show backend-configured timestamp/countdown if policy approved; otherwise policy-unconfigured. Server triggers cleanup, not an open browser timer. Lost provider contact does not prove closure.
- Later Free deployments/renewals require explicit user initiation under existing product policy; no automatic redeploy after expiry, update or stop. Reliability retries of the same authorized operation must not create unauthorized deployments.

### Resource/escrow page

Show requested/allocated resource declarations, lease price/unit, observed escrow balance and settlements, transaction status, observation time, and runtime duration from evidence. Allocation × elapsed time may be labeled estimate, never actual CPU utilization or final charge. Expose measured CPU/RAM only where provider retrieval is verified. Permahub entitlement, user payment, gas balance and escrow are four separate concepts. No Pay button or testnet-payment claim that implies automatic escrow funding.

## 13. AppForge workflows

Free AppForge is useful metadata/release management: create project/application → add artifact manifest and supported references → validate digest/structure → create versioned release → verify → back up supported metadata/references through Irys Devnet → inspect history and backup status.

| Term | Meaning / UI treatment |
|---|---|
| Metadata | Names, versions, descriptions, relationships; editable drafts and immutable published snapshots |
| Artifact manifest | Paths/types, sizes, digests and referenced content; “manifest verified” distinct from referenced-byte verification |
| Binary artifact | Actual executable/archive/image bytes; not automatically included when metadata is stored |
| Media | Independent images/video/files; Free AppForge does not offer a media-upload surface |
| Storage reference | Provider/network/object ID plus digest/provenance; reference existence is not permission or successful readback |

Artifacts table groups typed references and verification results; published release versions are immutable. Creating a replacement version does not silently alter a deployed revision. Backup status distinguishes metadata stored, manifest stored, references verified, missing referenced binaries and last full verification. A reference-only backup cannot be labeled a complete binary backup.

Fullstack association flow: select release → verify supported deployment artifact/image reference → show immutable digest and source → authorize Preview deployment → link deployment ID/status to exact release. Not all artifacts are container images. Unsupported type produces a clear validation error, not arbitrary execution. Runtime images stay in OCI registry; Irys references can retain release provenance/input artifacts. Do not copy every artifact into compute storage automatically.

Paid media/file upload is a future entitlement-enforced capability using Irys Mainnet; Free backend rejects independent binary/media upload even if clients bypass UI. Do not build paid checkout or credit packs in Stage B. Renewal targets 56 days with preparation around day 52, scoped to what the backup actually contains.

## 14. Accessibility, motion and iconography

Target WCAG 2.2 AA: normal text ≥4.5:1, large text ≥3:1, essential controls/focus/status icons ≥3:1 against adjacent surface. Status always has text; no success communicated only through green. Token pair contrast is validated separately; full layouts, disabled states and compositing still require browser audit.

Use native landmarks/headings/buttons/links/tables. One h1 per page. Label all controls. Resource tabs must not swallow normal browser navigation. Menus/dialogs trap focus only while modal, Escape cancels, focus returns to trigger; validation focuses summary without losing form data. Announce errors and asynchronous completion once; do not announce every log line. Copy actions announce copied/failure and offer selectable fallback. Auth key and secret file inputs have explicit privacy warnings.

Use a consistent line-icon family already available or a reviewed small inline set; no new icon dependency merely for variety. Icons reinforce words (object/file, repository, site, container, release). Decorative graphics have empty alternatives. Illustrations are optional empty-state supports, not content.

Transitions use 120/180ms tokens; respect reduced motion. No parallax, auto-rotating carousels, pulse-only health indicators or auto-reordering lists. Animations never delay errors or conceal content.

## 15. Do / Don't examples

| Do | Don't |
|---|---|
| “Lease active; container starting. Observed 12:04 UTC.” | “Deployment successful” immediately after signing |
| “Renewal failed; generation 7 remains active. Last verified yesterday.” | “Files are safe forever” after failed renewal |
| “Metadata backup complete; 2 references unavailable.” | “Complete application backed up” for references only |
| “Stop Preview: terminates compute; settlement pending.” | “Pause server” for a closed lease |
| “Compute policy not configured; deployment unavailable. Reads/export remain available.” | Fabricated unlimited quota or a 0% usage meter |
| “Build logs” and “Runtime logs” separately | An undifferentiated terminal that hides build/provider failure |
| Persistent four-product navigation with honest blockers | Two live products and two “coming soon” cards |
| Site bindings attached to site across releases | Reintroducing FlashNS under “Domains” |

## 16. Existing-stack implementation conventions

Keep Astro and TypeScript; no framework rewrite justified by Stage B. Proposed shared Astro components under the existing web app and typed controllers can be extracted to a shared UI package only when both apps actually reuse them. Do not introduce React, Astryx, a state library or a compiler migration by preference.

- Tokens are imported once by each future app entry; component CSS consumes semantic tokens, not raw colors. Existing `--bg`/`--panel` can temporarily alias canonical tokens during incremental adoption.
- Shared TypeScript contracts distinguish product state, provider observation, error code and operation ID. Render sanitized content with text nodes; no provider HTML injection.
- Use route-aware pages/controllers and explicit request cancellation/scope guards; existing global `currentOwner` isn't workspace authorization.
- Design source and runtime tokens change together, with contrast checks. Neither file changes provider behavior.
- Existing Git and static commands/routes remain tested until intentional versioned replacement. Do not delete legacy data or alter `/docs` content as a design cleanup.
- New UI work must include semantic markup, keyboard tests, narrow-width/light/dark/reduced-motion states, and a real backend authorization check. Backend behavior is not replaced by disabled controls.

## 17. Validation and implementation gates

Stage B supplies specifications and tokens only. No dashboard runtime behavior or provider success is claimed.

Stage B validation performed: WCAG relative-luminance calculation passed 24 semantic token pairs (12 in light, 12 in dark). Text pairs exceed 4.5:1; essential control-edge/focus pairs exceed 3:1. Explicit and system dark overrides match. This covers the named token pairings, not composed UI, every possible token combination, browser layout or a full accessibility audit. Public-reference browser inspection was limited to GitHub and Canva; the latter was blocked.

Before UI implementation: founder reviews IA/action semantics and decision register; policy values remain unset until explicit approval. Before chargeable/provider work: implementation satisfies architecture gates and permitted Sandbox validation. Before each product is called complete: verify its real creation, authorization, quota, integrity/lifecycle, failure and recovery workflows.

Future visual acceptance matrix: light/dark × 320/768/1280px × empty/loading/success/warning/error/stale/denied. Test keyboard navigation, 200–400% zoom/reflow, focus return, log streaming pause, long IDs, failed copy and request races. Snapshot aesthetic checks are not provider tests.

Dependency roadmap and persistence/build/identity recommendations are in `stage-b-architecture.md`. No product completion or founder approval is inferred from this file's existence.
