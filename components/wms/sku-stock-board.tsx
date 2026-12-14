'use client';

import Link from 'next/link';
import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  quickCreateSkuAction,
  quickSetOnHandAction,
  quickStockInAction,
  quickStockOutAction,
  quickUpdateSkuAlertAction,
} from '@/lib/wms/actions/sku-quick';
import { updateSkuIdentityAction } from '@/lib/wms/actions/sku-identity';
import { quickSaveDashboardGlobalThresholdsAction } from '@/lib/wms/actions/stock-alerts';
import { PRODUCT_TYPES, PRESSURE_CLASSES, NOMINAL_SIZES } from '@/lib/wms/codes';
import { catalogPressureChipLabel } from '@/lib/wms/yuil-catalog-filters';
import type {
  BandCounts,
  BandPressureBreakdown,
  SizeOnHandTotal,
  SkuBoardRow,
} from '@/lib/wms/sku-board';
import { bandLabelKo, bandTextClass, type StockAlertBand } from '@/lib/wms/stock-alerts';
import { wmsControlCompact, wmsLabel } from '@/components/wms/wms-form-styles';
import { PressureOpenChip } from '@/components/wms/pressure-open-chip';
import { BandSummaryOpenCard } from '@/components/wms/band-summary-open-card';
import { SkuListFilterPanel } from '@/components/wms/sku-list-filter-panel';
import { ItemCodeWithFaceColor, SkuIdentityHeaders } from '@/components/wms/sku-identity-cells';
import { SkuIdentityEditCells } from '@/components/wms/sku-identity-edit-cells';
import type { MaterialFilter } from '@/lib/wms/material';
import type { FaceFilter } from '@/lib/wms/flange-face';
import {
  heldArraySortMode,
  sortHeldSizeQtyRows,
  sortSkuRows,
  type SkuSortMode,
} from '@/lib/wms/sku-list-sort';
import { SkuSortChips } from '@/components/wms/sku-sort-chips';
import { SkuHeaderSort } from '@/components/wms/sku-header-sort';
import { StickyActionForm } from '@/components/wms/sticky-action-form';
import { buildSkuFilterHref } from '@/lib/wms/sku-filter-query';
import { matchesSkuQuickSearch } from '@/lib/wms/sku-quick-search';

/** 라이브 검색·표 페이지 — DOM/폼 동결 방지 */
const LIVE_PAGE_SIZE = 80;

function buildHref(
  pressure: string,
  size: string,
  extra?: Record<string, string | undefined>,
) {
  const sp = new URLSearchParams();
  if (pressure && pressure !== 'ALL') sp.set('pressure', pressure);
  if (size && size !== 'ALL') sp.set('size', size);
  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      if (v) sp.set(k, v);
    }
  }
  const q = sp.toString();
  return q ? `/dashboard?${q}` : '/dashboard';
}

/** 밴드 요약 표 상한 — 전체 SKU 표와 별도 (동결 방지) */
const BAND_PANEL_ROW_CAP = 60;

function bandPressureLabel(pressureClass: string): string {
  return catalogPressureChipLabel(pressureClass) || pressureClass || '—';
}

