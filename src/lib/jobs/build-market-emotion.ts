import prisma from '@/lib/prisma';
import { assertFinalDailyReady } from '@/lib/trading-calendar';
import { toUtcDate } from '@/lib/date';

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

export const buildMarketEmotion = async (date: string) => {
  await assertFinalDailyReady(date);
  const target = toUtcDate(date);
  const [bars, limits] = await Promise.all([
    prisma.dailyBar.findMany({
      where: { date: target, isFinal: true, changePct: { not: null } },
      select: { changePct: true, amountCny: true }
    }),
    prisma.limitPoolDaily.findMany({ where: { date: target }, select: { kind: true, streakDays: true } })
  ]);
  const advancing = bars.filter(bar => bar.changePct! > 0).length;
  const declining = bars.filter(bar => bar.changePct! < 0).length;
  const unchanged = bars.length - advancing - declining;
  const limitUp = limits.filter(row => row.kind === 'limit_up').length;
  const limitDown = limits.filter(row => row.kind === 'limit_down').length;
  const brokenLimit = limits.filter(row => row.kind === 'broken_limit').length;
  const maxStreak = Math.max(0, ...limits.map(row => row.streakDays ?? 0));
  const breadth = bars.length > 0 ? (advancing - declining) / bars.length : 0;
  const limitTotal = limitUp + limitDown + brokenLimit;
  const limitStrength = limitTotal > 0 ? (limitUp - limitDown - brokenLimit) / limitTotal : 0;
  const score = Math.round((50 + 25 * breadth + 25 * limitStrength) * 100) / 100;
  const totalAmount = bars.reduce((sum, bar) => sum + (bar.amountCny == null ? 0 : Number(bar.amountCny)), 0);
  const row = await prisma.marketEmotionDaily.upsert({
    where: { date: target },
    create: {
      date: target,
      advancing,
      declining,
      unchanged,
      limitUp,
      limitDown,
      brokenLimit,
      maxStreak,
      totalAmount,
      medianChangePct: median(bars.map(bar => bar.changePct!)),
      score,
      formulaVersion: 'v1',
      inputWatermark: `daily:${date};limit:${date}`
    },
    update: {
      advancing,
      declining,
      unchanged,
      limitUp,
      limitDown,
      brokenLimit,
      maxStreak,
      totalAmount,
      medianChangePct: median(bars.map(bar => bar.changePct!)),
      score,
      formulaVersion: 'v1',
      inputWatermark: `daily:${date};limit:${date}`
    }
  });
  return row;
};
