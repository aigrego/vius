import prisma from '@/lib/prisma';

export type DatasetFieldType = 'string' | 'number' | 'bigint' | 'decimal' | 'boolean' | 'date' | 'datetime' | 'json';

export interface DatasetColumn {
  key: string;
  label: string;
  type: DatasetFieldType;
  source?: string;
  select?: boolean;
  summary?: boolean;
}

export interface DatasetFilters {
  code?: string;
  from?: string;
  to?: string;
  source?: string;
  keyword?: string;
  page: number;
  pageSize: number;
}

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;

export interface DatasetDefinition {
  key: string;
  label: string;
  category: string;
  description: string;
  delegate: string;
  idFields: string[];
  columns: DatasetColumn[];
  defaultOrder: Record<string, 'asc' | 'desc'>[];
  codeField?: string;
  dateField?: string;
  sourceField?: string;
  searchFields?: string[];
  relations?: Record<string, unknown>;
  ingestionDatasets?: string[];
  codeWhere?: (code: string) => Where;
  dateWhere?: (from?: string, to?: string) => Where;
  sourceWhere?: (source: string) => Where;
  mapRow?: (row: Row) => Row;
  baseWhere?: Where;
}

interface DatasetDelegate {
  findMany(args: Record<string, unknown>): Promise<Row[]>;
  findFirst(args: Record<string, unknown>): Promise<Row | null>;
  count(args: Record<string, unknown>): Promise<number>;
  aggregate(args: Record<string, unknown>): Promise<{ _max: Row }>;
}

const col = (
  key: string,
  label: string,
  type: DatasetFieldType = 'string',
  extra: Partial<DatasetColumn> = {},
): DatasetColumn => ({ key, label, type, ...extra });

const idCol = (key = 'id', type: DatasetFieldType = 'string') => col(key, 'ID', type);
const codeCol = (key = 'stockCode') => col(key, '股票代码');
const dateCol = (key = 'date') => col(key, '日期', 'date');
const sourceCol = () => col('source', '数据源');
const createdCol = (key = 'createdAt') => col(key, '创建时间', 'datetime');
const updatedCol = (key = 'updatedAt') => col(key, '更新时间', 'datetime');
const ingestedCol = () => col('ingestedAt', '采集时间', 'datetime');
const jsonCol = (key: string, label: string) => col(key, label, 'json', { summary: true });
const numCol = (key: string, label: string) => col(key, label, 'number');
const decimalCol = (key: string, label: string) => col(key, label, 'decimal');
const boolCol = (key: string, label: string) => col(key, label, 'boolean');
const order = (key: string, direction: 'asc' | 'desc' = 'desc') => [{ [key]: direction }];

const relationCode = (relation: string) => (code: string): Where => ({
  [relation]: { some: { stockCode: { contains: code } } },
});

const flatten = (...paths: string[]) => (row: Row): Row => {
  const output: Row = { ...row };
  for (const path of paths) {
    const value = getPath(row, path);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, item] of Object.entries(value as Row)) output[`${path}_${key}`] = item;
    }
  }
  return output;
};

