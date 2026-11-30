import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/app/api/cron/require-admin';
import { getDatasetDefinition, getDatasetOverview, getDatasetRow, listDatasetRows, type DatasetFilters } from '@/server/datasets/registry';

export const dynamic = 'force-dynamic';

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function filtersOf(request: NextRequest): DatasetFilters | string {
  const params = request.nextUrl.searchParams;
  const from = params.get('from')?.trim() || undefined;
  const to = params.get('to')?.trim() || undefined;
  if ((from && !DATE.test(from)) || (to && !DATE.test(to))) return '日期格式须为 YYYY-MM-DD';
  if (from && to && from > to) return '开始日期不能晚于结束日期';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(params.get('pageSize') ?? '20', 10) || 20));
  return {
    page, pageSize, from, to,
    code: params.get('code')?.trim().slice(0, 40) || undefined,
    source: params.get('source')?.trim().slice(0, 60) || undefined,
    keyword: params.get('keyword')?.trim().slice(0, 200) || undefined,
  };
}

export async function GET(request: NextRequest, ctx: { params: Promise<{ key: string }> }) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const { key } = await ctx.params;
  const definition = getDatasetDefinition(key);
  if (!definition) return NextResponse.json({ code: 404, data: null, message: '数据集不存在' }, { status: 404 });
  const filters = filtersOf(request);
  if (typeof filters === 'string') return NextResponse.json({ code: 400, data: null, message: filters }, { status: 400 });
  const view = request.nextUrl.searchParams.get('view') ?? 'list';
  try {
    if (view === 'overview') {
      return NextResponse.json({ code: 200, data: await getDatasetOverview(definition, filters), message: '请求成功' });
    }
    if (view === 'detail') {
      const id = request.nextUrl.searchParams.get('id');
      if (!id) return NextResponse.json({ code: 400, data: null, message: '缺少行ID' }, { status: 400 });
      const row = await getDatasetRow(definition, id);
      if (!row) return NextResponse.json({ code: 404, data: null, message: '数据行不存在' }, { status: 404 });
      return NextResponse.json({ code: 200, data: { columns: definition.columns, row }, message: '请求成功' });
    }
    if (view !== 'list') return NextResponse.json({ code: 400, data: null, message: '不支持的视图' }, { status: 400 });
    const result = await listDatasetRows(definition, filters);
    return NextResponse.json({
      code: 200,
      data: {
        ...result,
        columns: definition.columns.map(({ key: columnKey, label, type }) => ({ key: columnKey, label, type })),
      },
      message: '请求成功',
    });
  } catch (error) {
      console.error(`[api/data] ${key}/${view} 查询失败:`, error);
      const message = error instanceof Error ? error.message : '数据查询失败';
      const status = /行ID|Cannot convert|BigInt|Invalid/.test(message) ? 400 : 500;
      return NextResponse.json({ code: status, data: null, message: status === 400 ? message : '数据查询失败' }, { status });
  }
}
