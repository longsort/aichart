/**
 * 완성품 입고대기만 — 모피(SEMI_RAW / M-*)는 공장 가공대기(`/mopi/machining`)로 분리.
 * `/stock/pending/stats` 압력통계에 공장모피가공이 섞이지 않게 한다.
 */
export function isFinishedGoodsPendingItem(item: {
  materialType?: string | null;
  itemCode?: string | null;
}): boolean {
  const mat = String(item.materialType || '').trim();
  if (mat === 'SEMI_RAW') return false;
  const code = String(item.itemCode || '').trim();
  if (code.startsWith('M-')) return false;
  return true;
}
