// Next.js instrumentation：Node.js 启动时恢复中断回测并注册定时任务
// 注意：import 用相对路径，instrumentation 对 @ alias 支持不稳
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { recoverInterruptedBacktests } = await import('./lib/research/backtest-runner');
    void recoverInterruptedBacktests().catch(error => console.error('[backtest] 启动恢复失败:', error));
    const { startScheduler } = await import('./lib/scheduler');
    startScheduler();
  }
}
