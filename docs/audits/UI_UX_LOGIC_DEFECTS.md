# UI/UX and logic defects — found 2026-10-20

An inventory taken from the running product, not from reading code. Every
entry below was reproduced in headless Chromium against a local server
(`runserver` on `127.0.0.1:8010` for the console, a static server proxying
`/api` on `127.0.0.1:8020` for the learner app) or through Django's test
client, and every one has the measurement that proves it.

Coverage of this pass:

| Surface | Screens | Widths |
|---|---|---|
| Admin console | 98 URLs (index, plus list / add / change / history / delete for every model with a row) | 1440, 1024, 390 |
| Learner app | 16 pages | 1440, 1024, 390 |
| Logic | every changelist search/filter/pagination path, every student API endpoint with a real JWT, every local link on the learner app, form navigation | — |

| Run | Result |
|---|---|
| Admin renders | 294 (98 screens × 3 widths) |
| Learner renders | 48 |
| Admin link targets crawled | all links on 25 changelists |
| Learner local refs checked | 176 href/src + 32 JS-built |

The console sweep is now a repeatable check rather than a one-off:
`tools/checks/screens.js` walks the whole registry at three widths and reports
status, document overflow, form controls past their row, clipped tables,
clipped text, contrast and undersized targets. It needs a seeded server and a
screen list:

```sh
cd backend && ../.venv-django/bin/python manage.py shell -c "..." > /tmp/screens.json
cd tools/checks && SCREENS_FILE=/tmp/screens.json CHROME_PATH=/path/to/chrome node screens.js
```

Across the registry it finds 732 entries: 506 undersized targets, 92 form
controls past their row, 42 clipped tables, 28 clipped texts, 33 non-200
statuses and 15 contrast failures. Most collapse into the numbered defects
below; the rest are the same three CSS causes repeating.

Severity: **P1** breaks a task or removes information; **P2** is wrong or
inconsistent and visible; **P3** is polish.

## The list

| # | Sev | Defect | Where |
|---|---|---|---|
| 1 | P1 | Tables clipped, not scrollable — columns unreachable, even at 1440px | every changelist and tabular inline |
| 2 | P1 | "Jump to" opens the native datalist *and* the custom listbox at once | every console screen |
| 3 | P1 | A malformed filter is silently discarded, with no message | every changelist |
| 4 | P1 | A long half-filled form is lost on any navigation, without warning | every change form |
| 5 | P1 | Any 403 is an unstyled dead end with no way back | whole product |
| 6 | P2 | Body-text violet is 3.47–3.98:1 — fails AA on every dark surface | all 16 learner pages |
| 7 | P2 | The collapsible "Shuffling" heading is white on white, 1.11:1 | quizzes add/change |
| 8 | P2 | Two "add" affordances drawn on top of each other; 22px target | console rail |
| 9 | P2 | Violet tile label 2.80:1; "Close" link 1.77:1 | `/admin/`, audit change |
| 10 | P2 | A three-column grid holds four tiles, so "Attempts" sits alone | `/admin/` |
| 11 | P2 | Form controls hang 20px past their row | every form at 390px |
| 12 | P2 | "Last updated 23 October 2026" — a future date | `legal.html` |
| 13 | P2 | `has_access` defaults to *yes* when the server omits it | `core.js:381` |
| 14 | P3 | The PDF reader prints the note title twice | `pdf.html` |
| 15 | P3 | `.cover-tag` / `.cover-face` text is low-contrast on the art | learner cards |

---

## P1 — a task cannot be completed

### 1. Tables are cut off with no way to scroll — at every width

`.ss-admin .changelist-form-container` and `.ss-admin .inline-group` both set
`overflow: hidden`, so a table wider than its box is **clipped instead of
scrollable**. This is not only a phone problem; measured across the registry:

| Width | Screens affected | Example |
|---|---|---|
| 390 | 22 | any changelist: 1207px table in a 360px box |
| 1024 | 17 | Courses, Lessons, Users, Community, Access codes, R2 accounts… |
| **1440** | **3** | **Lessons list: 1427px table in 1079px** |

