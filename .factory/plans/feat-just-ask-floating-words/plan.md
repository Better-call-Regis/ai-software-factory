# Plan: Floating words after "Just ask."

- **Spec:** [spec.md](../../specs/feat-just-ask-floating-words/spec.md)
- **Mockup:** [mockup/](../../specs/feat-just-ask-floating-words/mockup/index.html)
- **Status:** Draft
- **Repos:** factory (only the website, `site/`, and its tests)

## Approach

The mockup is the reference: its `site.css` and `site.js` are copies of today's site, and
everything new is in `floating-words.css` and `floating-words.js`. The build moves that code
into the real site files, minus the mockup-only switches, and changes the hero markup in
`homePage()`.

- **Markup** (`site/lib/pages.ts`): the title's first line becomes a row
  (`.ask-row`) holding "Just ask." (with "ask" wrapped in `.ask-from` so the script can
  find it), the three words (`.asks` > `.ask-kind.w-feature|w-audit|w-fix`) and an empty
  `<svg class="ask-links" aria-hidden="true" focusable="false">`. Hidden `.sr` text
  (`" "`, `", "`, `", "`, `". "`) makes a screen reader say "Just ask. a feature, an
  audit, a bug fix. The factory builds it." The words are plain `<span>`s, never links.
  The captions in the scene's `<figcaption>` go, and the "Workflow-agnostic" paragraph
  becomes the single marketplace sentence.
- **Look and float** (`site/assets/site.css`): the colours, the fan, the 26 px bold size and
  the float are pure CSS, so with no JavaScript the words still show in place and in colour
  (AC-11). The float only runs under `@media (prefers-reduced-motion: no-preference)`,
  the site's existing rule (AC-8). A container query on the hero text column switches to the
  narrow layout (words on a line below "Just ask.", curves hidden) under 560 px of column,
  so it reacts to the column's real width, zoom included, not only to the window.
- **Curves** (`site/assets/site.js`): a self-contained block, run only when `.ask-row`
  exists, draws one `<path>` per word in the SVG: an SVG arc of a fixed 40° turn for
  "a feature" (from the top of "ask", bulging up) and "a bug fix" (from its foot, bulging
  down), a straight line for "an audit" (from the right of "ask."). Each has a start dot, an
  end dot in the word's colour and a gradient from pale green to that colour. It redraws
  every animation frame while the hero is on screen, the words float and the curves are
  visible; otherwise only on `ResizeObserver` and `document.fonts.ready` (late font, resize).
  This keeps both ends attached while the words move (AC-6) without any library.

Alternatives set aside:

- **Curves in CSS only** (pseudo-elements, borders): cannot follow a word that moves on its
  own timing and keep a true even arc; a drawn SVG path can.
- **SMIL or CSS animation of the SVG path**: the path would have to know the word's position
  in advance; measuring the real boxes each frame is simpler and survives a late font.
- **Canvas**: harder to keep crisp on zoom and to hide from assistive tech; the SVG is tiny.
- **A layout library (Leader Line, etc.)**: excluded by the spec (no new third-party library).

## Current state

- The hero is built by `homePage()` in `site/lib/pages.ts` (lines 184–195): today the title is
  `<h1 class="m"><span class="first">Just ask.</span>The factory builds&nbsp;it.</h1>`,
  followed by the "Model-agnostic" and "Workflow-agnostic" paragraphs and the scene figure
  with its `<figcaption>` (`.not-par` / `.v-par` captions).
- `site/assets/site.css`: `.hero.home .hero-text { flex: 0 1 490px }` (l. 437),
  `.hero.home h1 { font-size: 62px }` (l. 441), `.hero.home h1 .first` (l. 446),
  `.hero-3d` (l. 533), `.hero-3d figcaption` in two places (l. 547–554, shared with
  `.prompt-line .dim`, and l. 2012–2017), `.v-par` / `.not-par` (l. 1994–2002),
  `.sr` (l. 270), reduced-motion blocks (l. 381, 394, 1157).
