import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireRouteAccess } from '@/lib/route-perm';

export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/backtests');
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const run = await prisma.backtestRun.findFirst({
    where: { id, ownerId: auth.uid },
    include: { strategyVersion: { select: { key: true, name: true, version: true } }, summary: true },
  });
  if (!run) return NextResponse.json({ code: 404, data: null, message: '回测不存在或无权限' }, { status: 404 });
  return NextResponse.json({ code: 200, data: run, message: '请求成功' });
}
