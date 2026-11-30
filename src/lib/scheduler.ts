// 定时任务调度（注册表模式）：每日收盘同步、盘中告警检查、快讯抓取
// - JOBS 注册全部任务（id/名称/说明/默认 cron/时区/handler）
// - startScheduler() 由 instrumentation.ts 的 register() 在 Node.js 运行时启动，
//   读 cron_job 覆盖表合并默认配置后逐个注册；用 globalThis 挂标记防止开发热重载重复注册
// - rescheduleJob()/triggerJob()/listJobs() 供 /api/cron 管理端点调用（仅 admin）
// - 每次执行落一条 cron_run 运行记录（running → success/failed + 耗时）；
//   运行记录写库失败只打日志，绝不影响任务本身

import cron, { type ScheduledTask } from 'node-cron';
import prisma from '@/lib/prisma';
import { syncDailyStocks, getBeijingDateStr } from '@/lib/jobs/sync-daily';
import { runVolumeSignalJob } from '@/lib/analysis/volume-signals';
import { runAlertCheckAll } from '@/lib/jobs/check-alerts';
import { syncNews } from '@/lib/jobs/sync-news';
import { syncLhb } from '@/lib/jobs/sync-lhb';
import { syncPlates, syncPlateStocks } from '@/lib/jobs/sync-plates';
import { syncSnapshot } from '@/lib/jobs/sync-snapshot';
import { syncFundamentals } from '@/lib/jobs/sync-fundamentals';
import { syncCalendar } from '@/lib/jobs/sync-calendar';
import { assertFinalDailyReady, isContinuousAuctionNow, isOpenTradingDay } from '@/lib/trading-calendar';
import { syncFundFlowWatchlist, syncFundFlowDaily } from '@/lib/jobs/sync-fund-flow';
import { syncValuation } from '@/lib/jobs/sync-valuation';
import { syncLimitPool } from '@/lib/jobs/sync-limit-pool';
import { syncAnnouncements } from '@/lib/jobs/sync-announcements';
import { syncCorporateActions } from '@/lib/jobs/sync-corporate-actions';
import { syncFinancialDisclosures } from '@/lib/jobs/sync-financial-disclosures';
import { buildMarketEmotion } from '@/lib/jobs/build-market-emotion';
import { buildLhbPlayer } from '@/lib/jobs/build-lhb-player';
import { syncInstruments } from '@/lib/jobs/sync-instruments';
import { runQualityCheck } from '@/lib/jobs/quality-check';
import { runRetentionCleanup } from '@/lib/jobs/retention-cleanup';
import { reconcileRecent } from '@/lib/jobs/reconcile-recent';
import { buildSectorScan } from '@/lib/jobs/build-sector-scan';
import { getLatestLhbDate } from '@/model/Lhb';
import { aggregateMinuteBars } from '@/model/Quote';
import { syncGlobalMarkets } from '@/lib/jobs/sync-global-markets';
import { buildAuctionBrief, buildDailyReview, runPremarketBrief } from '@/lib/jobs/build-briefs';
import { runDailyFactors } from '@/lib/jobs/factor-daily';

/* ---------- 任务定义 ---------- */

export interface JobDef {
  id: string;
  name: string;
  description: string;
  cron: string; // 默认 cron 表达式（可被 cron_job 表覆盖）
  timezone?: string; // 默认时区（不可覆盖）
  timeoutMs?: number; // 单任务超时；超时只标记失败，运行锁等 handler 真正结束后释放
  handler: () => Promise<void>;
}

// API 层用来映射状态码的错误类型
export class JobNotFoundError extends Error {
  constructor(id: string) {
    super(`任务不存在: ${id}`);
    this.name = 'JobNotFoundError';
  }
}

export class InvalidCronError extends Error {
  constructor(expression: string) {
    super(`cron 表达式非法: ${expression}`);
    this.name = 'InvalidCronError';
  }
}

export class JobRunningError extends Error {
  constructor(id: string) {
    super(`任务正在运行中: ${id}`);
    this.name = 'JobRunningError';
  }
}

// 当前北京时间（服务器时区可能不是东八区，统一换算）
const getBeijingNow = (): Date =>
  new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Shanghai' }));

