import { InventoryLotStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';

/** SQLite 변수 한도 회피 — 청크 + 긍정 status (notIn 금지: Prisma P2029 split 불가) */
const ON_HAND_ID_CHUNK = 80;

const USABLE_LOT_STATUSES: InventoryLotStatus[] = [
  InventoryLotStatus.NORMAL,
  InventoryLotStatus.WAIT_INSPECTION,
  InventoryLotStatus.PROCESSING,
  InventoryLotStatus.HOLD,
];

/**
 * itemId → 가용 보유수량 (SHIPPED/DEFECT 제외).
 * 입고대기·모피 큐에서 「기존보유」(재고현황 on-hand) 집계용.
 */
export async function mapOnHandByItemIds(itemIds: string[]): Promise<Map<string, number>> {
  const ids = [...new Set(itemIds.filter(Boolean))];
  const map = new Map<string, number>();
  if (ids.length === 0) return map;

  for (let i = 0; i < ids.length; i += ON_HAND_ID_CHUNK) {
    const chunk = ids.slice(i, i + ON_HAND_ID_CHUNK);
    const lots = await prisma.inventoryLot.findMany({
      where: {
        itemId: { in: chunk },
        status: { in: USABLE_LOT_STATUSES },
      },
      select: { itemId: true, quantity: true },
    });
    for (const l of lots) {
      map.set(l.itemId, (map.get(l.itemId) || 0) + l.quantity);
    }
  }
  return map;
}

export function totalHeld(onHand: number, waiting: number): number {
  return Math.max(0, onHand) + Math.max(0, waiting);
}
