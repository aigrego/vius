import prisma from '@/lib/prisma';

// 板块条目（code = 源前缀:原始id，如 xgb:886001、qq:pt0124）
export type TPlateItem = {
  code: string;
  name: string;
  kind: string; // industry / concept
  source: string; // xgb / qq
};

// 批量 upsert 板块（数量少，逐条 upsert 即可）
export const upsertPlates = async (list: TPlateItem[]): Promise<number> => {
  for (const item of list) {
    await prisma.plate.upsert({
      where: { code: item.code },
      create: item,
      update: { name: item.name, kind: item.kind }
    });
  }
  return list.length;
};

// 整体替换当前成分，并在同一事务中保存生效区间；历史只增不改，便于按日期还原
export const replacePlateStocks = async (plateCode: string, stockCodes: string[]): Promise<number> => {
  const plate = await prisma.plate.findUnique({ where: { code: plateCode }, select: { source: true } });
  if (!plate) throw new Error(`板块不存在: ${plateCode}`);
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' });
  const target = new Date(`${today}T00:00:00.000Z`);
  const openHistory = await prisma.plateStockHistory.findMany({
    where: { plateCode, validTo: null },
    select: { stockCode: true }
  });
  const openCodes = new Set(openHistory.map(row => row.stockCode));
  const currentCodes = new Set(stockCodes);
  await prisma.$transaction(async tx => {
    await tx.plateStock.deleteMany({ where: { plateCode } });
    if (stockCodes.length > 0) {
      await tx.plateStock.createMany({
        data: stockCodes.map(stockCode => ({ plateCode, stockCode })),
        skipDuplicates: true
      });
    }
    await tx.plateStockHistory.updateMany({
      where: { plateCode, validTo: null, stockCode: { notIn: stockCodes } },
      data: { validTo: target }
    });
    const toCreate = stockCodes.filter(stockCode => !openCodes.has(stockCode));
    if (toCreate.length > 0) {
      await tx.plateStockHistory.createMany({
        data: toCreate.map(stockCode => ({
          plateCode,
          stockCode,
          validFrom: target,
          source: plate.source
        })),
        skipDuplicates: true
      });
    }
    if (currentCodes.size === 0) return;
  }, { timeout: 120_000, maxWait: 15_000 });
  return stockCodes.length;
};

// 查询板块成分股（关联字典 + 可选当日交易行由调用方补），按 stockCode 排序
export const getPlateStocks = async (plateCode: string) => {
  return prisma.plateStock.findMany({
    where: { plateCode },
    include: { stock: { select: { code: true, name: true, market: true, type: true } } },
    orderBy: { stockCode: 'asc' }
  });
};

// 按 code 查板块
export const getPlate = async (code: string) => {
  return prisma.plate.findUnique({ where: { code } });
};
