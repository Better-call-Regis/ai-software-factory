# Plan: A GitHub link in the site's top menu

- **Spec:** [spec.md](../../specs/feat-landing-github-link/spec.md)
- **Mockup:** [mockup/](../../specs/feat-landing-github-link/mockup/index.html)
- **Status:** Draft
- **Repos:** factory (only the website, `site/`, and its tests)

## Approach

The menu of every page is built once, by `layout()` in `site/lib/pages.ts`, so one
change there puts the link on the home page, the marketplace, the docs, the blog index
and every blog post (AC-6). The mockup's pages are today's built site plus the new link;
its only new style is `mockup/site/github-link.css`, which moves into
`site/assets/site.css`, minus the mockup-only `?mark=off` switch (`.no-mark`).

- **Markup:** after the Blog link, inside `<div class="links">`, a plain
  `<a href="${REPO}" class="gh">` holding the GitHub mark as an inline SVG
  (`class="gh-mark"`, `viewBox="0 0 16 16"`, `aria-hidden="true"`, `focusable="false"`,
  `fill="currentColor"`) then the text `GitHub`. `href` uses the existing `REPO`
  constant (written once, shared with the footer), never `p.root`. It does not go
  through the `link()` helper, which prefixes `p.root` and may add `aria-current`.
  No `target`, no `rel` (same tab, like the footer).
- **Style:** `.links a.gh` becomes `inline-flex`, centred, `gap: 0.4em`; the mark is
  `1em` square, `flex: none`. The link keeps every `.links a` rule (color `#d6f6e7`,
  white on hover, 15 px bold, 14 px under 960 px). At 480 px and below the mark is
  hidden, so the four links fit on one line at 375 px (AC-9).
- **No script change:** `site.js` is not touched; the link is plain HTML (edge case
  "JavaScript off").

Alternatives set aside:

- **Label only, no mark** (allowed by AC-2): simpler, but the mockup, reviewed, keeps
  the mark on wider screens; the mark is what developers look for in a header.
- **An image file or an icon library for the mark:** excluded by AC-2.
- **Shrinking the gap between the links on phones** to keep the mark at 375 px:
  changes the other links, excluded by the non-goals.
- **Putting the link beside the Install button:** excluded by AC-3.

## Current state

- `site/lib/pages.ts`: `REPO` (l. 7); `layout()` (l. 42–88) builds the masthead; the
  menu is l. 71: `<div class="links">${link("marketplace/"…)}${link("docs/"…)}${link("blog/"…)}</div>`;
  the footer link `<a href="${REPO}">GitHub</a>` is l. 83.
- `site/assets/site.css`: `.links` (l. 287–294, flex, `gap: 24px`, `flex-wrap: wrap`),
  `.links a` (l. 295), `:hover` (l. 299), `[aria-current="page"]` (l. 302); the
  `@media (max-width: 960px)` block (l. 1948–1970) puts the links on their own line
  (`gap: 18px`, 14 px).
- `test/site-pages.test.ts`: `describe("menu")` (l. 515) checks the order
  marketplace → docs → blog on `homePage()`; `describe("buildSite")` (l. 668) builds the
  site into a temp folder; `css()` reads `site/assets/site.css` (l. 232).
- Pages: `homePage()` (l. 200), `marketplacePage()` (l. 336), `docsPage()` (l. 423),
  `blogIndexPage()` (l. 444), `blogPostPage()` (l. 464), all through `layout()`.

## Changes

### factory

Order: the tests step writes TEST-1 to TEST-6 first, failing; then T1 (markup), then T2
(style).

- [ ] **T1:** In `layout()` (`site/lib/pages.ts`), append to the `.links` div, after
  the Blog link:
  `<a href="${REPO}" class="gh"><svg class="gh-mark" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false"><path fill="currentColor" d="…"/></svg>GitHub</a>`
  with the path of the GitHub mark copied from `mockup/site/index.html` l. 17. Keep the
  SVG in a small constant (`GITHUB_MARK`) next to `REPO` so the template line stays
  readable. Covers AC-1 to AC-6, AC-10 (DOM order = tab order: Blog, GitHub, then
  Install).
