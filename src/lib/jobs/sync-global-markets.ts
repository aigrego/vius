import prisma from '@/lib/prisma';
import { fetchRealtimeQuotes } from '@/lib/realtime';
import { saveQuoteSnapshots } from '@/model/Quote';
import { upsertStockDicts } from '@/model/StockDict';

export const syncGlobalMarkets = async () => {
  const configured = process.env.GLOBAL_MARKET_SYMBOLS?.trim();
  if (!configured) return { watched: 0, disabled: true };
  const symbols = configured.split(',').map(item => item.trim()).filter(Boolean).flatMap(item => {
    const [market, code, name] = item.split(':').map(part => part?.trim());
    if (!market || !code || !name) return [];
    return [{ market: market.toLowerCase(), code, name, fullCode: `${market.toUpperCase()}${code}` }];
  });
  if (symbols.length === 0) return { watched: 0, disabled: true };
  await upsertStockDicts(symbols.map(symbol => ({
    code: symbol.fullCode,
    name: symbol.name,
    market: symbol.market.toUpperCase(),
    type: 'index'
  })));
  const quotes = await fetchRealtimeQuotes(symbols.map(symbol => symbol.code), symbols.map(symbol => symbol.market));
  const quoteTime = new Date();
  const byCode = new Map(symbols.map(symbol => [symbol.code.toUpperCase(), symbol.fullCode]));
  const watched = await saveQuoteSnapshots(quotes.flatMap(quote => {
    const stockCode = byCode.get(quote.code.toUpperCase());
    if (!stockCode) return [];
    return [{
      stockCode,
      quoteTime,
      source: quote.source,
      last: quote.current,
      open: quote.open,
      high: quote.high,
      low: quote.low,
      prevClose: quote.close,
      volumeShares: Number.isFinite(quote.volume)
        ? BigInt(Math.round(quote.source === 'sina' ? quote.volume : quote.volume * 100))
        : null,
      amountCny: Number.isFinite(quote.amount) ? quote.amount : null
    }];
  }));
  return { watched };
};

export const buildPremarketBrief = async (date: string) => {
  const since = new Date(`${date}T08:30:00+08:00`);
  since.setTime(since.getTime() - 24 * 60 * 60 * 1000);
  const [globalQuotes, news, announcements] = await Promise.all([
    prisma.quoteSnapshot.findMany({ where: { quoteTime: { gte: since } }, orderBy: { quoteTime: 'desc' }, take: 100 }),
    prisma.newsFlash.findMany({ where: { publishedAt: { gte: since } }, orderBy: { publishedAt: 'desc' }, take: 50 }),
    prisma.announcement.findMany({ where: { publishedAt: { gte: since } }, orderBy: { publishedAt: 'desc' }, take: 50 })
  ]);
  return {
    date,
    globalQuotes: globalQuotes.map(row => ({ stockCode: row.stockCode, last: row.last, quoteTime: row.quoteTime })),
    news: news.map(row => ({ id: row.id, title: row.title, content: row.content, publishedAt: row.publishedAt })),
    announcements: announcements.map(row => ({ id: row.id, title: row.title, url: row.url, publishedAt: row.publishedAt }))
  };
};
