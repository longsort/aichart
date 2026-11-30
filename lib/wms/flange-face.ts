/**
 * 플랜지 면·형식 — SOFF / SORF / BLFF / BLRF
 * URL ?face= · 품번 토큰 F-304-SOFF-10K-50A
 */

export const FLANGE_FACE_TYPES = ['SOFF', 'SORF', 'BLFF', 'BLRF'] as const;

export type FlangeFaceType = (typeof FLANGE_FACE_TYPES)[number];

export type FaceFilter = 'ALL' | FlangeFaceType;

const FACE_SET = new Set<string>(FLANGE_FACE_TYPES);

export function isFlangeFaceType(raw?: string | null): raw is FlangeFaceType {
  const v = String(raw || '')
    .trim()
    .toUpperCase();
  return FACE_SET.has(v);
}

export function parseFaceFilter(raw?: string | null): FaceFilter {
  const v = String(raw || '')
    .trim()
    .toUpperCase();
  if (isFlangeFaceType(v)) return v;
  return 'ALL';
}

/** 품번·명칭에서 FACE 토큰 추출 (없으면 null) */
export function extractFaceFromSku(itemCode?: string | null, itemName?: string | null): FlangeFaceType | null {
  const code = String(itemCode || '').toUpperCase();
  for (const f of FLANGE_FACE_TYPES) {
    if (code.includes(`-${f}-`) || code.endsWith(`-${f}`)) return f;
  }
  const name = String(itemName || '').toUpperCase();
  for (const f of FLANGE_FACE_TYPES) {
    if (name.includes(f)) return f;
  }
  return null;
}

/** 필터 매칭 — ALL이면 통과, 아니면 품번/명칭에 FACE 포함 */
export function itemMatchesFaceFilter(
  item: { itemCode?: string | null; itemName?: string | null },
  face: FaceFilter,
): boolean {
  if (face === 'ALL') return true;
  const got = extractFaceFromSku(item.itemCode, item.itemName);
  return got === face;
}

export function faceChipLabel(f: FaceFilter): string {
  if (f === 'ALL') return '전체';
  return f;
}

export function faceTypeTitle(f: FlangeFaceType): string {
  const m: Record<FlangeFaceType, string> = {
    SOFF: 'Slip-On Flat Face (SOFF)',
    SORF: 'Slip-On Raised Face (SORF)',
    BLFF: 'Blind Flat Face (BLFF)',
    BLRF: 'Blind Raised Face (BLRF)',
  };
  return m[f];
}

/**
 * 품번 FACE 토큰 색 — 배지 없이 텍스트만.
 * FF(평면)=cool · RF(돌기)=warm · SO=밝은 쪽 · BL=진한 쪽.
 * 316 본체 빨강은 유지하고 FACE 구간만 이 색.
 */
export const FLANGE_FACE_TEXT_CLASS: Record<FlangeFaceType, string> = {
  SOFF: 'text-sky-300',
  SORF: 'text-amber-300',
  BLFF: 'text-violet-300',
  BLRF: 'text-rose-300',
};

export function flangeFaceTextClass(face?: FlangeFaceType | null): string {
  if (!face) return '';
  return FLANGE_FACE_TEXT_CLASS[face];
}

/** 품번 입력칸용 — FACE 있으면 해당 색, 없으면 재질 기본 */
export function itemCodeFaceInputClass(
  itemCode?: string | null,
  itemName?: string | null,
  opts?: { materialType?: string | null; is316?: boolean },
): string {
  const face = extractFaceFromSku(itemCode, itemName);
  if (face) return FLANGE_FACE_TEXT_CLASS[face];
  if (opts?.is316) return 'text-red-200';
  const code = String(itemCode || '');
  if (code.startsWith('M-')) return 'text-amber-200/90';
  return 'text-slate-100';
}

/** 품번을 FACE 토큰 기준으로 분할 (표시용) */
export function splitItemCodeByFace(itemCode?: string | null): {
  face: FlangeFaceType | null;
  before: string;
  faceToken: string;
  after: string;
} {
  const code = String(itemCode || '');
  const face = extractFaceFromSku(code, null);
  if (!face) return { face: null, before: code, faceToken: '', after: '' };
  const upper = code.toUpperCase();
  const token = `-${face}-`;
  let idx = upper.indexOf(token);
  if (idx >= 0) {
    return {
      face,
      before: code.slice(0, idx + 1),
      faceToken: code.slice(idx + 1, idx + 1 + face.length),
      after: code.slice(idx + 1 + face.length),
    };
  }
  const endToken = `-${face}`;
  idx = upper.lastIndexOf(endToken);
  if (idx >= 0 && idx + endToken.length === upper.length) {
    return {
      face,
      before: code.slice(0, idx + 1),
      faceToken: code.slice(idx + 1),
      after: '',
    };
  }
  return { face, before: code, faceToken: '', after: '' };
}
