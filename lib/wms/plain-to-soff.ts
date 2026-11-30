/**
 * FACE 없는 F-304/F-316 → SOFF twin 병합 (보유·대기·원장·가공지시 보존).
 */
import {
  InventoryLotStatus,
  type PrismaClient,
  type Prisma,
} from '@prisma/client';
import { plainFinishedToSoffCode } from '@/lib/wms/plain-to-soff-code';

export { plainFinishedToSoffCode };

export type PlainToSoffPair = {
  plainId: string;
  plainCode: string;
  soffId: string;
  soffCode: string;
  plainOnHand: number;
  plainPending: number;
  plainMoves: number;
};

export type PlainToSoffMergeResult = {
  pairs: number;
  pairs304: number;
  pairs316: number;
  migratedLotsQty: number;
  migratedPendingQty: number;
  remappedMoves: number;
  remappedProcessOrders: number;
  retiredPlain: number;
  skippedNoTwin: string[];
  dryRun: boolean;
};

type Tx = Prisma.TransactionClient;

const USABLE_LOT_STATUSES: InventoryLotStatus[] = [
  InventoryLotStatus.NORMAL,
  InventoryLotStatus.WAIT_INSPECTION,
  InventoryLotStatus.PROCESSING,
  InventoryLotStatus.HOLD,
];

const ID_CHUNK = 80;

async function sumOnHandByItemIds(
  prisma: PrismaClient,
  itemIds: string[],
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  for (let i = 0; i < itemIds.length; i += ID_CHUNK) {
    const chunk = itemIds.slice(i, i + ID_CHUNK);
    const lots = await prisma.inventoryLot.findMany({
      where: { itemId: { in: chunk }, status: { in: USABLE_LOT_STATUSES } },
      select: { itemId: true, quantity: true },
    });
    for (const l of lots) {
      map.set(l.itemId, (map.get(l.itemId) || 0) + l.quantity);
    }
  }
  return map;
}

/**
 * 목록: isActive plain F-304/316 (FACE 없음) + SOFF twin 존재.
 * (SQLite P2029 회피: nested notIn 금지, 청크 in-status)
 */
export async function listPlainToSoffPairs(
  prisma: PrismaClient,
): Promise<{ pairs: PlainToSoffPair[]; skippedNoTwin: string[] }> {
  const items = await prisma.item.findMany({
    where: {
      isActive: true,
      OR: [{ itemCode: { startsWith: 'F-304-' } }, { itemCode: { startsWith: 'F-316-' } }],
    },
    select: { id: true, itemCode: true },
  });
  const byCode = new Map(items.map((i) => [i.itemCode, i]));

  const soffItems = await prisma.item.findMany({
    where: { itemCode: { contains: '-SOFF-' } },
    select: { id: true, itemCode: true },
  });
  const soffByCode = new Map(
    soffItems.filter((i) => i.itemCode.startsWith('F-')).map((i) => [i.itemCode, i]),
  );

  const candidatePlains: Array<{
    plainId: string;
    plainCode: string;
    soffId: string;
    soffCode: string;
  }> = [];
  const skippedNoTwin: string[] = [];
  for (const it of items) {
    const soffCode = plainFinishedToSoffCode(it.itemCode);
    if (!soffCode) continue;
    const twin = soffByCode.get(soffCode) || byCode.get(soffCode);
    if (!twin) {
      skippedNoTwin.push(it.itemCode);
      continue;
    }
    candidatePlains.push({
      plainId: it.id,
      plainCode: it.itemCode,
      soffId: twin.id,
      soffCode: twin.itemCode || soffCode,
    });
  }

  const plainIds = candidatePlains.map((p) => p.plainId);
  const onHand = await sumOnHandByItemIds(prisma, plainIds);

  const pendingMap = new Map<string, number>();
  const moveCount = new Map<string, number>();
  for (let i = 0; i < plainIds.length; i += ID_CHUNK) {
    const chunk = plainIds.slice(i, i + ID_CHUNK);
    const pendings = await prisma.pendingInbound.findMany({
      where: { itemId: { in: chunk } },
      select: { itemId: true, quantity: true },
    });
    for (const p of pendings) pendingMap.set(p.itemId, p.quantity);
    const moves = await prisma.stockMove.groupBy({
      by: ['itemId'],
      where: { itemId: { in: chunk } },
      _count: { _all: true },
    });
    for (const m of moves) moveCount.set(m.itemId, m._count._all);
  }

  const pairs: PlainToSoffPair[] = candidatePlains.map((p) => ({
    ...p,
    plainOnHand: onHand.get(p.plainId) || 0,
    plainPending: pendingMap.get(p.plainId) || 0,
    plainMoves: moveCount.get(p.plainId) || 0,
  }));
  return { pairs, skippedNoTwin };
}

