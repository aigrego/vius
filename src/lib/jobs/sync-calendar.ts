import prisma from '@/lib/prisma';
import { fetchHistoryKline } from '@/lib/eastmoney';
import { finishIngestionRun, saveRawPayload, startIngestionRun } from '@/lib/ingestion';
import { toUtcDate } from '@/lib/date';
import {
  A_SHARE_EXCHANGE,
  beijingDateString,
  DERIVED_CALENDAR_SOURCE,
  isWeekday,
  OFFICIAL_CALENDAR_SOURCE,
  officialCalendarRows2026,
  SSE_2026_CALENDAR_URL
} from '@/lib/trading-calendar';

export const syncCalendar = async (): Promise<{ official: number; derived: number }> => {
  const runId = await startIngestionRun({
    source: 'calendar',
    dataset: 'trading_calendar',
    parameters: { year: 2026, index: 'SH000001' }
  });
  try {
    const official = officialCalendarRows2026();
    await prisma.$transaction(async tx => {
      await tx.tradingCalendar.deleteMany({
        where: {
          exchange: A_SHARE_EXCHANGE,
          date: { gte: toUtcDate('2026-01-01'), lte: toUtcDate('2026-12-31') },
          source: { not: OFFICIAL_CALENDAR_SOURCE }
        }
      });
      await tx.tradingCalendar.createMany({ data: official, skipDuplicates: true });
    });

    const today = beijingDateString();
    const bars = await fetchHistoryKline('000001', 'sh', 750, 'none');
    const openDates = new Set(bars.map(bar => bar.date));
    const firstDate = bars[0]?.date ?? today;
    const derived: {
      exchange: string;
      date: Date;
      isOpen: boolean;
      phasesJson: object;
      source: string;
      version: number;
      updatedAt: Date;
    }[] = [];
    const now = new Date();
    for (let t = Date.parse(`${firstDate}T00:00:00.000Z`); t <= Date.parse(`${today}T00:00:00.000Z`); t += 86_400_000) {
      const date = new Date(t).toISOString().slice(0, 10);
      if (date >= '2026-01-01' && date <= '2026-12-31') continue;
      if (date === today && isWeekday(date)) continue;
      derived.push({
        exchange: A_SHARE_EXCHANGE,
        date: toUtcDate(date),
        isOpen: openDates.has(date),
        phasesJson: {},
        source: DERIVED_CALENDAR_SOURCE,
        version: 1,
        updatedAt: now
      });
    }
    if (derived.length > 0) {
      await prisma.$transaction(async tx => {
        await tx.tradingCalendar.deleteMany({ where: { source: DERIVED_CALENDAR_SOURCE } });
        await tx.tradingCalendar.createMany({ data: derived, skipDuplicates: true });
      });
    }
    await saveRawPayload({
      runId,
      source: 'calendar',
      dataset: 'trading_calendar',
      externalId: `calendar:${today}`,
      payload: {
        officialUrl: SSE_2026_CALENDAR_URL,
        officialRows: official.length,
        derivedOpenDates: [...openDates]
      }
    });
    await finishIngestionRun(runId, 'success', {
      requestCount: 1,
      rowsRead: official.length + derived.length,
      rowsWritten: official.length + derived.length
    });
    return { official: official.length, derived: derived.length };
  } catch (error) {
    await finishIngestionRun(runId, 'failed', {}, error);
    throw error;
  }
};
