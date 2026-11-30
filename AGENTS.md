# AGENTS.md

> 本文件面向 AI 编码代理，介绍 `vius`（观微）项目的架构、约定与常用命令。阅读本文件前不需要任何项目背景知识。

## 项目概述

`vius`（观微）是一个 A 股行情同步、多维分析与持仓监控工具，自 `orioles-service` 的 stock/stock-pool 功能抽离而来。功能：

- **行情总览**（`/dashboard`）：三排卡片（指数 / 持仓股汇总 / 股票池，**持仓/股票池排有数据才显示**）+ 三列区块（左=A股涨幅排行 `AshareRank`、中=合并快讯流 `NewsFeed`、右=行业/题材/板块涨跌幅榜）。三排卡片走 `/api/stocks/overview`；**快讯流与涨幅排行均查库**（`/api/ashare/news`、`/api/ashare/rank`），不再前端直连第三方；**板块卡片走 `/api/stocks/plates?kind=` 读 `plate_cache`**（sync-plates 定时任务交易时段每分钟预热，冷启动回源兜底）；**板块行点击开成分股弹层** `PlateStocksModal`（`/api/stocks/plates/[code]/stocks` 读 `plate`+`plate_stock` 关联 `stock_dict`/`stock_trade`）
- **股票池**（`/pool`）：自选关注股管理、实时行情、阈值告警（飞书 webhook 推送）、审计日志；**按账号隔离**，每人一个独立池子（`watchlist.user_id`）；**新建只需填股票代码**，名称/市场/类型由服务端自动解析（`src/lib/stock-resolver.ts`：stock_dict 优先，实时行情三源兜底并懒建字典行）
- **持仓股**（`/positions`）：买入持仓管理，添加填 股票代码+买入价+买入数量；同一股票允许多条持仓记录（`position` 表，按 `user_id` 隔离，无唯一约束）；页面实时合并行情算浮动盈亏；**支持卖出**（`POST /stock-pool/api/positions/[id]/sell`，全部/部分），列表分「持仓中/已卖出」两 tab，汇总卡含已实现盈亏
- **A股总览**（`/ashare`）：统计卡 + 全市场 4900+ 股票清单（代码带 SH/SZ/BJ 后缀展示，列含现价/流通市值（总市值）/成交量/换手率/市盈率/振幅/行业板块/热门板块，行情取各股最近一条 `stock_trade`、板块取 `plate_stock`，检索+分页，纯数据浏览）
- **资讯管理**（`/news`）：全库快讯分页查询（只看已关联过滤、行内 code 徽章开个股详情弹窗）；数据源启停配置在 /data「数据中心-资讯管理」tab
- **数据中心**（`/data`）：仅 admin；「数据资产」通过服务端白名单 `DATASET_REGISTRY` 提供分类/搜索/代码/日期/数据源筛选、概览、分页和行详情，覆盖主数据、行情、资金板块、榜单情绪、财务公告、资讯智能数据与治理血缘；「质量与血缘」展示采集水位、读写/拒绝行数、质量异常和原始证据；原始 JSON 默认仅返回截断脱敏摘要。保留「行情管理」「资讯管理」「龙虎榜管理」tabs；定时自动同步见 /cron
- **放量信号**（`/analysis`）：每日收盘后自动计算的底部/顶部放量信号（**页面只展示底部放量**，日期筛选在页头右侧；数据层/API 的 type 契约不变）；列表列与外部 CSV 对齐并带「时间」列（信号日期，便于按放量天数汇总分析）：代码（SH/SZ/BJ 后缀）/名称/时间/收盘价/涨跌幅%/近一年最高价/高点日期/回撤%/放量倍数/当日量(万股)/20日均量(万股)，信号 `detail` 同构落这些字段（计算路径取 250 根日线算近一年高点与回撤；存量老 detail 缺新列显示「-」）。支持「导入信号」把外部工具筛选 CSV 导入分析（`POST /api/ashare/signals/import`，body `{csv, date, type}`，页面固定按 bottom_volume 导入；需含 代码/收盘价/放量倍数 列，代码兼容 sh/sz/bj 前缀/fullCode/裸码，同 (股票,日期,类型) 覆盖写，字典缺失代码跳过并回报；导入行 `detail.source='import'`、`position=null`）
- **龙虎榜**（`/lhb`）：沪深北交易所异动个股龙虎榜（东财 datacenter 采集落 `lhb_stock`/`lhb_seat`，17:30 自动同步）；市场 tab + 日期/关键字筛选 + 行展开买卖前五席位；数据源管理在 /data「数据中心-龙虎榜管理」tab（仅 admin，配置存 `lhb_source`，cron 字段仅展示，实际调度走全局 sync-lhb 任务）
- **个股详情**：股票池/持仓股/A股总览/放量信号的行点击、龙虎榜的名称点击开 `components/stock-pool/stock-detail-modal` 弹窗（标题为 SH/SZ/BJ 后缀展示代码，右上「最后更新」；指标卡含涨跌幅/换手率/总市值；K线走势=选股宝图表组件，内部版心固定 780px、用 CSS zoom 等比放大铺满弹窗；筹码分布、相关资讯；壳层不滚动，Tab 内容块独立纵向滚动）；`/stock/[code]` 统一详情页 = 实时主要指标（`/api/stocks/real`）+ 同款选股宝图表 + 筹码分布/相关资讯区块（后两者仅 A 股）
- **因子研究**（`/factors`）：白名单 JSON AST（无 eval/动态 Function）+ 精确版本依赖 DAG + 点时批量计算；内置动量/量比/价格位置/波动/换手/估值/ROE/横截面排名等 10 个因子。`factor_run` 冻结股票池与输入内容水印，`factor_value` 保存可空值及原因；支持 IC/RankIC、IR、分组累计收益和换手检验。自定义定义/运行按用户隔离，内置定义只读
- **策略管理**（`/strategies`）：不可变版本化受限配置，引用精确因子版本；支持股票池、过滤排序、权重、持仓上限、持有期、止损止盈、调仓和费用滑点。内置 `bottom_volume_baseline`：量比≥2 且120日价格位置≤0.2，T+1 开盘等权买入，最多10只、持有5个交易日；`rebalanceMode=hold` 保持持有期语义，`target` 为目标组合调仓
- **日线回测**（`/backtests`）：A股、仅做多、T 日收盘信号、T+1 未复权开盘成交；单进程 worker 队列、进度和协作式取消，不占用 `cron_run`。处理公司行动、100股买入/零股清仓、现金与权重、分板块/ST 限制价、佣金/最低佣金/印花税/滑点；结果含订单拒单、成交、持仓周期、每日持仓/指标、日志和汇总。`/backtests/[id]` 展示净值/基准/回撤与可信度警告，详情均校验 run 归属
- **定时任务管理**（`/cron`）：仅 admin 可见/可操作（侧边栏入口按路由权限档渲染，`/api/cron/*` 校验 `role==='admin'` 否则 403）；查看/改 cron 表达式/启停/手动触发，运行记录落 `cron_run` 表

