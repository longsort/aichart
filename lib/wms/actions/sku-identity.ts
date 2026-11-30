'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { prisma } from '@/lib/prisma';

function safeReturnPath(raw: string): string | null {
  const p = String(raw || '').trim();
  if (!p.startsWith('/') || p.startsWith('//')) return null;
  if (p.includes('://')) return null;
  return p.split('?')[0] || null;
}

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
export async function updateSkuIdentityAction(formData: FormData) {
  const itemId = String(formData.get('itemId') || formData.get('id') || '').trim();
  const returnTo = safeReturnPath(String(formData.get('returnTo') || '')) || '/dashboard';
  const pressureClass = String(formData.get('pressureClass') || '').trim();
  const size = String(formData.get('size') || '').trim();
  const itemCode = String(formData.get('itemCode') || '').trim();
  const itemName = String(formData.get('itemName') || '').trim();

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
    redirect(
      dest(new URLSearchParams({ err: e instanceof Error ? e.message : '신원 수정 실패' })),
    );
  }

  revalidateSkuPaths();
  redirect(dest(new URLSearchParams({ ok: '신원 수정 저장' })));
}