async function mergeLotsPlainToSoff(
  tx: Tx,
  plainId: string,
  soffId: string,
): Promise<{ movedQty: number; remappedMoves: number }> {
  const plainLots = await tx.inventoryLot.findMany({ where: { itemId: plainId } });
  let movedQty = 0;
  let remappedMoves = 0;
  for (const lot of plainLots) {
    movedQty += Math.max(0, lot.quantity);
    const twin = await tx.inventoryLot.findUnique({
      where: {
        itemId_lotNo_heatNo: {
          itemId: soffId,
          lotNo: lot.lotNo,
          heatNo: lot.heatNo,
        },
      },
    });
    if (twin) {
      await tx.inventoryLot.update({
        where: { id: twin.id },
        data: {
          quantity: twin.quantity + lot.quantity,
          status:
            twin.quantity + lot.quantity <= 0
              ? InventoryLotStatus.SHIPPED
              : twin.status === InventoryLotStatus.SHIPPED && lot.quantity > 0
                ? InventoryLotStatus.NORMAL
                : twin.status,
          memo: [twin.memo, lot.memo, `merge←${lot.id}`].filter(Boolean).join(' · ').slice(0, 400),
        },
      });
      // 원장·검사를 SOFF LOT으로 이전 후 plain LOT 삭제
      const mv = await tx.stockMove.updateMany({
        where: { lotId: lot.id },
        data: { lotId: twin.id, itemId: soffId },
      });
      remappedMoves += mv.count;
      await tx.qualityCheck.updateMany({
        where: { lotId: lot.id },
        data: { lotId: twin.id },
      });
      await tx.attachment.updateMany({
        where: { lotId: lot.id },
        data: { lotId: twin.id },
      });
      await tx.processOrder.updateMany({
        where: { sourceLotId: lot.id },
        data: { sourceLotId: twin.id },
      });
      await tx.inventoryLot.delete({ where: { id: lot.id } });
    } else {
      await tx.inventoryLot.update({
        where: { id: lot.id },
        data: {
          itemId: soffId,
          memo: [lot.memo, 'reassign←plain'].filter(Boolean).join(' · ').slice(0, 400),
        },
      });
      const mv = await tx.stockMove.updateMany({
        where: { lotId: lot.id },
        data: { itemId: soffId },
      });
      remappedMoves += mv.count;
    }
  }
  return { movedQty, remappedMoves };
}

async function mergePendingPlainToSoff(
  tx: Tx,
  plainId: string,
  soffId: string,
): Promise<number> {
  const plain = await tx.pendingInbound.findUnique({ where: { itemId: plainId } });
  if (!plain || plain.quantity <= 0) {
    if (plain) await tx.pendingInbound.delete({ where: { itemId: plainId } });
    return 0;
  }
  const qty = plain.quantity;
  const soff = await tx.pendingInbound.findUnique({ where: { itemId: soffId } });
  if (soff) {
    await tx.pendingInbound.update({
      where: { itemId: soffId },
      data: {
        quantity: soff.quantity + qty,
        memo: [soff.memo, plain.memo, 'merge←plain'].filter(Boolean).join(' · ').slice(0, 400),
      },
    });
  } else {
    await tx.pendingInbound.create({
      data: {
        itemId: soffId,
        quantity: qty,
        memo: plain.memo || 'merge←plain',
        createdBy: plain.createdBy,
      },
    });
  }
  await tx.pendingInbound.delete({ where: { itemId: plainId } });
  return qty;
}

