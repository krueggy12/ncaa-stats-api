import { parse } from 'node-html-parser';
import { getBrowser } from './browser';

export interface Game {
  contestId: string;
  homeTeam: string;
  awayTeam: string;
  homeScore: number | null;
  awayScore: number | null;
  status: string;
}

/**
 * NCAA academic year for a given date.
 * Spring baseball (Feb–Jun) falls in the same calendar year as the academic year.
 * Aug+ is the start of the next academic year.
 */
function academicYear(date: Date): number {
  return date.getMonth() >= 7 ? date.getFullYear() + 1 : date.getFullYear();
}

function parseScore(text: string): number | null {
  const n = parseInt(text.trim(), 10);
  return isNaN(n) ? null : n;
}

function normalizeStatus(text: string): string {
  const s = text.trim().toLowerCase();
  if (s.includes('final')) return 'final';
  if (s.includes('in progress') || s.includes('in-progress')) return 'in_progress';
  if (s.includes('postponed')) return 'postponed';
  if (s.includes('cancel')) return 'cancelled';
  if (s.includes('suspend')) return 'suspended';
  return 'scheduled';
}

export async function fetchScoreboard(dateStr: string): Promise<Game[]> {
  const d = new Date(dateStr + 'T12:00:00');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const yyyy = d.getFullYear();
  const year = academicYear(d);

  const url =
    `https://stats.ncaa.org/contests/scoreboards` +
    `?sport_code=MBA&academic_year=${year}&division=1` +
    `&game_date=${mm}%2F${dd}%2F${yyyy}`;

  // Plain fetch returns 403 — NCAA's Akamai protection requires a real browser.
  const browser = await getBrowser();
  const page = await browser.newPage();
  let html: string;
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 });
    html = await page.content();
  } finally {
    await page.close();
  }
  const root = parse(html);
  const games: Game[] = [];
  const seen = new Set<string>();

  // Structure: one <tbody> per game, with 3 <tr>s:
  //   tr[0] = away team row  (td.totalcol = away score)
  //   tr[1] = home team row  (td.totalcol = home score)
  //   tr[2] = box score link row
  // Team names come from <a href="/teams/...">; winning team has class "winner_background".
  const boxScoreLinks = root.querySelectorAll('a[href*="/contests/"][href*="box_score"]');

  for (const link of boxScoreLinks) {
    const href = link.getAttribute('href') ?? '';
    const idMatch = href.match(/\/contests\/(\d+)\/box_score/);
    if (!idMatch) continue;

    const contestId = idMatch[1];
    if (seen.has(contestId)) continue;
    seen.add(contestId);

    // Walk up to the box-score <tr> (the border-bottom divider row).
    // All games share one big <tbody>; rows are grouped as: away, home, box-score link.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let node: any = link.parentNode;
    while (node && node.rawTagName !== 'tr') {
      node = node.parentNode;
    }
    if (!node) continue;

    // Previous siblings: home row is directly before, away row is before that.
    const homeRow = node.previousElementSibling;
    const awayRow = homeRow?.previousElementSibling;
    if (!awayRow || !homeRow) continue;

    const teamName = (row: typeof awayRow): string => {
      const a = row.querySelector('a[href*="/teams/"]');
      if (!a) return '';
      // Strip record like " West Virginia (23-4)" → "West Virginia"
      return a.text.trim().replace(/\s*\(\d+-\d+\)\s*$/, '').trim();
    };

    const scoreFrom = (row: typeof awayRow): number | null => {
      const td = row.querySelector('td.totalcol');
      return td ? parseScore(td.text) : null;
    };

    const awayTeam = teamName(awayRow);
    const homeTeam = teamName(homeRow);
    const awayScore = scoreFrom(awayRow);
    const homeScore = scoreFrom(homeRow);

    // A "winner_background" class on either team row means the game is final.
    const hasWinner =
      awayRow.querySelector('td.winner_background') ||
      homeRow.querySelector('td.winner_background');
    const hasBothScores = awayScore !== null && homeScore !== null;

    let status: string;
    if (hasWinner) {
      status = 'final';
    } else if (hasBothScores) {
      status = 'in_progress';
    } else {
      status = 'scheduled';
    }

    if (awayTeam && homeTeam) {
      games.push({ contestId, awayTeam, homeTeam, awayScore, homeScore, status });
    }
  }

  return games;
}