## 技术栈

- **框架**：Next.js 16（App Router）+ React 19 + TypeScript（strict）
- **UI**：Tailwind CSS v4（CSS-first token 体系，无 tailwind.config，`globals.css` 的 `@theme inline` + `data-theme` 明暗切换）+ 自研 shadcn 风格 `components/ui`（button/badge/card/table/select/tabs/input/label/dialog/popover/dropdown-menu/segmented/textarea，**全部为原生实现，不依赖 radix 浮层**）；图标 lucide-react；图表 recharts
- **数据库**：PostgreSQL + Prisma 6（schema `prisma/schema.prisma`）
- **认证**：自研 jose HS256 cookie session（`src/lib/session.ts`，cookie 名 `vius_session`）+ bcryptjs 密码 + 飞书/Lark/GitHub OAuth（统一门面 `src/server/oauth.ts`，provider HTTP 细节在 `src/server/lark.ts`、`src/server/github.ts`）+ 邀请制白名单门控（`invitations` 表）；**没有 NextAuth**
- **定时任务**：node-cron，`src/instrumentation.ts` 的 `register()`（Next 15+ 稳定特性）启动 `src/lib/scheduler.ts`
- **数据获取**：SWR
- **包管理**：npm

## 常用命令

```shell
npm install         # postinstall 自动 prisma generate
npm run dev         # 开发 http://localhost:3000
npm run build       # 生产构建（含 TS 检查）
npm start           # 生产服务
npm run db:migrate  # prisma migrate dev
npm run db:seed     # 种子管理员 admin（密码取 SEED_ADMIN_PASSWORD，默认 admin123）

# 数据备份/恢复（PostgreSQL，配置按 .env.${NODE_ENV}.local > .env.local > .env.${NODE_ENV} > .env 读取 DATABASE_URL）
node scripts/export-data.js <seed-name> [--tables=a,b] [--exclude=x] [--schema|--schema-only] [--use-pgdump] [--where=..] [--limit=n]
node scripts/import-data.js <seed-name>   # 输出在 backups/（已 gitignore），每表一个 .sql + <seed-name>.seed 清单
```

## 目录结构

