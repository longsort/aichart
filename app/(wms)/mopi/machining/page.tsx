import { WmsPageHeader } from '@/components/wms/wms-shell';
import { MopiMachiningBoard } from '@/components/wms/mopi-machining-board';
import { listMopiMachiningWaitRows } from '@/lib/wms/mopi-queries';
import { itemMatchesFaceFilter, parseFaceFilter } from '@/lib/wms/flange-face';
import { requireInventoryAuth } from '@/lib/wms/requireInventoryAuth';

type Search = { err?: string; ok?: string; face?: string };

/** 공장 가공대기 — 모피 공장가공 등록 · 가공완료 → 홀가공대기 */
export default async function MopiMachiningPage({ searchParams }: { searchParams: Promise<Search> }) {
  requireInventoryAuth();
  const sp = await searchParams;
  const err = sp.err ? decodeURIComponent(sp.err) : '';
  const ok = sp.ok ? decodeURIComponent(sp.ok) : '';
  const face = parseFaceFilter(sp.face);
  const all = await listMopiMachiningWaitRows();
  const rows = all.filter((r) => itemMatchesFaceFilter(r, face));

  return (
    <>
      <WmsPageHeader
        title="공장 가공대기"
        subtitle="공장모피가공대기 등록 → 가공완료 시 홀가공대기 (완성품 입고대기·압력통계와 분리)"
      />
      {err ? (
        <p className="mb-3 rounded-md border border-red-800/60 bg-red-950/40 px-3 py-2 text-sm text-red-200">{err}</p>
      ) : null}
      {ok ? (
        <p className="mb-3 rounded-md border border-emerald-800/60 bg-emerald-950/30 px-3 py-2 text-sm text-emerald-200">
          {ok}
        </p>
      ) : null}
      <MopiMachiningBoard rows={rows} />
    </>
  );
}
