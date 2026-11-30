import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';

export type QuoteSnapshotInput = {
  stockCode: string;
  quoteTime: Date;
  source: string;
  last: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  prevClose: number | null;
  volumeShares: bigint | null;
  amountCny: number | null;
};

export const saveQuoteSnapshots = async (rows: QuoteSnapshotInput[]) => {
  if (rows.length === 0) return 0;
  const result = await prisma.quoteSnapshot.createMany({
    data: rows.map(row => ({ ...row, source: row.source || 'unknown' })),
    skipDuplicates: true
  });
  return result.count;
};

const minuteStart = (date: Date) => {
  const value = new Date(date);
  value.setSeconds(0, 0);
  return value;
};

export const aggregateMinuteBars = async (now = new Date()) => {
  const end = minuteStart(now);
  const start = new Date(end.getTime() - 60_000);
  const snapshots = await prisma.quoteSnapshot.findMany({
    where: { quoteTime: { gte: start, lte: end } },
    orderBy: { quoteTime: 'asc' }
  });
  if (snapshots.length === 0) return { written: 0, from: start, to: end };
  const stockCodes = [...new Set(snapshots.map(row => row.stockCode))];
  const baselines = await prisma.$queryRaw<{
    stock_code: string;
    source: string;
    volume_shares: bigint | null;
    amount_cny: Prisma.Decimal | null;
  }[]>`
    SELECT DISTINCT ON (stock_code, source) stock_code, source, volume_shares, amount_cny
    FROM quote_snapshot
    WHERE quote_time < ${start} AND stock_code IN (${Prisma.join(stockCodes)})
    ORDER BY stock_code, source, quote_time DESC
  `;
  const baselineMap = new Map(baselines.map(row => [`${row.stock_code}:${row.source}`, row]));
  const groups = new Map<string, typeof snapshots>();
  for (const row of snapshots) {
    const key = row.stockCode;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(row);
  }
  const isFinal = now.getTime() >= end.getTime() + 30_000;
  const bars = [...groups.entries()].flatMap(([stockCode, rows]) => {
    const valid = rows.filter(row => row.last != null);
    if (valid.length === 0) return [];
    const first = valid[0]!;
    const last = valid[valid.length - 1]!;
    const baseline = baselineMap.get(`${stockCode}:${first.source}`);
    const firstVolume = baseline?.volume_shares ?? first.volumeShares ?? 0n;
    const lastVolume = last.volumeShares ?? firstVolume;
    const volume = lastVolume >= firstVolume ? lastVolume - firstVolume : 0n;
    const firstAmount = baseline?.amount_cny ?? first.amountCny ?? new Prisma.Decimal(0);
    const lastAmount = last.amountCny ?? firstAmount;
    const amount = lastAmount.gte(firstAmount) ? lastAmount.sub(firstAmount) : new Prisma.Decimal(0);
    return [{
      stockCode,
      barTime: start,
      open: first.last!,
      high: Math.max(...valid.map(row => row.last!)),
      low: Math.min(...valid.map(row => row.last!)),
      close: last.last!,
      volumeShares: volume,
      amountCny: amount,
      source: last.source,
      isFinal,
      updatedAt: now
    }];
  });
  await prisma.$transaction(async tx => {
    await tx.bar1m.deleteMany({ where: { stockCode: { in: stockCodes }, barTime: start } });
    await tx.bar1m.createMany({ data: bars });
  });
  return { written: bars.length, from: start, to: end };
};