```
src/
├── app/
│   ├── layout.tsx / globals.css / providers.tsx   # token 体系 + 字体 + 主题 anti-flash
│   ├── (auth)/login/          # 登录页（无 shell）
│   ├── (app)/                 # 主应用路由组：layout = AuthGate + AppShell
│   │   ├── dashboard/         # 行情总览（三排卡片 + 快讯流 + 板块）
│   │   ├── stock/[code]/      # 个股详情页（/stock 仅保留此详情路由）
│   │   ├── pool/              # 股票池
│   │   ├── positions/         # 持仓股
│   │   ├── analysis/          # 放量信号
│   │   ├── factors/           # 因子定义、运行、值与检验
│   │   ├── strategies/        # 不可变策略版本
│   │   ├── backtests/         # 回测列表与 [id] 结果页
│   │   ├── ashare/            # A股总览（统计卡 + 股票清单）
│   │   ├── news/              # 资讯管理（全库快讯分页查询）
│   │   ├── data/              # 数据资产/质量血缘 + 行情/资讯/龙虎榜管理（仅 admin）
│   │   ├── lhb/               # 龙虎榜（榜单 + 行展开席位）
│   │   ├── profile/           # 个人资料（资料/安全：多邮箱、改密、OAuth 绑定）
│   │   ├── settings/          # 设置（偏好 + admin 专属「用户管理」/「权限矩阵」/「角色字典」tab；数据源管理类 tab 已迁 /data）
│   │   ├── cron/              # 定时任务管理（仅 admin）
│   │   ├── agent/             # Agent 接入（占位页）
│   │   └── page.tsx           # redirect /dashboard
│   ├── icon.svg               # 站点 favicon（放大镜 + 行情脉冲线，同 components/Logo.tsx）
│   ├── api/auth/              # login/logout/session/permissions/[provider]/login/callback
│   │   └── profile/           # 资料/改密/多邮箱 emails(+primary)/解绑 unbind-oauth
│   ├── api/users/             # 用户管理 API（admin 专属，requireAdmin；invitations/ 为邀请白名单）
│   ├── api/roles/             # 角色字典 API（admin 专属）
│   ├── api/permissions/       # 权限矩阵 API（admin 专属）
│   ├── api/data/              # 数据资产目录/概览/列表/详情与质量血缘（admin）
│   ├── api/factors/           # 因子版本/运行/值；api/factor-analyses 为检验
│   ├── api/strategies/        # 策略定义与不可变版本
│   ├── api/backtests/         # 回测创建/详情/结果序列/取消
│   ├── api/stocks/            # 指数清单 + real/ 行情快照代理 + plates/ 板块缓存（读 plate_cache）+ plates/[code]/stocks 板块成分股 + overview/ 总览三排卡片 + manage/sources 行情数据源管理（admin）
│   ├── api/cron/              # 定时任务管理 API（admin 专属，require-admin.ts 鉴权）
│   ├── api/news/              # 资讯管理 API（manage/* 为 admin 数据源管理）
│   ├── api/lhb/               # 龙虎榜 API（列表/seats；manage/* 为 admin 数据源管理）
│   ├── api/ashare/            # A股数据 API（stocks/daily/chips/news/signals/stats/sync）
│   │   └── （注意路径：stock-pool 的 API 在 src/app/stock-pool/api/，与页面同目录）
│   └── stock-pool/api/        # 自选股/持仓(positions)/实时/统计/告警 API
├── components/
│   ├── ui/                    # 基础组件（原生实现，含 switch）
│   ├── stock-pool/            # 个股详情弹窗、K线（选股宝 iframe）、筹码、资讯
│   ├── Logo.tsx               # logo（放大镜+脉冲线；brand/white 两变体）
│   ├── AppShell.tsx / Header.tsx / Sidebar.tsx / AuthGate.tsx
├── model/                     # 数据访问层（Prisma，每模型一个文件）
├── lib/
│   ├── session.ts / env.ts / password.ts     # 认证三件套
│   ├── route-perm.ts                          # RBAC 路由权限（治理路由清单 / getRouteLevels / requireRouteAccess）
│   ├── prisma.ts                              # 单例（默认导出 + 具名导出共存）
│   ├── realtime.ts / eastmoney.ts             # 实时行情多源降级（realtime_source 表驱动，只循环启用源）/ 东财采集（多镜像 + 腾讯兜底）
│   ├── lhb.ts                                 # 东财 datacenter 龙虎榜封装（榜单 RPT_DAILYBILLBOARD_DETAILS + 席位 BUY/SELL）
│   ├── stock-resolver.ts                      # 代码→名称/市场/类型 自动解析（stock_dict 优先，行情兜底并懒建字典行）
│   ├── stock-code.ts                          # fullCode 工具（SH600519 前缀风格 ↔ 裸码/市场 ↔ 600519.SS 外部后缀风格）
│   ├── technical.ts / alerts.ts / feishu.ts   # 指标计算 / 告警判定 / 飞书推送
│   ├── scheduler.ts                           # node-cron 调度（JOBS 注册表 + reschedule/trigger/listJobs + cron_run 运行记录）
│   ├── jobs/                                  # 全部采集/派生/质量/保留任务（scheduler JOBS 注册，含 factor-daily）
│   ├── analysis/                              # volume-signals / chip-distribution
│   └── research/                              # 点时数据、股票池、水印、因子AST/检验、策略与回测引擎
├── server/datasets/          # 数据资产白名单注册表与安全查询/序列化
├── server/oauth.ts            # 三方 OAuth 统一门面（provider 分发 + 回调账号逻辑 + 邀请门控）
├── server/lark.ts             # 飞书/Lark OAuth HTTP 细节
├── server/github.ts           # GitHub OAuth HTTP 细节
├── server/user-emails.ts      # 多邮箱辅助（回填/OAuth 邮箱落表/格式校验）
├── hooks/  types/  utils/
├── instrumentation.ts         # register() → 回测中断恢复 + scheduler
└── proxy.ts                   # cookie 存在性检查 + 安全响应头（Next 16 proxy 约定，原 middleware.ts）
```

