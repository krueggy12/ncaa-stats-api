# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev      # ts-node-dev with hot reload (no build step)
npm run build    # tsc → dist/
npm start        # node dist/server.js (production)
npm run lint     # tsc --noEmit (type-check only, no ESLint configured)
```

## Architecture

Three-layer pipeline: **HTTP route → cache check → scraper → response**

```
src/
  server.ts           — Fastify app; all route definitions and error handling
  cache.ts            — TTLCache class (Map-based, generic); shared 5-min instance
  scraper/
    browser.ts        — Singleton Playwright Browser (lazy init, reconnects on crash)
    scoreboard.ts     — Plain fetch + node-html-parser; no browser needed
    boxscore.ts       — playwright-extra + stealth plugin to bypass Akamai bot protection
```

### Scraping strategy

**Scoreboard** (`GET /scoreboard?date=YYYY-MM-DD`):
- Fetches `https://stats.ncaa.org/contests/scoreboards?sport_code=MBA&academic_year={year}&division=1&game_date={MM}%2F{DD}%2F{YYYY}`
- Academic year = calendar year for spring (Feb–Jul); calendar year + 1 for Aug+
- HTML is server-rendered; no JS execution needed
- Parser anchors on `<a href="/contests/{id}/box_score">` links, walks up to the parent `<tr>`, and extracts team links (`/teams/`) and numeric score cells

**Box Score** (`GET /boxscore/:contestId`):
- Fetches `https://stats.ncaa.org/contests/{contestId}/box_score` via Playwright with stealth
- Tables appear in DOM order: away pitching, home pitching, away batting, home batting
- Column positions are discovered dynamically from `<th>` text (not hardcoded indices)
- "IP" header → pitching table; "AB" header → batting table
- First pitcher per team = `isStarter: true`

### Key design decisions

- **Browser singleton**: Playwright Browser is kept alive across requests (expensive to launch). A new `Page` is created per `/boxscore` request and closed in a `finally` block.
- **Cache keys**: `scoreboard:{date}` and `boxscore:{contestId}` — both 5-min TTL
- **PORT**: Read from `process.env.PORT`, defaults to 3000; Railway injects this automatically

### Deployment

Dockerfile installs Chromium system deps via apt, then `npx playwright install chromium`. Railway uses the Dockerfile builder. The `/health` endpoint is used as the healthcheck.

### HTML parsing notes

The NCAA stats.ncaa.org scoreboard HTML structure may change. If the scoreboard parser returns empty results, inspect the actual HTML and check:
1. Whether box_score links still match `/contests/\d+/box_score`
2. Whether team links still use `/teams/` in the href
3. Whether the table structure changed (row → not a `<tr>`)

For the box score, if tables aren't detected, check the `<th>` text values — the parser looks for exact lowercase matches: `pitching`, `player`, `ip`, `ab`, `so`, `bb`, etc.
