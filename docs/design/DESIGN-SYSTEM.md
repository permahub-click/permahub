# Design System

A small, high-contrast system optimized for status legibility and incident use. Tokens are the contract; components consume tokens only.

---

## 1. Color tokens

### Light theme

| Token | Value | Use | Contrast |
|---|---|---|---|
| `--bg` | `#ffffff` | Page | — |
| `--bg-subtle` | `#f6f7f9` | Cards, rails | — |
| `--bg-inset` | `#eef0f3` | Code blocks | — |
| `--text` | `#14161a` | Primary text | 16.9:1 on bg |
| `--text-muted` | `#5b6472` | Secondary | 5.6:1 on bg |
| `--border` | `#d8dce3` | Dividers | — |
| `--accent` | `#1f5eff` | Primary action, links | 5.9:1 on white |
| `--accent-hover` | `#1749cc` | Hover | 7.8:1 |
| `--success` | `#0f7b4f` | PASS text/icons | 5.1:1 |
| `--success-bg` | `#e8f5ee` | PASS surface | — |
| `--warning` | `#8a5a00` | Overdue/stale | 5.4:1 |
| `--warning-bg` | `#fff6e5` | Stale surface | — |
| `--danger` | `#b3261e` | FAIL/destructive | 6.4:1 |
| `--danger-bg` | `#fdecea` | FAIL surface | — |
| `--focus` | `#1f5eff` | 2 px ring, 2 px offset | — |

### Dark theme (optional, same tokens)

| Token | Value |
|---|---|
| `--bg` | `#0e1116` |
| `--bg-subtle` | `#161b22` |
| `--bg-inset` | `#1d232c` |
| `--text` | `#e8edf3` |
| `--text-muted` | `#9aa6b5` |
| `--border` | `#2a323d` |
| `--accent` | `#7aa2ff` |
| `--success` | `#4ade80` |
| `--warning` | `#fbbf24` |
| `--danger` | `#f87171` |

**Rule:** status is never conveyed by color alone; always icon + text + color.

---

## 2. Typography

| Token | Size / line | Weight | Use |
|---|---|---|---|
| `display` | 40/48 | 600 | Marketing only |
| `h1` | 28/36 | 600 | Page title |
| `h2` | 20/28 | 600 | Section |
| `h3` | 16/24 | 600 | Card title |
| `body` | 14/22 | 400 | Default |
| `small` | 13/20 | 400 | Metadata |
| `caption` | 12/16 | 500 | Labels, badges |
| `mono` | 13/20 | 400 | Commands, digests, receipts |

**Font stack:** `ui-sans-serif, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`.
**Mono:** `ui-monospace, SFMono-Regular, "JetBrains Mono", Menlo, Consolas, monospace`.
**Numbers:** tabular numerals for durations and counts.

---

## 3. Spacing and layout

- Base unit 4 px; scale 4, 8, 12, 16, 24, 32, 48, 64.
- 12-column grid; gutters 24 px; max content 1120 px.
- Card padding 20–24 px; section gap 32 px; page top padding 32 px.
- Border radius: 6 px controls, 10 px cards, 999 px pills.
- Elevation: one shadow token `0 1px 2px rgba(16,24,40,.06), 0 1px 3px rgba(16,24,40,.10)`; no decorative shadows.

---

## 4. Components

### Buttons
| Variant | Use | States |
|---|---|---|
| Primary | One per view (Verify, Create) | default, hover, active, focus, loading, disabled |
| Secondary | Supporting actions | same |
| Ghost | Tertiary/row actions | same |
| Destructive | Delete/overwrite | requires confirm dialog |

Sizes: 28 px (compact), 36 px (default), 44 px (touch). Min target 44×44 on touch.

### Status badge
```
[● PASS]  [● FAIL]  [● PENDING]  [● STALE]  [○ UNKNOWN]
```
- Includes label text; icon shape differs (check, x, clock, dash).
- Always paired with a timestamp in lists.

### Receipt card
Fields: result, duration, timestamp, checks summary, receipt ID, link. Never truncates the limitations line.

### Check row
`icon | name | result | duration | command (mono, truncate with title)`.

### Diff row
`field | before → after | change type (added/removed/changed)` with severity color + text.

### Code/command block
- Mono, `--bg-inset`, copy button, no line wrapping (horizontal scroll).
- Commands are selectable and never auto-executed.

### Forms
- Label above, help text below, error text replaces help.
- Validate on blur, not on every keystroke.
- Never disable submit silently; explain why.

### Dialogs
- Destructive: title, consequence list, scope, typed confirmation, cancel default focus.
- Max width 560 px; focus trapped; Esc cancels.

### Tables
- Sticky header, zebra optional, row hover, keyboard row actions.
- Empty state inside table body, not a separate page.

### Toasts
- Success: 4 s, dismissible; Failure: persistent until dismissed; never used for verification results (those are pages).

---

## 5. Iconography

- 16/20 px stroke icons, 1.75 px stroke.
- Status icons must be distinguishable at 16 px and in grayscale.
- No icon-only buttons without `aria-label` and tooltip.

---

## 6. Motion

- 120 ms ease-out for state changes; 200 ms for dialogs.
- Respect `prefers-reduced-motion`.
- No looping animation except an indeterminate progress bar during runs.

---

## 7. Accessibility standards

| Requirement | Standard |
|---|---|
| Contrast | 4.5:1 text, 3:1 large text/UI |
| Focus | Visible 2 px ring, logical order |
| Keyboard | All actions reachable; no traps |
| Screen reader | `aria-live="polite"` for run status; `role="status"` for results |
| Forms | Explicit labels, `aria-describedby` for help/error |
| Motion | Reduced-motion support |
| Zoom | Usable at 200% |
| Language | `lang` set; plain language |

---

## 8. Content and microcopy tokens

| Token | Copy |
|---|---|
| `status.verified` | `Verified {time} ago` |
| `status.failing` | `Failing — {category}` |
| `status.stale` | `Overdue — no verification in {n} days` |
| `status.unknown` | `Not verified yet` |
| `limitations.default` | `Database contents, secrets and live infrastructure are not included.` |
| `danger.restore` | `Restore into {path}? Existing files will be replaced. Type the project name to continue.` |
| `quota` | `{used} of {limit} {unit} used. Resets {date}.` |

---

## 9. Design tokens as code

```css
:root {
  --bg: #ffffff; --bg-subtle: #f6f7f9; --bg-inset: #eef0f3;
  --text: #14161a; --text-muted: #5b6472; --border: #d8dce3;
  --accent: #1f5eff; --accent-hover: #1749cc;
  --success: #0f7b4f; --success-bg: #e8f5ee;
  --warning: #8a5a00; --warning-bg: #fff6e5;
  --danger: #b3261e; --danger-bg: #fdecea;
  --radius-control: 6px; --radius-card: 10px;
  --space-1: 4px; --space-2: 8px; --space-3: 12px; --space-4: 16px;
  --space-6: 24px; --space-8: 32px; --space-12: 48px;
  --font-sans: ui-sans-serif, -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, "JetBrains Mono", Menlo, Consolas, monospace;
}
```

---

## 10. What this system deliberately avoids

- Gradients, glassmorphism, decorative illustration in operational views.
- More than one accent color.
- Dense dashboard charts.
- Color-only status.
- Custom scrollbars or hidden scroll affordances.
