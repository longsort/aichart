'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import {
  clearMopiMachiningAction,
  completeMopiMachiningAction,
  saveMopiMachiningQtyAction,
  updateMopiMachiningRowAction,
} from '@/lib/wms/actions/mopi-process';
import {
  YUIL_CATALOG_PRESSURE_CHIPS,
  catalogPressureChipLabel,
  itemMatchesCatalogPressure,
} from '@/lib/wms/yuil-catalog-filters';
import { matchesSkuQuickSearch } from '@/lib/wms/sku-quick-search';
import { sortSkuRows, type SkuSortMode } from '@/lib/wms/sku-list-sort';
import {
  SkuListFilterPanel,
  type SkuListFilterValues,
} from '@/components/wms/sku-list-filter-panel';
import { SkuHeaderSort } from '@/components/wms/sku-header-sort';
import { SkuIdentityHeaders } from '@/components/wms/sku-identity-cells';
import { SkuIdentityEditCells } from '@/components/wms/sku-identity-edit-cells';
import { wmsControlCompact } from '@/components/wms/wms-form-styles';
import type { MopiSkuQueueRow } from '@/lib/wms/mopi-queries';

const TABLE_PAGE_SIZE = 80;

function buildPressureTotals(rows: MopiSkuQueueRow[]): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const chip of YUIL_CATALOG_PRESSURE_CHIPS) totals[chip.key] = 0;
  for (const r of rows) {
    if (r.onHand <= 0) continue;
    const identity = {
      pressureClass: r.pressureClass,
      productType: '',
      standard: '',
      itemName: r.itemName,
      itemCode: r.itemCode,
    };
    for (const chip of YUIL_CATALOG_PRESSURE_CHIPS) {
      if (itemMatchesCatalogPressure(identity, chip.key)) {
        totals[chip.key] = (totals[chip.key] || 0) + r.onHand;
      }
    }
    const pc = (r.pressureClass || '').trim();
    if (pc && totals[pc] == null) totals[pc] = r.onHand;
    else if (pc && !YUIL_CATALOG_PRESSURE_CHIPS.some((c) => c.key === pc)) {
      totals[pc] = (totals[pc] || 0) + r.onHand;
    }
  }
  return totals;
}

