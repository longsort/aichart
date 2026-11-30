'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { InventoryLotStatus, StockMoveType, type Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import {
  BULK_RECEIVE_DOC_PREFIX,
  SINGLE_RECEIVE_DOC_PREFIX,
  bulkReceiveDocumentNo,
  singleReceiveDocumentNo,
} from '@/lib/wms/pending-inbound';
import {
  isSoftAction,
  returnToWithFlash,
  safeReturnPath as safeReturnFull,
  type SoftActionResult,
} from '@/lib/wms/safe-return';

const OPEN_LOT = 'OPEN';

type Tx = Prisma.TransactionClient;

type BulkLine = {
  itemId: string;
  qty: number;
  stockMoveId: string;
  lotId: string;
};

function revalidatePendingPaths() {
  revalidatePath('/dashboard');
  revalidatePath('/inventory');
  revalidatePath('/items');
  revalidatePath('/moves');
  revalidatePath('/stock/in');
  revalidatePath('/stock/pending');
  revalidatePath('/stock/pending/stats');
  revalidatePath('/stock/out');
  revalidatePath('/safety');
  revalidatePath('/mopi/pending');
  revalidatePath('/mopi/machining');
  revalidatePath('/mopi/hole');
}

function safeReturnPath(raw: string): string | null {
  const p = safeReturnFull(raw, '');
  return p || null;
}

function finishPending(
  formData: FormData,
  flash: SoftActionResult,
  fallback: string,
): SoftActionResult {
  if (isSoftAction(formData)) return flash;
  redirect(
    returnToWithFlash(
      String(formData.get('returnTo') || fallback),
      { ok: flash.ok || '', err: flash.err || '' },
      fallback.split('?')[0] || '/stock/pending',
    ),
  );
}

function assertPendingInboundReady() {
  const d = (prisma as { pendingInbound?: { findMany?: unknown } }).pendingInbound;
  if (!d || typeof d.findMany !== 'function') {
    throw new Error(
      'PendingInbound Prisma 클라이언트가 없습니다. npx prisma generate && npx prisma db push 후 서버를 재시작하세요.',
    );
  }
}

async function resolveLocationId(
  db: Pick<Tx, 'location'>,
  itemLocationId: string | null | undefined,
) {
  if (itemLocationId) return itemLocationId;
  const first = await db.location.findFirst({ orderBy: { name: 'asc' } });
  return first?.id ?? null;
}

/**
 * 대기 → StockMove(IN)+OPEN LOT. qty 미지정 시 대기 전량.
 * documentNo / reason 옵션으로 배치 입고 태깅.
 */