export const DATASET_REGISTRY: DatasetDefinition[] = [
  {
    key: 'stock_dict', label: '证券字典', category: '主数据', description: 'A股、港股、指数和 ETF 主数据及最新基本面快照',
    delegate: 'stockDict', idFields: ['code'], defaultOrder: order('code', 'asc'), codeField: 'code', searchFields: ['code', 'name'],
    ingestionDatasets: ['instrument'],
    columns: [col('code', '代码'), col('name', '名称'), col('market', '市场'), col('type', '类型'), decimalCol('marketCap', '总市值'), decimalCol('floatMarketCap', '流通市值'), col('listedDate', '上市日期', 'date'), boolCol('isActive', '在市'), updatedCol()],
  },
  {
    key: 'instrument_status_history', label: '证券状态历史', category: '主数据', description: '在市、退市、停牌与风险警示状态生效区间',
    delegate: 'instrumentStatusHistory', idFields: ['id'], defaultOrder: order('validFrom'), codeField: 'stockCode', dateField: 'validFrom', sourceField: 'source', ingestionDatasets: ['instrument'],
    columns: [idCol(), codeCol(), col('status', '状态'), col('validFrom', '生效日期', 'date'), col('validTo', '失效日期', 'date'), sourceCol(), createdCol()],
  },
  {
    key: 'instrument_identifier', label: '外部代码映射', category: '主数据', description: '各数据源外部证券代码与 fullCode 的映射',
    delegate: 'instrumentIdentifier', idFields: ['id'], defaultOrder: order('stockCode', 'asc'), codeField: 'stockCode', sourceField: 'source', searchFields: ['externalCode'], ingestionDatasets: ['instrument'],
    columns: [idCol(), codeCol(), sourceCol(), col('market', '市场'), col('externalCode', '外部代码'), createdCol()],
  },
  {
    key: 'trading_calendar', label: '交易日历', category: '主数据', description: '交易所开闭市、交易阶段和日历版本',
    delegate: 'tradingCalendar', idFields: ['exchange', 'date'], defaultOrder: order('date'), dateField: 'date', sourceField: 'source', ingestionDatasets: ['trading_calendar'],
    columns: [col('exchange', '交易所'), dateCol(), boolCol('isOpen', '开市'), jsonCol('phasesJson', '交易阶段'), sourceCol(), numCol('version', '版本'), updatedCol()],
  },
  {
    key: 'corporate_action', label: '公司行动', category: '主数据', description: '分红、送股、转增及其他除权除息事件',
    delegate: 'corporateAction', idFields: ['id'], defaultOrder: order('exDate'), codeField: 'stockCode', dateField: 'exDate', sourceField: 'source', searchFields: ['externalId'], ingestionDatasets: ['corporate_action'],
    columns: [idCol(), codeCol(), col('exDate', '除权日', 'date'), col('actionType', '行动类型'), col('externalId', '外部ID'), col('announcedAt', '公告时间', 'datetime'), sourceCol(), jsonCol('payload', '原始摘要')],
  },
  {
    key: 'adjustment_factor', label: '复权因子', category: '主数据', description: '按除权日生效的后复权因子',
    delegate: 'adjustmentFactor', idFields: ['stockCode', 'date'], defaultOrder: order('date'), codeField: 'stockCode', dateField: 'date', sourceField: 'source', ingestionDatasets: ['daily_bar'],
    columns: [codeCol(), dateCol(), decimalCol('factor', '因子'), sourceCol(), updatedCol()],
  },
  {
    key: 'stock_trade', label: '兼容日行情', category: '行情', description: '现有页面和告警使用的每股每日兼容行情，成交量单位为手',
    delegate: 'stockTrade', idFields: ['id'], defaultOrder: order('date'), codeField: 'stockCode', dateField: 'date', ingestionDatasets: ['daily_bar'],
    columns: [idCol('id', 'number'), codeCol(), dateCol(), numCol('open', '开盘'), numCol('current', '现价/收盘'), numCol('prevClose', '前收'), numCol('high', '最高'), numCol('low', '最低'), numCol('changePct', '涨跌幅%'), numCol('volume', '成交量(手)'), numCol('amount', '成交额'), numCol('turnover', '换手率%'), updatedCol()],
  },
  {
    key: 'daily_bar', label: '标准未复权日线', category: '行情', description: '研究级未复权 OHLCV、修订号和最终状态，成交量单位为股',
    delegate: 'dailyBar', idFields: ['id'], defaultOrder: order('date'), codeField: 'stockCode', dateField: 'date', sourceField: 'source', ingestionDatasets: ['daily_bar'],
    columns: [idCol('id', 'bigint'), codeCol(), dateCol(), numCol('open', '开盘'), numCol('close', '收盘'), numCol('prevClose', '前收'), numCol('high', '最高'), numCol('low', '最低'), numCol('changePct', '涨跌幅%'), col('volumeShares', '成交量(股)', 'bigint'), decimalCol('amountCny', '成交额(元)'), numCol('turnover', '换手率%'), numCol('revision', '修订号'), boolCol('isFinal', '最终'), sourceCol(), ingestedCol()],
  },
  {
    key: 'quote_snapshot', label: '实时行情快照', category: '行情', description: '关注股盘中快照与可选盘口数据',
    delegate: 'quoteSnapshot', idFields: ['id'], defaultOrder: order('quoteTime'), codeField: 'stockCode', dateField: 'quoteTime', sourceField: 'source', ingestionDatasets: ['quote_snapshot'],
    columns: [idCol('id', 'bigint'), codeCol(), col('quoteTime', '行情时间', 'datetime'), numCol('last', '最新价'), numCol('open', '开盘'), numCol('high', '最高'), numCol('low', '最低'), numCol('prevClose', '前收'), col('volumeShares', '成交量(股)', 'bigint'), decimalCol('amountCny', '成交额(元)'), sourceCol(), jsonCol('orderbookJson', '盘口摘要'), ingestedCol()],
  },
  {
    key: 'bar_1m', label: '1分钟线', category: '行情', description: '由关注股快照本地聚合的一分钟 OHLCV',
    delegate: 'bar1m', idFields: ['id'], defaultOrder: order('barTime'), codeField: 'stockCode', dateField: 'barTime', sourceField: 'source', ingestionDatasets: ['quote_snapshot'],
    columns: [idCol('id', 'bigint'), codeCol(), col('barTime', '分钟时间', 'datetime'), numCol('open', '开盘'), numCol('high', '最高'), numCol('low', '最低'), numCol('close', '收盘'), col('volumeShares', '成交量(股)', 'bigint'), decimalCol('amountCny', '成交额(元)'), boolCol('isFinal', '最终'), sourceCol(), updatedCol()],
  },
  {
    key: 'valuation_daily', label: '每日估值', category: '行情', description: '按交易日保存的 PE、PB、股本与市值',
    delegate: 'valuationDaily', idFields: ['stockCode', 'date'], defaultOrder: order('date'), codeField: 'stockCode', dateField: 'date', sourceField: 'source', ingestionDatasets: ['valuation_daily'],
    columns: [codeCol(), dateCol(), numCol('peTtm', 'PE TTM'), numCol('peDynamic', '动态PE'), numCol('pb', 'PB'), decimalCol('totalShares', '总股本'), decimalCol('floatShares', '流通股本'), decimalCol('totalMarketCap', '总市值'), decimalCol('floatMarketCap', '流通市值'), sourceCol(), ingestedCol()],
  },
  {
    key: 'fund_flow', label: '个股资金流', category: '资金与板块', description: '供应商口径的分周期个股资金流',
    delegate: 'fundFlow', idFields: ['id'], defaultOrder: order('flowTime'), codeField: 'stockCode', dateField: 'flowTime', sourceField: 'source', ingestionDatasets: ['fund_flow'],
    columns: [idCol('id', 'bigint'), codeCol(), col('period', '周期'), col('flowTime', '资金流时间', 'datetime'), decimalCol('mainNet', '主力净流入'), decimalCol('superLargeNet', '超大单'), decimalCol('largeNet', '大单'), decimalCol('mediumNet', '中单'), decimalCol('smallNet', '小单'), sourceCol(), ingestedCol()],
  },
  {
    key: 'sector_flow', label: '板块资金流', category: '资金与板块', description: '板块涨跌幅、成交额与主力净流入',
    delegate: 'sectorFlow', idFields: ['plateCode', 'period', 'flowTime'], defaultOrder: order('flowTime'), dateField: 'flowTime', sourceField: 'source', searchFields: ['plateCode'], ingestionDatasets: ['sector_flow'],
    columns: [col('plateCode', '板块代码'), col('period', '周期'), col('flowTime', '资金流时间', 'datetime'), numCol('changePct', '涨跌幅%'), decimalCol('amount', '成交额'), decimalCol('mainNet', '主力净流入'), sourceCol(), ingestedCol()],
  },
  {
    key: 'plate', label: '板块', category: '资金与板块', description: '行业与概念板块主数据',
    delegate: 'plate', idFields: ['code'], defaultOrder: order('code', 'asc'), sourceField: 'source', searchFields: ['code', 'name'], ingestionDatasets: ['plate_stock'],
    columns: [col('code', '代码'), col('name', '名称'), col('kind', '类型'), sourceCol(), updatedCol()],
  },
  {
    key: 'plate_stock', label: '当前板块成分', category: '资金与板块', description: '当前板块与股票关联',
    delegate: 'plateStock', idFields: ['plateCode', 'stockCode'], defaultOrder: order('plateCode', 'asc'), codeField: 'stockCode', searchFields: ['plateCode'], ingestionDatasets: ['plate_stock'],
    relations: { stock: { select: { name: true } } }, mapRow: flatten('stock'),
    columns: [col('plateCode', '板块代码'), codeCol(), col('stockName', '股票名称', 'string', { source: 'stock_name', select: false })],
  },
  {
    key: 'plate_stock_history', label: '板块成分历史', category: '资金与板块', description: '板块成分生效与失效日期',
    delegate: 'plateStockHistory', idFields: ['id'], defaultOrder: order('validFrom'), codeField: 'stockCode', dateField: 'validFrom', sourceField: 'source', searchFields: ['plateCode'], ingestionDatasets: ['plate_stock'],
    columns: [idCol('id', 'bigint'), col('plateCode', '板块代码'), codeCol(), col('validFrom', '生效日期', 'date'), col('validTo', '失效日期', 'date'), sourceCol()],
  },
  {
    key: 'limit_pool_event', label: '涨跌停事件', category: '榜单与情绪', description: '涨停、跌停和炸板事件明细',
    delegate: 'limitPoolEvent', idFields: ['id'], defaultOrder: order('eventTime'), codeField: 'stockCode', dateField: 'eventTime', sourceField: 'source', ingestionDatasets: ['limit_pool'],
    columns: [idCol('id', 'bigint'), codeCol(), col('eventTime', '事件时间', 'datetime'), col('eventType', '事件类型'), numCol('limitPrice', '限制价'), col('firstSealAt', '首次封板', 'datetime'), col('lastSealAt', '最后封板', 'datetime'), numCol('openCount', '开板次数'), numCol('streakDays', '连板数'), col('reason', '原因'), sourceCol(), jsonCol('payload', '原始摘要')],
  },
  {
    key: 'limit_pool_daily', label: '涨跌停日表', category: '榜单与情绪', description: '可重建的每日涨跌停与连板状态',
    delegate: 'limitPoolDaily', idFields: ['stockCode', 'date', 'kind'], defaultOrder: order('date'), codeField: 'stockCode', dateField: 'date', sourceField: 'source', ingestionDatasets: ['limit_pool'],
    columns: [codeCol(), dateCol(), col('kind', '类型'), numCol('limitPrice', '限制价'), col('firstSealAt', '首次封板', 'datetime'), col('lastSealAt', '最后封板', 'datetime'), numCol('openCount', '开板次数'), numCol('streakDays', '连板数'), col('reason', '原因'), sourceCol(), ingestedCol()],
  },
  {
    key: 'lhb_stock', label: '龙虎榜个股', category: '榜单与情绪', description: '交易所异动个股龙虎榜及买卖金额',
    delegate: 'lhbStock', idFields: ['id'], defaultOrder: order('date'), codeField: 'stockCode', dateField: 'date', sourceField: 'market', searchFields: ['code', 'name', 'reason'], ingestionDatasets: ['lhb_stock'],
    columns: [idCol('id', 'number'), codeCol(), col('code', '裸代码'), col('name', '名称'), col('market', '市场'), dateCol(), numCol('closePrice', '收盘价'), numCol('changePct', '涨跌幅%'), decimalCol('amount', '成交额'), col('reason', '上榜原因'), col('tradeId', '榜单ID'), decimalCol('buyAmt', '买入额'), decimalCol('sellAmt', '卖出额'), decimalCol('netAmt', '净买额')],
  },
  {
    key: 'lhb_seat', label: '龙虎榜席位', category: '榜单与情绪', description: '个股榜单买卖前五席位明细',
    delegate: 'lhbSeat', idFields: ['id'], defaultOrder: order('date'), codeField: 'stockCode', dateField: 'date', searchFields: ['code', 'deptName', 'tradeId'], ingestionDatasets: ['lhb_stock'],
    columns: [idCol('id', 'number'), codeCol(), col('code', '席位代码'), dateCol(), col('tradeId', '榜单ID'), col('direction', '方向'), numCol('rank', '排名'), col('deptName', '营业部'), decimalCol('buy', '买入额'), decimalCol('sell', '卖出额'), decimalCol('net', '净买额')],
  },
  {
    key: 'seat_dict', label: '席位字典', category: '榜单与情绪', description: '标准席位与人工确认的游资标签',
    delegate: 'seatDict', idFields: ['code'], defaultOrder: order('code', 'asc'), searchFields: ['code', 'name'], ingestionDatasets: ['lhb_stock'],
    columns: [col('code', '代码'), col('name', '名称'), boolCol('isHotMoney', '游资标签'), jsonCol('tags', '标签'), createdCol(), updatedCol()],
  },
  {
    key: 'seat_alias', label: '席位列名', category: '榜单与情绪', description: '席位历史名称和别名',
    delegate: 'seatAlias', idFields: ['id'], defaultOrder: order('createdAt'), searchFields: ['seatCode', 'alias'], ingestionDatasets: ['lhb_stock'],
    columns: [idCol(), col('seatCode', '席位代码'), col('alias', '别名'), createdCol()],
  },
  {
    key: 'lhb_player_daily', label: '席位画像日表', category: '榜单与情绪', description: '按窗口和公式版本重建的席位统计',
    delegate: 'lhbPlayerDaily', idFields: ['seatCode', 'date', 'windowDays'], defaultOrder: order('date'), dateField: 'date', searchFields: ['seatCode'], ingestionDatasets: ['lhb_player_daily'],
    columns: [col('seatCode', '席位代码'), dateCol(), numCol('appearances', '上榜次数'), decimalCol('buyAmt', '买入额'), decimalCol('sellAmt', '卖出额'), decimalCol('netAmt', '净买额'), numCol('winRate', '次日胜率'), numCol('windowDays', '窗口天数'), col('formulaVersion', '公式版本')],
  },
  {
    key: 'market_emotion_daily', label: '市场情绪日表', category: '榜单与情绪', description: '市场宽度、涨跌停、成交额与情绪分',
    delegate: 'marketEmotionDaily', idFields: ['date'], defaultOrder: order('date'), dateField: 'date', ingestionDatasets: ['market_emotion_daily'],
    columns: [dateCol(), numCol('advancing', '上涨家数'), numCol('declining', '下跌家数'), numCol('unchanged', '平盘家数'), numCol('limitUp', '涨停数'), numCol('limitDown', '跌停数'), numCol('brokenLimit', '炸板数'), numCol('maxStreak', '最高连板'), decimalCol('totalAmount', '总成交额'), numCol('medianChangePct', '中位涨跌幅'), numCol('score', '情绪分'), col('formulaVersion', '公式版本'), col('inputWatermark', '输入水印'), createdCol()],
  },
  {
    key: 'financial_report', label: '财报版本', category: '财务与公告', description: '按报告期、公告时间和修订保存的财务报告版本',
    delegate: 'financialReport', idFields: ['id'], defaultOrder: order('announcedAt'), codeField: 'stockCode', dateField: 'announcedAt', sourceField: 'source', searchFields: ['reportType', 'rawHash'], ingestionDatasets: ['financial_report'],
    columns: [idCol(), codeCol(), col('reportPeriod', '报告期', 'date'), col('announcedAt', '公告时间', 'datetime'), col('reportType', '报告类型'), numCol('revision', '修订号'), sourceCol(), col('currency', '币种'), col('rawHash', '原始哈希'), createdCol()],
  },
  {
    key: 'financial_fact', label: '财务事实', category: '财务与公告', description: '三大报表和指标长表，保留单位与合并口径',
    delegate: 'financialFact', idFields: ['id'], defaultOrder: order('id'), searchFields: ['metric', 'statement'], ingestionDatasets: ['financial_report'],
    relations: { report: { select: { stockCode: true, reportPeriod: true, announcedAt: true, source: true } } },
    codeWhere: code => ({ report: { stockCode: { contains: code } } }),
    dateWhere: (from, to) => ({ report: { announcedAt: dateRange(from, to) } }),
    sourceWhere: source => ({ report: { source } }), mapRow: flatten('report'),
    columns: [idCol('id', 'bigint'), col('reportId', '报告ID'), col('report_stockCode', '股票代码', 'string', { select: false }), col('report_reportPeriod', '报告期', 'date', { select: false }), col('report_announcedAt', '公告时间', 'datetime', { select: false }), col('statement', '报表'), col('metric', '指标'), decimalCol('value', '数值'), col('unit', '单位'), col('scope', '口径'), col('report_source', '数据源', 'string', { select: false })],
  },
  {
    key: 'announcement', label: '公告', category: '财务与公告', description: '公告元数据、正文哈希和个股关联',
    delegate: 'announcement', idFields: ['id'], defaultOrder: order('publishedAt'), dateField: 'publishedAt', sourceField: 'source', searchFields: ['title', 'externalId'], ingestionDatasets: ['announcement'], codeWhere: relationCode('stocks'),
    columns: [idCol('id', 'number'), sourceCol(), col('externalId', '外部ID'), col('title', '标题'), col('url', '链接'), col('publishedAt', '披露时间', 'datetime'), col('payloadHash', '正文哈希'), createdCol()],
  },
  {
    key: 'announcement_stock', label: '公告个股关联', category: '财务与公告', description: '公告与 fullCode 的多对多关联',
    delegate: 'announcementStock', idFields: ['id'], defaultOrder: order('id'), codeField: 'stockCode', searchFields: ['stockCode'], ingestionDatasets: ['announcement'],
    relations: { announcement: { select: { title: true, publishedAt: true, source: true } } },
    dateWhere: (from, to) => ({ announcement: { publishedAt: dateRange(from, to) } }),
    sourceWhere: source => ({ announcement: { source } }), mapRow: flatten('announcement'),
    columns: [idCol('id', 'number'), col('announcementId', '公告ID', 'number'), codeCol(), col('announcement_title', '公告标题', 'string', { select: false }), col('announcement_publishedAt', '披露时间', 'datetime', { select: false }), col('announcement_source', '数据源', 'string', { select: false })],
  },
  {
    key: 'news_flash', label: '快讯', category: '资讯与智能数据', description: '见闻、选股宝等来源的快讯与股票关联',
    delegate: 'newsFlash', idFields: ['id'], defaultOrder: order('publishedAt'), dateField: 'publishedAt', sourceField: 'source', searchFields: ['title', 'content', 'externalId'], ingestionDatasets: ['news_flash'], codeWhere: relationCode('newsStocks'),
    relations: { newsStocks: { select: { stockCode: true } } },
    mapRow: row => ({ ...row, stockCodes: Array.isArray(row.newsStocks) ? (row.newsStocks as Row[]).map(item => item.stockCode).join(',') : '' }),
    columns: [idCol('id', 'number'), sourceCol(), col('externalId', '外部ID'), col('title', '标题'), col('content', '内容'), col('publishedAt', '发布时间', 'datetime'), col('stockCodes', '关联股票', 'string', { select: false })],
  },
  {
    key: 'news_stock', label: '快讯个股关联', category: '资讯与智能数据', description: '快讯与个股的关联及命中关键词',
    delegate: 'newsStock', idFields: ['id'], defaultOrder: order('id'), codeField: 'stockCode', searchFields: ['stockCode', 'keyword'], ingestionDatasets: ['news_flash'],
    relations: { news: { select: { title: true, publishedAt: true, source: true } } },
    dateWhere: (from, to) => ({ news: { publishedAt: dateRange(from, to) } }), sourceWhere: source => ({ news: { source } }), mapRow: flatten('news'),
    columns: [idCol('id', 'number'), col('newsId', '快讯ID', 'number'), codeCol(), col('keyword', '命中词'), col('news_title', '快讯标题', 'string', { select: false }), col('news_publishedAt', '发布时间', 'datetime', { select: false }), col('news_source', '数据源', 'string', { select: false })],
  },
  {
    key: 'search_result', label: '搜索结果', category: '资讯与智能数据', description: '搜索提供方、查询词、URL 与摘要留痕',
    delegate: 'searchResult', idFields: ['id'], defaultOrder: order('searchedAt'), dateField: 'searchedAt', sourceField: 'provider', searchFields: ['query', 'title', 'url'], ingestionDatasets: ['search_result'],
    columns: [idCol('id', 'bigint'), col('provider', '提供方'), col('query', '查询词'), col('resultHash', '结果哈希'), col('url', 'URL'), col('title', '标题'), col('snippet', '摘要'), numCol('rank', '排名'), col('searchedAt', '搜索时间', 'datetime')],
  },
  {
    key: 'ai_query_log', label: 'AI查询日志', category: '资讯与智能数据', description: 'AI 查询参数、配额、耗时和安全响应摘要',
    delegate: 'aiQueryLog', idFields: ['id'], defaultOrder: order('createdAt'), dateField: 'createdAt', sourceField: 'provider', searchFields: ['query', 'status'], ingestionDatasets: ['ai_query'],
    columns: [idCol(), col('provider', '提供方'), col('query', '查询词'), jsonCol('normalizedParams', '标准化参数'), jsonCol('response', '响应摘要'), numCol('quotaUsed', '配额用量'), numCol('latencyMs', '耗时ms'), col('status', '状态'), col('error', '错误'), createdCol()],
  },
  {
    key: 'stock_signal', label: '放量信号', category: '派生数据', description: '自动计算或外部导入的每日量价信号',
    delegate: 'stockSignal', idFields: ['id'], defaultOrder: order('date'), codeField: 'stockCode', dateField: 'date', searchFields: ['type'], ingestionDatasets: ['stock_signal'],
    columns: [idCol('id', 'number'), codeCol(), dateCol(), col('type', '类型'), col('detail', '详情', 'json', { summary: true })],
  },
  {
    key: 'strategy_candidate', label: '策略候选记录', category: '派生数据', description: '独立保存的每日候选结果，不与回测成交混用',
    delegate: 'strategyCandidate', idFields: ['id'], defaultOrder: order('generatedAt'), codeField: 'stockCode', dateField: 'generatedAt', searchFields: ['strategyKey', 'strategyVersion'], ingestionDatasets: ['strategy_candidate'],
    columns: [idCol(), col('userId', '用户ID'), codeCol(), col('strategyKey', '策略Key'), col('strategyVersion', '策略版本'), numCol('score', '评分'), jsonCol('detail', '详情'), col('generatedAt', '生成时间', 'datetime')],
  },
  {
    key: 'ingestion_run', label: '采集运行', category: '治理与血缘', description: '采集参数、水位、请求数、读写拒绝行数与状态',
    delegate: 'ingestionRun', idFields: ['id'], defaultOrder: order('startedAt'), dateField: 'startedAt', sourceField: 'source', searchFields: ['dataset', 'status', 'message'],
    columns: [idCol(), col('cronRunId', 'Cron运行ID', 'number'), sourceCol(), col('dataset', '数据集'), jsonCol('parameters', '参数'), jsonCol('cursorBefore', '读取前水位'), jsonCol('cursorAfter', '读取后水位'), numCol('requestCount', '请求数'), numCol('rowsRead', '读取行数'), numCol('rowsWritten', '写入行数'), numCol('rowsRejected', '拒绝行数'), col('status', '状态'), col('message', '消息'), col('startedAt', '开始时间', 'datetime'), col('finishedAt', '结束时间', 'datetime')],
  },
  {
    key: 'ingestion_cursor', label: '采集水位', category: '治理与血缘', description: '按数据源、数据集和分区保存的增量游标',
    delegate: 'ingestionCursor', idFields: ['source', 'dataset', 'partitionKey'], defaultOrder: order('updatedAt'), sourceField: 'source', searchFields: ['dataset', 'partitionKey'],
    columns: [sourceCol(), col('dataset', '数据集'), col('partitionKey', '分区'), jsonCol('cursor', '水位'), updatedCol()],
  },
  {
    key: 'raw_payload', label: '原始响应', category: '治理与血缘', description: '原始响应元数据、哈希和截断脱敏摘要',
    delegate: 'rawPayload', idFields: ['id'], defaultOrder: order('ingestedAt'), dateField: 'ingestedAt', sourceField: 'source', searchFields: ['dataset', 'externalId', 'payloadHash'],
    columns: [idCol(), col('runId', '运行ID'), sourceCol(), col('dataset', '数据集'), col('externalId', '外部ID'), col('payloadHash', '响应哈希'), col('storageUri', '存储URI'), col('schemaVersion', '结构版本'), col('sourcePublishedAt', '源发布时间', 'datetime'), ingestedCol(), jsonCol('payload', '安全摘要')],
  },
  {
    key: 'data_quality_issue', label: '数据质量异常', category: '治理与血缘', description: '完整性、合法性和一致性规则异常',
    delegate: 'dataQualityIssue', idFields: ['id'], defaultOrder: order('createdAt'), dateField: 'createdAt', searchFields: ['ruleKey', 'entityType', 'entityKey', 'severity', 'status'],
    columns: [idCol(), col('runId', '运行ID'), col('ruleKey', '规则'), col('entityType', '实体类型'), col('entityKey', '实体键'), col('tradeDate', '交易日期', 'date'), col('severity', '严重级别'), col('status', '状态'), jsonCol('detail', '详情'), createdCol(), col('resolvedAt', '解决时间', 'datetime')],
  },
  {
    key: 'cron_run', label: '定时任务运行', category: '治理与血缘', description: '定时任务触发方式、状态、消息和起止时间',
    delegate: 'cronRun', idFields: ['id'], defaultOrder: order('startedAt'), dateField: 'startedAt', searchFields: ['jobId', 'status', 'message'],
    columns: [idCol('id', 'number'), col('jobId', '任务ID'), col('trigger', '触发方式'), col('status', '状态'), col('message', '消息'), col('startedAt', '开始时间', 'datetime'), col('finishedAt', '结束时间', 'datetime')],
  },
];

