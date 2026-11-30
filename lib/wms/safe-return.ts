/**
 * returnTo 안전 검사 — 경로 + 쿼리 허용 (필터·검색 유지).
 * `?` 뒤도 보존. 외부 URL·프로토콜 상대는 거부.
 */
export function safeReturnPath(raw: string, fallback = '/dashboard'): string {
  const p = String(raw || '').trim();
  if (!p.startsWith('/') || p.startsWith('//')) return fallback;
  if (p.includes('://')) return fallback;
  return p || fallback;
}

/** returnTo(쿼리 포함)에 flash(ok/err) 병합 */
export function returnToWithFlash(
  returnTo: string,
  flash: Record<string, string>,
  fallback = '/dashboard',
): string {
  const base = safeReturnPath(returnTo, fallback);
  try {
    const u = new URL(base, 'http://wms.local');
    for (const [k, v] of Object.entries(flash)) {
      if (v) u.searchParams.set(k, v);
      else u.searchParams.delete(k);
    }
    const q = u.searchParams.toString();
    return q ? `${u.pathname}?${q}` : u.pathname;
  } catch {
    return fallback;
  }
}

export function isSoftAction(formData: FormData): boolean {
  const v = String(formData.get('_soft') || formData.get('soft') || '').trim();
  return v === '1' || v === 'true';
}

export type SoftActionResult = { ok?: string; err?: string };
