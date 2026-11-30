import { Prisma, type FactorDefinition } from '@prisma/client';
import prisma from '@/lib/prisma';
import { toUtcDate } from '@/lib/date';
import { ensureBuiltinFactors } from '@/lib/research/builtins';
import { createFactorRun } from '@/lib/research/factor-runner';
import { parseUniverse, resolveUniverse } from '@/lib/research/universe';
import { assertFinalDailyReady, isOpenTradingDay, beijingDateString } from '@/lib/trading-calendar';
import type { UniverseSnapshot, UniverseSpec } from '@/lib/research/types';

async function recordSkipped(definition: FactorDefinition, spec: UniverseSpec, date: string, reason: string): Promise<void> {
  let snapshot: UniverseSnapshot;
  try {
    snapshot = await resolveUniverse(spec, definition.ownerId ?? '*', date, date);
  } catch {
    snapshot = { spec, ownerId: definition.ownerId ?? '*', codes: [], from: date, to: date, static: spec.type !== 'plate', listedDates: {}, intervals: [], inactiveIntervals: [], riskIntervals: [], warnings: [reason] };
  }
  await prisma.factorRun.create({
    data: {
      factorVersionId: definition.id, ownerId: definition.ownerId, trigger: 'daily',
      universe: spec as unknown as Prisma.InputJsonValue,
      universeSnapshot: snapshot as unknown as Prisma.InputJsonValue,
      fromDate: toUtcDate(date), toDate: toUtcDate(date),
      status: 'skipped', progress: 0, rowCount: 0, error: reason, finishedAt: new Date(), durationMs: 0,
    },
  });
}

export async function runDailyFactors(date = beijingDateString()): Promise<{ definitions: number; success: number; failed: number; skipped: number }> {
  if (!await isOpenTradingDay(date)) return { definitions: 0, success: 0, failed: 0, skipped: 0 };
  await ensureBuiltinFactors();
  const definitions = (await prisma.factorDefinition.findMany({ where: { status: 'active' }, orderBy: [{ ownerId: 'asc' }, { key: 'asc' }, { version: 'desc' }] }))
    .filter(definition => definition.dailyUniverse != null);
  let gateError: string | null = null;
  try {
    await assertFinalDailyReady(date);
    const critical = await prisma.dataQualityIssue.count({ where: { tradeDate: toUtcDate(date), status: 'open', severity: 'critical' } });
    if (critical > 0) gateError = `${date} 存在 ${critical} 条未解决严重质量异常，跳过每日因子计算`;
  } catch (error) {
    gateError = error instanceof Error ? error.message : String(error);
  }
  let success = 0;
  let failed = 0;
  let skipped = 0;
  for (const definition of definitions) {
    let spec: UniverseSpec;
    try { spec = parseUniverse(definition.dailyUniverse); }
    catch (error) {
      console.error(`[factor-daily] ${definition.key} 每日股票池非法:`, error);
      failed += 1;
      continue;
    }
    if (gateError) {
      await recordSkipped(definition, spec, date, gateError);
      skipped += 1;
      continue;
    }
    try {
      await createFactorRun({ definition, ownerId: definition.ownerId ?? '*', trigger: 'daily', universe: spec, from: date, to: date, asynchronous: false });
      success += 1;
    } catch (error) {
      failed += 1;
      console.error(`[factor-daily] ${definition.key} v${definition.version} 失败:`, error);
    }
  }
  if (failed > 0) throw new Error(`${failed}/${definitions.length} 个每日因子计算失败，请检查对应 factor_run`);
  return { definitions: definitions.length, success, failed, skipped };
}
