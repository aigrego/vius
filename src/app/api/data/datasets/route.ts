import { NextResponse } from 'next/server';
import { requireAdmin } from '@/app/api/cron/require-admin';
import { getDatasetCatalog } from '@/server/datasets/registry';

export const dynamic = 'force-dynamic';

export async function GET() {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  try {
    const datasets = getDatasetCatalog();
    const categories = [...new Set(datasets.map(item => item.category))];
    return NextResponse.json({ code: 200, data: { datasets, categories }, message: '请求成功' });
  } catch (error) {
    console.error('[api/data] 数据集目录查询失败:', error);
    return NextResponse.json({ code: 500, data: null, message: '数据集目录查询失败' }, { status: 500 });
  }
}