// 收盘后任务链：日历 → 日线同步 → 日线完整性校验 → 告警检查
// 放量信号拆为 16:25 独立任务；上游失败不会用旧数据生成当日结果
async function runDailyCloseJobs(): Promise<void> {
  const today = getBeijingDateStr(getBeijingNow());
  if (!(await isOpenTradingDay(today))) {
    console.log(`[scheduler] ${today} 非交易日，跳过收盘任务链`);
    return;
  }
  console.log('[scheduler] syncDailyStocks started');
  const result = await syncDailyStocks();
  console.log(`[scheduler] syncDailyStocks finished: ${JSON.stringify(result)}`);
  await assertFinalDailyReady(today);

  console.log('[scheduler] runAlertCheck started');
  const alertResult = await runAlertCheckAll();
  console.log(`[scheduler] runAlertCheck finished: triggered=${alertResult.triggered} saved=${alertResult.saved}`);
}

async function runVolumeSignals(): Promise<void> {
  const date = today();
  if (!(await isOpenTradingDay(date))) return;
  await assertFinalDailyReady(date);
  console.log('[scheduler] runVolumeSignalJob started');
  const result = await runVolumeSignalJob(date);
  console.log(`[scheduler] runVolumeSignalJob finished: ${JSON.stringify(result)}`);
}

// 盘中告警检查：仅 9:30–15:00（北京时间）之间执行
async function runIntradayAlertCheck(): Promise<void> {
  if (!(await isContinuousAuctionNow())) return;
  try {
    console.log('[scheduler] intraday runAlertCheck started');
    const result = await runAlertCheckAll();
    console.log(`[scheduler] intraday runAlertCheck finished: triggered=${result.triggered} saved=${result.saved}`);
  } catch (error) {
    console.error('[scheduler] intraday runAlertCheck failed:', error);
  }
}

let lastNewsExecution = 0;

async function runSyncNews(): Promise<void> {
  const offPeak = getBeijingNow().getHours() < 7;
  const interval = offPeak ? 60_000 : 15_000;
  if (Date.now() - lastNewsExecution < interval) return;
  lastNewsExecution = Date.now();
  try {
    console.log('[scheduler] syncNews started');
    const result = await syncNews();
    console.log(`[scheduler] syncNews finished: ${JSON.stringify(result)}`);
  } catch (error) {
    console.error('[scheduler] syncNews failed:', error);
  }
}

async function runSyncLhb(): Promise<void> {
  try {
    console.log('[scheduler] syncLhb started');
    const result = await syncLhb();
    console.log(`[scheduler] syncLhb finished: ${JSON.stringify(result)}`);
  } catch (error) {
    console.error('[scheduler] syncLhb failed:', error);
  }
}

async function runSyncLhbNextDay(): Promise<void> {
  const latest = await getLatestLhbDate();
  if (!latest) return runSyncLhb();
  const date = latest.toISOString().slice(0, 10);
  console.log(`[scheduler] syncLhb next-day reconciliation started: ${date}`);
  const result = await syncLhb(date);
  console.log(`[scheduler] syncLhb next-day reconciliation finished: ${JSON.stringify(result)}`);
}

async function runSyncPlates(): Promise<void> {
  try {
    const result = await syncPlates();
    if (result.refreshed.length > 0 || result.failed.length > 0) {
      console.log(`[scheduler] syncPlates finished: ${JSON.stringify(result)}`);
    }
  } catch (error) {
    console.error('[scheduler] syncPlates failed:', error);
  }
}

async function runSyncSnapshot(): Promise<void> {
  try {
    const result = await syncSnapshot();
    if (result.watched > 0) {
      console.log(`[scheduler] syncSnapshot finished: ${JSON.stringify(result)}`);
    }
  } catch (error) {
    console.error('[scheduler] syncSnapshot failed:', error);
  }
}

async function runSyncFundamentals(): Promise<void> {
  try {
    console.log('[scheduler] syncFundamentals started');
    const result = await syncFundamentals();
    console.log(`[scheduler] syncFundamentals finished: ${JSON.stringify(result)}`);
  } catch (error) {
    console.error('[scheduler] syncFundamentals failed:', error);
  }
}

async function runSyncPlateStocks(): Promise<void> {
  try {
    console.log('[scheduler] syncPlateStocks started');
    const result = await syncPlateStocks();
    console.log(`[scheduler] syncPlateStocks finished: ${JSON.stringify(result)}`);
  } catch (error) {
    console.error('[scheduler] syncPlateStocks failed:', error);
  }
}

