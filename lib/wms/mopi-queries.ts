import { prisma } from '@/lib/prisma';
import { InventoryLotStatus, MaterialType, ProcessOrderStatus, ProcessStep } from '@prisma/client';
import { mopiItemCodeToFinished } from '@/lib/wms/yuil-catalog-size-grid';
import { mapOnHandByItemIds, totalHeld } from '@/lib/wms/on-hand';

export type MopiSkuQueueRow = {
  id: string;
  itemCode: string;
  itemName: string;
  pressureClass: string;
  size: string;
  materialType: string;
  locationName: string;
  /** 공장 가공대기 수량 (모피 OPEN LOT) */
  onHand: number;
  pendingQty: number;
  finishedItemCode: string;
  finishedItemId: string | null;
  /** 대응 완성품 재고현황 보유 */
  finishedOnHand: number;
  /** 총보유 = 완성품보유 + 가공대기 */
  totalHeld: number;
};

/** 모피 카탈로그 SKU + 보유/대기 (M-* SEMI_RAW) */
export async function listMopiSkuRows(): Promise<MopiSkuQueueRow[]> {
  const items = await prisma.item.findMany({
    where: {
      isActive: true,
      materialType: MaterialType.SEMI_RAW,
      itemCode: { startsWith: 'M-' },
    },
    include: {
      location: { select: { name: true, zone: true } },
      lots: { select: { quantity: true, status: true } },
      pendingInbound: { select: { quantity: true } },
    },
    orderBy: [{ pressureClass: 'asc' }, { itemCode: 'asc' }],
  });

  const finishedCodes = [...new Set(items.map((it) => mopiItemCodeToFinished(it.itemCode)))];
  const finished = await prisma.item.findMany({
    where: { itemCode: { in: finishedCodes }, isActive: true },
    select: { id: true, itemCode: true },
  });
  const finishedByCode = new Map(finished.map((f) => [f.itemCode, f.id]));
  const finishedOnHandById = await mapOnHandByItemIds(finished.map((f) => f.id));

  return items.map((it) => {
    const finishedItemCode = mopiItemCodeToFinished(it.itemCode);
    const finishedItemId = finishedByCode.get(finishedItemCode) ?? null;
    const onHand = it.lots
      .filter((l) => l.status !== InventoryLotStatus.SHIPPED && l.status !== InventoryLotStatus.DEFECT)
      .reduce((s, l) => s + l.quantity, 0);
    const finishedOnHand = finishedItemId ? finishedOnHandById.get(finishedItemId) || 0 : 0;
    return {
      id: it.id,
      itemCode: it.itemCode,
      itemName: it.itemName,
      pressureClass: it.pressureClass,
      size: it.size,
      materialType: it.materialType,
      locationName: it.location
        ? `${it.location.zone ? `${it.location.zone}/` : ''}${it.location.name}`
        : '—',
      onHand,
      pendingQty: it.pendingInbound?.quantity ?? 0,
      finishedItemCode,
      finishedItemId,
      finishedOnHand,
      totalHeld: totalHeld(finishedOnHand, onHand),
    };
  });
}

/**
 * 가공대기 큐 — 모피 카탈로그 전체 (등록용).
 * onHand>0 = 공장 모피가공대기 수량. PendingInbound는 입고대기 전용.
 */
export async function listMopiMachiningWaitRows(): Promise<MopiSkuQueueRow[]> {
  return listMopiSkuRows();
}

/** 가공대기 요약 — 보유>0 SKU만 */
export async function summarizeMopiMachiningQueue(): Promise<{
  skuCount: number;
  qtyTotal: number;
}> {
  const rows = await listMopiSkuRows();
  const active = rows.filter((r) => r.onHand > 0);
  return {
    skuCount: active.length,
    qtyTotal: active.reduce((s, r) => s + r.onHand, 0),
  };
}

export type MopiHoleWaitRow = {
  orderId: string;
  orderNo: string;
  /** 홀가공대기 수량 */
  quantity: number;
  createdAt: Date;
  mopiItemId: string;
  itemCode: string;
  itemName: string;
  pressureClass: string;
  size: string;
  materialType: string;
  locationName: string;
  finishedItemId: string;
  finishedItemCode: string;
  finishedItemName: string;
  /** 완성품 재고현황 보유 */
  finishedOnHand: number;
  /** 총보유 = 완성품보유 + 홀대기 */
  totalHeld: number;
  sourceLotId: string;
  sourceLotQty: number;
};

/**
 * 홀가공대기 — ProcessOrder PROCESSING + DRILLING (가공완료 직후).
 * 모피 재고는 가공완료 시점에 이미 차감됨.
 */
export async function listMopiHoleWaitRows(): Promise<MopiHoleWaitRow[]> {
  const orders = await prisma.processOrder.findMany({
    where: {
      status: ProcessOrderStatus.PROCESSING,
      processStep: ProcessStep.DRILLING,
      sourceLot: {
        item: {
          materialType: MaterialType.SEMI_RAW,
          itemCode: { startsWith: 'M-' },
        },
      },
    },
    include: {
      sourceLot: {
        include: {
          item: {
            include: { location: { select: { name: true, zone: true } } },
          },
        },
      },
      targetItem: true,
    },
    orderBy: { createdAt: 'asc' },
  });

  const finishedOnHandById = await mapOnHandByItemIds(orders.map((o) => o.targetItemId));

  return orders.map((o) => {
    const it = o.sourceLot.item;
    const finishedOnHand = finishedOnHandById.get(o.targetItemId) || 0;
    const quantity = o.inputQty;
    return {
      orderId: o.id,
      orderNo: o.orderNo,
      quantity,
      createdAt: o.createdAt,
      mopiItemId: it.id,
      itemCode: it.itemCode,
      itemName: it.itemName,
      pressureClass: it.pressureClass,
      size: it.size,
      materialType: it.materialType,
      locationName: it.location
        ? `${it.location.zone ? `${it.location.zone}/` : ''}${it.location.name}`
        : '—',
      finishedItemId: o.targetItemId,
      finishedItemCode: o.targetItem.itemCode,
      finishedItemName: o.targetItem.itemName,
      finishedOnHand,
      totalHeld: totalHeld(finishedOnHand, quantity),
      sourceLotId: o.sourceLotId,
      sourceLotQty: o.sourceLot.quantity,
    };
  });
}
