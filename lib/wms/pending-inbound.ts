import { StockMoveType } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { catalogPressureChipLabel } from '@/lib/wms/yuil-catalog-filters';
import { isFinishedGoodsPendingItem } from '@/lib/wms/pending-inbound-scope';
import { mapOnHandByItemIds, totalHeld } from '@/lib/wms/on-hand';

export { isFinishedGoodsPendingItem } from '@/lib/wms/pending-inbound-scope';

export type PendingInboundRow = {
  itemId: string;
  quantity: number;
  updatedAt: Date;
};

export type PendingPressureStat = {
  pressureClass: string;
  label: string;
  skuCount: number;
  qtyTotal: number;
};

export type PendingSkuStatRow = {
  itemId: string;
  itemCode: string;
  itemName: string;
  pressureClass: string;
  size: string;
  /** 입고대기 수량 */
  quantity: number;
  /** 재고현황 기존 보유(LOT) */
  onHand: number;
  /** 총보유 = 기존보유 + 대기 */
  totalHeld: number;
};

export type LastBulkReceiveInfo = {
  id: string;
  itemCount: number;
  qtyTotal: number;
  createdAt: Date;
};

/** 사이즈 문자열 숫자 정렬용 (50A → 50) */
function sizeSortKey(size: string): number {
  const m = String(size || '').match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : Number.POSITIVE_INFINITY;
}

/**
 * Prisma PendingInbound delegate — generate 전이면 undefined → 페이지가 죽지 않게 감지.
 * 로컬: `npx prisma generate && npx prisma db push`
 */
function pendingInboundDelegate():
  | typeof prisma.pendingInbound
  | null {
  const d = (prisma as { pendingInbound?: typeof prisma.pendingInbound }).pendingInbound;
  if (!d || typeof d.findMany !== 'function') return null;
  return d;
}

function bulkReceiveBatchDelegate():
  | typeof prisma.bulkReceiveBatch
  | null {
  const d = (prisma as { bulkReceiveBatch?: typeof prisma.bulkReceiveBatch }).bulkReceiveBatch;
  if (!d || typeof d.findFirst !== 'function') return null;
  return d;
}

export function isPendingInboundClientReady(): boolean {
  return pendingInboundDelegate() != null;
}

/** itemId → 대기 수량 (quantity > 0만). 클라이언트 미생성 시 빈 Map. */
export async function mapPendingQtyByItemId(): Promise<Map<string, number>> {
  const db = pendingInboundDelegate();
  if (!db) return new Map();
  const rows = await db.findMany({
    where: { quantity: { gt: 0 } },
    select: { itemId: true, quantity: true },
  });
  return new Map(rows.map((r) => [r.itemId, r.quantity]));
}

/** 압력등급별 집계 + SKU별(압력·사이즈·대기수량) 목록 (DB 대기 · 완성품만) */
export async function listPendingPressureStats(): Promise<{
  stats: PendingPressureStat[];
  skuTotal: number;
  qtyTotal: number;
  items: PendingSkuStatRow[];
  clientReady: boolean;
}> {
  const db = pendingInboundDelegate();
  if (!db) {
    return { stats: [], skuTotal: 0, qtyTotal: 0, items: [], clientReady: false };
  }

  const rows = await db.findMany({
    where: {
      quantity: { gt: 0 },
      item: {
        isActive: true,
        materialType: { in: ['SCS304', 'SCS316'] },
        NOT: { itemCode: { startsWith: 'M-' } },
      },
    },
    include: {
      item: {
        select: {
          itemCode: true,
          itemName: true,
          pressureClass: true,
          size: true,
          isActive: true,
          materialType: true,
        },
      },
    },
    orderBy: { updatedAt: 'desc' },
  });

  const active = rows.filter((r) => r.item.isActive && isFinishedGoodsPendingItem(r.item));
  const map = new Map<string, PendingPressureStat>();
  for (const r of active) {
    const key = (r.item.pressureClass || '').trim() || '—';
    const cur = map.get(key) || {
      pressureClass: key,
      label: catalogPressureChipLabel(key) || key,
      skuCount: 0,
      qtyTotal: 0,
    };
    cur.skuCount += 1;
    cur.qtyTotal += r.quantity;
    map.set(key, cur);
  }

  const stats = [...map.values()].sort(
    (a, b) => b.skuCount - a.skuCount || a.pressureClass.localeCompare(b.pressureClass, 'ko'),
  );
  const qtyTotal = active.reduce((s, r) => s + r.quantity, 0);
  const onHandById = await mapOnHandByItemIds(active.map((r) => r.itemId));

  const items: PendingSkuStatRow[] = active
    .map((r) => {
      const onHand = onHandById.get(r.itemId) || 0;
      return {
        itemId: r.itemId,
        itemCode: r.item.itemCode,
        itemName: r.item.itemName,
        pressureClass: r.item.pressureClass,
        size: r.item.size,
        quantity: r.quantity,
        onHand,
        totalHeld: totalHeld(onHand, r.quantity),
      };
    })
    .sort((a, b) => {
      const pa = (a.pressureClass || '').localeCompare(b.pressureClass || '', 'ko');
      if (pa !== 0) return pa;
      const sa = sizeSortKey(a.size) - sizeSortKey(b.size);
      if (sa !== 0) return sa;
      return b.quantity - a.quantity || a.itemCode.localeCompare(b.itemCode, 'ko');
    });

  return {
    stats,
    skuTotal: active.length,
    qtyTotal,
    items,
    clientReady: true,
  };
}

/** 되돌리기 가능한 마지막 전체입고완료 배치 */
export async function getLastUndoableBulkReceive(): Promise<LastBulkReceiveInfo | null> {
  const db = bulkReceiveBatchDelegate();
  if (!db) return null;
  const row = await db.findFirst({
    where: { undoneAt: null },
    orderBy: { createdAt: 'desc' },
    select: { id: true, itemCount: true, qtyTotal: true, createdAt: true },
  });
  return row;
}

export const BULK_RECEIVE_DOC_PREFIX = 'PENDING-BULK:';
/** 단건 입고완료 태깅 — 품번별 한 단계 되돌리기용 */
export const SINGLE_RECEIVE_DOC_PREFIX = 'PENDING-ONE:';

export function bulkReceiveDocumentNo(batchId: string): string {
  return `${BULK_RECEIVE_DOC_PREFIX}${batchId}`;
}

export function singleReceiveDocumentNo(stockMoveId: string): string {
  return `${SINGLE_RECEIVE_DOC_PREFIX}${stockMoveId}`;
}

/**
 * 품번별 되돌릴 수 있는 최근 단건 입고완료 수량.
 * documentNo PENDING-ONE:* 또는 reason에 입고완료(대기→재고).
 */
export async function mapUndoableReceiveQtyByItemId(): Promise<Map<string, number>> {
  const moves = await prisma.stockMove.findMany({
    where: {
      moveType: StockMoveType.IN,
      OR: [
        { documentNo: { startsWith: SINGLE_RECEIVE_DOC_PREFIX } },
        {
          AND: [
            { reason: { contains: '입고완료' } },
            { NOT: { documentNo: { startsWith: BULK_RECEIVE_DOC_PREFIX } } },
          ],
        },
      ],
    },
    orderBy: { createdAt: 'desc' },
    select: { itemId: true, quantity: true, documentNo: true },
  });
  const map = new Map<string, number>();
  for (const m of moves) {
    if (map.has(m.itemId)) continue; // 품번당 최신 1건만
    map.set(m.itemId, m.quantity);
  }
  return map;
}