const registry = new Map(DATASET_REGISTRY.map(item => [item.key, item]));

export function getDatasetDefinition(key: string): DatasetDefinition | null {
  return registry.get(key) ?? null;
}

export function getDatasetCatalog() {
  return DATASET_REGISTRY.map(({ key, label, category, description, columns, codeField, dateField, sourceField, searchFields }) => ({
    key, label, category, description,
    columns: columns.map(({ key: columnKey, label: columnLabel, type }) => ({ key: columnKey, label: columnLabel, type })),
    filters: { code: Boolean(codeField), date: Boolean(dateField), source: Boolean(sourceField), keyword: Boolean(searchFields?.length) },
  }));
}

function getPath(row: Row, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => value && typeof value === 'object' ? (value as Row)[key] : undefined, row);
}

export function dateRange(from?: string, to?: string): Where {
  const range: Where = {};
  if (from) range.gte = new Date(`${from}T00:00:00.000Z`);
  if (to) range.lt = new Date(new Date(`${to}T00:00:00.000Z`).getTime() + 86_400_000);
  return range;
}

function buildWhere(def: DatasetDefinition, filters: DatasetFilters): Where {
  const and: Where[] = [];
  if (def.baseWhere) and.push(def.baseWhere);
  if (filters.code) {
    if (def.codeWhere) and.push(def.codeWhere(filters.code));
    else if (def.codeField) and.push({ [def.codeField]: { contains: filters.code } });
  }
  if (filters.from || filters.to) {
    if (def.dateWhere) and.push(def.dateWhere(filters.from, filters.to));
    else if (def.dateField) and.push({ [def.dateField]: dateRange(filters.from, filters.to) });
  }
  if (filters.source) {
    if (def.sourceWhere) and.push(def.sourceWhere(filters.source));
    else if (def.sourceField) and.push({ [def.sourceField]: filters.source });
  }
  if (filters.keyword && def.searchFields?.length) {
    and.push({ OR: def.searchFields.map(field => ({ [field]: { contains: filters.keyword, mode: 'insensitive' } })) });
  }
  return and.length ? { AND: and } : {};
}