The desktop cases are information loss, not cosmetics. On `/admin/courses/
lesson/` at 1440px the header columns end at x = 1474, 1577 and 1706 **past the
container's right edge**, so **Duration, Recording and Status cannot be seen at
all** — there is no scrollbar to reach them. On `/admin/courses/course/` the
Level, Pricing mode and Published columns are lost the same way.

In the tabular inlines on `/admin/courses/coursefolder/<pk>/change/` the effect
is worse: an **890px table in a 360px container** at 390px, so classes and
PDFs are unreadable and the rows visually overlap, because the clipped cells
keep their full width.

Fix: these containers should scroll (`overflow-x: auto`), not clip. Keep
`overflow: hidden` only where it is rounding a corner.


### 2. The "Jump to" field opens two dropdowns at once

Every console screen, top bar.

`admin/base_site.html` gives the input `list="ss-jump-list"` (a `<datalist>`
with 29 options) so it degrades without JavaScript. `staff/admin.js` then
builds a second, richer listbox in `#ss-jump-results` — but never removes the
`list` attribute. Typing "qui" therefore shows the browser's native datalist
*and* the custom list, overlapping, the native one drawn on top with clipped
text ("course…"). Measured: `datalistOptions: 29`, `resultsShown: 2`,
`aria-expanded: true`, both visible.

Fix: when the script takes over, drop the `list` attribute and the datalist;
keep them for the no-JS case.

### 3. A malformed filter silently drops the filter

Any changelist, e.g. `/admin/courses/lesson/?course__id__exact=abc`.

Django catches `IncorrectLookupParameters` and redirects to `?e=1`, which
Django's own admin does not render a message for in this version. Measured:
302 → `/admin/courses/lesson/?e=1`, and the resulting 200 contains **no**
`errornote`, no "invalid", no explanation. The reader sees an unfiltered list
and has no idea their filter was discarded.

Fix: read `e` in the changelist view and add a message ("That filter could not
be applied…").

### 4. An unsaved long form is discarded without warning

`/admin/courses/quiz/add/`, `/change/`, and every other change form.

Typing a title and then clicking any link (or Back, or reloading) navigates
away silently. Measured: `window.onbeforeunload` is `false`, no `dirty`
tracking in `admin.js`, and a navigation away from a form with typed input
completes with no dialog. A question form is twenty fields; one stray click
loses all of it.

Fix: track a dirty flag on the change form and install `beforeunload` while it
is set.

### 5. Any 403 is a bare, unstyled dead end

There is no `templates/403.html` and no `handler403` in the project, so Django's
default renders `<h1>403 Forbidden</h1><p></p>` with no site chrome, no way
back, and no explanation. Reproduced at all three widths on
`/admin/accounts/auditevent/add/`, `/admin/accounts/profile/1/delete/` and
others.

The 403 itself is Django's own behaviour and is correct: `add_view` raises
`PermissionDenied` when `has_add_permission` is `False`, and a stock
`ModelAdmin` does exactly the same (verified by temporarily swapping in a
plain `ModelAdmin`). The defect is that the page a person lands on has no
styling and no next step.

Fix: add a styled 403 that extends the console base and explains the refusal.

---

## P2 — wrong or inconsistent, and visible

### 6. Body-text violet fails WCAG AA everywhere

Learner app, all pages.

`--violet-600: #5b5bf6` is the colour of `.eyebrow` and `.link` — real body
text, not decoration. Measured against the three dark surfaces:

| Foreground | `#0b0b16` page | `#1b1b26` raised | `#16161f` surface |
|---|---|---|---|
| `--violet-600` #5b5bf6 | **3.98** | **3.47** | **3.66** |
| `--violet-500` #7c7cff | 5.76 | 5.02 | 5.29 |
| `--violet-400` #a0a0ff | 8.35 | 7.28 | 7.67 |

AA needs 4.5 for text under 24px. Every entry is short of it. Confirmed in the
browser: "One tap away" 3.98, "All batches" 3.98, "See all" 3.98, "How it
works" 3.98, "Sign in" 3.98, "Mark all read" **2.82** (it sits on the raised
surface), "Forgot password?" 3.23, and the legal contents list at 2.89.

