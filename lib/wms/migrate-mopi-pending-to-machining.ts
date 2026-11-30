/**
 * 모피 PendingInbound(입고대기 혼입) → 공장 가공대기(OPEN LOT) 이관.
 * 완성품 PendingInbound·재고는 건드리지 않음.
 */
import {
  InventoryLotStatus,
  MaterialType,
  StockMoveType,
  type PrismaClient,
} from '@prisma/client';

const OPEN_LOT = 'OPEN';

export type MopiPendingMigrationLine = {
  itemId: string;
  itemCode: string;
  quantity: number;
  memo: string;
  pendingUpdatedAt: Date;
};

export type MopiPendingMigrationResult = {
  migrated: MopiPendingMigrationLine[];
  skipped: MopiPendingMigrationLine[];
  qtyTotal: number;
};

function isMopiItem(item: { materialType: string; itemCode: string }): boolean {
  return item.materialType === MaterialType.SEMI_RAW || item.itemCode.startsWith('M-');
}

/**
 * SEMI_RAW / M-* PendingInbound → OPEN LOT ADJUST + PendingInbound 삭제.
 * @param sinceInclusive 있으면 updatedAt >= since 만 (오늘 혼입분)
 */
export async function migrateMopiPendingInboundToMachining(
  prisma: PrismaClient,
  opts?: { sinceInclusive?: Date; dryRun?: boolean },
): Promise<MopiPendingMigrationResult> {
  const where: {
    quantity: { gt: number };
    item: { isActive: boolean };
    updatedAt?: { gte: Date };
  } = {
    quantity: { gt: 0 },
    item: { isActive: true },
  };
  if (opts?.sinceInclusive) {
    where.updatedAt = { gte: opts.sinceInclusive };
  }

  const rows = await prisma.pendingInbound.findMany({
    where,
    include: {
      item: {
        select: {
          id: true,
          itemCode: true,
          itemName: true,
          materialType: true,
          locationId: true,
        },
      },
    },
    orderBy: { updatedAt: 'asc' },
  });

  const candidates = rows.filter((r) => isMopiItem(r.item));
  const migrated: MopiPendingMigrationLine[] = [];
  const skipped: MopiPendingMigrationLine[] = [];

  if (opts?.dryRun) {
    for (const r of candidates) {
      migrated.push({
        itemId: r.itemId,
        itemCode: r.item.itemCode,
        quantity: r.quantity,
        memo: r.memo,
        pendingUpdatedAt: r.updatedAt,
      });
    }
    return {
      migrated,
      skipped,
      qtyTotal: migrated.reduce((s, l) => s + l.quantity, 0),
    };
  }

  for (const r of candidates) {
    const line: MopiPendingMigrationLine = {
      itemId: r.itemId,
      itemCode: r.item.itemCode,
      quantity: r.quantity,
      memo: r.memo,
      pendingUpdatedAt: r.updatedAt,
    };
    if (!r.item.itemCode.startsWith('M-') || r.item.materialType !== MaterialType.SEMI_RAW) {
      skipped.push(line);
      continue;
    }

    await prisma.$transaction(async (tx) => {
      let locationId = r.item.locationId;
      if (!locationId) {
        const loc = await tx.location.findFirst({ orderBy: { name: 'asc' } });
        locationId = loc?.id ?? null;
      }

      const lots = await tx.inventoryLot.findMany({ where: { itemId: r.itemId } });
      const before = lots.reduce((s, l) => s + l.quantity, 0);
      const after = before + r.quantity;

      const lot = await tx.inventoryLot.upsert({
        where: {
          itemId_lotNo_heatNo: { itemId: r.itemId, lotNo: OPEN_LOT, heatNo: '' },
        },
        create: {
          itemId: r.itemId,
          lotNo: OPEN_LOT,
          heatNo: '',
          quantity: r.quantity,
          status: InventoryLotStatus.NORMAL,
          receivedDate: new Date(),
          locationId,
          memo: '공장모피가공대기 이관',
        },
        update: {
          quantity: { increment: r.quantity },
          locationId: locationId || undefined,
          status: InventoryLotStatus.NORMAL,
        },
      });

      await tx.stockMove.create({
        data: {
          itemId: r.itemId,
          lotId: lot.id,
          moveType: StockMoveType.ADJUST,
          quantity: r.quantity,
          beforeQty: before,
          afterQty: after,
          toLocationId: locationId,
          reason: `공장모피가공대기 이관(입고대기 혼입) · 대기 ${r.quantity}`,
        },
      });

      await tx.pendingInbound.delete({ where: { itemId: r.itemId } });
    });

    migrated.push(line);
  }

  return {
    migrated,
    skipped,
    qtyTotal: migrated.reduce((s, l) => s + l.quantity, 0),
  };
}
