import { getBrowser } from './browser';

const FG_BASE = 'https://www.fangraphs.com';
const FG_API = `${FG_BASE}/api/leaders/college/data`;

export interface LeaderboardResponse {
  data: Record<string, number | string | null>[];
  totalCount: number;
  sortStat: string;
  sortDir: string;
}

/**
 * Fetch a FanGraphs college leaderboard via a stealth browser session.
 *
 * FanGraphs is behind Cloudflare's JS challenge — a plain fetch() returns 403.
 * We reuse the shared browser singleton, open a fresh context per request,
 * navigate to the leaderboard page to let Cloudflare set cf_clearance cookies,
 * then call the JSON API from inside that browser context so the cookies go along.
 */
export async function fetchLeaderboard(params: URLSearchParams): Promise<LeaderboardResponse> {
  const browser = await getBrowser();
  // Fresh context per request so Cloudflare cookies don't leak between sessions
  const context = await browser.newContext();
  const page = await context.newPage();

  try {
    const tab = params.get('stats') ?? 'bat';

    // Navigate to the leaderboard UI page — this triggers the Cloudflare JS challenge
    // and sets the cf_clearance cookie on the context.
    await page.goto(`${FG_BASE}/leaders/college?stats=${tab}`, {
      waitUntil: 'domcontentloaded',
      timeout: 30_000,
    });

    // Wait for the CF challenge title to disappear
    try {
      await page.waitForFunction(
        () => document.title !== 'Just a moment...',
        { timeout: 20_000 },
      );
    } catch {
      // Already resolved or timed out — proceed anyway
    }

    const apiUrl = `${FG_API}?${params}`;

    // Make the JSON API call from within the browser context so cf_clearance is included
    const json = await page.evaluate(async (url: string) => {
      const res = await fetch(url, {
        headers: { Accept: 'application/json' },
        credentials: 'include',
      });
      if (!res.ok) throw new Error(`FanGraphs ${res.status}`);
      return res.json();
    }, apiUrl);

    return json as LeaderboardResponse;
  } finally {
    await context.close();
  }
}
