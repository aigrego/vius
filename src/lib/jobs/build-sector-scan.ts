import prisma from '@/lib/prisma';
import { saveRawPayload } from '@/lib/ingestion';

export const buildSectorScan = async (date: string) => {
  const start = new Date(`${date}T00:00:00+08:00`);
  const end = new Date(`${date}T23:59:59+08:00`);
  const rows = await prisma.sectorFlow.findMany({
    where: { period: '1m', flowTime: { gte: start, lte: end } },
    orderBy: { flowTime: 'desc' }
  });
  const latest = new Map<string, (typeof rows)[number]>();
  for (const row of rows) if (!latest.has(row.plateCode)) latest.set(row.plateCode, row);
  const selected = [...latest.values()].sort((a, b) => (b.changePct ?? -Infinity) - (a.changePct ?? -Infinity));
  const flowTime = new Date(`${date}T15:00:00+08:00`);
  await prisma.$transaction(async tx => {
    await tx.sectorFlow.deleteMany({ where: { period: '1d', flowTime } });
    if (selected.length > 0) {
      await tx.sectorFlow.createMany({
        data: selected.map(row => ({
          plateCode: row.plateCode,
          period: '1d',
          flowTime,
          changePct: row.changePct,
          amount: row.amount,
          mainNet: row.mainNet,
          source: 'derived:xgb-last'
        }))
      });
    }
  });
  await saveRawPayload({
    source: 'derived',
    dataset: 'sector_scan',
    externalId: date,
    payload: selected.map(row => ({
      plateCode: row.plateCode,
      changePct: row.changePct,
      mainNet: row.mainNet?.toString()
    }))
  });
  return { sectors: selected.length, top: selected.slice(0, 10).map(row => row.plateCode) };
};