async function rewriteBulkBatchItemIds(
  tx: Tx,
  plainId: string,
  soffId: string,
): Promise<number> {
  const batches = await tx.bulkReceiveBatch.findMany({
    where: { linesJson: { contains: plainId } },
  });
  let n = 0;
  for (const b of batches) {
    try {
      const lines = JSON.parse(b.linesJson || '[]') as Array<{ itemId?: string }>;
      let changed = false;
      for (const line of lines) {
        if (line.itemId === plainId) {
          line.itemId = soffId;
          changed = true;
          n += 1;
        }
      }
      if (changed) {
        await tx.bulkReceiveBatch.update({
          where: { id: b.id },
          data: { linesJson: JSON.stringify(lines) },
        });
      }
    } catch {
      // ignore bad JSON
    }
  }
  return n;
}

/**
 * plain → SOFF 병합. 재고·대기·원장·가공지시 보존. plain isActive=false.
 */
export async function mergePlainFinishedIntoSoff(
  prisma: PrismaClient,
  opts?: { dryRun?: boolean },
): Promise<PlainToSoffMergeResult> {
  const dryRun = Boolean(opts?.dryRun);
  const { pairs, skippedNoTwin } = await listPlainToSoffPairs(prisma);

  const result: PlainToSoffMergeResult = {
    pairs: pairs.length,
    pairs304: pairs.filter((p) => p.plainCode.includes('-304-')).length,
    pairs316: pairs.filter((p) => p.plainCode.includes('-316-')).length,
    migratedLotsQty: pairs.reduce((s, p) => s + p.plainOnHand, 0),
    migratedPendingQty: pairs.reduce((s, p) => s + p.plainPending, 0),
    remappedMoves: 0,
    remappedProcessOrders: 0,
    retiredPlain: 0,
    skippedNoTwin,
    dryRun,
  };

  if (dryRun) return result;

  for (const pair of pairs) {
    await prisma.$transaction(async (tx) => {
      const { movedQty: lotQty, remappedMoves: lotMoves } = await mergeLotsPlainToSoff(
        tx,
        pair.plainId,
        pair.soffId,
      );
      result.remappedMoves += lotMoves;
      const pendQty = await mergePendingPlainToSoff(tx, pair.plainId, pair.soffId);

      const moves = await tx.stockMove.updateMany({
        where: { itemId: pair.plainId },
        data: { itemId: pair.soffId },
      });
      result.remappedMoves += moves.count;

      const procs = await tx.processOrder.updateMany({
        where: { targetItemId: pair.plainId },
        data: { targetItemId: pair.soffId },
      });
      result.remappedProcessOrders += procs.count;

      await rewriteBulkBatchItemIds(tx, pair.plainId, pair.soffId);

      // SOFF 명칭에 SOFF 없으면 보강
      const soff = await tx.item.findUnique({ where: { id: pair.soffId } });
      if (soff && !/SOFF/i.test(soff.itemName)) {
        await tx.item.update({
          where: { id: pair.soffId },
          data: {
            itemName: soff.itemName.includes(soff.pressureClass)
              ? soff.itemName.replace(soff.pressureClass, `SOFF ${soff.pressureClass}`)
              : `${soff.itemName} SOFF`.trim(),
          },
        });
      }

      const plainRow = await tx.item.findUnique({
        where: { id: pair.plainId },
        select: { memo: true },
      });
      await tx.item.update({
        where: { id: pair.plainId },
        data: {
          isActive: false,
          memo: [plainRow?.memo, `retired→${pair.soffCode} lot≈${lotQty} pend≈${pendQty}`]
            .filter(Boolean)
            .join(' · ')
            .slice(0, 500),
        },
      });
      result.retiredPlain += 1;
    });
  }

  return result;
}
