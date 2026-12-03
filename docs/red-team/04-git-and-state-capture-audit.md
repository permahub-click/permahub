# 04 — Git and AI-Agent State Capture Audit

**Question:** does the current snapshot design capture the state the product claims to capture, and if not, what must change?

**Answer in one line:** no. `git bundle` captures committed Git objects and refs only. Everything the product's own growth thesis depends on — uncommitted agent work, untracked files, LFS assets, submodule contents, generated-but-required artifacts — is invisible to it. The word "complete" must be withdrawn or the mechanism must change.

---

## 1. What `git bundle create --all` actually contains

`git bundle` is a packfile plus a header of ref lines. `--all` includes `refs/*` (heads, tags, notes, stash, replace, remotes) and `HEAD`. It is a **Git object store transfer**, not a filesystem snapshot.

| State class | Captured | Notes / failure mode |
|---|---|---|
| Committed objects (blobs, trees, commits, tags) | **Yes** | The core capability |
| Branch refs, tag refs | **Yes** | Included by `--all` |
| `HEAD` (including detached HEAD) | **Yes** | Header line |
| Notes, replace refs, remote-tracking refs | **Yes** | Under `refs/`; may inflate size unexpectedly |
| Stash entries | **Yes** (as `refs/stash`) | Recoverable, but users do not expect it and it contains WIP |
| **Staged changes (index)** | **No** | Index is `.git/index`, not an object graph ref |
| **Unstaged tracked modifications** | **No** | Working tree differs from HEAD; bundle has HEAD only |
| **Untracked files** | **No** | Never in the object database |
| **`.gitignore`d files** | **No** | Includes generated clients, vendored deps, compiled protobuf, local fixtures |
| **Git LFS objects** | **No** | Bundle stores the pointer file; `.git/lfs/objects` is not included |
| **Submodule contents** | **No** | Only the gitlink commit SHA; `.git/modules/*` excluded |
| **Nested repositories** | **No** | Outer repo records nothing usable |
| **`.git/config`** (remote URLs, LFS filters, credential config) | **No** | LFS smudge/clean config is lost → restore behaves differently |
| **`.git/hooks`, worktree state, sparse-checkout config** | **No** | Custom build behaviour lost |
| **Merge/rebase/cherry-pick in progress** (`.git/MERGE_HEAD` etc.) | **No** | Recovery of a mid-operation state is impossible |
| **Generated build outputs consumed at runtime** | **No** | Excluded by design; often required for an offline build |
| **Shallow clone history** | **Broken** | `git bundle create` fails on a shallow repository — a real and common CI failure mode |
| **Repository with no refs** | **Broken** | Bundle creation fails; needs an explicit error path |
| **Files > 2 GB / > platform limits** | **Partial** | Bundle creation may succeed while clone fails; no size-class handling in the design |

**Conclusion:** the bundle is an excellent *source-of-truth transfer* and a poor *state snapshot*. The distinction is not academic — it is the difference between the product's primary job (J1: rebuild from a known-good state) and its growth job (J2: checkpoint fast agent changes).

---

## 2. The agent-checkpoint thesis is unservable by this design

`docs/product-discovery/01-user-research.md` H1 and the AI framework make agent state capture the differentiator; PRD-US-006 promises "my agent can create a checkpoint". PRD edge cases do not address it; SRS §3.2 does not capture it.

A coding agent's work between commits is almost entirely **unstaged and untracked filesystem state**. A checkpoint that captures neither is not a checkpoint. Concretely, this sequence produces a bundle identical to the previous commit:

1. Agent writes 40 new files and edits 12 existing ones (all untracked/unstaged).
2. User runs `permahub snapshot`.
3. Snapshot digest is identical to the last commit's snapshot; the system returns the cached snapshot (idempotent by digest).
4. The tool reports **success**, and the receipt says the project "restores" — from a state that never included the agent's work.

This is not a bug in an edge case; it is the default behaviour, and it **silently reports success**. `RT-003`.

---

## 3. Snapshot completeness contract (normative, proposed)

The system must never report a complete snapshot when important state was excluded. Proposed contract:

### 3.1 Status enum

| Status | Meaning | Receipt/badge behaviour |
|---|---|---|
| `complete` | Every class in §3.2 was captured, or the operator explicitly declared it absent-and-not-needed | May display a green result |
| `partial` | At least one **material** class was excluded | Must display a "partial snapshot" warning on the receipt and in the UI; verification may proceed but the result is labelled `PARTIAL` |
| `degraded` | The source could not be captured faithfully (shallow clone, submodule auth failure, LFS fetch failure) | Verification must not claim L2; result is `INCOMPLETE` |

### 3.2 Required capture inventory and disposition

| Class | Default policy | If excluded |
|---|---|---|
| Committed objects/refs | Capture | — (failure = abort) |
| Staged + unstaged tracked changes | **Capture** (as a tree + patch) | `partial` |
| Untracked files (non-ignored) | **Capture**, with secret scan | `partial`; warn: "N untracked files captured, may contain secrets" |
| Ignored files | Capture only if matched by manifest `require_artifacts[]` globs | `partial` if a `require_artifacts` glob matches nothing |
| LFS objects | **Fetch and include** referenced objects; fail closed if unfetchable | `degraded` |
| Submodules | Resolve and bundle recursively; record each commit | `degraded` if unresolvable; `partial` if pin-only |
| `.git/config` (sanitised) | Capture filters/attributes, strip credentials | Note only |
| Shallow clone | Refuse and explain; offer `--unshallow` | `degraded` |
| Mid-operation state | Refuse with explicit message | `degraded` |
| Build outputs | Excluded by default; include on `require_artifacts` | `partial` if declared required |