function buildSelect(def: DatasetDefinition, detail = false): Record<string, unknown> {
  const select: Record<string, unknown> = {};
  for (const key of def.idFields) select[key] = true;
  for (const column of def.columns) {
    if (column.select !== false && !column.key.includes('.')) select[column.source ?? column.key] = true;
    if (detail && column.summary && column.source && !column.source.includes('.')) select[column.source] = true;
  }
  return { ...select, ...(def.relations ?? {}) };
}

function delegateFor(def: DatasetDefinition): DatasetDelegate {
  const delegate = (prisma as unknown as Record<string, DatasetDelegate | undefined>)[def.delegate];
  if (!delegate) throw new Error(`数据集适配器未注册: ${def.delegate}`);
  return delegate;
}

const SENSITIVE_KEY = /(pass(word)?|secret|token|cookie|authorization|credential|api[_-]?key|session)/i;
const REDACTED = '[已脱敏]';

export function sanitizeJson(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[超过嵌套上限]';
  if (typeof value === 'string') return value.length > 1000 ? `${value.slice(0, 1000)}…` : value;
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return [...value.slice(0, 30).map(item => sanitizeJson(item, depth + 1)), ...(value.length > 30 ? [`… 共 ${value.length} 项`] : [])];
  if (typeof value === 'object') {
    const entries = Object.entries(value as Row);
    const output: Row = {};
    for (const [key, item] of entries.slice(0, 80)) output[key] = SENSITIVE_KEY.test(key) ? REDACTED : sanitizeJson(item, depth + 1);
    if (entries.length > 80) output.__truncated = `共 ${entries.length} 个字段`;
    return output;
  }
  return String(value);
}