## 关键约定

- **API 信封两套并存**（历史原因，新代码跟随所在模块）：
  - `/api/ashare/*`、`/api/auth/*`、`/api/data/*`、`/api/factors/*`、`/api/factor-analyses/*`、`/api/strategies/*`、`/api/backtests/*`：`{code:200, data, message}`（成功 code=200）
  - `/stock-pool/api/*`：`{success:true, data}` / `{success:false, error}`
- **鉴权**：API 内 `requireUser()`（抛 `UnauthorizedError` → 各路由按自家信封返回 401）；`POST /api/ashare/sync` 额外支持 `Authorization: Bearer $CRON_SECRET`。proxy（`src/proxy.ts`）只查 cookie 存在性，真正校验在 API 层
- **RBAC 路由权限**：角色存 `roles` 表（`users.role` = 角色 key；admin/member 内置不可删、key 不可改），各角色对 11 条治理路由（/dashboard /pool /positions /ashare /analysis /factors /strategies /backtests /lhb /cron /agent）的权限档存 `role_route_permissions` 表（/news、/data 依附 /ashare，不入矩阵），三档语义：`rw` 读写 / `ro` 只读（写操作 403）/ `hidden` 不可见（入口隐藏 + 接口 403）；/profile、/settings 恒定可见。**admin 恒全 rw 不查库**；member 默认原有 7 条 rw + /cron hidden，新增 /factors、/strategies、/backtests 默认 ro，自定义角色默认全 ro，未配置走默认档。核心 `src/lib/route-perm.ts`（`GOVERNED_ROUTES` / `getRouteLevels(roleKey)` 10s 缓存 / `requireRouteAccess(route,{write?})`，调用方 `if (x instanceof NextResponse) return x`）；强制点：`/stock-pool/api/*`（/pool /positions，alerts/check 虽 GET 按写）、`/api/ashare/*`（/ashare；signals→/analysis；sync 的 session 分支按写、Bearer CRON_SECRET 跳过）、`/api/lhb`（GET）、`/api/factors/*` 与 `/api/factor-analyses/*`（/factors）、`/api/strategies/*`（/strategies）、`/api/backtests/*`（/backtests），读 GET、写 POST/PATCH/PUT 分别校验；`/api/data/*` 另用 requireAdmin。Sidebar 按 levels 过滤，AuthGate 最长前缀拦截 hidden。管理面：设置页管理 tabs + `/api/users` `/api/roles` `/api/permissions`（requireAdmin）；矩阵保存后 `clearRouteLevelCache()`。角色变更只影响新请求按 `users.role` 查库的部分，已签发 cookie role 不变
- **股票字典主线（2026-08 重构）**：`stock_dict` 是全系统主线（A股/港股/指数/ETF），主键 `code` 为 **fullCode**（市场前缀大写 + 数字代码：`SH600519`/`SZ000001`/`BJ430047`/`HK00700`；纯数字代码在指数与个股间会冲突，必须带前缀），另存 market/name/formerNames/type(stock|index|etf)/市值/主营业务(Json)/盈利构成(Json)/财务指标(Json)/listedDate/isActive/fundamentalsAt。转换工具集中 `src/lib/stock-code.ts`（`toFullCode`/`parseFullCode`/`toExternalCode`/`inferAShareMarket`）；**外部接口契约不变**——`/api/stocks/real` 的 `prod_code=000001.SS`（wallstcn 后缀风格，SH→SS）与选股宝 iframe 在 API 边缘转换，前端无感知；界面展示代码统一走 `src/utils/stock-code.ts` 的 `toDisplayCode`（`600000.SH` 后缀风格；同文件 `toDetailCode` 是选股宝 iframe 用的 SS 风格，勿混用）。**所有每股每日数据都关联字典**：`stock_trade`（交易/价格，`@@unique([stockCode,date])`，字段 open/current(现价,收盘后=收盘价)/prevOpen/prevClose/high/low/changePct/amplitude/volume(手)/amount/turnover）、`news_stock`（资讯多对多关联，替代原 `news_flash.codes` 逗号串；API 返回时聚合回 codes 逗号串保持前端契约）、`plate_stock`（板块成分股，`plate` 表 code=`xgb:<plate_id>`/`qq:<腾讯code>`）、`stock_signal`、`watchlist`、`position`。API 出参保持旧契约：`code` 给 6 位裸码、`market` 给小写（watchlist 的 type 输出 stock→individual 映射）
- **价格链路**：研究级主线为 `daily_bar`（未复权日线）+ `adjustment_factor`（后复权因子），`stock_trade` 暂时保留为页面/告警兼容表，不再把前复权历史与原始快照混写为新数据；`getStockTrades` 优先用原始日线 + 因子生成前复权序列，未覆盖代码才回退旧表。三条写入路径——① sync-snapshot 盘中**每 10 秒**刷新关注股（股票池∪持仓∪指数，走 `fetchRealtimeQuotes` 实时多源），写 `stock_trade` 当日兼容行并追加 `quote_snapshot`，本地聚合 `bar_1m`；② sync-daily **交易日 16:05** 全市场快照写 `daily_bar` + `stock_trade`，历史回补只写标准表并同步复权因子；③ `/api/stocks/real` **穿透式回源**——A 股代码先读库，库中无当日行/无价才调东财 ulist（主站→push2delay 双镜像）并落 stock_trade + 更新字典市值/PE/PB，**同日二次访问纯读库不再打东财**。**页面价格仍读兼容表**（`/stock-pool/api/(positions/)realtime`、`/api/stocks/overview`、check-alerts 都走 `getTradesByDate`），库中无当日行的代码（盘前、未覆盖市场）兜底直连 `fetchRealtimeQuotes`；读库路径 `source='db'`、volume 已是「手」不再换算，兜底路径保留新浪量 ×100 适配。新表 `daily_bar/quote_snapshot/bar_1m` 成交量恒为股，旧 `stock_trade.volume` 恒为手。例外：`/stock-pool/api/stocks/[code]/kline`（新浪 K 线代理）仍直连第三方
- **金融数据库分层（2026-11 建设）**：完整方案在 `.docs/plans/2026-11-30-easyup-financial-database.md`。采集治理由 `trading_calendar`（2026 上交所官方休市 + 指数日线校验）、`ingestion_run/cursor`、`raw_payload`、`data_quality_issue` 组成；研究数据包括 `daily_bar/adjustment_factor/corporate_action`、`valuation_daily`、`fund_flow/sector_flow`、`limit_pool_event/daily`、`financial_report/fact`、`announcement(_stock)`、`market_emotion_daily`、`lhb_player_daily`；高频只保留关注股 `quote_snapshot/bar_1m`，不默认全市场 Tick。龙虎榜已补 `stock_code` fullCode 与唯一键，板块成分历史在 `plate_stock_history`。完整迁移：`prisma/migrations/20261130120000_financial_database_foundation`。A 股统计用 `daily_bar` 与 `stock_trade` 按 `stock_code+date` 去重并集兼容迁移；估值/市值未知在 `/api/stocks/real` 返回 `null`，页面展示 `-`，不得把缺失写成 0。
- **研究、因子与回测**：统一走 `src/lib/research/`。股票池支持全A/关注股快照/自定义代码/板块历史成分，交易日必须完整覆盖库内日历；因子使用原始日线+当时复权因子，财务按公告时间在 T 日15:00前可见，禁止未来函数。`FactorDefinition/StrategyDefinition` 用 `ownerKey='*'` 表示内置只读，修改必须新建不可变版本；自定义数据按 `ownerId` 隔离。`FactorRun` 保存实际输入的分表内容哈希，`FactorValue` 唯一键含 `inputWatermark`，空值保存 `nullReason`，NaN/Inf 不写0。回测固定读同一版本/水印因子，使用未复权成交价和固定精度金额；历史 ST 不明、低覆盖率、旧估值和未知公司行动均写警告，任务成功不等于结果可信。新迁移：`prisma/migrations/20261130130000_research_backtesting`
- **股票池按账号隔离**：`watchlist.user_id`（`@@unique([userId, stockCode])`，级联删除；只存 stockCode/cost/markPrice/alertsJson，名称/市场/类型关联 `stock_dict` 获得）；`/stock-pool/api/*` 全部按 `session.uid` 过滤；告警历史 `alert_history.user_id` 可空（存量为 null）、`alert_history.code` 存 fullCode。定时告警走 `runAlertCheckAll()` 按用户分组跑、飞书推送标题带归属用户名；手动「检查预警」只查当前用户
- **持仓股**：`position` 表按 `user_id` 隔离，**同一 (userId, stockCode) 允许多条**（买入价/数量不同；只存 stockCode/price/quantity/status/sellPrice/soldAt）；新增走 `POST /stock-pool/api/positions`（code+price+quantity，名称/市场自动解析）；持仓实时行情走 `/stock-pool/api/positions/realtime`（读 `stock_trade` 当日快照 + 兜底，与股票池 realtime 独立的 3s TTL 缓存，只拉 `status='holding'` 的代码）。**卖出**：`status`（holding/sold）+ `sell_price` + `sold_at` 三列，`POST /stock-pool/api/positions/[id]/sell`（body `{price, quantity?}`，quantity 缺省=全卖）；部分卖出拆行——原记录减量 + 新建同买入价的 sold 记录，已实现盈亏 = `(sellPrice−price)×quantity` 现算不冗余存储；审计 `audit_log` action `SELL`；dashboard 总览持仓排也只聚合 holding 行
- **多邮箱**：`user_emails` 表（全局唯一、小写、source=manual/feishu/lark/github）；任一邮箱可登录（login 路由先查 username 再查邮箱）；OAuth 回调把带回的邮箱落表；老用户 username 是邮箱时 GET /api/auth/profile 惰性回填主邮箱
- **OAuth 邀请门控**（`src/server/oauth.ts` 的 `completeOAuthLogin`，feishu/lark/github 统一）：登录模式按序判定——provider id（`users.lark_union_id` / `users.github_id`）已绑定 → 直接登录（历史授权，不看邀请）；否则**邮箱为硬依赖**（profile 拿不到邮箱 → `/login?error=noemail`，⚠️ 飞书/Lark 无邮箱自动建号的旧行为已取消）；邮箱（小写）命中已有用户的**任一邮箱**（`user_emails` 或 username，多邮箱账号任一邮箱都参与三方登录匹配绑定）→ 免邀请绑定 provider id 并登录；**全新邮箱**才须命中 `invitations` 表 pending 邀请——自动建号（role=member、passwordHash='!oauth'），邀请同事务置 accepted + 回填 userId；无邀请 → `/login?error=invite`
- **邀请管理**：设置页「用户管理」tab（MailPlus「邀请用户」弹窗 + 邀请记录卡，状态 Badge pending=待接受/accepted=已接受，仅 pending 可删，accepted 留档审计）+ `/api/users/invitations`（GET/POST）与 `/api/users/invitations/[id]`（DELETE），均 requireAdmin；邀请只做邮箱白名单，不发邮件、不预分配角色
- **OAuth bind 模式**：已登录用户访问 `/api/auth/<provider>/login` 时 state='bind'，回调把 provider id 绑到当前账号（被他人占用跳 `/profile?tab=security&error=bind`），不看邀请；解绑走 `POST /api/auth/profile/unbind-oauth`，body 带 `{provider:'lark'|'github'}`（缺省 'lark'；feishu/lark 共用 lark_union_id 列），**无密码且另一 provider 也未绑定**时才拒绝解绑（防锁死）
- **Next 16**：动态路由 `params` 是 Promise，必须 `await ctx.params`
- **页面路由**（2026-07 改名）：`/dashboard` 行情总览、`/pool` 股票池、`/positions` 持仓股、`/ashare` A股总览、`/analysis` 放量信号；`/stock/[code]` 详情页保留不动；旧路径由 `next.config.ts` 的 redirects 做 307 兼容跳转；`/stock-pool/api/*` 接口路径未动
- **涨跌配色**：行情涨跌一律用语义类 `text-up`/`text-down`/`bg-up`/`bg-down`/`border-up`/`border-down`（`globals.css` 的 `--up`/`--down` 运行时变量，默认红涨绿跌；`:root[data-up-color='green']` 互换为绿涨红跌）。偏好在设置页「通用-涨跌配色」，存 `localStorage('vius-prefs').upColor`，helper 在 `src/lib/updown.ts`，anti-flash 在 `layout.tsx` 内联脚本；语义红绿（删除/停牌/获利盘等）仍用原 Tailwind 色
- **行情总览三排卡片**：`GET /api/stocks/overview` 无参只读 `overview_cache` 缓存秒回（indices 全局 `user_id='*'`，positions/watchlist 按用户）；`?refresh=1` 重算+upsert（行情先读 `stock_trade` 当日快照、缺行兜底一次批量实时调用）。前端 `dashboard/Overview.tsx`：开页先渲染缓存，再 refresh 更新，之后 10s 轮询。持仓排按 code 汇总（`avgCost=Σ(price×qty)/Σqty`，`pnl=(current−avgCost)×totalQty`）；股票池排「关注后涨跌幅」基于 `watchlist.mark_price`（关注时价格，创建时记录、存量 null 懒回填），「资讯关联」=近 7 天 `news_stock` 匹配条数
- **行情数据源管理**：`realtime_source` 表（key=sina/tencent/eastmoney，解析器固定在 `realtime.ts`，只启停/排序不增删）；`fetchRealtimeQuotes` 按 `sort` 升序**只循环启用源**，启用清单带 10s 进程缓存（启停最长 10s 生效）；空表自动补默认三源，**全部停用视为配置失误兜底用全量源**；管理面=/data「数据中心-行情管理」tab + `/api/stocks/manage/sources`（requireAdmin）
- **定时任务注册表**：`scheduler.ts` 的 `JOBS` 是全部采集、派生、质量与保留任务的唯一来源；`cron_job` 表存 cron/enabled 覆盖（仅改过的有行），`cron_run` 表存每次运行记录；运行时改 cron 走 `rescheduleJob()`（validate→destroy 旧 task→重排），手动触发走 `triggerJob()`（进程内 Set 互斥防重入，自动触发也共用运行锁）；`executeJob` 默认 30 分钟超时看门狗（可按任务覆盖；超时只标 failed，运行锁等 handler 实际结束才释放），启动时清理僵尸 running 记录；cron 页「执行频率」列用 `src/utils/cron-human.ts` 的 `cronToHuman()` 转可读文本（支持全时段/小时段内秒级任务、每 N 分钟及每 N 小时；无法识别时原样返回表达式）
- **注释以中文为主**；路径别名 `@/* → ./src/*`
- **无测试框架**；`test/*.http` 用 REST Client 手动测

