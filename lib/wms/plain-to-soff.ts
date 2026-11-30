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

async function onHandOf(
  db: Tx | PrismaClient,
  itemId: string,
): Promise<number> {
  const lots = await db.inventoryLot.findMany({
    where: {
      itemId,
      status: { notIn: [InventoryLotStatus.SHIPPED, InventoryLotStatus.DEFECT] },
    },
    select: { quantity: true },
  });
  return lots.reduce((s, l) => s + l.quantity, 0);
}

/**
 * 목록: isActive plain F-304/316 (FACE 없음) + SOFF twin 존재.
 */
export async function listPlainToSoffPairs(
  prisma: PrismaClient,
): Promise<{ pairs: PlainToSoffPair[]; skippedNoTwin: string[] }> {
  const items = await prisma.item.findMany({
    where: {
      isActive: true,
      OR: [{ itemCode: { startsWith: 'F-304-' } }, { itemCode: { startsWith: 'F-316-' } }],
    },
    select: {
      id: true,
      itemCode: true,
      pendingInbound: { select: { quantity: true } },
      _count: { select: { stockMoves: true } },
      lots: {
        where: { status: { notIn: [InventoryLotStatus.SHIPPED, InventoryLotStatus.DEFECT] } },
        select: { quantity: true },
      },
    },
  });
  const byCode = new Map(items.map((i) => [i.itemCode, i]));
  // also need inactive? twin should exist — load all SOFF codes
  const soffItems = await prisma.item.findMany({
    where: { itemCode: { contains: '-SOFF-' } },
    select: { id: true, itemCode: true },
  });
  const soffByCode = new Map(
    soffItems.filter((i) => i.itemCode.startsWith('F-')).map((i) => [i.itemCode, i]),
  );

  const pairs: PlainToSoffPair[] = [];
  const skippedNoTwin: string[] = [];
  for (const it of items) {
    const soffCode = plainFinishedToSoffCode(it.itemCode);
    if (!soffCode) continue;
    const twin = soffByCode.get(soffCode) || byCode.get(soffCode);
    if (!twin) {
      skippedNoTwin.push(it.itemCode);
      continue;
    }
    pairs.push({
      plainId: it.id,
      plainCode: it.itemCode,
      soffId: twin.id,
      soffCode: twin.itemCode || soffCode,
      plainOnHand: it.lots.reduce((s, l) => s + l.quantity, 0),
      plainPending: it.pendingInbound?.quantity ?? 0,
      plainMoves: it._count.stockMoves,
    });
  }
  return { pairs, skippedNoTwin };
}

async function mergeLotsPlainToSoff(
  tx: Tx,
  plainId: string,
  soffId: string,
): Promise<number> {
  const plainLots = await tx.inventoryLot.findMany({ where: { itemId: plainId } });
  let movedQty = 0;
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
      await tx.stockMove.updateMany({
        where: { lotId: lot.id },
        data: { lotId: twin.id, itemId: soffId },
      });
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
      await tx.stockMove.updateMany({
        where: { lotId: lot.id },
        data: { itemId: soffId },
      });
    }
  }
  return movedQty;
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
      const lotQty = await mergeLotsPlainToSoff(tx, pair.plainId, pair.soffId);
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

  // 검증용 — 병합 후 on-hand 합은 호출측에서 확인
  void onHandOf;
  return result;
}
