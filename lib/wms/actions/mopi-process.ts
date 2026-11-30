'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  InventoryLotStatus,
  MaterialType,
  ProcessOrderStatus,
  ProcessStep,
  StockMoveType,
  type Prisma,
} from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { mopiItemCodeToFinished } from '@/lib/wms/yuil-catalog-size-grid';

const OPEN_LOT = 'OPEN';

type Tx = Prisma.TransactionClient;

function revalidateMopiPaths() {
  revalidatePath('/mopi/pending');
  revalidatePath('/mopi/machining');
  revalidatePath('/mopi/hole');
  revalidatePath('/dashboard');
  revalidatePath('/inventory');
  revalidatePath('/moves');
  revalidatePath('/stock/pending');
  revalidatePath('/process');
}

function safeReturnPath(raw: string): string | null {
  const p = String(raw || '').trim();
  if (!p.startsWith('/') || p.startsWith('//')) return null;
  if (p.includes('://')) return null;
  return p.split('?')[0] || null;
}

async function resolveLocationId(db: Pick<Tx, 'location'>, itemLocationId: string | null | undefined) {
  if (itemLocationId) return itemLocationId;
  const first = await db.location.findFirst({ orderBy: { name: 'asc' } });
  return first?.id ?? null;
}

/**
 * OPEN LOT 수량을 targetQty로 맞춤 (공장 모피가공대기 등록/수정).
 * PendingInbound를 쓰지 않음 — 입고대기 압력통계와 분리.
 */
async function setMopiOpenLotQtyInTx(
  tx: Tx,
  opts: { itemId: string; targetQty: number; locationId: string | null; reason: string },
) {
  const lots = await tx.inventoryLot.findMany({
    where: { itemId: opts.itemId },
    orderBy: [{ receivedDate: 'asc' }, { createdAt: 'asc' }],
  });
  const before = lots.reduce((s, l) => s + l.quantity, 0);
  if (before === opts.targetQty) return { before, after: before, changed: false };

  const delta = opts.targetQty - before;
  if (delta > 0) {
    const lot = await tx.inventoryLot.upsert({
      where: {
        itemId_lotNo_heatNo: { itemId: opts.itemId, lotNo: OPEN_LOT, heatNo: '' },
      },
      create: {
        itemId: opts.itemId,
        lotNo: OPEN_LOT,
        heatNo: '',
        quantity: delta,
        status: InventoryLotStatus.NORMAL,
        receivedDate: new Date(),
        locationId: opts.locationId,
        memo: '공장모피가공대기',
      },
      update: {
        quantity: { increment: delta },
        locationId: opts.locationId || undefined,
        status: InventoryLotStatus.NORMAL,
      },
    });
    await tx.stockMove.create({
      data: {
        itemId: opts.itemId,
        lotId: lot.id,
        moveType: StockMoveType.ADJUST,
        quantity: delta,
        beforeQty: before,
        afterQty: opts.targetQty,
        toLocationId: opts.locationId,
        reason: opts.reason,
      },
    });
    return { before, after: opts.targetQty, changed: true };
  }

  let remain = -delta;
  for (const lot of lots) {
    if (remain <= 0) break;
    if (lot.quantity <= 0) continue;
    const take = Math.min(lot.quantity, remain);
    const lotBefore = lot.quantity;
    const lotAfter = lotBefore - take;
    await tx.inventoryLot.update({
      where: { id: lot.id },
      data: {
        quantity: lotAfter,
        status: lotAfter === 0 ? InventoryLotStatus.SHIPPED : lot.status,
      },
    });
    await tx.stockMove.create({
      data: {
        itemId: opts.itemId,
        lotId: lot.id,
        moveType: StockMoveType.ADJUST,
        quantity: take,
        beforeQty: lotBefore,
        afterQty: lotAfter,
        fromLocationId: lot.locationId,
        reason: opts.reason,
      },
    });
    remain -= take;
  }
  if (remain > 0) throw new Error(`가공대기 조정 실패: 차감 잔여 ${remain}`);
  return { before, after: opts.targetQty, changed: true };
}

/**
 * 공장 모피가공대기 등록/수정 — OPEN LOT(보유)로 저장.
 * 입고대기(PendingInbound)·압력통계와 무관.
 */
