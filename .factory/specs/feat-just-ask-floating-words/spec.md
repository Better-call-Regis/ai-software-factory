# Floating words after "Just ask."

- **Status:** Draft
- **Branch:** feat/just-ask-floating-words
- **Request:** "je veux afficher après "Just ask." : une feature, un audit, une résolution de bug. je veux un affichage avec des couleurs différentes pour chaque mot, qui semble flotter sur le site avec des liens courbés qui partent de ask vers les mots"

## Problem

The home hero opens on "Just ask. The factory builds it." A visitor does not learn
*what* they can ask for: they may think factory only builds new features. The hero
should show at a glance that one request can be a feature, an audit or a bug fix.

## Users

- Visitor of the home page: reads the title and sees, in a second, the three kinds of
  request they can make.
- Screen reader user: hears the same three kinds of request, without decoration.

## Goals

- Show three kinds of request next to "Just ask.": **a feature**, **an audit**, **a bug fix**.
- Make them lively: each word has its own colour, floats gently, and is tied to the
  word "ask" by a light line, like branches growing out of "ask".
- Keep the hero readable and calm: the title stays the first thing read.
- Lighten the hero's text: no caption above the scene, and a marketplace line that says
  what the visitor gains.

## Non-goals

- No change to the rest of the hero: the agent picker, what the scene plays and the
  background sessions stay as they are. The scene may give up some width so the words fit.
- The words are not links and do nothing on click or hover beyond their float.
- No change to other pages (docs, blog, marketplace), whose titles stay as they are.
- No translation: the site is in English, so the words are "a feature", "an audit",
  "a bug fix" (the request's "une feature, un audit, une résolution de bug").

## Acceptance criteria

- **AC-1:** The home hero shows, right after "Just ask.", the three words "a feature",
  "an audit" and "a bug fix", in that order, each as a separate label.
- **AC-2:** Each of the three words has its own colour, different from the two others
  and from the title's white, taken from the site's palette (for example the accent
  green, the orange and the blue already used in the hero), readable on the hero's
  dark green background (contrast of at least 4.5:1).
- **AC-3:** The three words sit beside "Just ask." (to its right on a wide screen),
  fanned out at different heights, not aligned in a plain list.
- **AC-4:** Three crisp lines tie "ask" to the words, one per word, each in the colour of
  its word or a tint of it. Each has its own starting point:
  - "a feature": from the top of "ask", one light and uniform arc bulging upwards;
  - "a bug fix": from the bottom of "ask", one light and uniform arc bulging downwards;
  - "an audit": from the right of "ask.", a straight line.

  An arc curves evenly from end to end: no straight part, no local bend, no S shape.
  Below, "curves" means these three lines.
- **AC-5:** Each word floats: it drifts slowly up and down (a few pixels), endlessly,
  and the three words do not move in step (each has its own timing).
- **AC-6:** While a word floats, its curve stays attached to it at both ends: one end
  on "ask", the other on the word.
- **AC-7:** The rest of the title, "The factory builds it.", stays below "Just ask."
  as today, and the words and curves never overlap it, the subtitles or the scene.
- **AC-8:** When the visitor's system asks for less motion, the words and curves are
  shown still, at their resting place, with no animation.
- **AC-9:** A screen reader reads the title as "Just ask." then the three kinds of
  request as plain text (for example "a feature, an audit, a bug fix"), then "The
  factory builds it."; the curves are not read.
- **AC-10:** On a narrow screen (phone), where there is no room beside "Just ask.",
  the three words go below "Just ask." and above "The factory builds it.", still in
  their colours; the curves, if they cannot fit, are hidden, and nothing scrolls
  sideways.
- **AC-11:** Without JavaScript, the three words and their colours are still shown in
  place (still, with or without curves); nothing is broken or missing from the title.

- **AC-12:** The captions above the scene, "Start with one feature." and "Then go fast:
  many independent workflows.", are gone, and leave no empty gap above the scene.
- **AC-13:** The "Workflow-agnostic:" label and its text, "a default one, and many more in
  the community marketplace.", are replaced by one sentence: "The best product builders’ agents and workflows are on the community marketplace." The words
  "community marketplace" still link to the marketplace. The "Model-agnostic:" block
  stays as it is.

## Edge cases

- Window resized, or the font loads late and changes the size of "Just ask.": the
  curves are redrawn so they still start on "ask" and end on each word. (AC-4, AC-6)
- Window between phone and desktop width, where the hero text and the scene sit side
  by side in less room: the words stay inside the hero text column and do not run
  over the scene. (AC-3, AC-7)
- Reduced motion turned on while the page is open: the words stop floating at their
  resting place, or at the latest on the next load. (AC-8)
- Tab in the background: the float may pause; on return it goes on without a jump
  in the curves. (AC-5, AC-6)

## Constraints

- The home page is a static page built by `site/build.ts`; the hero comes from
  `homePage()` in `site/lib/pages.ts`, styles from `site/assets/site.css`, behaviour
  from `site/assets/site.js` (source: existing site).
- The existing hero tests in `test/site-pages.test.ts` check the title markup
  (`<h1 class="m"><span class="first">Just ask.</span>…`); they will be updated to the
  new markup, and new tests cover the three words (source: project TDD rule).
- Motion follows the site's current rule: animations run only when the visitor has
  not asked for reduced motion, like the waves and the scene (source: `site.js`).
- No new third-party library for this effect (source: keep the page light; the waves
  already load three.js).
- Colours come from the site's tokens: accent `#44d895`, secondary `#ff6032`, and the
  tool tints `#ff9a76`, `#8fb4ff`, `#f5d76e` (source: `site.css`).

## Open questions

- [ ] Exact colour per word. Proposal: "a feature" green `#44d895`, "an audit" blue
  `#8fb4ff`, "a bug fix" orange `#ff9a76`. Changes only the look.
- [ ] Should the words be a little smaller than "Just ask." (proposal: about half its
  size, bold) so the title stays the first thing read? Changes the hero's balance.