- `site/assets/site.js`: a plain deferred script (no modules). `view("one" | "par")`
  (l. 89–92, 488, 505) only sets `html[data-view]`, which only the captions read. Every
  animation is guarded by `matchMedia("(prefers-reduced-motion: reduce)")`.
- `site/build.ts` copies `site/assets/site.css` and `site.js` as they are (l. 72–74).
- Tests: `test/site-pages.test.ts`, `describe("hero text and agent picker")` (l. 128–176)
  asserts today's `<h1>` markup and the "Workflow-agnostic" paragraph; the `buildSite`
  test (l. 440 on) checks the built `index.html`.
- No browser test runner in the repo (no Playwright, no DOM library): tests work on the
  HTML strings, and on the CSS and JS files read as text.

## Changes

### factory

Order: markup first (T1), then styles (T2, T3), then the script (T4, T5), then clean-up of
existing tests (T6). The `tests` step writes TEST-1 to TEST-14 first, failing.

- [ ] **T1:** In `homePage()` (`site/lib/pages.ts`), replace the title with
  `<h1 class="m"><span class="ask-row"><span class="first">Just <span class="ask-from">ask</span>.</span><span class="sr"> </span><span class="asks"><span class="ask-kind w-feature">a feature</span><span class="sr">, </span><span class="ask-kind w-audit">an audit</span><span class="sr">, </span><span class="ask-kind w-fix">a bug fix</span><span class="sr">. </span></span><svg class="ask-links" aria-hidden="true" focusable="false"></svg></span>The factory builds&nbsp;it.</h1>`
  (as in `mockup/home.html` l. 26). Keep the three words in a small constant
  (`ASKS = [["feature","a feature"],["audit","an audit"],["fix","a bug fix"]]`) so the
  markup and the tests share one list. Covers AC-1, AC-2, AC-9, AC-11.
- [ ] **T2:** In the same function, replace the "Workflow-agnostic" paragraph with
  `<p class="sub">The best product builders’ agents and workflows are on the <a href="marketplace/">community marketplace</a>.</p>`
  and remove the `<figcaption>…</figcaption>` from the `hero-3d` figure. Covers AC-12, AC-13.
- [ ] **T3:** In `site/assets/site.css`, next to the other `.hero.home` rules (after l. 449),
  add the rules of `mockup/floating-words.css`, except the `html.still` mockup switch:
  - `.hero.home .hero-text { flex: 0 1 600px; container-type: inline-size }` (replaces
    the 490 px rule, l. 437–439) and `.hero-3d { flex-basis: 470px }`;
  - `.ask-row` (grid, `column-gap: clamp(40px, calc(100cqi - 512px), 88px)`),
    `.hero.home h1 .ask-row .first { margin-bottom: 0; white-space: nowrap }` (the old
    `.first` rule keeps its 0.32 em gap for any other use, or is folded in);
  - `.asks`, `.ask-kind`, fan offsets, `.w-feature #44d895`, `.w-audit #8fb4ff`,
    `.w-fix #ff9a76` (each also sets `--c`, read by the script);
  - `.ask-links` (absolute, `inset: 0`, `overflow: visible`, `pointer-events: none`),
    its `path`, `.tip`, `.root`, and `.ask-base`;
  - the `ask-float` and `ask-float-small` keyframes, applied only inside
    `@media (prefers-reduced-motion: no-preference)`, on 5.2 s / 6.6 s (−2.4 s) / 4.4 s (−1.1 s);
  - `@container (max-width: 559px)`: one column, words in a wrapping row at 20 px,
    `.ask-links { display: none }`, `ask-float-small`;
  - `@media (max-width: 599px) { .hero.home h1 { font-size: clamp(36px, calc((100vw - 40px) / 7), 62px) } }`
    and `text-wrap: balance; overflow-wrap: normal; word-break: normal` on the title;
  - `.win.term, .stage { min-width: 0; max-width: 100% }` (sideways-scroll fix on phones).
  Covers AC-2, AC-3, AC-5, AC-7, AC-8, AC-10, AC-11.
