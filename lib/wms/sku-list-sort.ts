/**
 * SKU 목록 정렬 — 재고현황·입고대기·모피 큐 공통.
 * URL ?sort=stock|size|qty|pressure
 *
 * 보유×사이즈 배열(사이즈별 수량 패널 등): size=작은A순 · qty=수량순
 */

import { compareNominalSize, CATALOG_PRESSURE_CHIP_KEYS } from '@/lib/wms/codes';

export const SKU_SORT_MODES = ['stock', 'size', 'qty', 'pressure'] as const;

export type SkuSortMode = (typeof SKU_SORT_MODES)[number];

export type SkuSortableRow = {
  onHand?: number;
  quantity?: number; // hole-wait · 대기 등
  /** 수량순에 쓸 값(없으면 onHand→quantity). 보유우선 1차키는 항상 onHand(없으면 quantity). */
  sortQty?: number;
  pressureClass?: string | null;
  size?: string | null;
  itemCode?: string | null;
};

/** 사이즈×수량 배열 행 (전체재고 사이즈별 · 밴드 압력합 등) */
export type HeldSizeQtyRow = {
  size?: string | null;
  pressureClass?: string | null;
  onHandTotal?: number;
  onHand?: number;
  quantity?: number;
  skuCount?: number;
};

const PRESSURE_RANK = new Map(
  CATALOG_PRESSURE_CHIP_KEYS.map((k, i) => [k.trim().toLowerCase(), i]),
);

export function parseSkuSortMode(raw?: string | null): SkuSortMode {
  const v = String(raw || '')
    .trim()
    .toLowerCase();
  if (v === 'size' || v === 'a' || v === 'sizeasc' || v === 'smalla') return 'size';
  if (v === 'qty' || v === 'quantity' || v === 'onhand') return 'qty';
  if (v === 'pressure' || v === 'pc' || v === 'pressureclass') return 'pressure';
  // stock | default | stockfirst | …
  return 'stock';
}

export function skuSortLabel(mode: SkuSortMode): string {
  if (mode === 'size') return '작은A순';
  if (mode === 'qty') return '수량순';
  if (mode === 'pressure') return '압력순';
  return '기본(보유우선)';
}

/** 보유중 여부 — onHand 우선, 없으면 quantity (홀/대기 큐) */
function stockPresence(r: SkuSortableRow): 0 | 1 {
  const n =
    typeof r.onHand === 'number'
      ? r.onHand
      : typeof r.quantity === 'number'
        ? r.quantity
        : 0;
  return n > 0 ? 0 : 1;
}

function qtyOf(r: SkuSortableRow): number {
  if (typeof r.sortQty === 'number') return r.sortQty;
  if (typeof r.onHand === 'number') return r.onHand;
  if (typeof r.quantity === 'number') return r.quantity;
  return 0;
}

function heldQtyOf(r: HeldSizeQtyRow): number {
  if (typeof r.onHandTotal === 'number') return r.onHandTotal;
  if (typeof r.onHand === 'number') return r.onHand;
  if (typeof r.quantity === 'number') return r.quantity;
  return 0;
}

/** 압력 안정 정렬키 — 카탈로그 칩 순서 우선, 없으면 숫자·문자열 */
export function comparePressureClass(a?: string | null, b?: string | null): number {
  const aa = String(a || '').trim();
  const bb = String(b || '').trim();
  if (aa === bb) return 0;
  const ra = PRESSURE_RANK.get(aa.toLowerCase());
  const rb = PRESSURE_RANK.get(bb.toLowerCase());
  if (ra != null && rb != null) return ra - rb;
  if (ra != null) return -1;
  if (rb != null) return 1;
  const na = Number((aa.match(/(\d+)/) || [])[1]);
  const nb = Number((bb.match(/(\d+)/) || [])[1]);
  if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
  return aa.localeCompare(bb, 'ko');
}

function compareCode(a?: string | null, b?: string | null): number {
  return String(a || '').localeCompare(String(b || ''), 'ko');
}

function compareBase(a: SkuSortableRow, b: SkuSortableRow): number {
  const bySize = compareNominalSize(String(a.size || ''), String(b.size || ''));
  if (bySize !== 0) return bySize;
  const byPc = comparePressureClass(a.pressureClass, b.pressureClass);
  if (byPc !== 0) return byPc;
  return compareCode(a.itemCode, b.itemCode);
}

