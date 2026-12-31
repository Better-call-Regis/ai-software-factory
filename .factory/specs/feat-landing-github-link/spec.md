# A GitHub link in the site's top menu

- **Status:** Draft
- **Branch:** feat/landing-github-link
- **Request:** "ajoute sur la landing page de la factory un lien vers le github dans le menu du haut"

## Problem

The site (`site/`, built by `site/build.ts`) links to the GitHub repo
`https://github.com/Better-call-Regis/ai-software-factory` only from the footer
(`site/lib/pages.ts`, `layout()`). A visitor who wants to see the code, star the repo
or open an issue has to scroll to the bottom of the page. Developers judging an
open-source tool usually look for the repo in the header first.

## Users

- Visitor of the site, on desktop or phone: finds the GitHub repo in the top menu, on
  every page, without scrolling.

## Goals

- Add a **GitHub** link to the top menu (`<div class="links">` in the masthead),
  pointing to the repo.
- It looks and behaves like the other menu links, on every screen width the menu
  already supports.

## Non-goals

- No GitHub star count or other data fetched from the GitHub API in the header.
- No change to the footer: its GitHub link stays.
- No change to the other menu links, the logo or the Install button.
- No change to the AI Factory app or `factory ui` (their headers are not the site's).

## Acceptance criteria

### The link

- **AC-1:** The masthead's `<div class="links">` holds a link whose `href` is exactly
  `https://github.com/Better-call-Regis/ai-software-factory` (the `REPO` constant of
  `site/lib/pages.ts`, the same URL as the footer link; the URL is written once).
- **AC-2:** Its visible label is `GitHub`. It may carry the GitHub mark as an inline
  SVG before the label; the SVG is then decorative (`aria-hidden="true"`,
  `focusable="false"`), so the link's accessible name stays `GitHub`. No image file
  and no external icon library are added.
- **AC-3:** It is the last link of the menu: Workflow marketplace, Docs, Blog,
  GitHub. It is inside `.links`, not next to the Install button.
- **AC-4:** It opens in the same tab, like the footer link (no `target="_blank"`).
- **AC-5:** It never carries `aria-current`: it is not a section of the site.

### Every page

- **AC-6:** The menu is built by the shared `layout()`, so the link appears on every
  page of the built site: the home page (landing), the marketplace, the docs, the blog
  index and each blog post. Its `href` is absolute and does not depend on the page's
  `root`.

### Look

- **AC-7:** It uses the existing `.links a` style (color `#d6f6e7`, white on hover,
  same font size and weight); if the SVG mark is used, it is sized to the text
  (about 1em), aligned with the label, and takes `currentColor`.
- **AC-8:** Wide screens (above 960 px): the menu stays on one line beside the logo
  and the Install button, with no overlap or wrap at 1280 px and at 961 px.
- **AC-9:** Narrow screens (960 px and below, where the links take their own line):
  the four links fit on that line at 375 px; at 320 px they may wrap (the menu already
  has `flex-wrap: wrap`), but the page never scrolls sideways.
- **AC-10:** Keyboard: the link is reachable with Tab, after Blog and before Install,
  with the browser's visible focus ring, like the other links.

## Edge cases

- The header turns green once the page scrolls (`.masthead.scrolled`): the link stays
  readable on both the transparent and the green header, as the other links do.
- With JavaScript off: the link is plain HTML and works without `site.js`.

## Tests

- `test/site-pages.test.ts`, `menu`: the home page's `.links` holds
  `href="https://github.com/Better-call-Regis/ai-software-factory"` after `blog/`
  (AC-1, AC-3), with the label `GitHub` (AC-2), no `target=` and no `aria-current` on
  it (AC-4, AC-5).
- The same check on the marketplace, docs and a blog page (AC-6).
- AC-7 to AC-10 are checked by hand in a browser, at 1280, 961, 960, 375 and 320 px.