export async function saveMopiMachiningQtyAction(formData: FormData) {
  const itemId = String(formData.get('itemId') || '').trim();
  const qty = Math.floor(Number(formData.get('quantity') || 0));
  const note = String(formData.get('note') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/mopi/machining';

  const dest = (sp: URLSearchParams) => {
    const q = sp.toString();
    return q ? `${returnTo}?${q}` : returnTo;
  };

  if (!itemId) redirect(dest(new URLSearchParams({ err: '품목을 선택하세요.' })));
  if (!Number.isFinite(qty) || qty < 0) {
    redirect(dest(new URLSearchParams({ err: '가공대기 수량은 0 이상이어야 합니다.' })));
  }

  try {
    await prisma.$transaction(async (tx) => {
      const item = await tx.item.findUnique({ where: { id: itemId } });
      if (!item || !item.isActive) throw new Error('품목을 찾을 수 없습니다.');
      if (item.materialType !== MaterialType.SEMI_RAW || !item.itemCode.startsWith('M-')) {
        throw new Error('모피(M-*) SKU만 가공대기 등록할 수 있습니다.');
      }
      const locationId = await resolveLocationId(tx, item.locationId);
      await setMopiOpenLotQtyInTx(tx, {
        itemId,
        targetQty: qty,
        locationId,
        reason: note || `공장모피가공대기 → ${qty}`,
      });
      // 잘못 저장된 입고대기가 있으면 제거 (혼입 방지)
      await tx.pendingInbound.deleteMany({ where: { itemId } });
    });
  } catch (e) {
    redirect(
      dest(new URLSearchParams({ err: e instanceof Error ? e.message : '가공대기 등록 실패' })),
    );
  }

  revalidateMopiPaths();
  revalidatePath('/stock/pending/stats');
  redirect(
    dest(
      new URLSearchParams({
        ok: qty === 0 ? '가공대기 해제' : `가공대기 ${qty} 등록`,
      }),
    ),
  );
}

/**
 * 가공완료 — 모피 재고 차감 → 홀가공대기(ProcessOrder DRILLING) 등록.
 * 대응 완성품은 홀가공완료 때 합류.
 */
export async function completeMopiMachiningAction(formData: FormData) {
  const itemId = String(formData.get('itemId') || '').trim();
  const qty = Math.floor(Number(formData.get('quantity') || 0));
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/mopi/machining';

  const dest = (sp: URLSearchParams) => {
    const q = sp.toString();
    return q ? `${returnTo}?${q}` : returnTo;
  };

  if (!itemId) redirect(dest(new URLSearchParams({ err: '품목을 선택하세요.' })));
  if (!Number.isFinite(qty) || qty <= 0) {
    redirect(dest(new URLSearchParams({ err: '가공 수량은 1 이상이어야 합니다.' })));
  }

  try {
    await prisma.$transaction(async (tx) => {
      const item = await tx.item.findUnique({ where: { id: itemId } });
      if (!item || !item.isActive) throw new Error('품목을 찾을 수 없습니다.');
      if (item.materialType !== MaterialType.SEMI_RAW || !item.itemCode.startsWith('M-')) {
        throw new Error('모피(M-*) SKU만 가공할 수 있습니다.');
      }

      const finishedCode = mopiItemCodeToFinished(item.itemCode);
      const finished = await tx.item.findUnique({ where: { itemCode: finishedCode } });
      if (!finished || !finished.isActive) {
        throw new Error(`대응 완성품 ${finishedCode} 없음`);
      }

      const lot = await tx.inventoryLot.findUnique({
        where: { itemId_lotNo_heatNo: { itemId, lotNo: OPEN_LOT, heatNo: '' } },
      });
      const available = lot?.quantity ?? 0;
      if (!lot || available < qty) {
        throw new Error(`모피 재고 부족 (보유 ${available})`);
      }

      const before = available;
      const after = before - qty;
      await tx.inventoryLot.update({
        where: { id: lot.id },
        data: {
          quantity: after,
          status: after <= 0 ? InventoryLotStatus.SHIPPED : InventoryLotStatus.NORMAL,
        },
      });

      await tx.stockMove.create({
        data: {
          itemId,
          lotId: lot.id,
          moveType: StockMoveType.PROCESS_OUT,
          quantity: qty,
          beforeQty: before,
          afterQty: after,
          fromLocationId: lot.locationId ?? item.locationId ?? null,
          reason: '모피 가공완료 → 홀가공대기',
        },
      });

      const orderNo = `MOPI-${Date.now().toString(36).toUpperCase()}`;
      await tx.processOrder.create({
        data: {
          orderNo,
          sourceLotId: lot.id,
          targetItemId: finished.id,
          inputQty: qty,
          outputQty: 0,
          status: ProcessOrderStatus.PROCESSING,
          processStep: ProcessStep.DRILLING,
          startDate: new Date(),
          memo: `모피 가공완료 · ${item.itemCode} → ${finished.itemCode}`,
        },
      });
    });
  } catch (e) {
    redirect(
      dest(new URLSearchParams({ err: e instanceof Error ? e.message : '가공완료 실패' })),
    );
  }

  revalidateMopiPaths();
  redirect(dest(new URLSearchParams({ ok: `가공완료 ${qty} → 홀가공대기` })));
}

/**
 * 공장 가공대기 행 수정 — 신원(압력·사이즈·품번·명칭) + 가공대기 수량.
 */
export async function updateMopiMachiningRowAction(formData: FormData) {
  const itemId = String(formData.get('itemId') || '').trim();
  const qty = Math.floor(Number(formData.get('quantity') || 0));
  const pressureClass = String(formData.get('pressureClass') || '').trim();
  const size = String(formData.get('size') || '').trim();
  const itemCode = String(formData.get('itemCode') || '').trim();
  const itemName = String(formData.get('itemName') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/mopi/machining';

  const dest = (sp: URLSearchParams) => {
    const q = sp.toString();
    return q ? `${returnTo}?${q}` : returnTo;
  };

  if (!itemId) redirect(dest(new URLSearchParams({ err: '품목을 선택하세요.' })));
  if (!itemCode || !itemName) {
    redirect(dest(new URLSearchParams({ err: '품번·명칭은 필수입니다.' })));
  }
  if (!pressureClass || !size) {
    redirect(dest(new URLSearchParams({ err: '압력·사이즈는 필수입니다.' })));
  }
  if (!Number.isFinite(qty) || qty < 0) {
    redirect(dest(new URLSearchParams({ err: '가공대기 수량은 0 이상이어야 합니다.' })));
  }

  try {
    await prisma.$transaction(async (tx) => {
      const item = await tx.item.findUnique({ where: { id: itemId } });
      if (!item || !item.isActive) throw new Error('품목을 찾을 수 없습니다.');
      if (item.materialType !== MaterialType.SEMI_RAW || !item.itemCode.startsWith('M-')) {
        throw new Error('모피(M-*) SKU만 수정할 수 있습니다.');
      }
      if (itemCode !== item.itemCode) {
        const clash = await tx.item.findUnique({ where: { itemCode }, select: { id: true } });
        if (clash && clash.id !== itemId) throw new Error(`품번 중복: ${itemCode}`);
      }
      await tx.item.update({
        where: { id: itemId },
        data: { itemCode, itemName, pressureClass, size },
      });
      const locationId = await resolveLocationId(tx, item.locationId);
      await setMopiOpenLotQtyInTx(tx, {
        itemId,
        targetQty: qty,
        locationId,
        reason: `공장가공대기 수정 → ${qty}`,
      });
      await tx.pendingInbound.deleteMany({ where: { itemId } });
    });
  } catch (e) {
    redirect(
      dest(new URLSearchParams({ err: e instanceof Error ? e.message : '가공대기 수정 실패' })),
    );
  }

  revalidateMopiPaths();
  revalidatePath('/stock/pending/stats');
  redirect(
    dest(
      new URLSearchParams({
        ok: qty === 0 ? '가공대기 취소(해제)' : `가공대기 수정 · ${qty}`,
      }),
    ),
  );
}

/** 공장 가공대기 취소 — OPEN LOT 0 (재고/대기 혼입 없음) */
export async function clearMopiMachiningAction(formData: FormData) {
  const next = new FormData();
  next.set('itemId', String(formData.get('itemId') || ''));
  next.set('returnTo', String(formData.get('returnTo') || '/mopi/machining'));
  next.set('quantity', '0');
  next.set('note', '공장가공대기 취소');
  await saveMopiMachiningQtyAction(next);
}

/**
 * 홀가공대기 취소 — 지시 CANCELLED + 모피 OPEN LOT에 수량 복원.
 * 완성품 합류 전만.
 */
export async function cancelMopiHoleWaitAction(formData: FormData) {
  const orderId = String(formData.get('orderId') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/mopi/hole';

  const dest = (sp: URLSearchParams) => {
    const q = sp.toString();
    return q ? `${returnTo}?${q}` : returnTo;
  };

  if (!orderId) redirect(dest(new URLSearchParams({ err: '지시가 없습니다.' })));

  try {
    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.processOrder.findUnique({
        where: { id: orderId },
        include: { sourceLot: { include: { item: true } } },
      });
      if (!order) throw new Error('홀가공 지시 없음');
      if (order.status !== ProcessOrderStatus.PROCESSING || order.processStep !== ProcessStep.DRILLING) {
        throw new Error('홀가공대기 상태만 취소할 수 있습니다.');
      }
      const mopi = order.sourceLot.item;
      if (mopi.materialType !== MaterialType.SEMI_RAW || !mopi.itemCode.startsWith('M-')) {
        throw new Error('모피 지시가 아닙니다.');
      }
      const qty = order.inputQty;
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('수량 오류');

      const locationId = await resolveLocationId(tx, mopi.locationId);
      const open = await tx.inventoryLot.findUnique({
        where: { itemId_lotNo_heatNo: { itemId: mopi.id, lotNo: OPEN_LOT, heatNo: '' } },
      });
      const before = open?.quantity ?? 0;
      const after = before + qty;
      const lot = await tx.inventoryLot.upsert({
        where: { itemId_lotNo_heatNo: { itemId: mopi.id, lotNo: OPEN_LOT, heatNo: '' } },
        create: {
          itemId: mopi.id,
          lotNo: OPEN_LOT,
          heatNo: '',
          quantity: qty,
          status: InventoryLotStatus.NORMAL,
          receivedDate: new Date(),
          locationId,
          memo: '홀가공대기 취소 복원',
        },
        update: {
          quantity: { increment: qty },
          locationId: locationId || undefined,
          status: InventoryLotStatus.NORMAL,
        },
      });
      await tx.stockMove.create({
        data: {
          itemId: mopi.id,
          lotId: lot.id,
          moveType: StockMoveType.ADJUST,
          quantity: qty,
          beforeQty: before,
          afterQty: after,
          toLocationId: locationId,
          reason: `홀가공대기 취소 · ${order.orderNo} → 공장가공대기 복원`,
          documentNo: order.orderNo,
        },
      });
      await tx.processOrder.update({
        where: { id: orderId },
        data: { status: ProcessOrderStatus.CANCELLED },
      });
      return { qty, itemCode: mopi.itemCode };
    });

    revalidateMopiPaths();
    redirect(
      dest(
        new URLSearchParams({
          ok: `홀가공대기 취소 · ${result.itemCode} +${result.qty} 복원`,
        }),
      ),
    );
  } catch (e) {
    redirect(
      dest(new URLSearchParams({ err: e instanceof Error ? e.message : '홀가공대기 취소 실패' })),
    );
  }
}

/**
 * 홀가공대기 수정 — 모피 신원 + 지시 수량.
 * 수량 감소 시 모피 OPEN LOT 복원, 증가 시 모피 재고 추가 차감.
 */
export async function updateMopiHoleWaitAction(formData: FormData) {
  const orderId = String(formData.get('orderId') || '').trim();
  const qty = Math.floor(Number(formData.get('quantity') || 0));
  const pressureClass = String(formData.get('pressureClass') || '').trim();
  const size = String(formData.get('size') || '').trim();
  const itemCode = String(formData.get('itemCode') || '').trim();
  const itemName = String(formData.get('itemName') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/mopi/hole';

  const dest = (sp: URLSearchParams) => {
    const q = sp.toString();
    return q ? `${returnTo}?${q}` : returnTo;
  };

  if (!orderId) redirect(dest(new URLSearchParams({ err: '지시가 없습니다.' })));
  if (!itemCode || !itemName) {
    redirect(dest(new URLSearchParams({ err: '품번·명칭은 필수입니다.' })));
  }
  if (!pressureClass || !size) {
    redirect(dest(new URLSearchParams({ err: '압력·사이즈는 필수입니다.' })));
  }
  if (!Number.isFinite(qty) || qty <= 0) {
    redirect(dest(new URLSearchParams({ err: '수량은 1 이상이어야 합니다. 취소는 「취소」를 쓰세요.' })));
  }

  try {
    await prisma.$transaction(async (tx) => {
      const order = await tx.processOrder.findUnique({
        where: { id: orderId },
        include: { sourceLot: { include: { item: true } } },
      });
      if (!order) throw new Error('홀가공 지시 없음');
      if (order.status !== ProcessOrderStatus.PROCESSING || order.processStep !== ProcessStep.DRILLING) {
        throw new Error('홀가공대기 상태만 수정할 수 있습니다.');
      }
      const mopi = order.sourceLot.item;
      if (mopi.materialType !== MaterialType.SEMI_RAW || !mopi.itemCode.startsWith('M-')) {
        throw new Error('모피 지시가 아닙니다.');
      }
      if (itemCode !== mopi.itemCode) {
        const clash = await tx.item.findUnique({ where: { itemCode }, select: { id: true } });
        if (clash && clash.id !== mopi.id) throw new Error(`품번 중복: ${itemCode}`);
      }
      await tx.item.update({
        where: { id: mopi.id },
        data: { itemCode, itemName, pressureClass, size },
      });

      const delta = qty - order.inputQty;
      if (delta === 0) {
        await tx.processOrder.update({ where: { id: orderId }, data: { inputQty: qty } });
        return;
      }

      const locationId = await resolveLocationId(tx, mopi.locationId);
      const open = await tx.inventoryLot.findUnique({
        where: { itemId_lotNo_heatNo: { itemId: mopi.id, lotNo: OPEN_LOT, heatNo: '' } },
      });
      const before = open?.quantity ?? 0;

      if (delta < 0) {
        // 지시 수량 감소 → 모피 복원
        const restore = -delta;
        const after = before + restore;
        const lot = await tx.inventoryLot.upsert({
          where: { itemId_lotNo_heatNo: { itemId: mopi.id, lotNo: OPEN_LOT, heatNo: '' } },
          create: {
            itemId: mopi.id,
            lotNo: OPEN_LOT,
            heatNo: '',
            quantity: restore,
            status: InventoryLotStatus.NORMAL,
            receivedDate: new Date(),
            locationId,
            memo: '홀가공대기 수량 수정 복원',
          },
          update: {
            quantity: { increment: restore },
            locationId: locationId || undefined,
            status: InventoryLotStatus.NORMAL,
          },
        });
        await tx.stockMove.create({
          data: {
            itemId: mopi.id,
            lotId: lot.id,
            moveType: StockMoveType.ADJUST,
            quantity: restore,
            beforeQty: before,
            afterQty: after,
            toLocationId: locationId,
            reason: `홀가공대기 수정 · 수량 ${order.inputQty}→${qty}`,
            documentNo: order.orderNo,
          },
        });
      } else {
        // 지시 수량 증가 → 모피 추가 차감
        if (before < delta) {
          throw new Error(`모피 재고 부족 (보유 ${before}, 추가 ${delta})`);
        }
        const lot = open!;
        const after = before - delta;
        await tx.inventoryLot.update({
          where: { id: lot.id },
          data: {
            quantity: after,
            status: after <= 0 ? InventoryLotStatus.SHIPPED : InventoryLotStatus.NORMAL,
          },
        });
        await tx.stockMove.create({
          data: {
            itemId: mopi.id,
            lotId: lot.id,
            moveType: StockMoveType.PROCESS_OUT,
            quantity: delta,
            beforeQty: before,
            afterQty: after,
            fromLocationId: lot.locationId ?? locationId,
            reason: `홀가공대기 수정 · 수량 ${order.inputQty}→${qty}`,
            documentNo: order.orderNo,
          },
        });
      }

      await tx.processOrder.update({ where: { id: orderId }, data: { inputQty: qty } });
    });
  } catch (e) {
    redirect(
      dest(new URLSearchParams({ err: e instanceof Error ? e.message : '홀가공대기 수정 실패' })),
    );
  }

  revalidateMopiPaths();
  redirect(dest(new URLSearchParams({ ok: `홀가공대기 수정 · ${qty}` })));
}

/**
 * 홀가공완료 — 홀가공대기 지시 종료 + 대응 완성품 OPEN LOT 합류(PROCESS_IN).
 * 모피 차감은 가공완료 시점에 이미 처리됨.
 */
export async function completeMopiHoleAction(formData: FormData) {
  const orderId = String(formData.get('orderId') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/mopi/hole';

  const dest = (sp: URLSearchParams) => {
    const q = sp.toString();
    return q ? `${returnTo}?${q}` : returnTo;
  };

  if (!orderId) redirect(dest(new URLSearchParams({ err: '지시가 없습니다.' })));

  try {
    const result = await prisma.$transaction(async (tx) => {
      const order = await tx.processOrder.findUnique({
        where: { id: orderId },
        include: {
          sourceLot: { include: { item: true } },
          targetItem: true,
        },
      });
      if (!order) throw new Error('홀가공 지시 없음');
      if (order.status !== ProcessOrderStatus.PROCESSING || order.processStep !== ProcessStep.DRILLING) {
        throw new Error('홀가공대기 상태만 완료할 수 있습니다.');
      }
      const mopi = order.sourceLot.item;
      if (mopi.materialType !== MaterialType.SEMI_RAW || !mopi.itemCode.startsWith('M-')) {
        throw new Error('모피 지시가 아닙니다.');
      }

      const qty = order.inputQty;
      if (!Number.isFinite(qty) || qty <= 0) throw new Error('수량 오류');

      const locationId = await resolveLocationId(tx, order.targetItem.locationId);
      if (!locationId) throw new Error('완성품 창고가 없습니다.');

      const existing = await tx.inventoryLot.findUnique({
        where: {
          itemId_lotNo_heatNo: {
            itemId: order.targetItemId,
            lotNo: OPEN_LOT,
            heatNo: '',
          },
        },
      });
      const before = existing?.quantity ?? 0;
      const after = before + qty;

      const outLot = await tx.inventoryLot.upsert({
        where: {
          itemId_lotNo_heatNo: {
            itemId: order.targetItemId,
            lotNo: OPEN_LOT,
            heatNo: '',
          },
        },
        create: {
          itemId: order.targetItemId,
          lotNo: OPEN_LOT,
          heatNo: '',
          quantity: qty,
          status: InventoryLotStatus.NORMAL,
          receivedDate: new Date(),
          locationId,
          memo: '홀가공완료(모피→완성품)',
        },
        update: {
          quantity: { increment: qty },
          locationId,
          status: InventoryLotStatus.NORMAL,
          memo: '홀가공완료(모피→완성품)',
        },
      });

      await tx.stockMove.create({
        data: {
          itemId: order.targetItemId,
          lotId: outLot.id,
          moveType: StockMoveType.PROCESS_IN,
          quantity: qty,
          beforeQty: before,
          afterQty: after,
          toLocationId: locationId,
          reason: `홀가공완료 (${order.orderNo}) · ${mopi.itemCode} → ${order.targetItem.itemCode}`,
          documentNo: order.orderNo,
        },
      });

      await tx.processOrder.update({
        where: { id: orderId },
        data: {
          status: ProcessOrderStatus.DONE,
          processStep: ProcessStep.FINISHED,
          outputQty: qty,
          endDate: new Date(),
        },
      });

      return { qty, finishedCode: order.targetItem.itemCode };
    });

    revalidateMopiPaths();
    redirect(
      dest(
        new URLSearchParams({
          ok: `홀가공완료 +${result.qty} → ${result.finishedCode}`,
        }),
      ),
    );
  } catch (e) {
    redirect(
      dest(new URLSearchParams({ err: e instanceof Error ? e.message : '홀가공완료 실패' })),
    );
  }
}