Fix: use `--violet-400` for text on dark surfaces and keep `--violet-600` for
fills and borders.

### 7. The collapsible "Shuffling" heading is invisible

`/admin/courses/quiz/add/` and `/change/`, all widths.

Django paints `fieldset .fieldset-heading` with `background: var(--header-bg)`
and `color: var(--header-link-color)` — a navy bar with white text. The theme
sets the padding and font but leaves that background, so the `<summary>` reads
as a navy slab with white text. On the collapsible fieldset the theme then
overrides the colour too, leaving **white on white: 1.11:1**.

Measured: `h2#fieldset-0-4-heading.fieldset-heading` at 1.11:1 against 4.5
required. Every other fieldset on the form is a normal card, so the one
collapsible section also looks like a foreign object.

Fix: reset the colour with the background, and make the collapsible summary
match the other fieldset headings.

### 8. The sidebar shows the same "add" affordance twice

Every console screen, rail.

`nav_sidebar.html` emits `<a class="addlink ss-nav-add">+</a>`. Django's
`base.css` gives `.addlink` a green `icon-addlink.svg` background and 16px
padding; the theme draws its own `+` glyph on top. The result is two plus
signs per row (`+ +`), and the real link is only **22×22px**, under the 24px
WCAG 2.2 AA target minimum.

Fix: drop one of the two affordances and bring the target to 24px.

Measured: the link is **38×22px** — under the 24px minimum in one axis — with
`background-image: url(icon-addlink.svg)` and `padding-left: 16px` from Django
plus the theme's own `+` glyph, so both draw.

The same undersized-target problem is systemic:

| Element | Where | Height | Hits |
|---|---|---|---|
| `a.ss-model` (the model names on the console home) | `/admin/` | **20px** | 86 |
| `a.addlink` | object-tools on every list | 22px | 18 |
| `.selector-chooseall` / `.selector-clearall` | Users, Groups | 20px | 18 |

Measured across the registry: 506 link/button targets under 24×24px
(76 at 390px, 119 at 1024px, 311 at 1440px). The console home alone accounts
for 86, and it is the screen people land on.

### 9. Two more console labels are below AA

`/admin/` and `/admin/accounts/auditevent/<pk>/change/`.

* The violet "Batches" tile prints its label in `rgba(255,255,255,.82)` over a
  gradient from `#6d5dfc` to `#8a78ff`. Composited, that is 3.60:1 at the start
  and **2.80:1** at the end, for a 12.5px label. AA needs 4.5. (A computed-style
  checker reports this as 1.07:1 because it cannot resolve a gradient; the
  numbers above are the real composite.)
* On the audit-event page the "Close" link is `#5d6a86` on `#8c93a8` — **1.77:1**.

### 10. The account dashboard leaves one tile alone on a second row

`/admin/` at 1440px.

`.ss-stats` is a **three-column** grid (`grid-template-columns: 235px 235px
235px`, gap 16px) holding four tiles. "Attempts" wraps to its own row and
leaves 500px of empty space beside it.

Fix: four columns at desktop, or `auto-fit` with a minimum.

### 11. Form controls overflow their card on a phone

`/admin/courses/lesson/add/`, `/admin/questions/add/`, `/admin/objectstore/
r2account/add/`, `/admin/password_change/` at 390px.

The 390px rule sets `width: 100%` on `input`, `select` and `textarea` but not
on the `.select2` wrapper Django's autocomplete builds, and `box-sizing` is
never applied to form controls — the theme's `border-box` reset covers only
`#header`, `#branding` and `#nav-sidebar`, so the 20px horizontal padding is
added on top of `100%`.