- [ ] **T4:** In `site/assets/site.css`, remove `.hero-3d figcaption` (both places; keep
  `.prompt-line .dim` alone in the shared selector at l. 547), `.v-par`, `.not-par` and the
  `html[data-view]` rules (l. 1994–2002); update the comment at l. 133
  ("Model-agnostic, then the marketplace sentence, well apart"). Covers AC-12.
- [ ] **T5:** In `site/assets/site.js`, add the curve block of `mockup/floating-words.js`
  as its own `{ … }` section near the hero scene code, with these changes:
  - drop the `html.still` mockup switch: "still" is only
    `matchMedia("(prefers-reduced-motion: reduce)").matches`;
  - keep: early return when `.ask-row` / `.ask-links` / `.ask-from` are missing (other
    pages), the `.ask-base` baseline mark, one gradient + path + two dots per word, arcs of
    40° (`r = chord / (2 sin(turn / 2))`), straight line for "an audit", redraw every frame
    only while visible (`IntersectionObserver`), floating and curves shown; redraw on
    `ResizeObserver` of the row, `document.fonts.ready`, and on a change of the
    reduced-motion query (which also stops the frame loop, edge case "reduced motion
    turned on while open");
  - remove `view()` and its three calls, and the caption sentence in the comment at l. 88,
    now that nothing reads `html[data-view]`.
  Covers AC-4, AC-5, AC-6, AC-8, AC-9, edge cases "resize / late font" and "tab in the
  background" (the CSS animation and `requestAnimationFrame` both pause; on return the
  first frame measures the words where they are, so the curves do not jump). Depends on T1, T3.
- [ ] **T6:** Update `test/site-pages.test.ts`: the test "says it simply…" (l. 133) loses its
  "Workflow-agnostic" and old `<h1>` assertions, which move to TEST-1 and TEST-11. Depends on T1, T2.

### Mockup → components

| Mockup screen (`mockup/states.html`) | Reused | New |
| --- | --- | --- |
| Desktop 1280 px, floating | `homePage()` hero, `.hero`, `.hero-text`, `.sub`, `.sr`, `pick()`, `scene()`, `dock()`, waves | `.ask-row`, `.asks`, `.ask-kind` + `.w-*`, `.ask-links` SVG and its drawing block in `site.js` |
| Less motion | the site's `prefers-reduced-motion` pattern | float wrapped in `no-preference`; script's frame loop checks the same query |
| JavaScript off | static HTML + CSS | nothing: words and colours come from CSS; the empty SVG draws nothing |
| Font loads late | Google Fonts link in `layout()` | `document.fonts.ready` + `ResizeObserver` redraw |
| 1100 px, tablet 820 px | `.hero` flex-wrap (scene goes below) | wider text column (600 px) and narrower scene base (470 px); `column-gap` clamp on `cqi` |
| Phones 430 / 390 / 375 / 320 px, 560 px, text at 200 % | `.hero.home h1` | `@container (max-width: 559px)` narrow layout; phone title `clamp()`; `.win.term` / `.stage` `min-width: 0` |
| Scene without captions | `hero-3d`, `hero-stage`, scene and dock scripts | nothing: `<figcaption>`, its CSS and `view()` removed |
| Marketplace sentence | `.sub`, link to `marketplace/` | new sentence |

## Tests

All in `test/site-pages.test.ts`, unit level (on `homePage()` output, or on
`site/assets/site.css` / `site.js` read as text). Geometry and motion in a real browser have
no automated runner in this repo: they go to the manual test plan (see Traceability).

