# RELIABILITY-AUDIT — Reliability, maintainability và vận hành

## Validation record

| Check | Result |
|---|---|
| bun run typecheck | Pass; hai non-fatal hints: deprecated keyCode và unused currentRepo |
| bun run lint | Pass, 113 files trong allowlist |
| bun run format:check | Fail ở apps/web/e2e/auth-redirects.spec.ts, apps/web/src/scripts/workspace.ts, packages/cli/src/git-auth.ts |
| bun run test | Delegated report: Bun 150/150, Akash 18/18, Worker 294/294; tổng 462 |
| cargo test --workspace --locked | Pass 13/13 |
| web/landing/CLI build | Pass, 37 assets mỗi frontend và CLI bundle |
| test:docs | Pass 10/10 |
| test:e2e | Delegated rerun với XDG fixture: pass 50/50; direct parent run bị Wrangler read-only config |
| test:cli:e2e | Initial XDG failure; rerun isolated XDG pass |
| browser collector | Pass 94 checks, 9 screenshots, pageErrors rỗng |

## Findings

### PH-REL-001 — Medium — CI format gate đang fail

package.json:9 gọi biome format ., workflow validate.yml:23-25 gọi format:check. Current command fail đúng ba file ở trên. CI đỏ dù lint/typecheck/test pass. Chỉ format trong reviewed change rồi rerun toàn bộ gate. Confirmed.

### PH-REL-002 — Medium — CLI lifecycle không cô lập XDG config

scripts/cli-lifecycle.ts:5-7 đặt HOME vào fixture nhưng runtimeEnvironment:14-23 không đặt XDG_CONFIG_HOME/cache. Wrangler đã thử ghi ~/.config/.wrangler và fail EROFS; rerun temp XDG pass. Đặt XDG paths trong fixture, assert no outside writes. Confirmed.

### PH-REL-003 — Low–Medium — Web unit tests bị bỏ khỏi root/CI suite

scripts/test.ts:24-35 không chạy apps/web/src/scripts/log-viewer.test.ts và operation-polling.test.ts; Playwright testDir là apps/web/e2e. Chạy trực tiếp pass nhưng regression có thể lọt. Add explicit web unit command. Confirmed.

### PH-REL-004 — High/Potential — Default production Worker thiếu D1/cron

packages/worker/wrangler.jsonc không có d1_databases CONTROL_DB, CONTROL_ENVIRONMENT hay triggers.crons; beta config có. package worker deploy dùng default wrangler. commands.ts:101-104 trả 503 khi thiếu DB/environment; index.ts:290-304 scheduler cần cron. DEVELOPMENT.md:29 nói production chưa provision D1, nên tác động deployed unverified. Thêm config validation/deploy refusal và smoke check. Potential deployment gap.

### PH-REL-005 — Medium/Potential — Scheduled consumer bỏ qua skip/failure observability

index.ts:297 catch chỉ console.error và Promise results bị bỏ; consumers.ts:84/106 trả skipped khi adapter/pipeline thiếu nhưng scheduler không ghi metric/result; credential cleanup catch không ghi failure. Consumer có thể chạy “thành công” mà backlog không được dispatch. Thêm structured logs/metrics cho claimed/retried/failed/skipped, backlog alerts và test missing adapters.

### PH-REL-006 — Medium/Potential — Akash observation journal/outbox không retention/fairness

index.ts:307-309 chọn ORDER BY id LIMIT 25 không cursor/expired filter; reconciliation.ts:176-242 ghi immutable evidence/latest/audit/outbox; migration 0003 có delete guard; không tìm retention/compaction. Với 25 workloads/5 phút có thể ~7,200 observation sets/ngày khi adapter bật. Default quota 25 khiến starvation hiện tại conditional. Thêm paging/fairness, retention/export và multi-day simulation. Potential.

### PH-REL-007 — Low–Medium — Lint coverage chỉ là allowlist

biome.json:5-33 liệt kê incremental files, preset none và rules hạn chế. bun run lint pass chỉ chứng minh 113 files. Mở rộng source/test scope hoặc thêm full lint; Rust cargo fmt/clippy gate. Confirmed coverage gap.

## Maintainability/operations

Composition root index.ts ghép legacy routes, product routers, auth, provider ports và cron. executeDomainCommand là strength nhưng recovery/legacy commandResult có transaction pattern riêng gây guard inconsistency. Tests rộng nhưng fixtures không chứng minh billing, receipt, retention, chain state. Không có automatic Cloudflare deploy workflow; production config gate chưa có; provider unknown/outbox/manual_attention không có evidence metrics/alerts.

## Definition of done

Clean checkout với HOME/XDG/cache isolated; format/typecheck/lint/tests/build/browser pass; web unit tests explicit; config static validation; provider effects có pre-effect fence và durable reconciliation; metrics cho unknown/backlog; docs nêu đúng commit/config/provider limits.