## 数据链路（每日自动）

`instrumentation.ts` → 回测中断恢复 + `scheduler.ts`（Asia/Shanghai 时区）：
- **16:00 周一~周五**：sync-instruments-close（证券清单与状态历史对账，含 ST 生效区间）；**16:05** daily-close（全市场原始日线 → `daily_bar` + 兼容表，完整性校验后告警）；**16:10** 日资金流与涨跌停最终确认；**16:15** 每日估值；**16:20** 市场情绪；**16:25** run-volume-signals（独立检查日线水位后落 `stock_signal`）；**16:30** 收盘质量检查；**16:35** factor-daily（最终日线与严重质量门槛通过后计算启用因子，不达标写 skipped）
- **17:30 / 18:30 / 21:30 周一~周五**：sync-lhb 及补验（东财 datacenter 龙虎榜个股榜单+席位明细，空响应不覆盖）；21:40 席位画像；17:45 板块收盘扫描；19:00 每日复盘
- **20:00 周一~周五**：sync-fundamentals（东财 F10 市值/主营业务/主营构成/财务指标慢速回填 `stock_dict`，按 `fundamentals_at` 升序轮转，并发 2 + 批间 500ms）；财报版本与三大报表由 sync-financial-disclosures 白天每 2 小时、17:00–23:59 每 30 分钟轮转
- **9:20 周一~周五**：sync-plate-stocks（板块清单落 `plate`、成分股落 `plate_stock` 与 `plate_stock_history`：xgb 成分取缓存 top_n_stocks 降级，qq 走 getBoardRankList 全量 ≤200，成分股懒建 `stock_dict` 行）
- **盘中每 5 分钟**：check-alerts + sync-fund-flow-watchlist（仅关注股）
- **每 15 秒（00:00–07:00 每 60 秒）**：sync-news（轮询 `news_source` 启用源抓取快讯，快讯落 `news_flash`、个股关联落 `news_stock`；进程内防重入）
- **盘中每分钟**：sync-plates（板块缓存 + 板块资金流）、sync-limit-pool、aggregate-1m；公告披露高峰每分钟、其他时间每 5 分钟
- **盘中每 10 秒**：sync-snapshot（关注股=股票池∪持仓∪指数走实时行情多源写 `stock_trade` 兼容行 + `quote_snapshot`；竞价/连续竞价，午休跳过；**不做全市场盘中快照**）
- **每周**：周日 02:00 最近 20 交易日对账，03:00 交易日历，04:00 板块成分对账；每日 04:00 数据保留期清理