/** 공장 가공대기 — 등록·수정·취소 · 가공완료 → 홀가공대기 */
export function MopiMachiningBoard({ rows }: { rows: MopiSkuQueueRow[] }) {
  const [filters, setFilters] = useState<SkuListFilterValues>({
    sort: 'stock',
    pressure: 'ALL',
    size: 'ALL',
    q: '',
  });
  const [liveQ, setLiveQ] = useState('');
  const [qtyDraft, setQtyDraft] = useState<Record<string, string>>({});
  const [waitingOnly, setWaitingOnly] = useState(false);
  const [page, setPage] = useState(1);

  const pressure = filters.pressure || 'ALL';
  const size = filters.size || 'ALL';
  const sort = (filters.sort || 'stock') as SkuSortMode;
  const pressureTotals = useMemo(() => buildPressureTotals(rows), [rows]);

  const filtered = useMemo(() => {
    const q = liveQ.trim();
    const list = rows.filter((r) => {
      if (waitingOnly && r.onHand <= 0) return false;
      if (size !== 'ALL' && r.size !== size) return false;
      if (
        !itemMatchesCatalogPressure(
          {
            pressureClass: r.pressureClass,
            productType: '',
            standard: '',
            itemName: r.itemName,
            itemCode: r.itemCode,
          },
          pressure,
        )
      ) {
        return false;
      }
      if (!q) return true;
      return matchesSkuQuickSearch(
        {
          pressureClass: r.pressureClass,
          size: r.size,
          itemCode: r.itemCode,
          itemName: r.itemName,
          extra: `${r.finishedItemCode} ${catalogPressureChipLabel(r.pressureClass) || r.pressureClass}`,
        },
        q,
      );
    });
    return sortSkuRows(list, sort);
  }, [rows, liveQ, pressure, size, sort, waitingOnly]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / TABLE_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = useMemo(() => {
    const start = (safePage - 1) * TABLE_PAGE_SIZE;
    return filtered.slice(start, start + TABLE_PAGE_SIZE);
  }, [filtered, safePage]);

  useEffect(() => {
    setPage(1);
  }, [liveQ, pressure, size, sort, waitingOnly]);

  const waitingSkuCount = useMemo(() => rows.filter((r) => r.onHand > 0).length, [rows]);
  const onHandTotal = useMemo(() => rows.reduce((s, r) => s + r.onHand, 0), [rows]);

  function draftQty(row: MopiSkuQueueRow): string {
    if (qtyDraft[row.id] != null) return qtyDraft[row.id];
    return String(row.onHand > 0 ? row.onHand : 1);
  }

  return (
    <div className="space-y-3">
      <header className="sticky top-0 z-20 -mx-1 border-b border-slate-700/80 bg-slate-950/95 px-1 py-2 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-slate-100">공장 가공대기</span>
          <span className="text-slate-600">→</span>
          <Link href="/mopi/hole" className="text-sm text-slate-400 hover:text-teal-200">
            홀가공대기
          </Link>
          <span className="text-xs text-slate-500">
            대기 SKU{' '}
            <strong className="tabular-nums text-amber-300">{waitingSkuCount.toLocaleString()}</strong>
          </span>
          <span className="text-xs text-slate-500">
            가공대기 합{' '}
            <strong className="tabular-nums text-teal-300">{onHandTotal.toLocaleString()}</strong>
          </span>
          <label className="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-xs text-slate-400">
            <input
              type="checkbox"
              checked={waitingOnly}
              onChange={(e) => setWaitingOnly(e.target.checked)}
              className="rounded border-slate-600"
            />
            대기만
          </label>
        </div>
      </header>

      <SkuListFilterPanel
        basePath="/mopi/machining"
        mode="controlled"
        values={{ ...filters, q: liveQ }}
        onChange={(next) => {
          setFilters(next);
          if (next.q === '') setLiveQ('');
        }}
        onLiveQueryChange={setLiveQ}
        pressureTotals={pressureTotals}
        showMaterial={false}
        showFace={false}
        showSort={false}
        skuCount={filtered.length}
      />

      <section className="overflow-x-auto rounded-md border border-slate-800">
        {totalPages > 1 ? (
          <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2 text-xs text-slate-400">
            <span>
              {filtered.length.toLocaleString()}건 · {safePage}/{totalPages}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                className="rounded border border-slate-700 px-2 py-1 disabled:opacity-40"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                이전
              </button>
              <button
                type="button"
                className="rounded border border-slate-700 px-2 py-1 disabled:opacity-40"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                다음
              </button>
            </div>
          </div>
        ) : null}
        <table className="w-full min-w-[1240px] border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-slate-700 bg-slate-900/90 text-xs font-medium uppercase tracking-wide text-slate-400">
              <SkuIdentityHeaders />
              <SkuHeaderSort
                label="대기수량"
                sort={sort}
                onSelect={(mode) => setFilters((prev) => ({ ...prev, sort: mode }))}
              />
              <th className="px-3 py-2 text-right">기존보유</th>
              <th className="px-3 py-2 text-right">총보유</th>
              <th className="px-3 py-2">완성품</th>
              <th className="px-3 py-2">수량</th>
              <th className="px-3 py-2">수정·등록</th>
              <th className="px-3 py-2">취소</th>
              <th className="px-3 py-2">가공완료</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((r) => {
              const hasWait = r.onHand > 0;
              const editForm = `mopi-edit-${r.id}`;
              const regForm = `mopi-reg-${r.id}`;
              return (
                <tr key={r.id} className="border-b border-slate-800/80 align-top">
                  <SkuIdentityEditCells
                    formId={editForm}
                    itemCode={r.itemCode}
                    itemName={r.itemName}
                    pressureClass={r.pressureClass}
                    size={r.size}
                    materialType={r.materialType}
                  />
                  <td className="px-3 py-2 text-right">
                    {hasWait ? (
                      <span className="font-semibold tabular-nums text-amber-300">
                        {r.onHand.toLocaleString()}
                      </span>
                    ) : (
                      <span className="tabular-nums text-slate-600">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums text-slate-300">
                    {r.finishedOnHand.toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums text-teal-200">
                    {r.totalHeld.toLocaleString()}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-slate-400">{r.finishedItemCode}</td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      min={0}
                      value={draftQty(r)}
                      onChange={(e) => setQtyDraft((prev) => ({ ...prev, [r.id]: e.target.value }))}
                      className={wmsControlCompact}
                      aria-label={`${r.itemCode} 수량`}
                      form={regForm}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1.5">
                      <form id={editForm} action={updateMopiMachiningRowAction}>
                        <input type="hidden" name="itemId" value={r.id} />
                        <input type="hidden" name="returnTo" value="/mopi/machining" />
                        <input type="hidden" name="quantity" value={draftQty(r)} />
                        <button
                          type="submit"
                          className="inline-flex min-h-9 items-center rounded-md border border-sky-700 bg-sky-950/40 px-3 text-xs font-semibold text-sky-100 hover:border-sky-500"
                          title="압력·사이즈·품번/명칭·가공대기 수량 저장"
                        >
                          수정
                        </button>
                      </form>
                      <form id={regForm} action={saveMopiMachiningQtyAction}>
                        <input type="hidden" name="itemId" value={r.id} />
                        <input type="hidden" name="returnTo" value="/mopi/machining" />
                        <input type="hidden" name="quantity" value={draftQty(r)} />
                        <button
                          type="submit"
                          className="inline-flex min-h-9 items-center rounded-md border border-amber-700/80 bg-amber-950/40 px-3 text-xs font-semibold text-amber-100 hover:border-amber-500"
                          title="수량만 등록/변경"
                        >
                          등록
                        </button>
                      </form>
                    </div>
                  </td>
                  <td className="px-3 py-2">
                    {hasWait ? (
                      <form action={clearMopiMachiningAction}>
                        <input type="hidden" name="itemId" value={r.id} />
                        <input type="hidden" name="returnTo" value="/mopi/machining" />
                        <button
                          type="submit"
                          className="inline-flex min-h-9 items-center rounded-md border border-slate-700 px-2 text-xs text-slate-400 hover:border-red-800 hover:text-red-200"
                          title="공장 가공대기 취소(OPEN LOT 0)"
                        >
                          취소
                        </button>
                      </form>
                    ) : (
                      <span className="text-[11px] text-slate-600">—</span>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <form action={completeMopiMachiningAction}>
                      <input type="hidden" name="itemId" value={r.id} />
                      <input type="hidden" name="returnTo" value="/mopi/machining" />
                      <input type="hidden" name="quantity" value={draftQty(r)} />
                      <button
                        type="submit"
                        disabled={!r.finishedItemId || !hasWait}
                        className="inline-flex min-h-9 items-center rounded-md border border-teal-700 bg-teal-900/50 px-3 text-xs font-semibold text-teal-100 hover:border-teal-500 disabled:cursor-not-allowed disabled:opacity-40"
                        title={r.finishedItemId ? '모피 차감 → 홀가공대기' : '대응 완성품 없음'}
                      >
                        가공완료
                      </button>
                    </form>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {filtered.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-slate-500">
            {waitingOnly
              ? '공장 가공대기 모피가 없습니다. 수량 입력 후 등록하세요.'
              : '필터에 맞는 행이 없습니다.'}
          </p>
        ) : null}
      </section>
    </div>
  );
}
