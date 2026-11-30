import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { saveRawPayload } from '@/lib/ingestion';
import { buildPremarketBrief } from '@/lib/jobs/sync-global-markets';

const asJson = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value));

export const runPremarketBrief = async (date: string) => {
  const brief = await buildPremarketBrief(date);
  await saveRawPayload({ source: 'derived', dataset: 'premarket_brief', externalId: date, payload: asJson(brief) });
  return { date, globalQuotes: brief.globalQuotes.length, news: brief.news.length, announcements: brief.announcements.length };
};

export const buildAuctionBrief = async (date: string) => {
  const start = new Date(`${date}T09:15:00+08:00`);
  const end = new Date(`${date}T09:27:00+08:00`);
  const quotes = await prisma.quoteSnapshot.findMany({
    where: { quoteTime: { gte: start, lte: end } },
    orderBy: { quoteTime: 'desc' },
    take: 1000
  });
  const brief = {
    date,
    quotes: quotes.map(row => ({
      stockCode: row.stockCode,
      last: row.last,
      prevClose: row.prevClose,
      volumeShares: row.volumeShares?.toString(),
      quoteTime: row.quoteTime
    }))
  };
  await saveRawPayload({ source: 'derived', dataset: 'auction_brief', externalId: date, payload: asJson(brief) });
  return { date, quotes: quotes.length, enabled: quotes.length > 0 };
};

export const buildDailyReview = async (date: string) => {
  const target = new Date(`${date}T00:00:00.000Z`);
  const dayStart = new Date(`${date}T00:00:00+08:00`);
  const dayEnd = new Date(`${date}T23:59:59+08:00`);
  const [emotion, sectors, lhbCount, newsCount, announcementCount] = await Promise.all([
    prisma.marketEmotionDaily.findUnique({ where: { date: target } }),
    prisma.sectorFlow.findMany({ where: { period: '1d', flowTime: { gte: dayStart, lte: dayEnd } }, take: 20 }),
    prisma.lhbStock.count({ where: { date: target } }),
    prisma.newsFlash.count({ where: { publishedAt: { gte: dayStart, lte: dayEnd } } }),
    prisma.announcement.count({ where: { publishedAt: { gte: dayStart, lte: dayEnd } } })
  ]);
  const review = {
    date,
    emotion,
    sectors: sectors.map(row => ({ plateCode: row.plateCode, changePct: row.changePct, mainNet: row.mainNet?.toString() })),
    lhbCount,
    newsCount,
    announcementCount
  };
  await saveRawPayload({ source: 'derived', dataset: 'daily_review', externalId: date, payload: asJson(review) });
  return { date, emotion: emotion?.score ?? null, sectors: sectors.length, lhbCount, newsCount, announcementCount };
};