- [ ] **T2:** In `site/assets/site.css`, right after `.links a[aria-current="page"]`
  (l. 305), add:
  ```css
  /* The GitHub link: the mark beside its label, sized to the text */
  .links a.gh { display: inline-flex; align-items: center; gap: 0.4em; }
  .links a.gh .gh-mark { width: 1em; height: 1em; flex: none; }
  /* On phones the four links must fit on one line at 375 px: only the label stays */
  @media (max-width: 480px) { .links a.gh .gh-mark { display: none; } }
  ```
  (written in the file's multi-line style). Not the `.no-mark` mockup rule. Covers
  AC-7, AC-8, AC-9.

Nothing in `site/build.ts`, `site.js`, the footer, `src/` or the AI Factory app.
No file to add to `src/embedded.ts`.

### Mockup → components

| Mockup screen (`mockup/index.html`, `mockup/states.html`) | Reused | New |
| --- | --- | --- |
| Home page (landing) | `layout()` masthead, `.nav`, `.links`, `.links a`, `REPO` | `<a class="gh">` + `GITHUB_MARK` SVG |
| Marketplace / Docs / Blog current | `link()` helper and `aria-current` underline (unchanged) | nothing: GitHub never gets `aria-current` |
| Blog post (two levels deep) | `layout()` with `root: "../../"` | nothing: `href` is absolute |
| 1280 / 961 px (one line) | `.links` flex, `.btn-install` short label under 1280 px | `.links a.gh` inline-flex, `.gh-mark` 1em |
| 960 / 375 / 320 px (own line) | `@media (max-width: 960px)` block, `flex-wrap: wrap` | `@media (max-width: 480px)` hides `.gh-mark` |
| Scrolled header (green) | `.masthead.scrolled` | nothing: `currentColor` follows `.links a` |
| Keyboard focus | browser focus ring on `.links a` | nothing |
| Label only (`?mark=off`) | — | not shipped (mockup switch only) |
| JavaScript off (`index-nojs.html`) | static HTML | nothing |

## Tests

All in `test/site-pages.test.ts`, unit level on the page functions' output or on
`site/assets/site.css` read as text, plus the existing build test. Layout at each width
has no browser runner in this repo: it goes to the manual test plan.

| Test | AC | Level | File |
| --- | --- | --- | --- |
| TEST-1: on `homePage()`, the `.links` div (sliced up to its `</div>`) holds `href="https://github.com/Better-call-Regis/ai-software-factory"` after `href="blog/"`, and it is the last `<a>` of the div; the Install button is not inside the div | AC-1, AC-3 | unit | `test/site-pages.test.ts` (`describe("menu")`) |
| TEST-2: that `<a>`'s text, tags stripped, is exactly `GitHub`; its `<svg>` has `aria-hidden="true"` and `focusable="false"` and fills with `currentColor`; no `<img>` in the menu | AC-2, AC-7 | unit | same |
| TEST-3: that `<a>` tag has no `target=` and no `aria-current` | AC-4, AC-5 | unit | same |
| TEST-4: the same link (same `href`, last in `.links`, no `aria-current`) on `marketplacePage([], now)`, `docsPage(…)`, `blogIndexPage([])` and `blogPostPage(post, html)`; on those pages the current section still carries `aria-current="page"` | AC-5, AC-6 | unit | same |
| TEST-5: the repo URL appears once in `site/lib/pages.ts` source (the `REPO` constant), and the footer still holds `<a href="${REPO}">GitHub</a>` output | AC-1, non-goal "footer" | unit | same |
| TEST-6: in `site.css`, `.links a.gh .gh-mark` is `1em` wide and high; a `@media (max-width: 480px)` block hides `.gh-mark`; no `.no-mark` rule; `.links a` keeps `#d6f6e7` | AC-7, AC-9 | unit | same |
| TEST-7: `buildSite` output: `index.html`, `marketplace/index.html` and a blog post page hold the GitHub link in `.links` (extends the existing build test) | AC-6 | integration | same (`describe("buildSite")`) |

The existing menu test ("lists the marketplace, then the docs, then the blog") stays
as is.

## Traceability

| AC | Tasks | Tests |
| --- | --- | --- |
| AC-1 | T1 | TEST-1, TEST-5 |
| AC-2 | T1 | TEST-2; VoiceOver reads "GitHub, link": manual |
| AC-3 | T1 | TEST-1 |
| AC-4 | T1 | TEST-3 |
| AC-5 | T1 | TEST-3, TEST-4 |
| AC-6 | T1 | TEST-4, TEST-7 |
| AC-7 | T1, T2 | TEST-2, TEST-6; look on transparent and green header: manual |
| AC-8 | T2 | manual at 1280 and 961 px |
| AC-9 | T2 | TEST-6; one line at 375 px with Nunito, no sideways scroll at 320 px: manual |
| AC-10 | T1 | DOM order in TEST-1; Tab order and focus ring: manual |

## SEO

Every public page gets the link; no page is added or changed otherwise.

- **URL:** unchanged on every page; no new page, no redirect.
- **Title / description:** unchanged.
- **Headings:** unchanged; the link is in `<nav>`, outside the headings.
- **Structured data:** unchanged. (The home page has none; adding `sameAs` to the
  GitHub repo on an `Organization` or `SoftwareApplication` node would help answer
  engines tie the site to the repo, but it is outside this spec: follow-up.)
- **Indexing:** unchanged. The link is a plain followed `<a>` to the project's own repo
  (no `nofollow`: it is ours and the relation is a useful signal). Its anchor text is
  "GitHub", the SVG being `aria-hidden`.
- **Performance:** no new request (the mark is inline, ~1 KB per page); no layout shift
  (the link is in the first HTML paint, the SVG has width/height attributes).

## Risks and decisions for the developer

Decisions taken, following the mockup (no question was needed):

- [ ] **Mark shown** before the label (AC-2 allows both), hidden at 480 px and below.
- [ ] **480 px threshold:** from the mockup's measure (343 px needed with the mark,
  335 px free at 375 px). Between 376 and 480 px the mark is hidden too: simpler than
  a second threshold, and phones in that range (390, 414, 430 px) get the same menu.
- [ ] **`GITHUB_MARK` constant** in `pages.ts` rather than a shared icon module: the
  marketplace's star SVG is also inline; one use does not justify a module.

Risks:

- **Fonts:** the mockup measured with system fonts (it loads no Google Fonts). With
  Nunito the four labels may be a few pixels wider; check AC-9 at 375 px on the built
  site. The mark is already hidden there, so a wrap would come from the labels alone;
  the other links' gap must not change (non-goal), so it would go back to the spec.
- **961 px:** the masthead holds the logo (with its rolling word), four links and the
  short Install label; the mockup shows it fits, but it is the tightest width. Check
  in the manual test plan.
- **No browser test runner:** AC-8, AC-9 and AC-10 are proved by hand only.
- **Spec status** is still "Draft" in `spec.md`; the plan follows the mockup.