async function runSyncCalendar(): Promise<void> {
  console.log('[scheduler] syncCalendar started');
  const result = await syncCalendar();
  console.log(`[scheduler] syncCalendar finished: ${JSON.stringify(result)}`);
}

const loggedJob = (name: string, job: () => Promise<unknown>) => async (): Promise<void> => {
  console.log(`[scheduler] ${name} started`);
  const result = await job();
  console.log(`[scheduler] ${name} finished: ${JSON.stringify(result)}`);
};

const today = () => getBeijingDateStr(getBeijingNow());

// 任务注册表：id 即 cron_job / cron_run 表里的外键
export const JOBS: JobDef[] = [
  {
    id: 'sync-calendar',
    name: '交易日历同步',
    description: '上交所官方休市安排 + 指数日线校验（每周日 03:00）',
    cron: '0 3 * * 0',
    timezone: 'Asia/Shanghai',
    handler: runSyncCalendar,
  },
  {
    id: 'daily-close',
    name: '收盘同步与告警',
    description: '全市场原始日线同步 → 完整性校验 → 告警检查（16:05 交易日）',
    cron: '5 16 * * 1-5',
    timezone: 'Asia/Shanghai',
    timeoutMs: 45 * 60 * 1000,
    handler: runDailyCloseJobs,
  },
  {
    id: 'run-volume-signals',
    name: '放量信号计算',
    description: '日线最终确认后计算放量信号（16:25 交易日；覆盖率不足则跳过）',
    cron: '25 16 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: runVolumeSignals,
  },
  {
    id: 'intraday-alerts',
    name: '盘中告警检查',
    description: '盘中每 5 分钟检查自选股告警（函数内卡 9:30-15:00）',
    cron: '*/5 9-15 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: runIntradayAlertCheck,
  },
  {
    id: 'sync-news',
    name: '快讯同步',
    description: '每 15 秒轮询启用的资讯源抓取快讯，提取关键词匹配个股落库',
    cron: '*/15 * * * * *',
    timezone: 'Asia/Shanghai',
    handler: runSyncNews,
  },
  {
    id: 'sync-lhb',
    name: '龙虎榜同步',
    description: '东财龙虎榜个股榜单+席位明细（17:30 周一~周五）',
    cron: '30 17 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: runSyncLhb,
  },
  {
    id: 'sync-plates',
    name: '板块行情缓存',
    description: '行业/题材/板块涨跌幅榜写 plate_cache（每分钟，函数内卡 9:30-15:00）',
    cron: '* 9-15 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: runSyncPlates,
  },
  {
    id: 'sync-snapshot',
    name: '盘中快照同步',
    description: '关注股每 10 秒刷新兼容表并追加 quote_snapshot（竞价/连续竞价，午休跳过）；全市场原始日线由 daily-close 16:05 同步',
    cron: '*/10 * 9-15 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: runSyncSnapshot,
  },
  {
    id: 'sync-fundamentals',
    name: '基本面回填',
    description: '东财 F10 市值/主营/财务指标慢速回填 stock_dict（20:00 周一~周五）',
    cron: '0 20 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: runSyncFundamentals,
  },
  {
    id: 'sync-plate-stocks',
    name: '板块成分同步',
    description: '板块清单落 plate 表 + 成分股落 plate_stock（9:20 周一~周五盘前）',
    cron: '20 9 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: runSyncPlateStocks,
  },
  {
    id: 'sync-fund-flow-watchlist',
    name: '关注股资金流',
    description: '关注股每 5 分钟资金流快照；非连续竞价时段自动跳过',
    cron: '*/5 9-15 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('syncFundFlowWatchlist', syncFundFlowWatchlist),
  },
  {
    id: 'sync-fund-flow-daily',
    name: '全市场日资金流',
    description: '收盘后全市场个股资金流（16:10 交易日）',
    cron: '10 16 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('syncFundFlowDaily', () => syncFundFlowDaily()),
  },
  {
    id: 'sync-fund-flow-daily-late',
    name: '日资金流补验',
    description: '晚间补验全市场个股资金流（21:00 交易日）',
    cron: '0 21 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('syncFundFlowDaily:late', () => syncFundFlowDaily()),
  },
  {
    id: 'sync-valuation',
    name: '每日估值同步',
    description: 'PE/PB/股本/市值按日落 valuation_daily（16:15 交易日）',
    cron: '15 16 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('syncValuation', () => syncValuation()),
  },
  {
    id: 'sync-limit-pool',
    name: '涨跌停池同步',
    description: '涨停/跌停/炸板事件与当日状态（交易时段每分钟）',
    cron: '* 9-15 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('syncLimitPool', () => syncLimitPool()),
  },
  {
    id: 'finalize-limit-pool',
    name: '涨跌停池收盘确认',
    description: '收盘后最终确认涨跌停与炸板状态（16:10 交易日）',
    cron: '10 16 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('syncLimitPool:final', () => syncLimitPool()),
  },
  {
    id: 'sync-announcements',
    name: '公告晚间增量同步',
    description: '披露高峰每分钟增量抓取公告并关联个股（16:00–23:59）',
    cron: '* 16-23 * * *',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('syncAnnouncements', syncAnnouncements),
  },
  {
    id: 'sync-announcements-day',
    name: '公告日间增量同步',
    description: '非披露高峰每 5 分钟增量抓取公告（00:00–15:59）',
    cron: '*/5 0-15 * * *',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('syncAnnouncements:day', syncAnnouncements),
  },
  {
    id: 'sync-corporate-actions',
    name: '公司行动同步',
    description: '分红送转与公司行动；变更后重建复权因子（每日 18:00）',
    cron: '0 18 * * *',
    timezone: 'Asia/Shanghai',
    timeoutMs: 45 * 60 * 1000,
    handler: loggedJob('syncCorporateActions', syncCorporateActions),
  },
  {
    id: 'sync-financial-disclosures',
    name: '财报披露晚间同步',
    description: '财报指标与三大报表按版本增量保存（17:00–23:59 每 30 分钟）',
    cron: '*/30 17-23 * * *',
    timezone: 'Asia/Shanghai',
    timeoutMs: 45 * 60 * 1000,
    handler: loggedJob('syncFinancialDisclosures', () => syncFinancialDisclosures()),
  },
  {
    id: 'sync-financial-disclosures-day',
    name: '财报披露日间同步',
    description: '财报指标与三大报表按版本增量保存（白天每 2 小时）',
    cron: '0 0-16/2 * * *',
    timezone: 'Asia/Shanghai',
    timeoutMs: 45 * 60 * 1000,
    handler: loggedJob('syncFinancialDisclosures:day', () => syncFinancialDisclosures()),
  },
  {
    id: 'build-market-emotion',
    name: '市场情绪计算',
    description: '由最终日线和涨跌停池计算市场宽度与情绪分（16:20 交易日）',
    cron: '20 16 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('buildMarketEmotion', () => buildMarketEmotion(today())),
  },
  {
    id: 'build-lhb-player',
    name: '龙虎榜席位画像',
    description: '汇总席位买卖额与近 20 日次日胜率（21:40 交易日）',
    cron: '40 21 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('buildLhbPlayer', () => buildLhbPlayer(today())),
  },
  {
    id: 'sync-lhb-evening-retry',
    name: '龙虎榜晚间补验',
    description: '处理榜单延迟与修订（18:30、21:30 两个任务之一）',
    cron: '30 18 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: runSyncLhb,
  },
  {
    id: 'sync-lhb-night-retry',
    name: '龙虎榜夜间补验',
    description: '处理榜单延迟与修订（21:30 交易日）',
    cron: '30 21 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: runSyncLhb,
  },
  {
    id: 'sync-lhb-next-day-check',
    name: '龙虎榜次日对账',
    description: '次日 09:00 对账最近交易日榜单；空响应不覆盖旧数据',
    cron: '0 9 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: runSyncLhbNextDay,
  },
  {
    id: 'sync-instruments',
    name: '证券主数据同步',
    description: '证券清单、状态历史与各源代码映射（08:30、16:00 两个任务之一）',
    cron: '30 8 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('syncInstruments', syncInstruments),
  },
  {
    id: 'sync-instruments-close',
    name: '证券主数据收盘对账',
    description: '收盘后证券清单与状态历史对账（16:00 交易日）',
    cron: '0 16 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('syncInstruments:close', syncInstruments),
  },
  {
    id: 'build-sector-scan',
    name: '板块收盘扫描',
    description: '由当日板块行情生成收盘强度与资金流快照（17:45 交易日）',
    cron: '45 17 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('buildSectorScan', () => buildSectorScan(today())),
  },
  {
    id: 'factor-daily',
    name: '每日因子计算',
    description: '最终日线与严重质量门槛通过后计算启用且有显式股票池的因子（16:35 交易日）',
    cron: '35 16 * * 1-5',
    timezone: 'Asia/Shanghai',
    timeoutMs: 2 * 60 * 60 * 1000,
    handler: loggedJob('runDailyFactors', () => runDailyFactors(today())),
  },
  {
    id: 'quality-check-close',
    name: '收盘数据质量检查',
    description: '完整性、OHLC、单位、复权因子和兼容表价格对账（16:30 交易日）',
    cron: '30 16 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('runQualityCheck', () => runQualityCheck(today())),
  },
  {
    id: 'quality-check-night',
    name: '晚间数据质量检查',
    description: '晚间复核完整性与数据一致性（22:30 交易日）',
    cron: '30 22 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('runQualityCheck:night', () => runQualityCheck(today())),
  },
  {
    id: 'reconcile-recent',
    name: '最近交易日全量对账',
    description: '重拉最近 20 个交易日行情、资金流、龙虎榜并检查财报修订（每周日 02:00）',
    cron: '0 2 * * 0',
    timezone: 'Asia/Shanghai',
    timeoutMs: 2 * 60 * 60 * 1000,
    handler: loggedJob('reconcileRecent', reconcileRecent),
  },
  {
    id: 'sync-plate-stocks-weekly',
    name: '板块成分每周对账',
    description: '每周日 04:00 复核板块与成分股生效历史',
    cron: '0 4 * * 0',
    timezone: 'Asia/Shanghai',
    handler: runSyncPlateStocks,
  },
  {
    id: 'retention-cleanup',
    name: '数据保留期清理',
    description: '清理过期快照、原始响应和运行日志（每日 04:00）',
    cron: '0 4 * * *',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('runRetentionCleanup', runRetentionCleanup),
  },
  {
    id: 'aggregate-1m',
    name: '关注股分钟线聚合',
    description: '由 10 秒快照本地聚合 1 分钟 OHLCV，不新增第三方请求',
    cron: '* 9-15 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('aggregateMinuteBars', () => aggregateMinuteBars()),
  },
  {
    id: 'sync-global-markets',
    name: '全球市场盘前同步',
    description: '按 GLOBAL_MARKET_SYMBOLS 配置采集全球指数；未配置时跳过（07:00）',
    cron: '0 7 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('syncGlobalMarkets', syncGlobalMarkets),
  },
  {
    id: 'build-premarket-brief',
    name: '盘前简报',
    description: '汇总隔夜全球行情、公告和快讯（交易日 08:30）',
    cron: '30 8 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('runPremarketBrief', () => runPremarketBrief(today())),
  },
  {
    id: 'build-auction-brief',
    name: '竞价快报',
    description: '汇总 09:15–09:27 关注股竞价快照；无快照时明确标记未启用',
    cron: '27 9 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('buildAuctionBrief', () => buildAuctionBrief(today())),
  },
  {
    id: 'build-daily-review',
    name: '每日复盘',
    description: '汇总情绪、板块、龙虎榜、公告与快讯（交易日 19:00）',
    cron: '0 19 * * 1-5',
    timezone: 'Asia/Shanghai',
    handler: loggedJob('buildDailyReview', () => buildDailyReview(today())),
  },
];

