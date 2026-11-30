import type { ReactNode } from 'react';
import { isScs316 } from '@/lib/wms/material';
import { catalogPressureChipLabel } from '@/lib/wms/yuil-catalog-filters';
import {
  flangeFaceTextClass,
  splitItemCodeByFace,
} from '@/lib/wms/flange-face';

/** 재고현황·입고대기 표 공통 — 압력 / 사이즈 / 품번·명칭 */
export type SkuIdentityFields = {
  pressureClass: string;
  size: string;
  itemCode: string;
  itemName: string;
  materialType?: string | null;
  locationName?: string | null;
};

/** 헤더 3열 — 재고현황과 동일 클래스 */
export function SkuIdentityHeaders() {
  return (
    <>
      <th className="px-3 py-2">압력</th>
      <th className="px-3 py-2">사이즈</th>
      <th className="px-3 py-2">품번 / 명칭</th>
    </>
  );
}

/**
 * 품번 표시 — FACE 토큰(SOFF/SORF/BLFF/BLRF)만 색, 본체는 316 빨강 / 모피 amber / 기본 slate.
 * 배지·칩 없음.
 */
export function ItemCodeWithFaceColor({
  itemCode,
  materialType,
  className = '',
}: {
  itemCode: string;
  materialType?: string | null;
  className?: string;
}) {
  const red = isScs316(materialType);
  const isMopi = String(itemCode || '').startsWith('M-');
  const base = red ? 'text-red-300' : isMopi ? 'text-amber-200/90' : 'text-slate-100';
  const { face, before, faceToken, after } = splitItemCodeByFace(itemCode);

  if (!face || !faceToken) {
    return <span className={`font-mono ${base} ${className}`}>{itemCode || '—'}</span>;
  }

  return (
    <span className={`font-mono ${base} ${className}`}>
      {before}
      <span className={`${flangeFaceTextClass(face)} font-semibold`}>{faceToken}</span>
      {after}
    </span>
  );
}

/**
 * 셀 3열 — 304: teal/sky · 316: 빨강(배지 없이 텍스트만).
 * 품번 FACE 토큰 색 구분. metaExtra: 긴급/주의 적용값 등.
 */
export function SkuIdentityCells({
  row,
  metaExtra,
}: {
  row: SkuIdentityFields;
  metaExtra?: ReactNode;
}) {
  const material = (row.materialType || '').trim();
  const location = (row.locationName || '').trim();
  const metaBits = [material, location].filter(Boolean).join(' · ');
  const red = isScs316(row.materialType);

  return (
    <>
      <td className={`px-3 py-2 font-medium ${red ? 'text-red-400' : 'text-teal-200'}`}>
        {catalogPressureChipLabel(row.pressureClass) || row.pressureClass || '—'}
      </td>
      <td className={`px-3 py-2 font-medium ${red ? 'text-red-400' : 'text-sky-200'}`}>
        {row.size || '—'}
      </td>
      <td className="px-3 py-2">
        <div>
          <ItemCodeWithFaceColor itemCode={row.itemCode} materialType={row.materialType} />
        </div>
        <div className={`text-xs ${red ? 'text-red-300/80' : 'text-slate-400'}`}>{row.itemName}</div>
        {metaBits || metaExtra ? (
          <div className={`text-[11px] ${red ? 'text-red-400/70' : 'text-slate-500'}`}>
            {metaBits || null}
            {metaExtra}
          </div>
        ) : null}
      </td>
    </>
  );
}
