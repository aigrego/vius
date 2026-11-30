import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireRouteAccess } from '@/lib/route-perm';
import { findVisibleFactor } from '@/lib/research/definition-service';

export const dynamic = 'force-dynamic';

export async function GET(_request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/factors');
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const definition = await findVisibleFactor(id, auth.uid);
  if (!definition) return NextResponse.json({ code: 404, data: null, message: '因子不存在' }, { status: 404 });
  const [versions, runs] = await Promise.all([
    prisma.factorDefinition.findMany({ where: { ownerKey: definition.ownerKey, key: definition.key }, orderBy: { version: 'desc' } }),
    prisma.factorRun.findMany({ where: { factorVersionId: id, OR: [{ ownerId: auth.uid }, { ownerId: null }] }, orderBy: { createdAt: 'desc' }, take: 50 }),
  ]);
  return NextResponse.json({ code: 200, data: { definition, versions, runs }, message: '请求成功' });
}

export async function PATCH(request: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const auth = await requireRouteAccess('/factors', { write: true });
  if (auth instanceof NextResponse) return auth;
  const { id } = await ctx.params;
  const definition = await prisma.factorDefinition.findUnique({ where: { id } });
  if (!definition || definition.ownerId !== auth.uid || definition.ownerKey === '*') return NextResponse.json({ code: 404, data: null, message: '自定义因子不存在' }, { status: 404 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const status = String(body?.status ?? '');
  if (!['active', 'disabled', 'archived'].includes(status)) return NextResponse.json({ code: 400, data: null, message: '状态仅支持 active/disabled/archived' }, { status: 400 });
  const updated = await prisma.factorDefinition.update({ where: { id }, data: { status } });
  return NextResponse.json({ code: 200, data: updated, message: '状态已更新' });
}