export function serializeDatasetValue(value: unknown): unknown {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'object') {
    const maybeDecimal = value as { toString?: () => string; constructor?: { name?: string } };
    if (maybeDecimal.constructor?.name === 'Decimal' || maybeDecimal.constructor?.name === 'Decimal128') return value.toString();
  }
  return value;
}

function safeStorageUri(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  try {
    const url = new URL(value);
    for (const key of [...url.searchParams.keys()]) if (SENSITIVE_KEY.test(key)) url.searchParams.set(key, REDACTED);
    return url.toString();
  } catch {
    return value.replace(/([?&][^=]*(?:token|key|secret|signature|credential)[^=]*=)[^&]*/gi, `$1${REDACTED}`);
  }
}

function parseIdValue(def: DatasetDefinition, field: string, value: unknown): unknown {
  const type = def.columns.find(column => column.key === field)?.type ?? (field === 'id' ? 'string' : 'string');
  if (type === 'number') return Number(value);
  if (type === 'bigint') return BigInt(String(value));
  if (type === 'date' || type === 'datetime') return new Date(String(value));
  return value;
}

function rowId(def: DatasetDefinition, row: Row): string {
  return JSON.stringify(def.idFields.map(field => serializeDatasetValue(row[field])));
}

function idWhere(def: DatasetDefinition, encoded: string): Where {
  let values: unknown;
  try { values = JSON.parse(encoded); } catch { throw new Error('行ID格式不正确'); }
  if (!Array.isArray(values) || values.length !== def.idFields.length) throw new Error('行ID格式不正确');
  return { AND: def.idFields.map((field, index) => ({ [field]: parseIdValue(def, field, values[index]) })) };
}

