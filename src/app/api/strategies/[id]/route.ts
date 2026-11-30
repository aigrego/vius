import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireRouteAccess } from '@/lib/route-perm';
import { findVisibleStrategy } from '@/lib/research/strategy';

export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/strategies');
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const definition = await findVisibleStrategy(id, auth.uid);
  if (!definition) return NextResponse.json({ code: 404, data: null, message: '策略不存在' }, { status: 404 });
  const versions = await prisma.strategyDefinition.findMany({ where: { ownerKey: definition.ownerKey, key: definition.key }, orderBy: { version: 'desc' } });
  return NextResponse.json({ code: 200, data: { definition, versions }, message: '请求成功' });
}

export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/strategies', { write: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const definition = await prisma.strategyDefinition.findUnique({ where: { id } });
  if (!definition || definition.ownerId !== auth.uid || definition.ownerKey === '*') return NextResponse.json({ code: 404, data: null, message: '自定义策略不存在' }, { status: 404 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const status = String(body?.status ?? '');
  if (!['active', 'disabled', 'archived'].includes(status)) return NextResponse.json({ code: 400, data: null, message: '状态不正确' }, { status: 400 });
  return NextResponse.json({ code: 200, data: await prisma.strategyDefinition.update({ where: { id }, data: { status } }), message: '状态已更新' });
}