/* ---------- 模块级运行状态 ---------- */

// 已注册的调度句柄（jobId → ScheduledTask），reschedule 时先销毁旧任务
const scheduledTasks = new Map<string, ScheduledTask>();

// 手动触发的运行互斥（单进程）：先查 cron_run 再插行存在竞态，
// 两个并发请求可能都查到「无运行中」，用内存 Set 兜底
const runningJobs = new Set<string>();

/* ---------- 运行记录 ---------- */

// 单任务默认最长执行时间。超时只标记 failed，不能取消 JS handler；
// 运行记录不会被迟到完成覆盖，运行锁则等 handler 真正 settle 后才释放，防止重入
const JOB_TIMEOUT_MS = 30 * 60 * 1000;

// 执行 handler 并落运行记录；runId 已传时复用该行（手动触发已先建好 running 行），
// 否则这里先建（自动调度）。任何一步写库失败只 console.error，不影响任务本身
async function executeJob(job: JobDef, trigger: 'auto' | 'manual', runId?: number): Promise<void> {
  let id = runId ?? null;
  if (id === null) {
    try {
      const run = await prisma.cronRun.create({
        data: { jobId: job.id, trigger, status: 'running' },
      });
      id = run.id;
    } catch (error) {
      console.error(`[scheduler] 运行记录创建失败（${job.id}），任务照常执行:`, error);
    }
  }

  const finish = async (status: 'success' | 'failed', message?: string): Promise<void> => {
    if (id === null) return;
    try {
      // updateMany + status='running' 守卫：超时已标 failed 后，迟到的 handler 完成不再覆盖
      await prisma.cronRun.updateMany({
        where: { id, status: 'running' },
        data: { status, message: message ?? null, finishedAt: new Date() },
      });
    } catch (error) {
      console.error(`[scheduler] 运行记录更新失败（${job.id}#${id}）:`, error);
    }
  };

  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutMs = job.timeoutMs ?? JOB_TIMEOUT_MS;
  try {
    const handlerPromise = job.handler();
    const outcome = await Promise.race([
      handlerPromise.then(() => 'done' as const),
      new Promise<'timeout'>(resolve => {
        timer = setTimeout(() => resolve('timeout'), timeoutMs);
      }),
    ]);
    if (outcome === 'timeout') {
      console.error(`[scheduler] 任务执行超时（${job.id}，>${timeoutMs / 60000} 分钟）`);
      await finish('failed', `执行超时（>${timeoutMs / 60000} 分钟）；底层调用未取消，运行锁保持到其实际结束`);
      await handlerPromise.catch(error => {
        console.error(`[scheduler] 超时任务 ${job.id} 最终执行失败:`, error);
      });
    } else {
      await finish('success');
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[scheduler] 任务执行失败（${job.id}）:`, error);
    await finish('failed', message.slice(0, 1000));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* ---------- 调度控制 ---------- */

// 按生效配置注册一个任务；enabled=false 时不排（配置仍会落库/返回）
function scheduleJob(job: JobDef, cronExpr: string, enabled: boolean): void {
  if (!enabled) {
    console.log(`[scheduler] ${job.id} 已停用，跳过注册`);
    return;
  }
  const task = cron.schedule(
    cronExpr,
    () => {
      if (runningJobs.has(job.id)) {
        console.warn(`[scheduler] ${job.id} 上一轮仍在运行，跳过本轮自动触发`);
        return;
      }
      runningJobs.add(job.id);
      void executeJob(job, 'auto').finally(() => {
        runningJobs.delete(job.id);
      });
    },
    job.timezone ? { timezone: job.timezone } : undefined,
  );
  scheduledTasks.set(job.id, task);
}

// 读取覆盖配置（cron_job 表只存被修改过的任务行）；查询失败返回空 Map，调用方按默认配置兜底
async function loadOverrides(): Promise<Map<string, { cron: string; enabled: boolean }>> {
  try {
    const rows = await prisma.cronJob.findMany();
    return new Map(rows.map((r) => [r.id, { cron: r.cron, enabled: r.enabled }]));
  } catch (error) {
    console.error('[scheduler] 读取 cron_job 覆盖配置失败，按默认配置处理:', error);
    return new Map();
  }
}

// 进程重启时遗留的 running 记录一律标记失败：重启意味着 handler 已中断，
// 不清理的话僵尸 running 会让列表永远显示「运行中」、手动触发永远 409
async function cleanupStaleRuns(): Promise<void> {
  try {
    const stale = await prisma.cronRun.updateMany({
      where: { status: 'running' },
      data: { status: 'failed', message: '进程重启，运行中断', finishedAt: new Date() },
    });
    if (stale.count > 0) {
      console.log(`[scheduler] 已清理 ${stale.count} 条中断的运行记录`);
    }
  } catch (error) {
    console.error('[scheduler] 清理中断运行记录失败:', error);
  }
}

// 启动调度：合并覆盖配置后逐个注册。永不抛出（instrumentation 调用方不 await）
export async function startScheduler(): Promise<void> {
  if (process.env.SCHEDULER_DISABLED === 'true') {
    console.log('[scheduler] SCHEDULER_DISABLED=true，跳过任务注册');
    return;
  }
  const g = globalThis as unknown as { __oriolesSchedulerStarted?: boolean };
  if (g.__oriolesSchedulerStarted) return;
  g.__oriolesSchedulerStarted = true;

  try {
    await cleanupStaleRuns();
    const overrides = await loadOverrides();
    for (const job of JOBS) {
      const o = overrides.get(job.id);
      scheduleJob(job, o?.cron ?? job.cron, o?.enabled ?? true);
    }
    console.log(`[scheduler] 定时任务已注册：${JOBS.map((j) => j.id).join(', ')}`);
  } catch (error) {
    console.error('[scheduler] 定时任务注册失败:', error);
  }
}

// 修改任务配置：校验表达式 → 销毁旧任务 → 按新配置重新调度（enabled=false 则不排）→ upsert 覆盖行
export async function rescheduleJob(id: string, cronExpr: string, enabled: boolean): Promise<void> {
  const job = JOBS.find((j) => j.id === id);
  if (!job) throw new JobNotFoundError(id);
  if (!cron.validate(cronExpr)) throw new InvalidCronError(cronExpr);

  const old = scheduledTasks.get(id);
  if (old) {
    await old.stop();
    await old.destroy();
    scheduledTasks.delete(id);
  }
  scheduleJob(job, cronExpr, enabled);
  await prisma.cronJob.upsert({
    where: { id },
    create: { id, cron: cronExpr, enabled },
    update: { cron: cronExpr, enabled },
  });
  console.log(`[scheduler] ${id} 已重新调度：cron="${cronExpr}" enabled=${enabled}`);
}

// 手动触发：已在运行中（内存互斥或 cron_run 存在 running 行）则拒绝；
// 先建 running 行拿到 runId，再异步执行 handler（不 await）
export async function triggerJob(id: string): Promise<number> {
  const job = JOBS.find((j) => j.id === id);
  if (!job) throw new JobNotFoundError(id);
  if (runningJobs.has(id)) throw new JobRunningError(id);
  const running = await prisma.cronRun.findFirst({
    where: { jobId: id, status: 'running' },
    select: { id: true },
  });
  if (running) throw new JobRunningError(id);

  runningJobs.add(id);
  try {
    const run = await prisma.cronRun.create({
      data: { jobId: id, trigger: 'manual', status: 'running' },
    });
    void (async () => {
      try {
        await executeJob(job, 'manual', run.id);
      } finally {
        runningJobs.delete(id);
      }
    })();
    return run.id;
  } catch (error) {
    runningJobs.delete(id);
    throw error;
  }
}

/* ---------- 状态查询 ---------- */

export interface JobRunInfo {
  id: number;
  trigger: string;
  status: string;
  message: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface JobStatus {
  id: string;
  name: string;
  description: string;
  cron: string; // 生效的 cron（覆盖优先）
  defaultCron: string;
  timezone: string | null;
  enabled: boolean;
  running: boolean;
  lastRun: JobRunInfo | null;
}

// 注册表 + 生效配置 + 每 job 最近一条 cronRun + 是否运行中
export async function listJobs(): Promise<JobStatus[]> {
  const overrides = await loadOverrides();
  return Promise.all(
    JOBS.map(async (job) => {
      const o = overrides.get(job.id);
      let lastRun: JobRunInfo | null = null;
      let running = runningJobs.has(job.id);
      try {
        const row = await prisma.cronRun.findFirst({
          where: { jobId: job.id },
          orderBy: { startedAt: 'desc' },
        });
        if (row) {
          lastRun = {
            id: row.id,
            trigger: row.trigger,
            status: row.status,
            message: row.message,
            startedAt: row.startedAt.toISOString(),
            finishedAt: row.finishedAt ? row.finishedAt.toISOString() : null,
          };
          running = running || row.status === 'running';
        }
      } catch (error) {
        console.error(`[scheduler] 查询运行记录失败（${job.id}）:`, error);
      }
      return {
        id: job.id,
        name: job.name,
        description: job.description,
        cron: o?.cron ?? job.cron,
        defaultCron: job.cron,
        timezone: job.timezone ?? null,
        enabled: o?.enabled ?? true,
        running,
        lastRun,
      };
    }),
  );
}
