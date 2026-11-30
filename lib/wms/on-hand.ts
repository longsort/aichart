import { InventoryLotStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';

/**
 * itemId → 가용 보유수량 (SHIPPED/DEFECT 제외).
 * 입고대기·모피 큐에서 「기존보유」(재고현황 on-hand) 집계용.
 */
export async function mapOnHandByItemIds(itemIds: string[]): Promise<Map<string, number>> {
  const ids = [...new Set(itemIds.filter(Boolean))];
  if (ids.length === 0) return new Map();

  const lots = await prisma.inventoryLot.findMany({
    where: {
      itemId: { in: ids },
      status: { notIn: [InventoryLotStatus.SHIPPED, InventoryLotStatus.DEFECT] },
    },
    select: { itemId: true, quantity: true },
  });

  const map = new Map<string, number>();
  for (const l of lots) {
    map.set(l.itemId, (map.get(l.itemId) || 0) + l.quantity);
  }
  return map;
}

export function totalHeld(onHand: number, waiting: number): number {
  return Math.max(0, onHand) + Math.max(0, waiting);
}
