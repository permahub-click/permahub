# Deliverable formats

Scale the format to the task. A small question needs a direct answer, not a full report. Write user-facing content in the user's language.

## Evidence-based audit

Begin with scope and the most important task outcome. Identify whether evidence came from a screenshot, source, or running interface. List substantiated findings by impact; keep unverified hypotheses separate.

For each finding use:

- **Location:** page/component/state and a source or screenshot reference where available.
- **Evidence:** what was observed or the exact code that supports the inference; include reproduction steps when exercised.
- **Impact and priority:** what the user cannot do, misunderstands, or risks; P0–P3 with a brief reason.
- **Recommendation:** a specific change that addresses the cause, reusing existing patterns where possible.
- **Pass condition:** an observable result and how to check it.
- **Verification:** observed pass/fail, code-checked, or unverified.

Example, only when supported by the actual evidence:

> **P1 — Không thể tiếp tục bằng bàn phím**
> Vị trí: nút mở hộp thoại thanh toán.
> Bằng chứng từ mã: phần tử `div` chỉ có `onClick`, không có control semantic hoặc xử lý bàn phím. Chưa chạy UI.
> Tác động: người dùng bàn phím có thể không mở được bước tiếp theo.
> Đề xuất: dùng component button hiện có, giữ nguyên nhãn và logic.
> Điều kiện đạt: Tab tới được control; Enter và Space mở hộp thoại; focus đi vào hộp thoại và trở về vị trí hợp lý khi đóng.
> Xác minh: suy luận từ mã; cần thử bàn phím trên ứng dụng thật.

If a suspected impact depends on missing runtime information, present it as an inference or hypothesis and propose the confirmation step. Do not turn a template example into a finding about the user's application.

Finish with the highest-value next actions, checks performed, and material verification gaps. Do not invent a numeric UX score or a target number of issues.

## Design specification

Supply the subset needed to build the requested experience:

1. **Goal and assumptions:** user task, successful outcome, constraints, known evidence, and open decisions.
2. **User flow:** entry → action → feedback → success; include cancellation and the likely failure/recovery path. A short flow or Mermaid diagram can help.
3. **Screen structure:** major content regions, hierarchy, primary/secondary actions, and rationale.
4. **Visual decisions:** typography, spacing, color roles, and relevant component choices mapped to existing tokens. Mark proposed tokens as proposals.
5. **Responsive rules:** explain what wraps, collapses, changes order, or scrolls; specify behavior rather than only device names.
6. **States and copy:** the relevant empty/loading/error/success states and real action/error labels in the product language.
7. **Accessibility:** keyboard/focus behavior, semantic names and labels, contrast/target requirements, and announcements.
8. **Acceptance criteria:** clear checks for the primary task, responsive behavior, and recovery.

Choose one coherent direction unless alternatives were requested or there is a real unresolved tradeoff. Use existing brand assets and components where applicable; label assumptions and proposed changes.

## Implementation handoff

State the resulting behavior first. Include:

- What changed and the user problem it resolves, with relevant code links.
- Checks run and their results, including a rendered/interaction check only when actually performed.
- Remaining limitations or manual checks, scoped to the change.

Do not equate “files changed,” “build passed,” and “UI verified.” When browser control is unavailable, a suitable note is:

> Đã kiểm tra mã và build. Chưa xác minh hiển thị và tương tác trên trình duyệt. Cần mở luồng đã sửa ở desktop và 320 CSS px, thao tác bằng bàn phím, rồi thử lỗi và retry.
