import { parse, HTMLElement } from 'node-html-parser';
import { getBrowser } from './browser';

export interface PitchingLine {
  team: 'home' | 'away';
  name: string;
  ip: string;
  h: number;
  r: number;
  er: number;
  bb: number;
  k: number;
  hr: number;
  isStarter: boolean;
}

export interface BattingLine {
  team: 'home' | 'away';
  name: string;
  ab: number;
  r: number;
  h: number;
  rbi: number;
  bb: number;
  k: number;
}

export interface BoxScore {
  pitching: PitchingLine[];
  batting: BattingLine[];
}

// Build a header-name → column-index map from a table's <th> row.
function colMap(table: HTMLElement): Record<string, number> {
  const map: Record<string, number> = {};
  const headerRow = table.querySelector('thead tr') ?? table.querySelector('tr');
  if (headerRow) {
    headerRow.querySelectorAll('th').forEach((th, i) => {
      map[th.text.trim().toLowerCase()] = i;
    });
  }
  return map;
}

function num(s: string): number {
  const n = parseFloat(s);
  return isNaN(n) ? 0 : n;
}

function get(row: string[], idx: number | undefined): string {
  return idx !== undefined ? (row[idx] ?? '') : '';
}

// NCAA individual_stats page headers:
//   Batting:  #, Name, P(os), R, AB, H, 2B, 3B, TB, HR, RBI, BB, HBP, SF, SH, K, ...
//   Pitching: #, Name, P(os), IP, H, R, ER, BB, SO, BF, 2B-A, 3B-A, Bk, HR-A, ...

function parsePitching(table: HTMLElement, team: 'home' | 'away'): PitchingLine[] {
  const col = colMap(table);
  const nameIdx = col['name'] ?? 1;
  const ipIdx   = col['ip'];
  const hIdx    = col['h'];
  const rIdx    = col['r'];
  const erIdx   = col['er'];
  const bbIdx   = col['bb'];
  const kIdx    = col['so'] ?? col['k'];
  const hrIdx   = col['hr-a'] ?? col['hr'];   // "HR-A" = home runs allowed

  const rows: PitchingLine[] = [];
  table.querySelectorAll('tbody tr').forEach((tr, i) => {
    // Totals rows have class "tbody_border_top" on their cells — skip them.
    if (tr.querySelector('td.tbody_border_top')) return;
    const cells = tr.querySelectorAll('td').map(td => td.text.trim());
    const name = get(cells, nameIdx);
    if (!name) return;
    rows.push({
      team,
      name,
      ip:  get(cells, ipIdx),
      h:   num(get(cells, hIdx)),
      r:   num(get(cells, rIdx)),
      er:  num(get(cells, erIdx)),
      bb:  num(get(cells, bbIdx)),
      k:   num(get(cells, kIdx)),
      hr:  num(get(cells, hrIdx)),
      isStarter: i === 0,
    });
  });
  return rows;
}

function parseBatting(table: HTMLElement, team: 'home' | 'away'): BattingLine[] {
  const col = colMap(table);
  const nameIdx = col['name'] ?? 1;
  const abIdx   = col['ab'];
  const rIdx    = col['r'];
  const hIdx    = col['h'];
  const rbiIdx  = col['rbi'];
  const bbIdx   = col['bb'];
  const kIdx    = col['k'] ?? col['so'];      // "K" in batting table

  const rows: BattingLine[] = [];
  table.querySelectorAll('tbody tr').forEach(tr => {
    if (tr.querySelector('td.tbody_border_top')) return;
    const cells = tr.querySelectorAll('td').map(td => td.text.trim());
    const name = get(cells, nameIdx);
    if (!name) return;
    rows.push({
      team,
      name,
      ab:  num(get(cells, abIdx)),
      r:   num(get(cells, rIdx)),
      h:   num(get(cells, hIdx)),
      rbi: num(get(cells, rbiIdx)),
      bb:  num(get(cells, bbIdx)),
      k:   num(get(cells, kIdx)),
    });
  });
  return rows;
}

export async function fetchBoxScore(contestId: string): Promise<BoxScore> {
  // Individual stats (pitching + batting) live on /individual_stats, not /box_score.
  const url = `https://stats.ncaa.org/contests/${contestId}/individual_stats`;

  const browser = await getBrowser();
  const page = await browser.newPage();
  let html: string;
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 });
    await page.waitForSelector('table', { timeout: 15_000 });
    html = await page.content();
  } finally {
    await page.close();
  }

  const root = parse(html);

  // Tables with an "ip" header are pitching; tables with "ab" are batting.
  // Page order: away batting, home batting, away pitching, home pitching.
  const allTables = root.querySelectorAll('table');

  const pitchingTables = allTables.filter(t =>
    t.querySelectorAll('th').some(th => th.text.trim().toLowerCase() === 'ip'),
  );
  const battingTables = allTables.filter(t =>
    t.querySelectorAll('th').some(th => th.text.trim().toLowerCase() === 'ab'),
  );

  const pitching: PitchingLine[] = [
    ...parsePitching(pitchingTables[0] ?? new HTMLElement('', {}, '', undefined), 'away'),
    ...parsePitching(pitchingTables[1] ?? new HTMLElement('', {}, '', undefined), 'home'),
  ];

  const batting: BattingLine[] = [
    ...parseBatting(battingTables[0] ?? new HTMLElement('', {}, '', undefined), 'away'),
    ...parseBatting(battingTables[1] ?? new HTMLElement('', {}, '', undefined), 'home'),
  ];

  return { pitching, batting };
}
