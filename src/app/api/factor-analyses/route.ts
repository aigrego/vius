import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import prisma from '@/lib/prisma';
import { requireRouteAccess } from '@/lib/route-perm';
import { parseAnalysisParams, startFactorAnalysis } from '@/lib/research/factor-analysis';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireRouteAccess('/factors');
  if (auth instanceof NextResponse) return auth;
  const rows = await prisma.factorAnalysisRun.findMany({
    where: { ownerId: auth.uid }, orderBy: { createdAt: 'desc' }, take: 100,
    include: { factorVersion: { select: { id: true, key: true, name: true, version: true } } },
  });
  return NextResponse.json({ code: 200, data: rows, message: '请求成功' });
}

export async function POST(request: NextRequest) {
  const auth = await requireRouteAccess('/factors', { write: true });
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json() as Record<string, unknown>;
    if (typeof body.factorRunId !== 'string') throw new Error('缺少 factorRunId');
    const run = await prisma.factorRun.findFirst({ where: { id: body.factorRunId, OR: [{ ownerId: auth.uid }, { ownerId: null }] }, include: { factorVersion: true } });
    if (!run || (run.factorVersion.ownerKey !== '*' && run.factorVersion.ownerId !== auth.uid)) return NextResponse.json({ code: 404, data: null, message: '因子运行不存在' }, { status: 404 });
    if (run.status !== 'success' || !run.inputWatermark) throw new Error('只能检验已成功完成的因子运行');
    const parameters = parseAnalysisParams(body.parameters);
    const analysis = await prisma.factorAnalysisRun.create({
      data: {
        factorRunId: run.id, factorVersionId: run.factorVersionId, ownerId: auth.uid,
        inputWatermark: run.inputWatermark, parameters: parameters as unknown as Prisma.InputJsonValue,
      },
    });
    startFactorAnalysis(analysis.id);
    return NextResponse.json({ code: 200, data: analysis, message: '因子检验已创建' }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ code: 400, data: null, message: error instanceof Error ? error.message : '检验创建失败' }, { status: 400 });
  }
}