function mapOutput(def: DatasetDefinition, input: Row, detail = false): Row {
  const row = def.mapRow?.(input) ?? input;
  const output: Row = { __id: rowId(def, input) };
  for (const column of def.columns) {
    let value = getPath(row, column.source ?? column.key);
    if (column.key === 'storageUri') value = safeStorageUri(value);
    if (column.summary) {
      const safe = sanitizeJson(value);
      const text = safe == null ? null : JSON.stringify(safe);
      output[column.key] = {
        available: value != null,
        bytes: text?.length ?? 0,
        keys: value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value as Row).slice(0, 80) : [],
        preview: text && text.length > 4000 ? `${text.slice(0, 4000)}…` : text,
        truncated: Boolean(text && text.length > 4000),
        detail,
      };
    } else {
      const serialized = serializeDatasetValue(value);
      output[column.key] = typeof serialized === 'string' && serialized.length > (detail ? 12000 : 1000)
        ? `${serialized.slice(0, detail ? 12000 : 1000)}…`
        : serialized;
    }
  }
  return output;
}

export async function listDatasetRows(def: DatasetDefinition, filters: DatasetFilters) {
  const where = buildWhere(def, filters);
  const delegate = delegateFor(def);
  const [total, rows] = await Promise.all([
    delegate.count({ where }),
    delegate.findMany({
      where, select: buildSelect(def), orderBy: def.defaultOrder,
      skip: (filters.page - 1) * filters.pageSize, take: filters.pageSize,
    }),
  ]);
  return { total, page: filters.page, pageSize: filters.pageSize, rows: rows.map(row => mapOutput(def, row)) };
}