手动触发：`POST /api/ashare/sync?type=daily|news|signals|lhb|snapshot|fundamentals|plate-stocks|all`（登录 session 或 `Bearer $CRON_SECRET`；后三个新类型不含在 all 内）；`codes=` 参数可只回补指定股票历史，`type=lhb` 时 `date=` 可指定单日；**`from=&to=`（YYYY-MM-DD，单次 ≤31 天）按区间回补**——`type=lhb` 逐工作日回补（`syncLhbRange`，空榜日跳过写入防误清），`type=daily` 只补区间内有缺漏的活跃股（`backfillDailyRange` + `getCodesMissingDailyInRange`，按交易日历与上市日期计算预期，停牌状态由 `instrument_status_history` 单独记录）。UI 入口：/data「行情管理-日行情补缺」、/data「龙虎榜管理-历史回补」。admin 也可在 `/cron` 页面手动触发/改 cron/启停（`POST /api/cron/<id>/trigger`、`PUT /api/cron/<id>`）。

## 数据源注意事项

- 东财（push2/push2his）对高频请求会**临时封 IP**（TCP 重置，约数十分钟解封）：clist 有 push2delay 降级，kline 有编号镜像 + 腾讯 ifzq 兜底（腾讯源无换手率/成交额）；`/api/stocks/real` 的 ulist 也是主站→push2delay 双镜像；**不做盘中全市场高频拉取**（全市场每日 16:05 一次），单股按需穿透每日每票最多一次
- 东财 volume 单位为「手」，新浪实时量为「股」（sync-snapshot 写库前 ÷100；check-alerts 兜底直连路径保留 ×100 适配；stock_trade.volume 恒为手）
- 东财 clist 单页上限 100 行（pz 设 200 也只返回 100，分页必须按 100）
- 批量写优先 `createMany(skipDuplicates)` 或事务内分批替换，不要对全市场逐条 upsert（高延迟链路下差几个数量级）；少量配置/修订记录可 upsert
- 东财 F10（sync-fundamentals）：`BusinessAnalysis` 不支持 BJ 股（代码里跳过）；push2 `stock/get` 的 f9/f23 会被静默丢弃，PE/PB 要用 f162/f167（`fltt=2`）；但 `clist` 字段编号语义不同，每日估值用 f20/f21（市值）、f9（动态 PE）、f23（PB）、f115（TTM PE），股本由市值/现价计算；secid 市场段 SH=1、SZ/BJ=0；主站限流时 delay 站稳定（delay 优先、主站兜底）
- 板块成分股（sync-plate-stocks）：选股宝暂无全量成分接口（探测保留，降级用缓存 `top_n_stocks`）；腾讯走 `getBoardRankList`（需 Referer，≤200 条）