async function receiveOnePendingInTx(
  tx: Tx,
  opts: {
    itemId: string;
    qtyWanted?: number | null;
    note?: string;
    documentNo?: string;
  },
): Promise<{ qty: number; stockMoveId: string; lotId: string }> {
  const item = await tx.item.findUnique({ where: { id: opts.itemId } });
  if (!item || !item.isActive) throw new Error('품목을 찾을 수 없습니다.');

  const pending = await tx.pendingInbound.findUnique({ where: { itemId: opts.itemId } });
  const pendingQty = pending?.quantity ?? 0;
  if (pendingQty <= 0) {
    throw new Error('저장된 대기 수량이 없습니다. 먼저 대기를 저장하세요.');
  }

  let qty =
    opts.qtyWanted == null || !Number.isFinite(opts.qtyWanted)
      ? pendingQty
      : Math.floor(opts.qtyWanted);
  if (!Number.isFinite(qty) || qty <= 0) {
    throw new Error('입고 수량은 1 이상이어야 합니다.');
  }
  if (qty > pendingQty) {
    throw new Error(`대기 ${pendingQty}보다 많은 수량(${qty})은 입고할 수 없습니다.`);
  }

  const locationId = await resolveLocationId(tx, item.locationId);
  const existing = await tx.inventoryLot.findUnique({
    where: { itemId_lotNo_heatNo: { itemId: opts.itemId, lotNo: OPEN_LOT, heatNo: '' } },
  });
  const before = existing?.quantity ?? 0;
  const after = before + qty;
  const note = opts.note || '입고완료(대기→재고)';

  const lot = await tx.inventoryLot.upsert({
    where: { itemId_lotNo_heatNo: { itemId: opts.itemId, lotNo: OPEN_LOT, heatNo: '' } },
    create: {
      itemId: opts.itemId,
      lotNo: OPEN_LOT,
      heatNo: '',
      quantity: qty,
      status: InventoryLotStatus.NORMAL,
      receivedDate: new Date(),
      locationId,
      memo: note,
    },
    update: {
      quantity: { increment: qty },
      locationId: locationId || undefined,
      status: InventoryLotStatus.NORMAL,
    },
  });

  const move = await tx.stockMove.create({
    data: {
      itemId: opts.itemId,
      lotId: lot.id,
      moveType: StockMoveType.IN,
      quantity: qty,
      beforeQty: before,
      afterQty: after,
      toLocationId: locationId,
      documentNo: opts.documentNo || '',
      reason: note,
    },
  });

  // 단건 입고는 documentNo에 PENDING-ONE 태깅 (되돌리기용). 배치 입고는 호출측 documentNo 유지.
  if (!opts.documentNo) {
    await tx.stockMove.update({
      where: { id: move.id },
      data: { documentNo: singleReceiveDocumentNo(move.id) },
    });
  }

  const remain = pendingQty - qty;
  if (remain <= 0) {
    await tx.pendingInbound.delete({ where: { itemId: opts.itemId } });
  } else {
    await tx.pendingInbound.update({
      where: { itemId: opts.itemId },
      data: { quantity: remain },
    });
  }

  return { qty, stockMoveId: move.id, lotId: lot.id };
}

/**
 * 입고대기 수량 저장 — LOT/보유에 넣지 않음. PendingInbound upsert.
 */