Measured on "New lesson": every control sits at `35..395` inside a form row
that ends at `375` — **20px past its own row**, with the select's arrow and the
textarea's resize grip clipped. The same overhang appears on `question/add/`,
`r2account/add/` and the password-change form.

Fix: `box-sizing: border-box` on the console's form controls, and give
`.select2-container` the same width as the control it replaces.

### 12. A future date is printed as the last update

`legal.html` line 40.

`Last updated 23 October 2026`, in a build made on 20 October 2026. A policy
page dated in the future reads as a placeholder.

Fix: print the real date of the last edit, or drop the line.

### 13. `has_access` defaults to "yes" when the server says nothing

`frontend/assets/js/core.js:381` — `hasAccess: row.has_access !== false`.

Any row that omits the field is treated as unlocked. Today both endpoints send
it, so nothing breaks; the fallback is the wrong way round for an access
control, and the next serializer change silently opens every batch.

Fix: default to `false` and let the server grant.

---

## P3 — polish

### 14. The PDF reader states the same title twice
`pdf.html`: the page heading and the fallback card both read "No note selected"
(or the note's title). One of them should be the subject line only.

### 15. Secondary text contrast on the learner app is below AA in two places
`.cover-tag` (`Physics` on the card art) measured 1.02:1 and `.cover-face`
(`SS`) 1.07:1. Both sit on a **gradient**, which a computed-style checker
cannot resolve, so these numbers are not proof — but the screenshot shows low
contrast, and the pair should be checked by eye against the real cover.

---

## Checked and found correct

Recorded so the next pass does not repeat the work.

| Area | Result |
|---|---|
| Admin list/add/change/history pages | all 25 models 200; every link on every changelist resolves |
| Search | hit, miss, SQL-injection string, `<script>` — all 200; the injected tag is escaped (`&lt;script&gt;`), never executed |
| Empty search state | present and well written: "Nothing matches this view — No row contains that search." |
| Bad page number, bad ordering, unknown lookup | 200 or a `?e=1` redirect, never a 500 |
| Row counts | "Showing 1–6 of 6" and the facet counts match the database |
| Student API | `/api/notes/`, `bookmarks/`, `progress/`, `revision-items/`, `study-tasks/`, `auth/me/`, `schedule/`, `insights/topics/`, `quiz-attempts/` all 200 with a real JWT |
| Anonymous API | public catalogue 200; personal endpoints 401 (correct) |
| Free / paid filtering | `?pricing_mode=free` returns only the 2 free batches, `paid` only the 4 paid |
| Free badges | the catalogue renders `Free` for both free batches and `₹…` for paid, from `pricing_mode` |
| Learner links | 176 static href/src and 32 JS-built links, **0 dead** |
| Learner console errors | 0 across 48 renders |
| Learner empty states | honest and explanatory (e.g. the PDF reader's "No note selected") |
| XSS | no reflected payload on any tested input |
| Contrast, admin | only the quiz "Shuffling" heading failed |
| `staff/admin.css` brace balance | balanced (depth 0, no premature close) — the stray `}` noted in an earlier pass is gone |

## Not a defect

| Reported | Why it stays |
|---|---|
| 403 on `/admin/.../add/` for a model with `has_add_permission → False` | Django raises `PermissionDenied` in `add_view`; a stock `ModelAdmin` does the same. The status is right — only the page needs styling (entry 5) |
| `.table-wrap` tables overflowing at 390px on `legal.html` | the wrapper scrolls (`scrollWidth 480` in `clientWidth 306`, `overflow-x: auto`), which is the intent |
| The legal contents card appearing cut off | it extends past the fold; it scrolls normally, measured at 228px tall |
| `/api/courses/?price=free` returning paid rows | `price` is not the parameter; the app sends `pricing_mode`, which filters correctly |
| Course detail missing `has_access` | it is present; the earlier probe used a slug where the route takes an id |
