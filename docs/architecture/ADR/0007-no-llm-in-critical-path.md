# ADR-0007 — No LLM in the Critical Path of Snapshot, Restore or Verification

**Status:** Accepted
**Date:** 2026-12-02

## Context

AI is central to the product's distribution (agent operators) and could be used to detect stacks, diagnose failures, and write manifests.

## Problem

Where may a model influence behaviour?

## Options

1. Model-driven verification (agent decides pass/fail or executes steps).
2. Model as assistant only (suggestions, explanations), deterministic core.
3. No AI at all.

## Decision

Option 2. Models may propose manifests, explain failures, and suggest fixes. They may never determine a PASS/FAIL, sign a receipt, execute a destructive action, or mutate domain state.

## Rationale

- A receipt is evidence; evidence must be reproducible and attributable to deterministic code.
- Prompt injection from repository content is a live threat (agent reads untrusted files).
- Model behaviour is non-deterministic and versioned externally; receipts must outlive model versions.
- Agent distribution does not require model authority — only tool access.

## Trade-offs

- Less "magical" UX; more explicit configuration.
- Diagnosis quality depends on deterministic error taxonomy and logs.

## Consequences

- Every agent tool is narrow and typed; no free-form shell.
- Suggestions are labelled as suggestions and never auto-applied to manifests without user confirmation.
- Evaluation suite for diagnostic suggestions; no evaluation can promote a model into the critical path.
- Prompt-injection boundaries documented in `docs/ai/AI-GOVERNANCE.md`.

## Reversal conditions

Never for PASS/FAIL or signing. Revisit only for *ordering* of non-destructive diagnostic steps if a formal verification of the planner exists.
