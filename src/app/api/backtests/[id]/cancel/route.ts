import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireRouteAccess } from '@/lib/route-perm';

export const dynamic = 'force-dynamic';

export async function POST(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/backtests', { write: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const run = await prisma.backtestRun.findFirst({ where: { id, ownerId: auth.uid } });
  if (!run) return NextResponse.json({ code: 404, data: null, message: '回测不存在或无权限' }, { status: 404 });
  if (run.status === 'queued') {
    const updated = await prisma.backtestRun.update({ where: { id }, data: { status: 'cancelled', cancelRequestedAt: new Date(), finishedAt: new Date() } });
    return NextResponse.json({ code: 200, data: updated, message: '回测已取消' });
  }
  if (run.status === 'running') {
    const updated = await prisma.backtestRun.update({ where: { id }, data: { status: 'cancel_requested', cancelRequestedAt: new Date() } });
    return NextResponse.json({ code: 200, data: updated, message: '已请求取消，将在下一个交易日边界停止' });
  }
  return NextResponse.json({ code: 409, data: null, message: '当前状态不能取消' }, { status: 409 });
}