| Test | AC | Level | File |
| --- | --- | --- | --- |
| TEST-1: the `<h1>` holds, right after "Just ask.", three `.ask-kind` spans "a feature", "an audit", "a bug fix", in that order, then "The factory builds&nbsp;it." | AC-1, AC-7 | unit | `test/site-pages.test.ts` |
| TEST-2: each word has its own class (`w-feature`, `w-audit`, `w-fix`); in `site.css` the three have three different colours, none white, all among the site tokens `#44d895`, `#8fb4ff`, `#ff9a76`, `#ff6032`, `#f5d76e` | AC-2 | unit | `test/site-pages.test.ts` |
| TEST-3: each word colour read from `site.css` has a WCAG contrast of at least 4.5:1 against the hero's lightest green `#0e4a37` (relative-luminance formula in the test) | AC-2 | unit | `test/site-pages.test.ts` |
| TEST-4: the title's accessible text (tags stripped, `aria-hidden` subtrees dropped, `&nbsp;` as a space, spaces collapsed) is exactly "Just ask. a feature, an audit, a bug fix. The factory builds it." | AC-9 | unit | `test/site-pages.test.ts` |
| TEST-5: the hero holds one `<svg class="ask-links" aria-hidden="true" focusable="false">`, empty in the HTML (drawn by the script) | AC-9, AC-11 | unit | `test/site-pages.test.ts` |
| TEST-6: the words are not interactive: no `<a>`, `<button>` or `tabindex` inside `.asks` | non-goal | unit | `test/site-pages.test.ts` |
| TEST-7: in `site.css`, the `animation` of `.ask-kind` is set only inside `@media (prefers-reduced-motion: no-preference)`, and the three words get three different durations | AC-5, AC-8 | unit | `test/site-pages.test.ts` |
| TEST-8: in `site.css`, the colours of `.w-feature`, `.w-audit`, `.w-fix` are set outside any media or container query (they show with no script and any setting) | AC-11 | unit | `test/site-pages.test.ts` |
| TEST-9: in `site.css`, a `@container (max-width: 559px)` block hides `.ask-links` and lays `.asks` out as a wrapping row; the hero text column is a size container | AC-10 | unit | `test/site-pages.test.ts` |
| TEST-10: in `site.css`, a `@media (max-width: 599px)` rule sizes `.hero.home h1` with a `clamp()` no larger than 62px, and the title keeps `builds&nbsp;it.` together | AC-10 | unit | `test/site-pages.test.ts` |
| TEST-11: the hero has no `<figcaption>`, no "Start with one feature.", no "Then go fast", no `v-par` / `not-par`; `site.css` has no `figcaption` rule under `.hero-3d` | AC-12 | unit | `test/site-pages.test.ts` |
| TEST-12: the hero holds `<p class="sub">The best product builders’ agents and workflows are on the <a href="marketplace/">community marketplace</a>.</p>`, no "Workflow-agnostic", and the "Model-agnostic" paragraph and its four picks unchanged | AC-13 | unit | `test/site-pages.test.ts` |
| TEST-13: `site.js` parses (`new Function(source)` does not throw), draws into `.ask-links`, returns early when `.ask-row` is missing, reads `prefers-reduced-motion`, and no longer holds `html.still` nor `view(` | AC-4, AC-6, AC-8, AC-11 | unit | `test/site-pages.test.ts` |
| TEST-14: `buildSite` output: `index.html` holds the new title row and the built `site.js` / `site.css` hold `.ask-links` (extends the existing build test) | AC-1, AC-4 | integration | `test/site-pages.test.ts` |

## Traceability

| AC | Tasks | Tests |
| --- | --- | --- |
| AC-1 | T1 | TEST-1, TEST-14 |
| AC-2 | T1, T3 | TEST-2, TEST-3 |
| AC-3 | T3 | manual (test plan: desktop 1280 px, 1100 px, tablet, 600 px) |
| AC-4 | T5 | TEST-13, TEST-14; shape of the arcs and straight line: manual |
| AC-5 | T3 | TEST-7; float seen in the browser: manual |
| AC-6 | T5 | TEST-13; ends stay attached while floating: manual |
| AC-7 | T1, T3 | TEST-1 (order); no overlap at each width: manual |
| AC-8 | T3, T5 | TEST-7, TEST-13; with the system setting on: manual |
| AC-9 | T1 | TEST-4, TEST-5; with VoiceOver: manual |
| AC-10 | T3 | TEST-9, TEST-10; no sideways scroll at 320–430 px: manual |
| AC-11 | T1, T3 | TEST-5, TEST-8, TEST-13; JavaScript off in the browser: manual |
| AC-12 | T2, T4, T5 | TEST-11 |
| AC-13 | T2 | TEST-12 |

