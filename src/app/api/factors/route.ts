import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { requireRouteAccess } from '@/lib/route-perm';
import { ensureBuiltinFactors } from '@/lib/research/builtins';
import { createFactorVersion } from '@/lib/research/definition-service';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireRouteAccess('/factors');
  if (auth instanceof NextResponse) return auth;
  try {
    await ensureBuiltinFactors();
    const definitions = await prisma.factorDefinition.findMany({
      where: { OR: [{ ownerKey: '*' }, { ownerId: auth.uid }] },
      orderBy: [{ key: 'asc' }, { version: 'desc' }],
    });
    const runs = await prisma.factorRun.findMany({
      where: { factorVersionId: { in: definitions.map(item => item.id) }, OR: [{ ownerId: auth.uid }, { ownerId: null }] },
      orderBy: { createdAt: 'desc' }, take: 100,
    });
    return NextResponse.json({ code: 200, data: { definitions, runs }, message: '请求成功' });
  } catch (error) {
    console.error('[api/factors] 查询失败:', error);
    return NextResponse.json({ code: 500, data: null, message: '因子列表查询失败' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireRouteAccess('/factors', { write: true });
  if (auth instanceof NextResponse) return auth;
  try {
    await ensureBuiltinFactors();
    const definition = await createFactorVersion(auth.uid, await request.json());
    return NextResponse.json({ code: 200, data: definition, message: '因子已创建' }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : '因子创建失败';
    return NextResponse.json({ code: 400, data: null, message }, { status: 400 });
  }
}