/**
 * 정렬 비교자.
 * 1차키(항상): 보유중(onHand>0, 없으면 quantity>0) → 그 다음 0재고.
 * 2차키(선택 모드, 보유중 그룹·0재고 그룹 각각):
 * - stock(기본): 수량 내림 → 사이즈·압력·품번
 * - size: 작은 A 오름 → 수량·압력·품번
 * - qty: 수량 내림 → 사이즈·품번
 * - pressure: 압력 카탈로그 순 → 사이즈·수량·품번
 */
export function compareSkuRows(a: SkuSortableRow, b: SkuSortableRow, mode: SkuSortMode): number {
  const aStock = stockPresence(a);
  const bStock = stockPresence(b);
  if (aStock !== bStock) return aStock - bStock;

  if (mode === 'size') {
    const bySize = compareNominalSize(String(a.size || ''), String(b.size || ''));
    if (bySize !== 0) return bySize;
    const byQty = qtyOf(b) - qtyOf(a);
    if (byQty !== 0) return byQty;
    const byPc = comparePressureClass(a.pressureClass, b.pressureClass);
    if (byPc !== 0) return byPc;
    return compareCode(a.itemCode, b.itemCode);
  }
  if (mode === 'qty') {
    const byQty = qtyOf(b) - qtyOf(a);
    if (byQty !== 0) return byQty;
    return compareBase(a, b);
  }
  if (mode === 'pressure') {
    const byPc = comparePressureClass(a.pressureClass, b.pressureClass);
    if (byPc !== 0) return byPc;
    const bySize = compareNominalSize(String(a.size || ''), String(b.size || ''));
    if (bySize !== 0) return bySize;
    const byQty = qtyOf(b) - qtyOf(a);
    if (byQty !== 0) return byQty;
    return compareCode(a.itemCode, b.itemCode);
  }
  // stock (기본·보유우선 2차)
  const byQty = qtyOf(b) - qtyOf(a);
  if (byQty !== 0) return byQty;
  return compareBase(a, b);
}

export function sortSkuRows<T extends SkuSortableRow>(rows: T[], mode: SkuSortMode): T[] {
  return [...rows].sort((a, b) => compareSkuRows(a, b, mode));
}

/**
 * 보유 중 사이즈×수량(또는 압력×수량) 배열 정렬.
 * - size / stock / pressure → 작은 A(사이즈) 오름차순 (압력행이면 압력순 우선)
 * - qty → 수량 내림차순
 */
export function sortHeldSizeQtyRows<T extends HeldSizeQtyRow>(
  rows: T[],
  mode: SkuSortMode,
): T[] {
  const byQty = mode === 'qty';
  return [...rows].sort((a, b) => {
    if (byQty) {
      const qa = heldQtyOf(a);
      const qb = heldQtyOf(b);
      if (qb !== qa) return qb - qa;
      const bySize = compareNominalSize(String(a.size || ''), String(b.size || ''));
      if (bySize !== 0) return bySize;
      return comparePressureClass(a.pressureClass, b.pressureClass);
    }
    // 작은A순 (사이즈 있으면 사이즈, 없으면 압력)
    const hasSize = Boolean(String(a.size || '').trim() || String(b.size || '').trim());
    if (hasSize) {
      const sa = String(a.size || '').trim() || '—';
      const sb = String(b.size || '').trim() || '—';
      if (sa === '—' && sb !== '—') return 1;
      if (sb === '—' && sa !== '—') return -1;
      const bySize = compareNominalSize(sa, sb);
      if (bySize !== 0) return bySize;
    } else {
      const byPc = comparePressureClass(a.pressureClass, b.pressureClass);
      if (byPc !== 0) return byPc;
    }
    return heldQtyOf(b) - heldQtyOf(a);
  });
}

/** 사이즈별 패널 기본 정렬 — URL sort 없으면 작은A순 */
export function heldArraySortMode(sort: SkuSortMode): SkuSortMode {
  if (sort === 'qty') return 'qty';
  return 'size';
}
