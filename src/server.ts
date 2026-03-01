import Fastify from 'fastify';
import { cache } from './cache';
import { fetchScoreboard } from './scraper/scoreboard';
import { fetchBoxScore } from './scraper/boxscore';
import { closeBrowser } from './scraper/browser';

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