export async function getDatasetRow(def: DatasetDefinition, id: string) {
  const row = await delegateFor(def).findFirst({ where: { AND: [buildWhere(def, { page: 1, pageSize: 1 }), idWhere(def, id)] }, select: buildSelect(def, true) });
  return row ? mapOutput(def, row, true) : null;
}

export async function getDatasetOverview(def: DatasetDefinition, filters: DatasetFilters) {
  const where = buildWhere(def, filters);
  const delegate = delegateFor(def);
  const aggregatePromise = def.dateField
    ? delegate.aggregate({ where, _max: { [def.dateField]: true } })
    : Promise.resolve(null);
  const stocksPromise = def.codeField
    ? delegate.findMany({ where, distinct: [def.codeField], select: { [def.codeField]: true } })
    : Promise.resolve(null);
  const ingestionPromise = def.ingestionDatasets?.length
    ? prisma.ingestionRun.findFirst({ where: { dataset: { in: def.ingestionDatasets }, status: 'success' }, orderBy: { finishedAt: 'desc' }, select: { finishedAt: true, source: true, dataset: true } })
    : Promise.resolve(null);
  const [total, aggregate, stockRows, latestIngestion] = await Promise.all([
    delegate.count({ where }), aggregatePromise, stocksPromise, ingestionPromise,
  ]);
  const latestDataDate = def.dateField && aggregate
    ? serializeDatasetValue(aggregate._max[def.dateField])
    : null;
  return {
    total, stockCount: stockRows?.length ?? null, latestDataDate,
    lastSuccessAt: latestIngestion?.finishedAt?.toISOString() ?? null,
    lastSuccessSource: latestIngestion?.source ?? null,
    lastSuccessDataset: latestIngestion?.dataset ?? null,
  };
}