## 环境变量（.env.example 有逐条注释）

`DATABASE_URL`（PG）、`SESSION_SECRET`、`SEED_ADMIN_PASSWORD`、`CRON_SECRET`、`FEISHU_WEBHOOK_URL`、`FEISHU_APP_ID/SECRET/REDIRECT_URI`、`LARK_*`、`GITHUB_CLIENT_ID/CLIENT_SECRET/REDIRECT_URI`（三方均未配置时登录页隐藏对应按钮）；可选 `GLOBAL_MARKET_SYMBOLS`、`SERPER_API_KEY`、`MIAOXIANG_API_URL/API_KEY`（未配置时对应全球市场/AI 适配器不发起请求）；`SCHEDULER_DISABLED=true` 仅用于隔离测试/维护，禁止定时任务注册

## 飞书应用配置（首次部署）

1. 飞书开放平台创建「企业自建应用」，开启网页应用能力
2. 回调地址配置 `https://<域名>/api/auth/feishu/callback`
3. `.env` 填 `FEISHU_APP_ID/SECRET/REDIRECT_URI`，重启
4. 首次飞书登录需邮箱已被 admin 邀请（邀请命中后自动建号 role=member）；admin 账号由 seed 创建

## GitHub OAuth App 配置（首次部署）

1. https://github.com/settings/developers 创建「OAuth App」
2. Authorization callback URL 配置 `https://<域名>/api/auth/github/callback`
3. `.env` 填 `GITHUB_CLIENT_ID/GITHUB_CLIENT_SECRET/GITHUB_REDIRECT_URI`（与 OAuth App 回调一致），重启
4. 登录邮箱须先被 admin 在设置页「用户管理」邀请；GitHub 用户隐藏邮箱时须有一个已验证邮箱可读（`user:email` scope），否则登录被拒（`/login?error=noemail`）