export function SkuStockBoard({
  rows,
  previewRows,
  pressures,
  sizes,
  pressure,
  size,
  q = '',
  material = 'ALL',
  face = 'ALL',
  sort = 'stock',
  overallTotal,
  filteredTotal,
  skuCount,
  page = 1,
  pageSize = 80,
  totalPages = 1,
  bandCounts,
  bandPressureBreakdown,
  activeBand,
  activePanel,
  pressureTotals,
  sizeTotals,
  shortageOnly,
  pressureLabels,
  globalCriticalBelow,
  globalWarnBelow,
  err,
  ok,
}: {
  rows: SkuBoardRow[];
  /** 밴드 요약 미리보기 (페이지와 무관, 상한) */
  previewRows?: SkuBoardRow[];
  pressures: string[];
  sizes: string[];
  pressure: string;
  size: string;
  /** 빠른찾기 (압력·사이즈·품번) — URL ?q= */
  q?: string;
  /** 재질 필터 — URL ?material= */
  material?: MaterialFilter;
  /** 면·형식 필터 — URL ?face= */
  face?: FaceFilter;
  /** 목록 정렬 — URL ?sort= */
  sort?: SkuSortMode;
  overallTotal: number;
  filteredTotal: number;
  skuCount: number;
  page?: number;
  pageSize?: number;
  totalPages?: number;
  bandCounts: BandCounts;
  bandPressureBreakdown: BandPressureBreakdown;
  activeBand?: StockAlertBand;
  /** sizes = 전체 재고 사이즈별 수량 */
  activePanel?: 'sizes';
  pressureTotals: Record<string, number>;
  sizeTotals: SizeOnHandTotal[];
  shortageOnly: boolean;
  pressureLabels?: Record<string, string>;
  /** 전역 긴급/주의 (카드에서 편집) */
  globalCriticalBelow: number;
  globalWarnBelow: number;
  err?: string;
  ok?: string;
}) {
  const searchQ = (q || '').trim();
  const [liveQ, setLiveQ] = useState(searchQ);
  const [clientPage, setClientPage] = useState(Math.max(1, page));

  useEffect(() => {
    setLiveQ(searchQ);
  }, [searchQ]);

  useEffect(() => {
    setClientPage(1);
  }, [liveQ, pressure, size, material, face, sort, activeBand, shortageOnly]);

  /** 칩 필터로 로드된 전체 행 위 즉시 검색 — 키 입력 RSC 없음 */
  const filteredRows = useMemo(() => {
    const query = liveQ.trim();
    if (!query) return rows;
    return rows.filter((r) =>
      matchesSkuQuickSearch(
        {
          pressureClass: r.pressureClass,
          size: r.size,
          itemCode: r.itemCode,
          itemName: r.itemName,
          extra: `${catalogPressureChipLabel(r.pressureClass) || r.pressureClass}`,
        },
        query,
      ),
    );
  }, [rows, liveQ]);

  const liveSkuCount = filteredRows.length;
  const liveFilteredTotal = useMemo(
    () => filteredRows.reduce((s, r) => s + r.onHand, 0),
    [filteredRows],
  );
  const livePageSize = LIVE_PAGE_SIZE;
  const liveTotalPages = Math.max(1, Math.ceil(liveSkuCount / livePageSize));
  const safePage = Math.min(clientPage, liveTotalPages);
  const displayRows = filteredRows.slice((safePage - 1) * livePageSize, safePage * livePageSize);

  const materialExtra =
    material && material !== 'ALL' ? { material } : ({} as Record<string, string | undefined>);
  const faceExtra = face && face !== 'ALL' ? { face } : ({} as Record<string, string | undefined>);
  const sortExtra = sort && sort !== 'stock' ? { sort } : ({} as Record<string, string | undefined>);

  const shortageExtra = shortageOnly ? { shortage: '1' } : undefined;
  const chipExtra = { ...materialExtra, ...faceExtra, ...sortExtra, ...shortageExtra };
  const arraySort = heldArraySortMode(sort);
  const sortedSizeTotals = sortHeldSizeQtyRows(sizeTotals, arraySort);
  const activeBreakdownRaw = activeBand ? bandPressureBreakdown[activeBand] : [];
  const activeBreakdown = sortHeldSizeQtyRows(activeBreakdownRaw, arraySort);
  const activeBandTotal = activeBand ? bandCounts[activeBand] : 0;
  const bandSource = previewRows && previewRows.length ? previewRows : rows;
  const bandListBase = activeBand ? bandSource.slice(0, BAND_PANEL_ROW_CAP) : [];
  // 긴급·주의 창만: 같은 압력끼리 묶고 카탈로그 압력순 → 사이즈(작은A) → 보유 → 품번
  const groupBandByPressure = activeBand === 'critical' || activeBand === 'warn';
  const bandListRows = groupBandByPressure ? sortSkuRows(bandListBase, 'pressure') : bandListBase;
  const bandListOmitted = activeBand ? Math.max(0, activeBandTotal - bandListRows.length) : 0;
  const sizesPanelOnly = activePanel === 'sizes';
  const filterPreserveExtra: Record<string, string | undefined> = {
    ...shortageExtra,
    ...(activeBand ? { band: activeBand } : {}),
    ...(activePanel === 'sizes' ? { panel: 'sizes' } : {}),
  };
  const liveSearchQ = liveQ.trim();
  const bandCardClass = (band: StockAlertBand, base: string) =>
    `${base} block transition hover:ring-2 hover:ring-teal-500/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-400 ${
      activeBand === band ? 'ring-2 ring-teal-500/70' : ''
    }`;

  return (
    <div className="space-y-4">
      {err ? (
        <p className="rounded-md border border-red-800/60 bg-red-950/40 px-3 py-2 text-sm text-red-200">{err}</p>
      ) : null}
      {ok ? (
        <p className="rounded-md border border-emerald-800/60 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-200">{ok}</p>
      ) : null}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-7">
        <BandSummaryOpenCard
          href={buildHref('ALL', 'ALL', { ...materialExtra, panel: 'sizes' })}
          className={`rounded-lg border border-slate-700 bg-slate-900/70 px-4 py-3 transition hover:ring-2 hover:ring-teal-500/50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-400 ${
            activePanel === 'sizes' ? 'ring-2 ring-teal-500/70' : ''
          }`}
          title="사이즈별 보유 수량 — 새 창"
        >
          <div className="text-xs text-slate-400">전체 재고 합계 · 클릭=사이즈별</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-teal-300">{overallTotal.toLocaleString()}</div>
        </BandSummaryOpenCard>
        <div className="rounded-lg border border-slate-700 bg-slate-900/70 px-4 py-3">
          <div className="text-xs text-slate-400">필터 재고 합계</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-sky-300">
            {(liveSearchQ ? liveFilteredTotal : filteredTotal).toLocaleString()}
          </div>
        </div>
        <div className="rounded-lg border border-slate-700 bg-slate-900/70 px-4 py-3">
          <div className="text-xs text-slate-400">표시 SKU</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-slate-100">
            {(liveSearchQ ? liveSkuCount : skuCount).toLocaleString()}
          </div>
        </div>
        <BandSummaryOpenCard
          href={buildHref(pressure, size, { ...materialExtra, band: 'empty' })}
          className={bandCardClass('empty', 'rounded-lg border border-slate-600 bg-slate-900/80 px-4 py-3')}
          title="미입고(0) SKU — 품명/사이즈/보유 새 창"
        >
          <div className="text-xs text-slate-400">미입고 · 클릭=새 창</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-slate-200">
            {(bandCounts.empty ?? 0).toLocaleString()}
          </div>
        </BandSummaryOpenCard>
        <div
          className={bandCardClass(
            'critical',
            'rounded-lg border border-red-900/60 bg-red-950/30 px-4 py-3',
          )}
        >
          <BandSummaryOpenCard
            href={buildHref(pressure, size, { ...materialExtra, band: 'critical' })}
            className="block"
            title="긴급 SKU — 품명/사이즈/보유 새 창"
          >
            <div className="text-xs text-red-300/80">긴급 · 클릭=새 창</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-red-400">
              {bandCounts.critical.toLocaleString()}
            </div>
          </BandSummaryOpenCard>
          <StickyActionForm
            action={quickSaveDashboardGlobalThresholdsAction}
            className="mt-2 flex flex-wrap items-end gap-1.5 border-t border-red-900/40 pt-2"
          >
            <input type="hidden" name="pressure" value={pressure === 'ALL' ? '' : pressure} />
            <input type="hidden" name="size" value={size === 'ALL' ? '' : size} />
            {shortageOnly ? <input type="hidden" name="shortage" value="1" /> : null}
            {activeBand ? <input type="hidden" name="band" value={activeBand} /> : null}
            <input type="hidden" name="warnBelowSku" value={globalWarnBelow} />
            <label className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[10px] text-red-300/70">긴급 &lt;</span>
              <input
                name="criticalBelowSku"
                type="number"
                min={0}
                defaultValue={globalCriticalBelow}
                required
                className={`${wmsControlCompact} w-20 border-red-900/50 bg-red-950/40 text-red-100`}
                aria-label="전역 긴급 기준"
              />
            </label>
            <button
              type="submit"
              className="inline-flex min-h-8 items-center rounded-md bg-red-900/80 px-2 text-[11px] font-semibold text-red-50 hover:bg-red-800"
            >
              적용
            </button>
          </StickyActionForm>
        </div>
        <div
          className={bandCardClass('warn', 'rounded-lg border border-amber-900/60 bg-amber-950/25 px-4 py-3')}
        >
          <BandSummaryOpenCard
            href={buildHref(pressure, size, { ...materialExtra, band: 'warn' })}
            className="block"
            title="주의 SKU — 품명/사이즈/보유 새 창"
          >
            <div className="text-xs text-amber-200/80">주의 · 클릭=새 창</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-amber-300">
              {bandCounts.warn.toLocaleString()}
            </div>
          </BandSummaryOpenCard>
          <StickyActionForm
            action={quickSaveDashboardGlobalThresholdsAction}
            className="mt-2 flex flex-wrap items-end gap-1.5 border-t border-amber-900/40 pt-2"
          >
            <input type="hidden" name="pressure" value={pressure === 'ALL' ? '' : pressure} />
            <input type="hidden" name="size" value={size === 'ALL' ? '' : size} />
            {shortageOnly ? <input type="hidden" name="shortage" value="1" /> : null}
            {activeBand ? <input type="hidden" name="band" value={activeBand} /> : null}
            <input type="hidden" name="criticalBelowSku" value={globalCriticalBelow} />
            <label className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[10px] text-amber-200/70">주의 &lt;</span>
              <input
                name="warnBelowSku"
                type="number"
                min={0}
                defaultValue={globalWarnBelow}
                required
                className={`${wmsControlCompact} w-20 border-amber-900/50 bg-amber-950/40 text-amber-100`}
                aria-label="전역 주의 기준"
              />
            </label>
            <button
              type="submit"
              className="inline-flex min-h-8 items-center rounded-md bg-amber-900/80 px-2 text-[11px] font-semibold text-amber-50 hover:bg-amber-800"
            >
              적용
            </button>
          </StickyActionForm>
        </div>
        <BandSummaryOpenCard
          href={buildHref(pressure, size, { ...materialExtra, band: 'ok' })}
          className={bandCardClass('ok', 'rounded-lg border border-emerald-900/60 bg-emerald-950/25 px-4 py-3')}
          title="정상 SKU — 품명/사이즈/보유 새 창"
        >
          <div className="text-xs text-emerald-200/80">정상 · 클릭=새 창</div>
          <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-300">
            {bandCounts.ok.toLocaleString()}
          </div>
        </BandSummaryOpenCard>
      </section>

      {activePanel === 'sizes' ? (
        <section className="rounded-lg border border-teal-800/50 bg-teal-950/20 px-4 py-3">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-100">
              전체 재고 · 사이즈별 수량 ({sortedSizeTotals.length.toLocaleString()}종) · 합계{' '}
              {overallTotal.toLocaleString()}
            </h2>
            <Link
              href="/dashboard"
              className="text-xs text-slate-400 underline-offset-2 hover:text-teal-200 hover:underline"
            >
              닫기
            </Link>
          </div>
          <p className="mb-2 text-xs text-slate-400">
            보유 중 사이즈 배열 · 작은A순 / 수량순 선택 · 사이즈 클릭 시 해당 필터
          </p>
          <div className="mb-3">
            <SkuSortChips
              label="배열 정렬"
              modes={['size', 'qty']}
              sort={arraySort === 'qty' ? 'qty' : 'size'}
              hrefFor={(mode) =>
                buildHref(pressure, size, {
                  ...materialExtra,
                  ...faceExtra,
                  panel: 'sizes',
                  sort: mode,
                })
              }
            />
          </div>
          {sortedSizeTotals.length === 0 ? (
            <p className="text-sm text-slate-400">등록된 사이즈 없음</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[360px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-700 text-xs uppercase tracking-wide text-slate-400">
                    <th className="px-2 py-1.5">사이즈</th>
                    <th className="px-2 py-1.5 text-right">SKU 수</th>
                    <th className="px-2 py-1.5 text-right">보유(qty)</th>
                    <th className="px-2 py-1.5">필터</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedSizeTotals.map((row) => (
                    <tr key={row.size} className="border-b border-slate-800/70">
                      <td className="px-2 py-1.5 font-semibold text-sky-200">{row.size}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-slate-300">
                        {row.skuCount.toLocaleString()}
                      </td>
                      <td
                        className={`px-2 py-1.5 text-right tabular-nums font-semibold ${
                          row.onHandTotal > 0 ? 'text-teal-300' : 'text-slate-400'
                        }`}
                      >
                        {row.onHandTotal.toLocaleString()}
                      </td>
                      <td className="px-2 py-1.5">
                        {row.size !== '—' ? (
                          <Link
                            href={buildHref('ALL', row.size, {
                              ...materialExtra,
                              ...faceExtra,
                              ...sortExtra,
                            })}
                            className="text-xs text-teal-300/90 underline-offset-2 hover:underline"
                          >
                            이 사이즈만
                          </Link>
                        ) : (
                          <span className="text-xs text-slate-500">—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}

      {activeBand ? (
        <section
          className={`rounded-lg border px-4 py-3 ${
            activeBand === 'empty'
              ? 'border-slate-600 bg-slate-900/50'
              : activeBand === 'critical'
                ? 'border-red-900/60 bg-red-950/25'
                : activeBand === 'warn'
                  ? 'border-amber-900/60 bg-amber-950/20'
                  : 'border-emerald-900/60 bg-emerald-950/20'
          }`}
        >
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-100">
              {bandLabelKo(activeBand)} {activeBandTotal.toLocaleString()} SKU · 품명/사이즈/보유
            </h2>
            <Link href="/dashboard" className="text-xs text-slate-400 underline-offset-2 hover:text-teal-200 hover:underline">
              전체 재고로
            </Link>
          </div>
          <p className="mb-3 text-xs text-slate-500">
            밴드 해당 SKU 목록 (압력·사이즈·품명·보유)
            {groupBandByPressure ? ' · 같은 압력끼리 묶음 (카탈로그 압력순, 안에서 사이즈 작은A순)' : ''}
            {' · 아래 표에서 보유 저장/입고/출고'}
          </p>
          {activeBandTotal === 0 ? (
            <p className="text-sm text-slate-400">해당 밴드 SKU 없음</p>
          ) : bandListRows.length === 0 ? (
            <p className="text-sm text-slate-400">
              {activeBandTotal.toLocaleString()} SKU — 아래 표에서 확인/편집 (페이지네이션)
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-700 text-xs uppercase tracking-wide text-slate-400">
                    <th className="px-2 py-1.5">압력</th>
                    <th className="px-2 py-1.5">사이즈</th>
                    <th className="px-2 py-1.5">품명</th>
                    <th className="px-2 py-1.5 text-right">보유</th>
                  </tr>
                </thead>
                <tbody>
                  {bandListRows.map((r, idx) => {
                    const pressureLabel = bandPressureLabel(r.pressureClass);
                    const prev = idx > 0 ? bandListRows[idx - 1] : null;
                    const showGroup =
                      groupBandByPressure &&
                      (!prev || bandPressureLabel(prev.pressureClass) !== pressureLabel);
                    return (
                      <Fragment key={`band-${r.id}`}>
                        {showGroup ? (
                          <tr className="border-b border-slate-700 bg-slate-950/70">
                            <td
                              colSpan={4}
                              className="px-2 py-1 text-[11px] font-semibold tracking-wide text-teal-200"
                            >
                              {pressureLabel}
                            </td>
                          </tr>
                        ) : null}
                        <tr className="border-b border-slate-800/70">
                          <td className="px-2 py-1.5 font-medium text-teal-200">{pressureLabel}</td>
                          <td className="px-2 py-1.5 font-semibold text-sky-200">{r.size || '—'}</td>
                          <td className="px-2 py-1.5">
                            <div className="text-slate-100">{r.itemName}</div>
                            <div className="text-[11px]">
                              <ItemCodeWithFaceColor
                                itemCode={r.itemCode}
                                materialType={r.materialType}
                                className="opacity-90"
                              />
                            </div>
                          </td>
                          <td className={`px-2 py-1.5 text-right tabular-nums ${bandTextClass(r.band)}`}>
                            {r.onHand.toLocaleString()}
                            <span className="ml-1 text-[10px] font-normal text-slate-500">{r.unit}</span>
                          </td>
                        </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
              {bandListOmitted > 0 ? (
                <p className="mt-2 text-xs text-slate-400">
                  +{bandListOmitted.toLocaleString()}건 더 — 아래 SKU 표에서 페이지로 확인
                </p>
              ) : null}
            </div>
          )}
          {activeBreakdown.length > 0 ? (
            <details className="mt-3 rounded-md border border-slate-800 bg-slate-950/40 px-3 py-2 text-xs text-slate-500">
              <summary className="cursor-pointer text-slate-400 hover:text-slate-200">
                보유 중 압력 합계 ({activeBreakdown.length}) ·{' '}
                {arraySort === 'qty' ? '수량순' : '작은A/압력순'}
              </summary>
              <table className="mt-2 w-full min-w-[360px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-xs uppercase tracking-wide text-slate-500">
                    <th className="px-2 py-1.5">압력등급</th>
                    <th className="px-2 py-1.5 text-right">SKU 수</th>
                    <th className="px-2 py-1.5 text-right">보유합</th>
                    <th className="px-2 py-1.5">필터</th>
                  </tr>
                </thead>
                <tbody>
                  {activeBreakdown.map((row) => (
                    <tr key={row.pressureClass} className="border-b border-slate-800/60">
                      <td className="px-2 py-1.5 text-teal-200/90">
                        {pressureLabels?.[row.pressureClass] ||
                          catalogPressureChipLabel(row.pressureClass) ||
                          row.pressureClass}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-slate-300">
                        {row.skuCount.toLocaleString()}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-slate-400">
                        {row.onHandTotal.toLocaleString()}
                      </td>
                      <td className="px-2 py-1.5">
                        <PressureOpenChip
                          href={buildHref(row.pressureClass, size, {
                            ...materialExtra,
                            ...(activeBand ? { band: activeBand } : {}),
                          })}
                          className="text-xs text-sky-300 underline-offset-2 hover:underline"
                          title={`${row.pressureClass} · ${bandLabelKo(activeBand)}만`}
                        >
                          필터
                        </PressureOpenChip>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          ) : null}
        </section>
      ) : null}

      <section className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-700 bg-slate-900/60 px-4 py-3">
        <Link
          href={buildHref(pressure, size, {
            ...materialExtra,
            ...(shortageOnly ? undefined : { shortage: '1' }),
          })}
          className={
            shortageOnly
              ? 'inline-flex min-h-9 items-center rounded-md border border-amber-600 bg-amber-900/50 px-3 text-sm font-semibold text-amber-100'
              : 'inline-flex min-h-9 items-center rounded-md border border-slate-600 bg-slate-900 px-3 text-sm text-slate-200 hover:border-amber-600'
          }
        >
          {shortageOnly ? '부족만 켜짐' : '부족만'}
        </Link>
        <Link
          href="/settings/alerts"
          className="inline-flex min-h-9 items-center rounded-md border border-slate-600 px-3 text-sm text-slate-300 hover:border-teal-600 hover:text-teal-200"
        >
          재고 경보 설정
        </Link>
        <p className="text-xs text-slate-500">
          표 「보유」입력→저장=ADJUST 원장 · 칩/밴드/합계 갱신 · 긴급/주의 기준도 행에서 편집.
        </p>
      </section>

      <SkuListFilterPanel
        basePath="/dashboard"
        values={{ material, face, sort, pressure, size, q: liveQ }}
        pressures={pressures}
        sizes={sizes}
        pressureTotals={pressureTotals}
        pressureLabels={pressureLabels}
        preserveExtra={filterPreserveExtra}
        showSort={false}
        onLiveQueryChange={setLiveQ}
        liveSearchNav="history"
        skuCount={liveSkuCount}
      />

      {sizesPanelOnly ? (
        <section className="rounded-lg border border-slate-700 bg-slate-900/40 px-4 py-4 text-sm text-slate-300">
          사이즈별 수량 패널 보기 중 — 상세 SKU 표(폼)는 생략해 브라우저 멈춤을 막습니다.{' '}
          <Link href="/dashboard" className="text-teal-300 underline-offset-2 hover:underline">
            전체 재고로 돌아가기
          </Link>
          에서 보유 저장·입고·출고를 하세요.
        </section>
      ) : (
      <section className="overflow-x-auto rounded-lg border border-slate-700">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2 text-xs text-slate-400">
          <span>
            SKU {liveSkuCount.toLocaleString()}건 · {safePage}/{liveTotalPages}페이지 · {livePageSize}
            건씩
            {liveSearchQ ? (
              <span className="text-slate-500"> · 검색 「{liveSearchQ}」 즉시 필터</span>
            ) : null}
          </span>
          {liveTotalPages > 1 ? (
            <span className="flex flex-wrap items-center gap-2">
              {safePage > 1 ? (
                <button
                  type="button"
                  onClick={() => setClientPage((p) => Math.max(1, p - 1))}
                  className="text-teal-300 hover:underline"
                >
                  ← 이전
                </button>
              ) : (
                <span className="text-slate-600">← 이전</span>
              )}
              {safePage < liveTotalPages ? (
                <button
                  type="button"
                  onClick={() => setClientPage((p) => Math.min(liveTotalPages, p + 1))}
                  className="text-teal-300 hover:underline"
                >
                  다음 →
                </button>
              ) : (
                <span className="text-slate-600">다음 →</span>
              )}
            </span>
          ) : null}
        </div>
        <table className="w-full min-w-[1040px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-700 bg-slate-900/90 text-xs font-medium uppercase tracking-wide text-slate-400">
              <SkuIdentityHeaders />
              <th className="px-3 py-2">수정</th>
              <SkuHeaderSort
                label="보유"
                sort={sort}
                hrefByMode={{
                  stock: buildSkuFilterHref('/dashboard', {
                    material,
                    face,
                    sort: 'stock',
                    pressure,
                    size,
                    q: liveSearchQ,
                    extra: filterPreserveExtra,
                  }),
                  size: buildSkuFilterHref('/dashboard', {
                    material,
                    face,
                    sort: 'size',
                    pressure,
                    size,
                    q: liveSearchQ,
                    extra: filterPreserveExtra,
                  }),
                  qty: buildSkuFilterHref('/dashboard', {
                    material,
                    face,
                    sort: 'qty',
                    pressure,
                    size,
                    q: liveSearchQ,
                    extra: filterPreserveExtra,
                  }),
                  pressure: buildSkuFilterHref('/dashboard', {
                    material,
                    face,
                    sort: 'pressure',
                    pressure,
                    size,
                    q: liveSearchQ,
                    extra: filterPreserveExtra,
                  }),
                }}
              />
              <th className="px-3 py-2">긴급/주의</th>
              <th className="px-3 py-2">입고</th>
              <th className="px-3 py-2">출고</th>
            </tr>
          </thead>
          <tbody>
            {displayRows.map((r) => {
              const idForm = `dash-id-${r.id}`;
              const rowKey = r.id;
              return (
              <tr
                key={r.id}
                data-row-key={rowKey}
                className="border-b border-slate-800/80 align-top"
              >
                <SkuIdentityEditCells
                  formId={idForm}
                  itemCode={r.itemCode}
                  itemName={r.itemName}
                  pressureClass={r.pressureClass}
                  size={r.size}
                  materialType={r.materialType}
                />
                <td className="px-3 py-2">
                  <StickyActionForm
                    id={idForm}
                    action={updateSkuIdentityAction}
                    rowKey={rowKey}
                    className="inline-flex flex-col gap-1"
                  >
                    <input type="hidden" name="itemId" value={r.id} />
                    <input type="hidden" name="returnTo" value="/dashboard" />
                    <button
                      type="submit"
                      className="inline-flex min-h-7 items-center justify-center rounded-md border border-sky-700 bg-sky-950/40 px-2 text-[11px] font-semibold text-sky-100 hover:border-sky-500"
                      title="압력·사이즈·품번/명칭 저장"
                    >
                      수정
                    </button>
                    <span className="text-[10px] text-slate-600">
                      적용 &lt;{r.criticalBelow}/{r.warnBelow}
                    </span>
                  </StickyActionForm>
                </td>
                <td className="px-3 py-2">
                  <StickyActionForm
                    action={quickSetOnHandAction}
                    rowKey={rowKey}
                    className="flex min-w-[7.5rem] flex-col items-end gap-1"
                  >
                    <input type="hidden" name="itemId" value={r.id} />
                    <input type="hidden" name="pressure" value={pressure === 'ALL' ? '' : pressure} />
                    <input type="hidden" name="size" value={size === 'ALL' ? '' : size} />
                    {shortageOnly ? <input type="hidden" name="shortage" value="1" /> : null}
                    {activeBand ? <input type="hidden" name="band" value={activeBand} /> : null}
                    <div className="flex items-center gap-1">
                      <label className="sr-only" htmlFor={`onhand-${r.id}`}>
                        보유
                      </label>
                      <input
                        id={`onhand-${r.id}`}
                        name="onHand"
                        type="number"
                        min={0}
                        defaultValue={r.onHand}
                        required
                        className={`${wmsControlCompact} w-20 text-right tabular-nums ${bandTextClass(r.band)}`}
                        aria-label={`${r.itemCode} 보유 수량`}
                      />
                      <span className="text-[10px] text-slate-400">{r.unit}</span>
                    </div>
                    <button
                      type="submit"
                      className="inline-flex min-h-7 items-center justify-center rounded-md border border-teal-700/70 bg-teal-950/50 px-2 text-[11px] font-semibold text-teal-100 hover:border-teal-500 hover:text-teal-50"
                    >
                      보유 저장
                    </button>
                  </StickyActionForm>
                </td>
                <td className="px-3 py-2">
                  <StickyActionForm
                    action={quickUpdateSkuAlertAction}
                    rowKey={rowKey}
                    className="flex min-w-[10.5rem] flex-col gap-1"
                  >
                    <input type="hidden" name="itemId" value={r.id} />
                    <input type="hidden" name="pressure" value={pressure === 'ALL' ? '' : pressure} />
                    <input type="hidden" name="size" value={size === 'ALL' ? '' : size} />
                    {shortageOnly ? <input type="hidden" name="shortage" value="1" /> : null}
                    {activeBand ? <input type="hidden" name="band" value={activeBand} /> : null}
                    <div className="flex items-center gap-1">
                      <label className="sr-only" htmlFor={`crit-${r.id}`}>
                        긴급
                      </label>
                      <span className="w-7 shrink-0 text-[10px] text-red-400">긴급</span>
                      <input
                        id={`crit-${r.id}`}
                        name="alertCriticalBelow"
                        type="number"
                        min={0}
                        placeholder={String(r.criticalBelow)}
                        defaultValue={
                          r.alertCriticalBelow != null ? String(r.alertCriticalBelow) : ''
                        }
                        className={`${wmsControlCompact} w-16 border-red-900/40`}
                        aria-label={`${r.itemCode} 긴급 기준`}
                      />
                    </div>
                    <div className="flex items-center gap-1">
                      <label className="sr-only" htmlFor={`warn-${r.id}`}>
                        주의
                      </label>
                      <span className="w-7 shrink-0 text-[10px] text-amber-400">주의</span>
                      <input
                        id={`warn-${r.id}`}
                        name="alertWarnBelow"
                        type="number"
                        min={0}
                        placeholder={String(r.warnBelow)}
                        defaultValue={r.alertWarnBelow != null ? String(r.alertWarnBelow) : ''}
                        className={`${wmsControlCompact} w-16 border-amber-900/40`}
                        aria-label={`${r.itemCode} 주의 기준`}
                      />
                    </div>
                    <button
                      type="submit"
                      className="inline-flex min-h-7 items-center justify-center rounded-md border border-slate-600 bg-slate-900 px-2 text-[11px] font-semibold text-slate-200 hover:border-teal-600 hover:text-teal-200"
                    >
                      기준 저장
                    </button>
                  </StickyActionForm>
                </td>
                <td className="px-3 py-2">
                  <StickyActionForm
                    action={quickStockInAction}
                    rowKey={rowKey}
                    className="flex min-w-[9rem] flex-col gap-1"
                  >
                    <input type="hidden" name="itemId" value={r.id} />
                    <input type="hidden" name="pressure" value={pressure === 'ALL' ? '' : pressure} />
                    <input type="hidden" name="size" value={size === 'ALL' ? '' : size} />
                    {shortageOnly ? <input type="hidden" name="shortage" value="1" /> : null}
                    <input
                      name="quantity"
                      type="number"
                      min={1}
                      defaultValue={1}
                      required
                      className={wmsControlCompact}
                      aria-label={`${r.itemCode} 입고 수량`}
                    />
                    <button
                      type="submit"
                      className="inline-flex min-h-8 items-center justify-center rounded-md bg-emerald-800 px-2 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      입고
                    </button>
                  </StickyActionForm>
                </td>
                <td className="px-3 py-2">
                  <StickyActionForm
                    action={quickStockOutAction}
                    rowKey={rowKey}
                    className="flex min-w-[9rem] flex-col gap-1"
                  >
                    <input type="hidden" name="itemId" value={r.id} />
                    <input type="hidden" name="pressure" value={pressure === 'ALL' ? '' : pressure} />
                    <input type="hidden" name="size" value={size === 'ALL' ? '' : size} />
                    {shortageOnly ? <input type="hidden" name="shortage" value="1" /> : null}
                    <input
                      name="quantity"
                      type="number"
                      min={1}
                      defaultValue={1}
                      required
                      className={wmsControlCompact}
                      aria-label={`${r.itemCode} 출고 수량`}
                    />
                    <button
                      type="submit"
                      className="inline-flex min-h-8 items-center justify-center rounded-md bg-rose-900 px-2 text-xs font-semibold text-white hover:bg-rose-800"
                    >
                      출고
                    </button>
                  </StickyActionForm>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
        {displayRows.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-slate-500">
            {liveSearchQ
              ? `「${liveSearchQ}」에 맞는 품목이 없습니다. 검색어를 바꾸거나 지우세요.`
              : shortageOnly
                ? '부족(긴급·주의) 품목이 없습니다. 필터를 바꾸거나 「부족만」을 끄세요.'
                : '조건에 맞는 품목이 없습니다. 아래에서 신규 등록하거나 필터를 바꾸세요.'}
          </p>
        ) : null}
        {liveTotalPages > 1 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800 px-3 py-2 text-xs text-slate-400">
            <span>
              {safePage}/{liveTotalPages}페이지
            </span>
            <span className="flex gap-3">
              {safePage > 1 ? (
                <button
                  type="button"
                  onClick={() => setClientPage((p) => Math.max(1, p - 1))}
                  className="text-teal-300 hover:underline"
                >
                  ← 이전
                </button>
              ) : null}
              {safePage < liveTotalPages ? (
                <button
                  type="button"
                  onClick={() => setClientPage((p) => Math.min(liveTotalPages, p + 1))}
                  className="text-teal-300 hover:underline"
                >
                  다음 →
                </button>
              ) : null}
            </span>
          </div>
        ) : null}
      </section>
      )}

      <section className="rounded-lg border border-slate-700 bg-slate-900/60 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-100">신규 품목</h2>
        <form action={quickCreateSkuAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <input type="hidden" name="pressure" value={pressure === 'ALL' ? '' : pressure} />
          <input type="hidden" name="sizeFilter" value={size === 'ALL' ? '' : size} />
          <label className="flex min-w-0 flex-col gap-1">
            <span className={wmsLabel}>품목코드 *</span>
            <input name="itemCode" required placeholder="예: F-304-10K-15A" className={wmsControlCompact} />
          </label>
          <label className="flex min-w-0 flex-col gap-1 sm:col-span-2 lg:col-span-2">
            <span className={wmsLabel}>품목명 *</span>
            <input name="itemName" required placeholder="예: KS Flange 10K 15A" className={wmsControlCompact} />
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={wmsLabel}>압력 *</span>
            <select
              name="pressureClass"
              required
              defaultValue={pressure !== 'ALL' ? pressure : '10K'}
              className={wmsControlCompact}
            >
              {PRESSURE_CLASSES.map((p) => (
                <option key={p} value={p}>
                  {catalogPressureChipLabel(p)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={wmsLabel}>사이즈 *</span>
            <select name="size" required defaultValue={size !== 'ALL' ? size : '15A'} className={wmsControlCompact}>
              {NOMINAL_SIZES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={wmsLabel}>재질</span>
            <select name="materialType" defaultValue="SCS304" className={wmsControlCompact}>
              <option value="SCS304">SCS304</option>
              <option value="SCS316">SCS316</option>
              <option value="SEMI_RAW">단조 반제품</option>
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={wmsLabel}>제품타입</span>
            <select name="productType" defaultValue="KS Flange" className={wmsControlCompact}>
              {PRODUCT_TYPES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <label className="flex min-w-0 flex-col gap-1">
            <span className={wmsLabel}>초기입고(선택)</span>
            <input name="initialQty" type="number" min={0} defaultValue={0} className={wmsControlCompact} />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              className="inline-flex min-h-10 w-full items-center justify-center rounded-md bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-600"
            >
              신규 등록
            </button>
          </div>
        </form>
        <p className="mt-2 text-xs text-slate-500">초기입고가 있으면 StockMove(입고)로 원장에 남깁니다. 숫자만 고치지 않습니다.</p>
      </section>
    </div>
  );
}