export async function savePendingInboundAction(
  formData: FormData,
): Promise<SoftActionResult | void> {
  const itemId = String(formData.get('itemId') || '').trim();
  const qty = Math.floor(Number(formData.get('quantity') || 0));
  const note = String(formData.get('note') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/stock/pending';

  if (!itemId) {
    return finishPending(formData, { err: '품목을 선택하세요.' }, returnTo);
  }
  if (!Number.isFinite(qty) || qty <= 0) {
    return finishPending(formData, { err: '대기 수량은 1 이상이어야 합니다.' }, returnTo);
  }

  try {
    assertPendingInboundReady();
    const item = await prisma.item.findUnique({ where: { id: itemId } });
    if (!item || !item.isActive) throw new Error('품목을 찾을 수 없습니다.');

    await prisma.pendingInbound.upsert({
      where: { itemId },
      create: {
        itemId,
        quantity: qty,
        memo: note || '입고대기',
      },
      update: {
        quantity: qty,
        memo: note || undefined,
      },
    });
  } catch (e) {
    return finishPending(
      formData,
      { err: e instanceof Error ? e.message : '대기 저장 실패' },
      returnTo,
    );
  }

  revalidatePendingPaths();
  return finishPending(formData, { ok: `대기 ${qty} 저장` }, returnTo);
}

/**
 * 입고완료 — PendingInbound 수량을 StockMove(IN)+OPEN LOT으로 전환 후 대기 차감/삭제.
 * quantity 없으면 대기 전량. quantity가 대기보다 크면 거부.
 */
export async function receivePendingInboundAction(
  formData: FormData,
): Promise<SoftActionResult | void> {
  const itemId = String(formData.get('itemId') || '').trim();
  const qtyRaw = String(formData.get('quantity') || '').trim();
  const note = String(formData.get('note') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/stock/pending';

  if (!itemId) {
    return finishPending(formData, { err: '품목을 선택하세요.' }, returnTo);
  }

  try {
    assertPendingInboundReady();
    const qtyWanted = qtyRaw === '' ? null : Math.floor(Number(qtyRaw));
    const received = await prisma.$transaction(async (tx) =>
      receiveOnePendingInTx(tx, {
        itemId,
        qtyWanted,
        note: note || '입고완료(대기→재고)',
      }),
    );

    revalidatePendingPaths();
    return finishPending(formData, { ok: `입고완료 +${received.qty}` }, returnTo);
  } catch (e) {
    return finishPending(
      formData,
      { err: e instanceof Error ? e.message : '입고완료 실패' },
      returnTo,
    );
  }
}

/**
 * 전체입고완료 — 대기>0 SKU 전부 StockMove(IN) + BulkReceiveBatch (되돌리기용).
 */
export async function receiveAllPendingInboundAction(formData: FormData) {
  const note = String(formData.get('note') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/stock/pending/stats';

  const dest = (sp: URLSearchParams) => {
    const q = sp.toString();
    return q ? `${returnTo}?${q}` : returnTo;
  };

  try {
    assertPendingInboundReady();
    const result = await prisma.$transaction(async (tx) => {
      // 완성품만 — 모피(SEMI_RAW/M-*)는 공장 가공대기(/mopi/machining)에서 등록
      const pendings = await tx.pendingInbound.findMany({
        where: {
          quantity: { gt: 0 },
          item: {
            isActive: true,
            materialType: { in: ['SCS304', 'SCS316'] },
            NOT: { itemCode: { startsWith: 'M-' } },
          },
        },
        select: { itemId: true, quantity: true },
      });
      if (pendings.length === 0) {
        throw new Error('입고할 대기 수량이 없습니다.');
      }

      const batch = await tx.bulkReceiveBatch.create({
        data: { linesJson: '[]', itemCount: 0, qtyTotal: 0 },
      });
      const docNo = bulkReceiveDocumentNo(batch.id);
      const lines: BulkLine[] = [];
      let qtyTotal = 0;

      for (const p of pendings) {
        const r = await receiveOnePendingInTx(tx, {
          itemId: p.itemId,
          qtyWanted: p.quantity,
          note: note || '전체입고완료(대기→재고)',
          documentNo: docNo,
        });
        lines.push({
          itemId: p.itemId,
          qty: r.qty,
          stockMoveId: r.stockMoveId,
          lotId: r.lotId,
        });
        qtyTotal += r.qty;
      }

      await tx.bulkReceiveBatch.update({
        where: { id: batch.id },
        data: {
          linesJson: JSON.stringify(lines),
          itemCount: lines.length,
          qtyTotal,
        },
      });

      return { itemCount: lines.length, qtyTotal, batchId: batch.id };
    });

    revalidatePendingPaths();
    redirect(
      dest(
        new URLSearchParams({
          ok: `전체입고완료 ${result.itemCount}품번 +${result.qtyTotal}`,
        }),
      ),
    );
  } catch (e) {
    redirect(
      dest(new URLSearchParams({ err: e instanceof Error ? e.message : '전체입고완료 실패' })),
    );
  }
}

/**
 * 한 단계 되돌리기 — 마지막 전체입고완료 BulkReceiveBatch의 StockMove 취소 + PendingInbound 복원.
 */
export async function undoLastBulkReceiveAction(formData: FormData) {
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/stock/pending/stats';

  const dest = (sp: URLSearchParams) => {
    const q = sp.toString();
    return q ? `${returnTo}?${q}` : returnTo;
  };

  try {
    assertPendingInboundReady();
    const result = await prisma.$transaction(async (tx) => {
      const batch = await tx.bulkReceiveBatch.findFirst({
        where: { undoneAt: null },
        orderBy: { createdAt: 'desc' },
      });
      if (!batch) throw new Error('되돌릴 전체입고완료가 없습니다.');

      let lines: BulkLine[] = [];
      try {
        const parsed = JSON.parse(batch.linesJson || '[]') as BulkLine[];
        if (Array.isArray(parsed)) lines = parsed;
      } catch {
        lines = [];
      }
      if (lines.length === 0) {
        // linesJson 비어 있으면 documentNo로 StockMove 복구
        const moves = await tx.stockMove.findMany({
          where: {
            documentNo: bulkReceiveDocumentNo(batch.id),
            moveType: StockMoveType.IN,
          },
        });
        lines = moves.map((m) => ({
          itemId: m.itemId,
          qty: m.quantity,
          stockMoveId: m.id,
          lotId: m.lotId || '',
        }));
      }
      if (lines.length === 0) throw new Error('배치 입고 내역이 비어 있습니다.');

      for (const line of lines) {
        const move = await tx.stockMove.findUnique({ where: { id: line.stockMoveId } });
        if (move) {
          if (move.lotId) {
            const lot = await tx.inventoryLot.findUnique({ where: { id: move.lotId } });
            if (lot) {
              const nextQty = Math.max(0, lot.quantity - move.quantity);
              await tx.inventoryLot.update({
                where: { id: lot.id },
                data: { quantity: nextQty },
              });
            }
          }
          await tx.stockMove.delete({ where: { id: move.id } });
        } else if (line.lotId && line.qty > 0) {
          const lot = await tx.inventoryLot.findUnique({ where: { id: line.lotId } });
          if (lot) {
            await tx.inventoryLot.update({
              where: { id: lot.id },
              data: { quantity: Math.max(0, lot.quantity - line.qty) },
            });
          }
        }

        const existing = await tx.pendingInbound.findUnique({
          where: { itemId: line.itemId },
        });
        if (existing) {
          await tx.pendingInbound.update({
            where: { itemId: line.itemId },
            data: { quantity: existing.quantity + line.qty },
          });
        } else {
          await tx.pendingInbound.create({
            data: {
              itemId: line.itemId,
              quantity: line.qty,
              memo: '되돌리기(전체입고완료)',
            },
          });
        }
      }

      // 혹시 documentNo로 남은 IN 이동 정리
      await tx.stockMove.deleteMany({
        where: {
          documentNo: `${BULK_RECEIVE_DOC_PREFIX}${batch.id}`,
          moveType: StockMoveType.IN,
        },
      });

      await tx.bulkReceiveBatch.update({
        where: { id: batch.id },
        data: { undoneAt: new Date() },
      });

      return { itemCount: lines.length, qtyTotal: batch.qtyTotal || lines.reduce((s, l) => s + l.qty, 0) };
    });

    revalidatePendingPaths();
    redirect(
      dest(
        new URLSearchParams({
          ok: `되돌리기 ${result.itemCount}품번 · 대기 +${result.qtyTotal}`,
        }),
      ),
    );
  } catch (e) {
    redirect(
      dest(new URLSearchParams({ err: e instanceof Error ? e.message : '되돌리기 실패' })),
    );
  }
}

/**
 * 품번 단건 입고완료 한 단계 되돌리기 — 최근 PENDING-ONE(또는 입고완료 reason) IN 취소 → 대기 복원.
 */
export async function undoLastPendingReceiveAction(formData: FormData) {
  const itemId = String(formData.get('itemId') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/stock/pending';

  const dest = (sp: URLSearchParams) => {
    const q = sp.toString();
    return q ? `${returnTo}?${q}` : returnTo;
  };

  if (!itemId) {
    redirect(dest(new URLSearchParams({ err: '품목을 선택하세요.' })));
  }

  try {
    assertPendingInboundReady();
    const result = await prisma.$transaction(async (tx) => {
      const move = await tx.stockMove.findFirst({
        where: {
          itemId,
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
      });
      if (!move) throw new Error('되돌릴 입고완료가 없습니다.');

      if (move.lotId) {
        const lot = await tx.inventoryLot.findUnique({ where: { id: move.lotId } });
        if (lot) {
          const nextQty = Math.max(0, lot.quantity - move.quantity);
          await tx.inventoryLot.update({
            where: { id: lot.id },
            data: {
              quantity: nextQty,
              status: nextQty <= 0 ? InventoryLotStatus.SHIPPED : lot.status,
            },
          });
        }
      }

      await tx.stockMove.delete({ where: { id: move.id } });

      const existing = await tx.pendingInbound.findUnique({ where: { itemId } });
      if (existing) {
        await tx.pendingInbound.update({
          where: { itemId },
          data: { quantity: existing.quantity + move.quantity, memo: '되돌리기(입고완료)' },
        });
      } else {
        await tx.pendingInbound.create({
          data: {
            itemId,
            quantity: move.quantity,
            memo: '되돌리기(입고완료)',
          },
        });
      }

      return { qty: move.quantity };
    });

    revalidatePendingPaths();
    redirect(dest(new URLSearchParams({ ok: `입고 되돌리기 · 대기 +${result.qty}` })));
  } catch (e) {
    redirect(
      dest(new URLSearchParams({ err: e instanceof Error ? e.message : '되돌리기 실패' })),
    );
  }
}

/**
 * 대기 수량 취소(삭제) — 재고 변동 없음.
 */
export async function clearPendingInboundAction(
  formData: FormData,
): Promise<SoftActionResult | void> {
  const itemId = String(formData.get('itemId') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/stock/pending';

  if (!itemId) {
    return finishPending(formData, { err: '품목을 선택하세요.' }, returnTo);
  }

  try {
    assertPendingInboundReady();
    await prisma.pendingInbound.deleteMany({ where: { itemId } });
  } catch (e) {
    return finishPending(
      formData,
      { err: e instanceof Error ? e.message : '대기 취소 실패' },
      returnTo,
    );
  }

  revalidatePendingPaths();
  return finishPending(formData, { ok: '대기 취소' }, returnTo);
}

/**
 * 압력 통계 행 수정 — 압력·사이즈·품번·명칭(Item) + 대기수량(PendingInbound).
 * 대기수량 0 → 대기 행 삭제(재고 변동 없음).
 */
export async function updatePendingStatsRowAction(
  formData: FormData,
): Promise<SoftActionResult | void> {
  const itemId = String(formData.get('itemId') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/stock/pending/stats';
  const pressureClass = String(formData.get('pressureClass') || '').trim();
  const size = String(formData.get('size') || '').trim();
  const itemCode = String(formData.get('itemCode') || '').trim();
  const itemName = String(formData.get('itemName') || '').trim();
  const qtyRaw = Math.floor(Number(formData.get('quantity') || 0));

  if (!itemId) {
    return finishPending(formData, { err: '품목을 선택하세요.' }, returnTo);
  }
  if (!itemCode || !itemName) {
    return finishPending(formData, { err: '품번·명칭은 필수입니다.' }, returnTo);
  }
  if (!pressureClass || !size) {
    return finishPending(formData, { err: '압력·사이즈는 필수입니다.' }, returnTo);
  }
  if (!Number.isFinite(qtyRaw) || qtyRaw < 0) {
    return finishPending(formData, { err: '대기 수량은 0 이상이어야 합니다.' }, returnTo);
  }

  try {
    assertPendingInboundReady();
    await prisma.$transaction(async (tx) => {
      const item = await tx.item.findUnique({ where: { id: itemId } });
      if (!item || !item.isActive) throw new Error('품목을 찾을 수 없습니다.');

      if (itemCode !== item.itemCode) {
        const clash = await tx.item.findUnique({
          where: { itemCode },
          select: { id: true },
        });
        if (clash && clash.id !== itemId) {
          throw new Error(`품번 중복: ${itemCode}`);
        }
      }

      await tx.item.update({
        where: { id: itemId },
        data: {
          itemCode,
          itemName,
          pressureClass,
          size,
        },
      });

      if (qtyRaw === 0) {
        await tx.pendingInbound.deleteMany({ where: { itemId } });
      } else {
        await tx.pendingInbound.upsert({
          where: { itemId },
          create: {
            itemId,
            quantity: qtyRaw,
            memo: '압력통계 수정',
          },
          update: {
            quantity: qtyRaw,
            memo: '압력통계 수정',
          },
        });
      }
    });
  } catch (e) {
    return finishPending(
      formData,
      { err: e instanceof Error ? e.message : '행 수정 실패' },
      returnTo,
    );
  }

  revalidatePendingPaths();
  return finishPending(
    formData,
    { ok: qtyRaw === 0 ? '행 수정 · 대기 삭제' : `행 수정 · 대기 ${qtyRaw}` },
    returnTo,
  );
}
