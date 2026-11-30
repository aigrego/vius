import { Prisma, type FactorDefinition } from '@prisma/client';
import prisma from '@/lib/prisma';
import { toUtcDate } from '@/lib/date';
import { factorLookback, parseFactorExpression } from './ast';
import { loadResearchData } from './data';
import { evaluateFactorWithDefinitions, loadFactorClosure, targetFactorResults } from './factor-engine';
import { resolveUniverse } from './universe';
import type { ResearchDataset, UniverseSnapshot, UniverseSpec } from './types';

const globalState = globalThis as unknown as { __viusFactorRunLocks?: Set<string> };
const locks = globalState.__viusFactorRunLocks ??= new Set<string>();

export async function computeFactorForDataset(definition: FactorDefinition, dataset: ResearchDataset) {
  const closure = await loadFactorClosure(definition);
  return evaluateFactorWithDefinitions(definition, closure, dataset);
}

export async function executeFactorRun(runId: string): Promise<void> {
  if (locks.has(runId)) return;
  locks.add(runId);
  const started = Date.now();
  try {
    const run = await prisma.factorRun.findUnique({ where: { id: runId }, include: { factorVersion: true } });
    if (!run) throw new Error('因子运行不存在');
    if (run.status === 'success') return;
    await prisma.factorRun.update({ where: { id: runId }, data: { status: 'running', startedAt: new Date(), progress: 5, error: null } });
    const closure = await loadFactorClosure(run.factorVersion);
    const lookback = Math.max(...closure.map(definition => factorLookback(parseFactorExpression(definition.expression))), 0);
    const universe = run.universeSnapshot as unknown as UniverseSnapshot;
    const dataset = await loadResearchData(universe, run.fromDate.toISOString().slice(0, 10), run.toDate.toISOString().slice(0, 10), {
      lookbackDays: Math.min(1000, lookback + 5), includeReports: true,
    });
    await prisma.factorRun.update({
      where: { id: runId },
      data: { inputManifest: dataset.manifest as unknown as Prisma.InputJsonValue, inputWatermark: dataset.manifest.watermark, progress: 20 },
    });
    const matrix = evaluateFactorWithDefinitions(run.factorVersion, closure, dataset);
    const rows = targetFactorResults(matrix, dataset);
    await prisma.factorRun.update({ where: { id: runId }, data: { progress: 55 } });
    const calculatedAt = new Date();
    for (let index = 0; index < rows.length; index += 1000) {
      await prisma.factorValue.createMany({
        data: rows.slice(index, index + 1000).map(row => ({
          factorVersionId: run.factorVersionId,
          stockCode: row.stockCode,
          date: toUtcDate(row.date),
          value: row.value,
          nullReason: row.nullReason,
          inputWatermark: dataset.manifest.watermark,
          calculatedAt,
        })),
        skipDuplicates: true,
      });
      const progress = 55 + Math.round(Math.min(1, (index + 1000) / Math.max(1, rows.length)) * 40);
      await prisma.factorRun.update({ where: { id: runId }, data: { progress } });
    }
    await prisma.factorRun.update({
      where: { id: runId },
      data: { status: 'success', progress: 100, rowCount: rows.length, finishedAt: new Date(), durationMs: Date.now() - started },
    });
  } catch (error) {
    await prisma.factorRun.update({
      where: { id: runId },
      data: { status: 'failed', error: (error instanceof Error ? error.message : String(error)).slice(0, 4000), finishedAt: new Date(), durationMs: Date.now() - started },
    }).catch(() => {});
    throw error;
  } finally {
    locks.delete(runId);
  }
}

export function startFactorRun(runId: string): void {
  void executeFactorRun(runId).catch(error => console.error(`[factor-run] ${runId} 失败:`, error));
}

export async function createFactorRun(input: {
  definition: FactorDefinition;
  ownerId: string;
  trigger: 'manual' | 'daily' | 'backtest';
  universe: UniverseSpec;
  from: string;
  to: string;
  asynchronous?: boolean;
}) {
  const snapshot = await resolveUniverse(input.universe, input.ownerId, input.from, input.to);
  const ownerId = input.trigger === 'daily' && input.definition.ownerId == null ? null : input.ownerId;
  const run = await prisma.factorRun.create({
    data: {
      factorVersionId: input.definition.id,
      ownerId,
      trigger: input.trigger,
      universe: input.universe as unknown as Prisma.InputJsonValue,
      universeSnapshot: snapshot as unknown as Prisma.InputJsonValue,
      fromDate: toUtcDate(input.from),
      toDate: toUtcDate(input.to),
      status: 'queued',
    },
  });
  if (input.asynchronous === false) {
    await executeFactorRun(run.id);
    return prisma.factorRun.findUniqueOrThrow({ where: { id: run.id } });
  }
  startFactorRun(run.id);
  return run;
}