### 3.3 Machine-readable reporting

`bundle.json` gains a required block (schema v2):

```json
"completeness": {
  "status": "partial",
  "captured": ["committed", "staged", "unstaged", "untracked", "lfs"],
  "excluded": [
    {"class": "submodules", "reason": "auth_failed", "count": 2, "material": true},
    {"class": "ignored", "reason": "default_policy", "count": 1431, "material": false}
  ],
  "working_tree": {"dirty": true, "staged": 3, "unstaged": 12, "untracked": 40},
  "scanner": {"ran": true, "findings_blocked": 0, "best_effort": true}
}
```

**Rules:**
1. `completeness.status` is derived, never operator-settable.
2. The receipt copies it verbatim (signed), so a third party sees exactly what was and was not captured.
3. `partial` must never render as a green "verified" badge, regardless of check outcomes.
4. The CLI must print the excluded classes on **every** snapshot, not only on warnings — this is the single cheapest honesty mechanism available.

---

## 4. Is a working-tree capture mechanism required?

**Yes — and the priority depends on which job the company pursues.**

| If the product is… | Working-tree capture |
|---|---|
| Direction A (scheduled build verification of a production project) | **Recommended but not blocking.** The committed state is the deployable state; working-tree capture is a nice-to-have. |
| Direction B/D (agent checkpoints) | **Blocking. Non-negotiable.** Without it the product is inert for its own core job. |
| Direction C (handover/transfer) | **Required.** Handovers routinely include uncommitted configuration, local fixtures and generated assets. |

### 4.1 Recommended mechanism (if adopted)

Do **not** reach for a tarball over the working tree as the primary path — it loses Git semantics and duplicates large ignored directories.

1. **Working-tree tree object.** With a temporary index (`GIT_INDEX_FILE`), `git add -A` (respecting `.gitignore`), then `git write-tree`. This yields a content-addressed tree of the *current* filesystem state, without touching the user's index. Bundle or store that tree.
2. **Staged/unstaged distinction preserved** by also recording the real index tree (`git write-tree` with the user's index) and a `git diff` against it — so a restore can reproduce "staged but not committed" if the user wants it.
3. **LFS.** `git lfs fetch --all` then include `.git/lfs/objects` referenced by the tree, or fail closed with `degraded`.
4. **Submodules.** Recurse with `git submodule foreach`, bundling each; record `{path, commit, bundle_digest}`.
5. **Ignored required artifacts.** Manifest `require_artifacts[]` globs, captured explicitly and counted (never silently).
6. **Secret scanning must run on the working-tree delta too**, and must be documented as best-effort: capturing uncommitted state *increases* secret-leak risk, which directly tensions with PRD-NFR-007 ("zero secret incidents"). This trade-off must be an explicit product decision with an opt-in, not an implementation detail.

**Cost:** roughly 4–7 engineering days beyond the current design (temp-index capture, LFS fetch, submodule recursion, completeness reporting, tests). That is affordable and should be priced into the vertical slice if direction B or C is chosen.

---

## 5. Restore-path consequences

| Consequence | Current design | Required |
|---|---|---|
| Restore target is a file tree | Yes, from committed objects | Same, plus optional working-tree state |
| `RESTORE.md` documents what was restored | Mentioned (PB-032) | Must enumerate excluded classes and the exact source commit/tree |
| "Restore to new directory, non-destructive" | Correct and good | Keep |
| Restore of LFS/submodule state | Undefined | Must re-fetch from network or fail loudly — and this must be in the receipt |
| Restored tree builds offline | Undefined; requires registries | Must state network dependency in the receipt |

**A specific honesty gap:** `PRD-AC-005` requires `export` to restore "on a machine with no Permahub account and no network access to Permahub". That is satisfiable while still requiring network access to npm/PyPI and to GitHub for LFS/submodules. The criterion is therefore weaker than it reads, and the marketing ("self-sufficient", "no network") inherits the overclaim. Rewrite as: *"requires no Permahub account and no access to Permahub services; may require access to public package registries and to any LFS/submodule origins."*

---

## 6. Findings

| ID | Finding | Status | Severity |
|---|---|---|---|
| RT-003 | Working-tree state (staged/unstaged/untracked) is not captured; silent success on unchanged digest | CONFIRMED (code-path reasoning) | CRITICAL |
| RT-023 | LFS objects not captured; pointer-only restore | CONFIRMED | HIGH |
| RT-024 | Submodule contents not captured, yet PRD §14.2 claims they are "bundled if credentials are available" | FALSE | HIGH |
| RT-025 | `require_artifacts` / ignored-but-required artifacts not addressed | CONFIRMED | MEDIUM |
| RT-026 | Shallow clone causes `git bundle create` to fail; no error path specified | CONFIRMED | MEDIUM |
| RT-027 | No completeness reporting on snapshot, receipt, or badge | CONFIRMED | HIGH |
| RT-028 | Agent-checkpoint thesis (H1, PRD-US-006) unserviceable by the designed mechanism | CONFIRMED | CRITICAL |
| RT-029 | Capturing uncommitted state increases secret-leak risk; trade-off undecided | CONFIRMED | HIGH |
| RT-030 | `export` "no network" claim overstated (registries/LFS/submodules required) | PARTIALLY CONFIRMED | MEDIUM |
| RT-031 | `.git/config` filters/hooks not preserved → restore may behave differently | CONFIRMED | LOW |

**Resolution path:** adopt §3 as a schema-v2 requirement; implement §4.1 if direction B or C is selected; withdraw "complete" from all documents immediately (it is a docs-only fix and costs nothing); add `completeness` to the receipt; make `partial` unreachable by a green badge.
