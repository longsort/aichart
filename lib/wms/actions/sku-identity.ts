'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';
import {
  isSoftAction,
  returnToWithFlash,
  safeReturnPath,
  type SoftActionResult,
} from '@/lib/wms/safe-return';

function revalidateSkuPaths() {
  revalidatePath('/dashboard');
  revalidatePath('/stock/pending');
  revalidatePath('/stock/pending/stats');
  revalidatePath('/mopi/pending');
  revalidatePath('/mopi/machining');
  revalidatePath('/mopi/hole');
  revalidatePath('/items');
  revalidatePath('/inventory');
}

/**
 * SKU 신원 수정 — 압력·사이즈·품번·명칭.
 * 대기/가공 수량과 무관 (큐 화면 공통).
 */
export async function updateSkuIdentityAction(
  formData: FormData,
): Promise<SoftActionResult | void> {
  const itemId = String(formData.get('itemId') || formData.get('id') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || ''), '/dashboard');
  const pressureClass = String(formData.get('pressureClass') || '').trim();
  const size = String(formData.get('size') || '').trim();
  const itemCode = String(formData.get('itemCode') || '').trim();
  const itemName = String(formData.get('itemName') || '').trim();
  const soft = isSoftAction(formData);

  const flash = (msg: SoftActionResult): SoftActionResult | void => {
    if (soft) return msg;
    redirect(
      returnToWithFlash(returnTo, { ok: msg.ok || '', err: msg.err || '' }, '/dashboard'),
    );
  };

  if (!itemId) return flash({ err: '품목을 선택하세요.' });
  if (!itemCode || !itemName) return flash({ err: '품번·명칭은 필수입니다.' });
  if (!pressureClass || !size) return flash({ err: '압력·사이즈는 필수입니다.' });

  try {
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
        data: { itemCode, itemName, pressureClass, size },
      });
    });
  } catch (e) {
    return flash({ err: e instanceof Error ? e.message : '신원 수정 실패' });
  }

  revalidateSkuPaths();
  return flash({ ok: '신원 수정 저장' });
}
