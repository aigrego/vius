import prisma from '@/lib/prisma';

export const runRetentionCleanup = async () => {
  const now = Date.now();
  const [quotes, bars, raw, cronRuns, ingestionRuns, quality] = await prisma.$transaction([
    prisma.quoteSnapshot.deleteMany({ where: { quoteTime: { lt: new Date(now - 7 * 86_400_000) } } }),
    prisma.bar1m.deleteMany({ where: { barTime: { lt: new Date(now - 2 * 365 * 86_400_000) } } }),
    prisma.rawPayload.deleteMany({
      where: {
        ingestedAt: { lt: new Date(now - 90 * 86_400_000) },
        dataset: { notIn: ['financial_report', 'announcement_page', 'corporate_action'] }
      }
    }),
    prisma.cronRun.deleteMany({ where: { startedAt: { lt: new Date(now - 90 * 86_400_000) } } }),
    prisma.ingestionRun.deleteMany({
      where: {
        status: 'success',
        startedAt: { lt: new Date(now - 90 * 86_400_000) }
      }
    }),
    prisma.dataQualityIssue.deleteMany({ where: { createdAt: { lt: new Date(now - 365 * 86_400_000) } } })
  ]);
  return {
    quotes: quotes.count,
    bars: bars.count,
    raw: raw.count,
    cronRuns: cronRuns.count,
    ingestionRuns: ingestionRuns.count,
    quality: quality.count
  };
};
