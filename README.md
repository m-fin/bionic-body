# The Bionic Body

**Living longer by replacing parts.** A web deck and a sourced tracker by Matthew "Frog" Finley.

Live site: https://m-fin.github.io/bionic-body/

## What's here

- **[Deck](https://m-fin.github.io/bionic-body/deck/)** (`deck/index.html`): a slide deck making the case for longevity through replacement: fixing cells, bionic parts available today, what's coming next, and the people and projects pushing it forward. The slide counter opens a list of every slide so you can jump straight to one. `G` or `O` opens that list too. `Esc` closes it.
- **[Tracker](https://m-fin.github.io/bionic-body/tracker/)** (`tracker/`): rates 16 body systems from 0 to 5 on how close a real replacement is, from 0 (idea) to 5 (routine clinical use). Each entry lists an example device, its status, the main bottleneck, and dated sources. Each card shows a **Latest source** line with the month and year of its newest source, or just the year when that source has no month. You can sort, filter by readiness level, and search. Above the cards, a readiness summary counts how many systems sit at each level (named from `data.json`) and in the three filter groups: available now (4–5), in humans, not approved (2–3), and lab or idea (0–1). Those counts always use the full data set. Activating a group applies that readiness filter, and activating the active group again clears it. The page address updates the same way as the Show menu. Printing hides the search and filter controls and the Copy link buttons, lists each source URL after its link text, and keeps a card from splitting across pages.

The tracker data lives in `tracker/data.json`, so updating a score or adding a source is a one-file change. Run `node tests/validate-data.mjs` after editing it: it checks every entry has a 0–5 level, the card fields, and at least one dated https source. A source date has to be a real calendar date and not in the future, and the same URL cannot appear twice on one entry. CI runs that check, the view tests, the source-check unit tests, and the deck outline tests on pull requests. The network check stays off pull requests.

## Sharing a view

Search, the readiness filter, and sort live in the page address, so copying that address shares the view. The tracker writes them with `history.replaceState`, which keeps the address current without adding a history entry on every keystroke.

- `q` is the search text.
- `level` is the readiness filter: `4` for available now (levels 4–5), `2` for in humans but not approved (levels 2–3), or `0` for lab or idea (levels 0–1). A single score works too: `5` counts as `4`, `3` counts as `2`, and `1` counts as `0`. Anything else is ignored. The summary's group controls set the same `level` values. Activating the group that is already selected removes `level` from the address.
- `sort` is `level` (most ready first, the default), `level-asc` (least ready first), or `name` (A–Z).

Example: [heart, available now, A–Z](https://m-fin.github.io/bionic-body/tracker/?q=heart&level=4&sort=name). A link like `?q=heart&level=3&sort=level` restores that search, the in-humans group (a score of 3 selects levels 2–3), and most-ready-first sort.

Each system card has a **Copy link** button. The anchor is a slug of the system name (`Heart` is `#heart`, `Pancreas / insulin` is `#pancreas-insulin`). Opening <https://m-fin.github.io/bionic-body/tracker/#heart> scrolls to that card and highlights it briefly. If the search or readiness filter would hide the card, those filters are cleared so it can show. The highlight does not animate when the browser has reduced motion turned on.

## Tests

Tracker data and view logic need no install. From the repo root:

```sh
node tests/validate-data.mjs
node --test tests/view.test.mjs tests/check-sources.test.mjs tests/validate-data.test.mjs tests/deck.test.mjs
```

`npm test` runs the same checks. `validate-data.mjs` checks `tracker/data.json`, including duplicate source URLs on one entry and source dates that are malformed or in the future. `view.test.mjs` checks shared-view query strings, slug uniqueness across `data.json`, filter/sort, the Latest source line, and readiness counts (per level, group totals, empty data, and invalid levels). `check-sources.test.mjs` checks URL collection and how a response is classified. `deck.test.mjs` checks the slide outline: how each slide is named, and how the keyboard moves through that list before a slide is chosen. CI runs these on pull requests (`.github/workflows/check-data.yml`).

### Source links

From the repo root:

```sh
node tools/check-sources.mjs
```

That requests every source URL in `tracker/data.json`. It tries HEAD, then GET when the server answers 405, 403, or 501, and follows redirects. The table marks each link OK, redirected, warning, or broken. The process exits with an error only for a hard failure: HTTP 404, HTTP 410, or a DNS failure. A 403, a 429, a timeout, a bot-block apology page (such as FDA `abuse-detection-apology.html`), and other statuses such as 400, 401, or 500 are warnings, because many publishers block scripted requests. The command does not edit files.

GitHub Actions runs it every Monday at 12:00 UTC, and you can start it by hand (`.github/workflows/check-sources.yml`). The job writes the same report to the step summary. It does not run on pull requests, and it does not open issues or push commits.

### Accessibility check

The accessibility check is dev tooling (axe-core and headless Chrome). The site itself stays plain HTML, CSS, and JavaScript with no dependencies.

```sh
npm ci
npm run a11y
```

That serves the repo on a local port and runs axe-core against the home page, every deck slide (arrow keys, Home, and End), the slide outline while it is open, and the tracker after `data.json` has loaded and the cards have rendered. It uses a desktop viewport and a narrow one, and fails on serious or critical violations. Text that sits on a gradient is also measured from the rendered pixels, because axe cannot score those backgrounds, along with the search placeholder color. CI runs this on pull requests and on pushes to `main` (`.github/workflows/a11y.yml`).

## Run it locally

It's plain HTML, CSS, and JavaScript with no build step or dependencies:

```sh
python3 -m http.server 8000
# then open http://localhost:8000/
```

(The tracker loads `data.json` with `fetch`, so use a local server rather than opening the file directly.)

## Deploy

Pushes to `main` deploy to GitHub Pages via `.github/workflows/pages.yml`.
