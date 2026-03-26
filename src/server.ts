import Fastify from 'fastify';
import { cache, TTLCache } from './cache';
import { fetchScoreboard } from './scraper/scoreboard';
import { fetchBoxScore } from './scraper/boxscore';
import { fetchLeaderboard } from './scraper/leaderboard';
import { closeBrowser } from './scraper/browser';

// Stats change at most once a day — cache for 30 minutes
const statsCache = new TTLCache(30 * 60);

const app = Fastify({ logger: true });

// ── Health ────────────────────────────────────────────────────────────────────

app.get('/health', async () => {
  return { status: 'ok' };
});

// ── Scoreboard ────────────────────────────────────────────────────────────────

app.get<{ Querystring: { date?: string } }>('/scoreboard', async (req, reply) => {
  const { date } = req.query;

  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return reply.status(400).send({ error: 'date query param required in YYYY-MM-DD format' });
  }

  const cacheKey = `scoreboard:${date}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  try {
    const games = await fetchScoreboard(date);
    cache.set(cacheKey, games);
    return games;
  } catch (err) {
    req.log.error(err);
    return reply.status(502).send({ error: 'Failed to fetch scoreboard from NCAA' });
  }
});

// ── Stats Leaderboard ─────────────────────────────────────────────────────────
//
// Proxies the FanGraphs college leaderboard API through a stealth browser to
// bypass Cloudflare's JS challenge (which blocks plain fetch() with 403).
// Accepts the same query params the FanGraphs API uses so D1 Diamond can swap
// the base URL without changing anything else.
//
// Required: stats=bat|pit
// Optional: sortstat, sortdir, qual, pageitems, pagenum, conference, team, seasonstart, seasonend

app.get<{ Querystring: Record<string, string> }>('/stats', async (req, reply) => {
  const { stats } = req.query;

  if (stats !== 'bat' && stats !== 'pit') {
    return reply.status(400).send({ error: 'stats query param must be "bat" or "pit"' });
  }

  const params = new URLSearchParams(req.query);
  const cacheKey = `stats:${params}`;
  const cached = statsCache.get(cacheKey);
  if (cached) return cached;

  try {
    const data = await fetchLeaderboard(params);
    statsCache.set(cacheKey, data);
    return data;
  } catch (err) {
    req.log.error(err);
    return reply.status(502).send({ error: 'Failed to fetch stats from FanGraphs' });
  }
});

// ── Box Score ─────────────────────────────────────────────────────────────────

app.get<{ Params: { contestId: string } }>('/boxscore/:contestId', async (req, reply) => {
  const { contestId } = req.params;

  if (!/^\d+$/.test(contestId)) {
    return reply.status(400).send({ error: 'contestId must be numeric' });
  }

  const cacheKey = `boxscore:${contestId}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  try {
    const boxScore = await fetchBoxScore(contestId);
    cache.set(cacheKey, boxScore);
    return boxScore;
  } catch (err) {
    req.log.error(err);
    return reply.status(502).send({ error: 'Failed to fetch box score from NCAA' });
  }
});

// ── Start ─────────────────────────────────────────────────────────────────────

const PORT = parseInt(process.env.PORT ?? '3000', 10);

const start = async () => {
  try {
    await app.listen({ port: PORT, host: '0.0.0.0' });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

const shutdown = async () => {
  await app.close();
  await closeBrowser();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

start();
