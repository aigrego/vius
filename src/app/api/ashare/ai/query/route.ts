import { NextRequest, NextResponse } from 'next/server';
import { requireRouteAccess } from '@/lib/route-perm';
import { queryAiData, type AiProvider } from '@/lib/ai-data';

export const dynamic = 'force-dynamic';

export const POST = async (request: NextRequest) => {
  const auth = await requireRouteAccess('/ashare', { write: true });
  if (auth instanceof NextResponse) return auth;
  try {
    const body = await request.json() as { provider?: string; query?: string };
    const provider = body.provider as AiProvider;
    const query = body.query?.trim();
    if (!['serper', 'miaoxiang'].includes(provider) || !query) {
      return NextResponse.json({ code: 400, data: null, message: 'provider 须为 serper/miaoxiang，query 不能为空' }, { status: 400 });
    }
    const data = await queryAiData(provider, query);
    return NextResponse.json({ code: 200, data, message: '请求成功' });
  } catch (error) {
    return NextResponse.json(
      { code: 500, data: null, message: error instanceof Error ? error.message : 'AI 数据查询失败' },
      { status: 500 }
    );
  }
};