## SEO

Only the home page changes; it is public.

- **URL:** `/` unchanged. No new page, no redirect.
- **Title:** unchanged, "factory: your workflow, run by your coding agents".
- **Description:** unchanged. It says "A feature request goes in"; widening it to audits and
  bug fixes is a copy change outside this spec (see decisions).
- **Headings:** still one `<h1>`. Its text for crawlers and answer engines becomes "Just ask.
  a feature, an audit, a bug fix. The factory builds it.": the three kinds of request are
  real text in the `<h1>`, not images or script output, which is good for relevance. The
  `.sr` punctuation keeps the text readable once tags are stripped (no "ask.a feature").
  `<h2>`s below are unchanged.
- **Structured data:** none on the home page today; none added.
- **Indexing:** unchanged (no `robots` change, static HTML). The curves are an empty
  `aria-hidden` SVG filled by script: nothing for crawlers to index or misread.
- **Performance (Core Web Vitals):** no new request. The words are in the first HTML paint
  (no layout shift from the script). The SVG is absolutely positioned over the row, so
  drawing it never moves anything (CLS stays at 0). The frame loop runs only while the hero is
  on screen and the curves are visible.

## Risks and decisions for the developer

Decisions taken, following the mockup reviewed five times (no question was needed):

- [ ] **Colours:** "a feature" `#44d895`, "an audit" `#8fb4ff`, "a bug fix" `#ff9a76`
  (spec's proposal; ≥ 4.9:1 on the hero's lightest green). Spec open question 1.
- [ ] **Size:** words 26 px bold against 62 px for "Just ask." (narrow layout: 20 px).
  Spec open question 2.
- [ ] **Scene width:** the scene's base width drops from 560 to 470 px and the text column
  grows from 490 to 600 px, so the words fit at 1280 px; below about 1180 px the scene goes
  under the text, about 20 px sooner than today. Allowed by the spec's non-goals.
- [ ] **Phone float:** words keep a 4 px float on phones, without curves.
- [ ] **Arcs of 40°:** comes from the mockup review, not the spec. Recommend adding it to
  AC-4 when the spec is next touched.
- [ ] **Two phone fixes** (title shrinks below 600 px; terminals no longer widen the page) ship
  in this change because AC-10 requires no sideways scroll.
- [ ] **Dead code removed:** `view()` and the `html[data-view]` / `.v-par` / `.not-par`
  rules, used only by the removed captions.
- [ ] **Home page description** left as is; suggest a follow-up to mention audits and bug fixes.

Risks:

- **WCAG 2.2.2 (Pause, Stop, Hide):** the float is endless and has no pause control; only
  the system "reduce motion" setting stops it, as for today's scene and waves. Low impact (a
  few pixels, decorative) but a strict audit may flag it. Option for later: stop after a
  few cycles.
- **Font metrics:** the start points on "ask" use JetBrains Mono ratios (`0.78 em` cap,
  `0.1 em` foot, `0.6 em` per character). With the fallback font, the dots may sit a few
  pixels off; checked in the test plan with "font loads late".
- **No browser test runner:** layout, geometry and motion (AC-3, AC-4 shape, AC-5, AC-6,
  AC-7, AC-10 scroll) are proved only by the manual test plan. Adding Playwright would be a
  new dependency, out of scope here.
- **Scroll snap on short phones:** the hero is one snap screen; the extra line of words
  makes it taller on phones. Check in the test plan that the hero's arrow is still
  reachable at 320 × 568.
- **Container queries** need Safari 16+, Chrome 105+, Firefox 110+. Older browsers keep the
  side-by-side layout on phones; the words would then overflow. Acceptable for the audience
  (developers on current browsers).
- **Spec status** is still "Draft" in `spec.md`; the plan follows the approved mockup.
