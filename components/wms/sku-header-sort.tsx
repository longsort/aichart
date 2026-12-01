'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState } from 'react';
import {
  SKU_SORT_MODES,
  skuSortLabel,
  type SkuSortMode,
} from '@/lib/wms/sku-list-sort';

/**
 * 표 「보유」·「대기」헤더 정렬 — 클릭 시
 * [기본(보유우선)] [작은A순] [수량순] [압력순]
 * URL ?sort= 과 동기 (필터 행 칩 대체).
 */
export function SkuHeaderSort({
  sort,
  hrefFor,
  hrefByMode,
  onSelect,
  label = '보유',
  secondaryLabel,
  colSpan,
  presence = 'stock',
}: {
  sort: SkuSortMode;
  /** 클라이언트 보드에서만 — 서버 컴포넌트에서는 hrefByMode 사용 */
  hrefFor?: (mode: SkuSortMode) => string;
  /** 서버→클라이언트 직렬화 가능 (함수 prop 금지) */
  hrefByMode?: Partial<Record<SkuSortMode, string>>;
  onSelect?: (mode: SkuSortMode) => void;
  /** 주 헤더 라벨 (보유) */
  label?: string;
  /** 부 라벨 (대기) — 있으면 「보유 · 대기」 */
  secondaryLabel?: string;
  /** 보유+대기처럼 본문 열이 둘일 때 */
  colSpan?: number;
  /** stock=보유우선 · pending=대기우선(입고대기 보드) */
  presence?: 'stock' | 'pending';
}) {
  function hrefOf(mode: SkuSortMode): string {
    if (hrefByMode && hrefByMode[mode]) return hrefByMode[mode] as string;
    if (hrefFor) return hrefFor(mode);
    return '#';
  }
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLTableCellElement>(null);
  const menuId = useId();
  const title =
    secondaryLabel != null && secondaryLabel !== ''
      ? `${label} · ${secondaryLabel}`
      : label;
  const labelOpts = { presence } as const;
  const presenceHint =
    presence === 'pending'
      ? '대기중(대기>0)만 선택순 · 대기0은 아래'
      : '보유중(수량>0)만 선택순 · 0재고는 아래';

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <th
      ref={rootRef}
      colSpan={colSpan}
      className="relative px-3 py-2 text-right align-bottom"
      aria-sort={sort === 'qty' ? 'descending' : 'other'}
    >
      <button
        type="button"
        className="inline-flex max-w-full flex-col items-end gap-0.5 rounded-md px-1 py-0.5 text-right hover:bg-slate-800/80 focus:outline-none focus-visible:ring-1 focus-visible:ring-teal-500"
        aria-expanded={open}
        aria-controls={menuId}
        aria-haspopup="listbox"
        title={`정렬: ${skuSortLabel(sort, labelOpts)} — 클릭하여 변경`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="text-xs font-medium uppercase tracking-wide text-slate-400">
          {title}
          <span className="ml-1 text-[10px] text-slate-500" aria-hidden>
            ▾
          </span>
        </span>
        <span className="max-w-[9rem] truncate text-[10px] font-semibold normal-case tracking-normal text-teal-300/90">
          {skuSortLabel(sort, labelOpts)}
        </span>
      </button>
      {open ? (
        <div
          id={menuId}
          role="listbox"
          aria-label="목록 정렬"
          className="absolute right-0 top-full z-30 mt-1 min-w-[10.5rem] rounded-md border border-slate-600 bg-slate-950 py-1 shadow-lg shadow-black/40"
        >
          {SKU_SORT_MODES.map((mode) => {
            const active = sort === mode;
            const chipLabel = skuSortLabel(mode, labelOpts);
            const className = active
              ? 'flex w-full items-center px-3 py-2 text-left text-xs font-semibold text-teal-200 bg-teal-950/50'
              : 'flex w-full items-center px-3 py-2 text-left text-xs text-slate-200 hover:bg-slate-800 hover:text-teal-100';
            if (onSelect) {
              return (
                <button
                  key={mode}
                  type="button"
                  role="option"
                  aria-selected={active}
                  className={className}
                  onClick={() => {
                    onSelect(mode);
                    setOpen(false);
                  }}
                >
                  {chipLabel}
                </button>
              );
            }
            return (
              <Link
                key={mode}
                href={hrefOf(mode)}
                role="option"
                aria-selected={active}
                className={className}
                onClick={() => setOpen(false)}
              >
                {chipLabel}
              </Link>
            );
          })}
          <p className="border-t border-slate-800 px-3 py-1.5 text-[10px] leading-snug text-slate-500">
            {presenceHint}
          </p>
        </div>
      ) : null}
    </th>
  );
}
