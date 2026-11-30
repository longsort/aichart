/**
 * FACE 없는 완성품 품번 → 표준 SOFF 품번.
 * F-304-10K-125A → F-304-SOFF-10K-125A
 * F-316-10K-50A  → F-316-SOFF-10K-50A
 * (이미 FACE 토큰이 있으면 null)
 */
import { FLANGE_FACE_TYPES } from '@/lib/wms/flange-face';

export function plainFinishedToSoffCode(itemCode: string): string | null {
  const code = String(itemCode || '').trim();
  const upper = code.toUpperCase();
  for (const f of FLANGE_FACE_TYPES) {
    if (upper.includes(`-${f}-`) || upper.endsWith(`-${f}`)) return null;
  }
  const m = code.match(/^F-(304|316)-(.+)$/i);
  if (!m) return null;
  return `F-${m[1].toUpperCase()}-SOFF-${m[2]}`;
}
