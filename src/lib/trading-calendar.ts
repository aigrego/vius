import prisma from '@/lib/prisma';
import { toUtcDate } from '@/lib/date';

export const A_SHARE_EXCHANGE = 'CN';
export const OFFICIAL_CALENDAR_SOURCE = 'sse:2026';
export const DERIVED_CALENDAR_SOURCE = 'eastmoney:index:SH000001';
export const SSE_2026_CALENDAR_URL = 'https://www.sse.com.cn/disclosure/dealinstruc/closed/c/c_20251222_10802510.shtml';

const DEFAULT_PHASES = {
  openingAuction: ['09:15', '09:25'],
  morning: ['09:30', '11:30'],
  afternoon: ['13:00', '15:00'],
  closingAuction: ['14:57', '15:00']
};

const OFFICIAL_2026_CLOSURES: [string, string][] = [
  ['2026-01-01', '2026-01-03'],
  ['2026-02-15', '2026-02-23'],
  ['2026-04-04', '2026-04-06'],
  ['2026-05-01', '2026-05-05'],
  ['2026-06-19', '2026-06-21'],
  ['2026-09-25', '2026-09-27'],
  ['2026-10-01', '2026-10-07']
];

export const beijingDateString = (date = new Date()): string =>
  date.toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });

export const beijingMinutes = (date = new Date()): number => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const hour = Number(parts.find(p => p.type === 'hour')?.value ?? 0);
  const minute = Number(parts.find(p => p.type === 'minute')?.value ?? 0);
  return hour * 60 + minute;
};

export const isWeekday = (date: string): boolean => {
  const day = new Date(`${date}T00:00:00.000Z`).getUTCDay();
  return day >= 1 && day <= 5;
};

export const officialCalendarRows2026 = () => {
  const rows: {
    exchange: string;
    date: Date;
    isOpen: boolean;
    phasesJson: object;
    source: string;
    version: number;
    updatedAt: Date;
  }[] = [];
  const now = new Date();
  for (let t = Date.parse('2026-01-01T00:00:00.000Z'); t <= Date.parse('2026-12-31T00:00:00.000Z'); t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    const holiday = OFFICIAL_2026_CLOSURES.some(([from, to]) => date >= from && date <= to);
    rows.push({
      exchange: A_SHARE_EXCHANGE,
      date: toUtcDate(date),
      isOpen: isWeekday(date) && !holiday,
      phasesJson: DEFAULT_PHASES,
      source: OFFICIAL_CALENDAR_SOURCE,
      version: 1,
      updatedAt: now
    });
  }
  return rows;
};

export const isOpenTradingDay = async (date = beijingDateString()): Promise<boolean> => {
  const row = await prisma.tradingCalendar.findUnique({
    where: { exchange_date: { exchange: A_SHARE_EXCHANGE, date: toUtcDate(date) } },
    select: { isOpen: true }
  });
  return row?.isOpen ?? isWeekday(date);
};

export const isContinuousAuctionNow = async (now = new Date()): Promise<boolean> => {
  if (!(await isOpenTradingDay(beijingDateString(now)))) return false;
  const minutes = beijingMinutes(now);
  return (minutes >= 9 * 60 + 30 && minutes <= 11 * 60 + 30)
    || (minutes >= 13 * 60 && minutes <= 15 * 60);
};

export const isMarketDataCollectionNow = async (now = new Date()): Promise<boolean> => {
  if (!(await isOpenTradingDay(beijingDateString(now)))) return false;
  const minutes = beijingMinutes(now);
  if (minutes >= 9 * 60 + 15 && minutes < 9 * 60 + 30) return true;
  return (minutes >= 9 * 60 + 30 && minutes <= 11 * 60 + 30)
    || (minutes >= 13 * 60 && minutes <= 15 * 60);
};

export const latestFinalDailyDate = async (): Promise<string | null> => {
  const row = await prisma.dailyBar.findFirst({
    where: { isFinal: true },
    orderBy: { date: 'desc' },
    select: { date: true }
  });
  return row?.date.toISOString().slice(0, 10) ?? null;
};

export const assertFinalDailyReady = async (date: string): Promise<void> => {
  const [expected, actual] = await Promise.all([
    prisma.stockDict.count({ where: { isActive: true, type: 'stock' } }),
    prisma.dailyBar.count({ where: { date: toUtcDate(date), isFinal: true } })
  ]);
  if (expected === 0 || actual === 0) throw new Error(`${date} 尚无已确认日线，跳过下游计算`);
  const coverage = actual / expected;
  if (coverage < 0.85) {
    throw new Error(`${date} 日线覆盖率 ${(coverage * 100).toFixed(1)}% 低于 85%，跳过下游计算`);
  }
};
