import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';

export type IngestionStats = {
  requestCount?: number;
  rowsRead?: number;
  rowsWritten?: number;
  rowsRejected?: number;
  cursorAfter?: Prisma.InputJsonValue;
};

export const hashPayload = (payload: unknown): string =>
  createHash('sha256').update(JSON.stringify(payload)).digest('hex');

export const startIngestionRun = async (input: {
  source: string;
  dataset: string;
  parameters?: Prisma.InputJsonValue;
  cronRunId?: number;
}) => {
  const run = await prisma.ingestionRun.create({
    data: {
      source: input.source,
      dataset: input.dataset,
      parameters: input.parameters,
      cronRunId: input.cronRunId,
      cursorBefore: undefined,
      status: 'running'
    }
  });
  return run.id;
};

export const finishIngestionRun = async (
  id: string,
  status: 'success' | 'failed',
  stats: IngestionStats = {},
  error?: unknown
) => {
  await prisma.ingestionRun.update({
    where: { id },
    data: {
      status,
      requestCount: stats.requestCount,
      rowsRead: stats.rowsRead,
      rowsWritten: stats.rowsWritten,
      rowsRejected: stats.rowsRejected,
      cursorAfter: stats.cursorAfter,
      message: error == null ? undefined : (error instanceof Error ? error.message : String(error)).slice(0, 4000),
      finishedAt: new Date()
    }
  });
};

export const saveRawPayload = async (input: {
  runId?: string;
  source: string;
  dataset: string;
  externalId?: string;
  payload: Prisma.InputJsonValue;
  storageUri?: string;
  schemaVersion?: string;
  sourcePublishedAt?: Date;
}) => {
  const payloadHash = hashPayload(input.payload);
  const existing = await prisma.rawPayload.findUnique({
    where: {
      source_dataset_payloadHash: {
        source: input.source,
        dataset: input.dataset,
        payloadHash
      }
    },
    select: { id: true }
  });
  if (existing) return existing.id;
  const row = await prisma.rawPayload.create({
    data: {
      runId: input.runId,
      source: input.source,
      dataset: input.dataset,
      externalId: input.externalId,
      payloadHash,
      payload: input.payload,
      storageUri: input.storageUri,
      schemaVersion: input.schemaVersion ?? 'v1',
      sourcePublishedAt: input.sourcePublishedAt
    },
    select: { id: true }
  });
  return row.id;
};

export const recordQualityIssues = async (
  runId: string | undefined,
  issues: {
    ruleKey: string;
    entityType: string;
    entityKey: string;
    tradeDate?: Date;
    severity: 'info' | 'warning' | 'critical';
    detail: Prisma.InputJsonValue;
  }[]
) => {
  if (issues.length === 0) return;
  await prisma.dataQualityIssue.createMany({
    data: issues.map(issue => ({ ...issue, runId }))
  });
};

export const updateIngestionCursor = async (input: {
  source: string;
  dataset: string;
  partitionKey?: string;
  cursor: Prisma.InputJsonValue;
}) => {
  await prisma.ingestionCursor.upsert({
    where: {
      source_dataset_partitionKey: {
        source: input.source,
        dataset: input.dataset,
        partitionKey: input.partitionKey ?? '*'
      }
    },
    create: {
      source: input.source,
      dataset: input.dataset,
      partitionKey: input.partitionKey ?? '*',
      cursor: input.cursor,
      updatedAt: new Date()
    },
    update: { cursor: input.cursor, updatedAt: new Date() }
  });
};
