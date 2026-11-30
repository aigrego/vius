import prisma from '@/lib/prisma';
import { backfillDailyRange } from '@/lib/jobs/sync-daily';
import { syncLhbRange } from '@/lib/jobs/sync-lhb';
import { syncFundFlowDaily } from '@/lib/jobs/sync-fund-flow';
import { syncFinancialDisclosures } from '@/lib/jobs/sync-financial-disclosures';

export const reconcileRecent = async () => {
  const days = await prisma.tradingCalendar.findMany({
    where: { exchange: 'CN', isOpen: true },
    orderBy: { date: 'desc' },
    take: 20,
    select: { date: true }
  });
  const dates = days.map(row => row.date.toISOString().slice(0, 10)).sort();
  const to = dates[dates.length - 1] ?? new Date().toISOString().slice(0, 10);
  const from = dates[0] ?? new Date(Date.now() - 31 * 86_400_000).toISOString().slice(0, 10);
  const daily = await backfillDailyRange(from, to);
  const lhb = await syncLhbRange(from, to);
  let fundFlowDays = 0;
  for (const date of dates) {
    const result = await syncFundFlowDaily(date);
    if (result.written > 0) fundFlowDays += 1;
  }
  const financial = await syncFinancialDisclosures(50);
  return { from, to, daily, lhbDays: lhb.synced, fundFlowDays, financial };
};
