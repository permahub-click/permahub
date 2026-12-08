# UI/UX review checklist

Use the parts that apply to the requested journey. Record what you tested, the evidence, and any limitation. These checks guide a review; they do not certify conformance.

## Task, navigation, and content

- Can a new user identify the page's purpose, their next action, and the result of that action?
- Are navigation labels, breadcrumbs, selected states, back/cancel actions, and escape routes understandable?
- Does each major section have a useful heading? Is reading order consistent with visual and DOM order?
- Is the primary action clear without making secondary actions inaccessible? Are destructive consequences clear before commitment?
- Use concrete action labels and useful empty-state guidance. Check terminology, truncation, long URLs, dates, numbers, and currencies against the product's locale requirements.
- Treat assumptions about user behavior as hypotheses. Recommend a usability test when evidence is missing rather than inventing research.

## Layout, visual system, and responsiveness

- Reuse actual color, typography, spacing, radius, elevation, and focus tokens. Inspect the existing source before naming a token.
- Check type hierarchy, readable line lengths, line height, content density, alignment, contrast, and spacing relationships.
- Inspect relevant light/dark states, including selected, hover, focus, error, disabled, and loading states.
- Check at 320 CSS px and representative product breakpoints. Test long Vietnamese labels and diacritics, larger text, orientation changes, virtual-keyboard overlap, sticky controls, and safe areas where relevant.
- Ordinary vertically scrolling content must reflow without loss or two-dimensional scrolling at a width equivalent to 320 CSS px (SC 1.4.10 AA). A 1280 CSS px viewport at 400% zoom is one way to test that width. Horizontally scrolling content uses a height equivalent to 256 CSS px. Only genuinely two-dimensional parts, such as a map or data table, qualify for that exception; surrounding controls still need to reflow.
- Test text resizing to 200% separately (SC 1.4.4 AA, with the criterion's exceptions). Do not hide overflow to mask clipped content or controls.
- Check text-spacing overrides without loss of information or functionality (SC 1.4.12 AA): line height 1.5 times font size, paragraph spacing 2 times, letter spacing 0.12 times, and word spacing 0.16 times, where the language/script uses those properties.

## WCAG 2.2 AA: contrast and targets

- Text contrast (SC 1.4.3): at least **4.5:1** for ordinary text; **3:1** for large text. Large means at least 18 pt / 24 CSS px, or bold 14 pt / about 18.67 CSS px. Account for specified exceptions such as incidental text, inactive controls, and logotypes; do not apply exceptions to ordinary help text or placeholders.
- Non-text contrast (SC 1.4.11): visual information necessary to identify a control, its state, or an essential graphical object needs **3:1** against adjacent colors, subject to the criterion's exceptions. This does not require every decorative border to pass.
- Do not use color alone to communicate status, errors, or selection (SC 1.4.1).
- Pointer targets (SC 2.5.8 AA) are at least **24 × 24 CSS px**, or meet a stated exception. For the spacing exception, a 24 CSS px diameter circle centered on each undersized target's bounding box must not intersect another target or another such circle. Other exceptions cover an equivalent conforming control on the same page, inline targets, unmodified user-agent controls, and essential or legally required presentation.
- **44 × 44 CSS px** is a useful mobile design recommendation and the threshold in SC 2.5.5 AAA; do not call it the mandatory AA minimum.
- Measure actual rendered colors, backgrounds, opacity, and hit areas when tools permit. If only token or CSS values are available, label the calculation as code-based evidence with assumptions.

## Keyboard, semantics, and assistive technology

- Use buttons for actions, links for navigation, semantic landmarks and headings, and correctly associated form labels.
- All applicable functionality works with a keyboard (SC 2.1.1); focus has a meaningful sequence and never becomes trapped (SC 2.1.2, 2.4.3).
- Focus is visible (SC 2.4.7) and not entirely hidden by author-created content (SC 2.4.11 AA). Check sticky headers, footers, and overlays. Do not confuse the stronger focus appearance/obscuration AAA criteria with AA.
- Accessible names convey purpose and contain the visible label where applicable (SC 2.5.3). Icon-only controls need meaningful accessible names.
- Modal dialogs move focus appropriately, contain keyboard focus while modal, support an appropriate dismissal path, and restore focus to a sensible place. Prefer the project's established dialog implementation.
- Associate errors and help with their inputs; explain what failed and how to fix it. Dynamic status messages are available to assistive technology without unnecessary focus moves (SC 4.1.3).
- Supply appropriate text alternatives and control names, roles, and values (SC 1.1.1, 4.1.2). Decorative images should not create noisy announcements.
- Provide a non-dragging pointer alternative where SC 2.5.7 applies. Check hover/focus popovers for dismissibility, hoverability, and persistence where SC 1.4.13 applies.
- Respect reduced motion. Avoid unnecessary animation; assess applicable pause, flashing, and motion criteria separately rather than assuming one preference covers every requirement.

## Forms, feedback, and recovery

- Cover initial, empty, loading, success, validation-error, permission, network-error, and retry states where relevant.
- Keep entered data after recoverable failures. Prevent accidental duplicate submissions without leaving the user stuck in loading.
- Errors identify the affected field or operation, describe recovery, and remain understandable without color. Avoid blaming the user.
- After success, show a clear result and useful next action. After failure, offer an appropriate retry, back, cancel, or alternative route.
- Check destructive flows for clear consequences and recovery where feasible. Avoid manipulating consent or hiding equally important choices.

## Verification record

1. Name the journey, environment, viewport, and available evidence.
2. Run relevant existing syntax/type/build and behavior checks after code changes.
3. Exercise the changed journey, keyboard/dialog flow, and failure/recovery path when browser access permits.
4. Record pass, fail, or unverified per affected behavior. Code checks and automated accessibility scans cannot establish every visual, interaction, or assistive-technology outcome.

Reference: [WCAG 2.2](https://www.w3.org/TR/WCAG22/). Use the full criterion and its exceptions when making a conformance claim.
