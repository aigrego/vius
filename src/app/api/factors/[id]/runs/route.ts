import { NextRequest, NextResponse } from 'next/server';
import { requireRouteAccess } from '@/lib/route-perm';
import prisma from '@/lib/prisma';
import { dateRangeInput, findVisibleFactor } from '@/lib/research/definition-service';
import { createFactorRun } from '@/lib/research/factor-runner';
import { parseUniverse } from '@/lib/research/universe';

export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/factors');
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  if (!await findVisibleFactor(id, auth.uid)) return NextResponse.json({ code: 404, data: null, message: '因子不存在' }, { status: 404 });
  const runs = await prisma.factorRun.findMany({ where: { factorVersionId: id, OR: [{ ownerId: auth.uid }, { ownerId: null }] }, orderBy: { createdAt: 'desc' }, take: 100 });
  return NextResponse.json({ code: 200, data: runs, message: '请求成功' });
}

export async function POST(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/factors', { write: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const definition = await findVisibleFactor(id, auth.uid);
  if (!definition) return NextResponse.json({ code: 404, data: null, message: '因子不存在' }, { status: 404 });
  try {
    const body = await request.json() as Record<string, unknown>;
    const range = dateRangeInput(body.from, body.to);
    const universe = parseUniverse(body.universe);
    const run = await createFactorRun({ definition, ownerId: auth.uid, trigger: 'manual', universe, ...range });
    return NextResponse.json({ code: 200, data: run, message: '因子运行已创建' }, { status: 202 });
  } catch (error) {
    return NextResponse.json({ code: 400, data: null, message: error instanceof Error ? error.message : '运行创建失败' }, { status: 400 });
  }
}
