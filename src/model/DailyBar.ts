import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { toUtcDate } from '@/lib/date';

export type TDailyBarInput = {
  stockCode: string;
  date?: string;
  open?: number | null;
  close?: number | null;
  prevClose?: number | null;
  high?: number | null;
  low?: number | null;
  changePct?: number | null;
  volumeShares?: bigint | null;
  amountCny?: string | number | null;
  turnover?: number | null;
  source?: string;
  isFinal?: boolean;
};

const mapRow = (bar: TDailyBarInput, date: Date, revision: number, now: Date) => ({
  stockCode: bar.stockCode,
  date,
  open: bar.open ?? null,
  close: bar.close ?? null,
  prevClose: bar.prevClose ?? null,
  high: bar.high ?? null,
  low: bar.low ?? null,
  changePct: bar.changePct ?? null,
  volumeShares: bar.volumeShares ?? null,
  amountCny: bar.amountCny == null ? null : new Prisma.Decimal(bar.amountCny),
  turnover: bar.turnover ?? null,
  source: bar.source ?? 'eastmoney',
  revision,
  isFinal: bar.isFinal ?? false,
  ingestedAt: now
});

export const upsertDailyBars = async (bars: TDailyBarInput[], defaultDate?: string): Promise<number> => {
  if (bars.length === 0) return 0;
  const dated = bars.map(bar => {
    const value = bar.date ?? defaultDate;
    if (!value) throw new Error(`日线缺少交易日期: ${bar.stockCode}`);
    return { bar, date: toUtcDate(value) };
  });
  const keys = new Map(dated.map(({ bar, date }) => [`${bar.stockCode}:${date.toISOString()}`, bar]));
  const existing = await prisma.dailyBar.findMany({
    where: {
      stockCode: { in: [...keys.values()].map(bar => bar.stockCode) },
      date: { in: [...new Set(dated.map(item => item.date))] }
    },
    select: { stockCode: true, date: true, revision: true }
  });
  const revisions = new Map(existing.map(row => [`${row.stockCode}:${row.date.toISOString()}`, row.revision + 1]));
  const now = new Date();

  await prisma.$transaction(async tx => {
    await tx.dailyBar.deleteMany({
      where: {
        stockCode: { in: [...keys.values()].map(bar => bar.stockCode) },
        date: { in: [...new Set(dated.map(item => item.date))] }
      }
    });
    const rows = dated.map(({ bar, date }) => mapRow(
      bar,
      date,
      revisions.get(`${bar.stockCode}:${date.toISOString()}`) ?? 0,
      now
    ));
    for (let start = 0; start < rows.length; start += 500) {
      await tx.dailyBar.createMany({ data: rows.slice(start, start + 500) });
    }
  }, { timeout: 120_000, maxWait: 15_000 });
  return bars.length;
};

export const getDailyBars = async (stockCode: string, limit = 250) =>
  prisma.dailyBar.findMany({
    where: { stockCode },
    orderBy: { date: 'desc' },
    take: limit
  });

export const getAdjustmentFactors = async (stockCode: string, dates: Date[]) =>
  prisma.adjustmentFactor.findMany({ where: { stockCode, date: { in: dates } } });

export const saveAdjustmentFactors = async (
  stockCode: string,
  factors: { date: string; factor: string; source?: string }[]
) => {
  if (factors.length === 0) return;
  const now = new Date();
  await prisma.$transaction(async tx => {
    await tx.adjustmentFactor.deleteMany({
      where: { stockCode, date: { in: factors.map(item => toUtcDate(item.date)) } }
    });
    await tx.adjustmentFactor.createMany({
      data: factors.map(item => ({
        stockCode,
        date: toUtcDate(item.date),
        factor: item.factor,
        source: item.source ?? 'eastmoney:hfq-ratio',
        updatedAt: now
      }))
    });
  });
};

export const getLatestDailyDate = async (): Promise<Date | null> => {
  const row = await prisma.dailyBar.findFirst({ orderBy: { date: 'desc' }, select: { date: true } });
  return row?.date ?? null;
};

export const getCodesMissingDaily = async (date: string): Promise<string[]> => {
  const target = toUtcDate(date);
  const calendar = await prisma.tradingCalendar.findUnique({
    where: { exchange_date: { exchange: 'CN', date: target } },
    select: { isOpen: true }
  });
  if (calendar?.isOpen === false) return [];
  const [actives, bars, suspensions] = await Promise.all([
    prisma.stockDict.findMany({
      where: {
        isActive: true,
        type: 'stock',
        OR: [{ listedDate: null }, { listedDate: { lte: target } }]
      },
      select: { code: true }
    }),
    prisma.dailyBar.findMany({ where: { date: target }, select: { stockCode: true } }),
    prisma.instrumentStatusHistory.findMany({
      where: {
        status: { in: ['suspended', 'halt'] },
        validFrom: { lte: target },
        OR: [{ validTo: null }, { validTo: { gte: target } }]
      },
      select: { stockCode: true }
    })
  ]);
  const present = new Set(bars.map(row => row.stockCode));
  const suspended = new Set(suspensions.map(row => row.stockCode));
  return actives.map(row => row.code).filter(code => !present.has(code) && !suspended.has(code));
};

export const getCodesWithInsufficientDailyHistory = async (minBars: number): Promise<string[]> => {
  const [actives, counts] = await Promise.all([
    prisma.stockDict.findMany({ where: { isActive: true, type: 'stock' }, select: { code: true } }),
    prisma.dailyBar.groupBy({ by: ['stockCode'], _count: { stockCode: true } })
  ]);
  const countMap = new Map(counts.map(row => [row.stockCode, row._count.stockCode]));
  return actives.map(row => row.code).filter(code => (countMap.get(code) ?? 0) < minBars);
};

export const getCodesMissingDailyInRange = async (from: string, to: string): Promise<string[]> => {
  const [calendar, counts] = await Promise.all([
    prisma.tradingCalendar.findMany({
      where: { exchange: 'CN', date: { gte: toUtcDate(from), lte: toUtcDate(to) }, isOpen: true },
      select: { date: true }
    }),
    prisma.dailyBar.groupBy({
      by: ['stockCode'],
      where: { date: { gte: toUtcDate(from), lte: toUtcDate(to) } },
      _count: { stockCode: true }
    })
  ]);
  if (calendar.length === 0) return getCodesWithInsufficientDailyHistory(1);
  const actives = await prisma.stockDict.findMany({
    where: { isActive: true, type: 'stock' },
    select: { code: true, listedDate: true }
  });
  const countMap = new Map(counts.map(row => [row.stockCode, row._count.stockCode]));
  return actives.flatMap(stock => {
    const expected = calendar.filter(day => !stock.listedDate || day.date >= stock.listedDate).length;
    return (countMap.get(stock.code) ?? 0) < expected ? [stock.code] : [];
  });
};
