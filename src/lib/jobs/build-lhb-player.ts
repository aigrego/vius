import { createHash } from 'node:crypto';
import prisma from '@/lib/prisma';
import { toUtcDate } from '@/lib/date';

const seatCode = (name: string) => createHash('sha256').update(name).digest('hex').slice(0, 32);

export const buildLhbPlayer = async (date: string, windowDays = 20) => {
  const target = toUtcDate(date);
  const from = new Date(target.getTime() - windowDays * 86_400_000);
  const [todaySeats, recentSeats, recentStocks] = await Promise.all([
    prisma.lhbSeat.findMany({ where: { date: target } }),
    prisma.lhbSeat.findMany({ where: { date: { gte: from, lte: target } } }),
    prisma.lhbStock.findMany({ where: { date: { gte: from, lte: target } } })
  ]);
  const names = [...new Set(recentSeats.map(seat => seat.deptName).filter(Boolean))];
  for (const name of names) {
    const code = seatCode(name);
    await prisma.seatDict.upsert({
      where: { code },
      create: { code, name },
      update: { name }
    });
    await prisma.seatAlias.upsert({
      where: { alias: name },
      create: { seatCode: code, alias: name },
      update: { seatCode: code }
    });
  }
  const stockMap = new Map(recentStocks.map(stock => [`${stock.stockCode}:${stock.date.toISOString()}`, stock.closePrice]));
  const nextBars = await prisma.dailyBar.findMany({
    where: { stockCode: { in: [...new Set(recentStocks.map(stock => stock.stockCode))] }, date: { gt: from } },
    orderBy: { date: 'asc' },
    select: { stockCode: true, date: true, close: true }
  });
  const wins = new Map<string, { wins: number; total: number }>();
  for (const seat of recentSeats) {
    const code = seatCode(seat.deptName);
    const lhbClose = stockMap.get(`${seat.stockCode}:${seat.date.toISOString()}`);
    const next = nextBars.find(bar =>
      bar.stockCode === seat.stockCode
      && bar.date > seat.date
      && bar.date.getTime() <= seat.date.getTime() + 7 * 86_400_000
    );
    if (lhbClose == null || next?.close == null) continue;
    const stat = wins.get(code) ?? { wins: 0, total: 0 };
    stat.total += 1;
    if (next.close > lhbClose) stat.wins += 1;
    wins.set(code, stat);
  }
  const groups = new Map<string, { appearances: number; buyAmt: number; sellAmt: number; netAmt: number }>();
  for (const seat of todaySeats) {
    const code = seatCode(seat.deptName);
    const group = groups.get(code) ?? { appearances: 0, buyAmt: 0, sellAmt: 0, netAmt: 0 };
    group.appearances += 1;
    group.buyAmt += seat.buy;
    group.sellAmt += seat.sell;
    group.netAmt += seat.net;
    groups.set(code, group);
  }
  for (const [code, group] of groups) {
    const win = wins.get(code);
    await prisma.lhbPlayerDaily.upsert({
      where: { seatCode_date_windowDays: { seatCode: code, date: target, windowDays } },
      create: {
        seatCode: code,
        date: target,
        ...group,
        winRate: win && win.total > 0 ? win.wins / win.total : null,
        windowDays
      },
      update: {
        ...group,
        winRate: win && win.total > 0 ? win.wins / win.total : null
      }
    });
  }
  return { seats: groups.size, evaluated: wins.size };
};
