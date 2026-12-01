'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { cn } from '@/lib/utils/cn';
import {
  Package,
  Boxes,
  ArrowDownToLine,
  ArrowUpFromLine,
  History,
  Settings,
  Menu,
  X,
  AlertTriangle,
  BellRing,
  ClipboardList,
  Hammer,
  CircleDot,
} from 'lucide-react';

/** 재고 사용자용 — 차트/분석 내비 없음. 핵심만 앞에. */
const NAV = [
  { href: '/dashboard', label: '재고현황', icon: ClipboardList },
  { href: '/stock/pending', label: '입고대기', icon: ArrowDownToLine },
  { href: '/mopi/machining', label: '공장 가공대기', icon: Hammer },
  { href: '/mopi/hole', label: '홀가공대기', icon: CircleDot },
  { href: '/items', label: '품목마스터', icon: Package },
  { href: '/inventory', label: 'LOT 상세', icon: Boxes },
  { href: '/stock/in', label: '입고(상세)', icon: ArrowDownToLine },
  { href: '/stock/out', label: '출고(상세)', icon: ArrowUpFromLine },
  { href: '/moves', label: '입출고 원장', icon: History },
  { href: '/safety', label: '안전재고', icon: AlertTriangle },
  { href: '/settings/alerts', label: '재고 경보 설정', icon: BellRing },
  { href: '/settings', label: '설정', icon: Settings },
] as const;

export function WmsSidebar() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  /** 압력 통계 팝업 창에서는 사이드바 숨김 */
  const popupStats = path === '/stock/pending/stats';

  if (popupStats) return null;

  return (
    <>
      <button
        type="button"
        className="fixed left-3 top-3 z-[60] flex h-10 w-10 items-center justify-center rounded border border-slate-600 bg-slate-900 text-slate-200 lg:hidden"
        onClick={() => setOpen((v) => !v)}
        aria-label="메뉴"
      >
        {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
      </button>
      <aside
        className={cn(
          'fixed inset-y-0 left-0 z-[55] w-52 border-r border-slate-700 bg-slate-950 px-2 py-3 transition-transform lg:static lg:translate-x-0',
          open ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        )}
      >
        <div className="mb-4 px-2 pt-10 lg:pt-2">
          <div className="text-xs font-bold uppercase tracking-wide text-teal-500/80">유일후랜지</div>
          <div className="text-sm font-semibold text-slate-100">재고관리</div>
        </div>
        <nav className="flex flex-col gap-0.5">
          {NAV.map(({ href, label, icon: Icon }) => {
            // /settings 와 /settings/alerts · /mopi/* 형제 경로가 서로 하이라이트되지 않게
            const active =
              href === '/settings'
                ? path === '/settings'
                : href.startsWith('/mopi/')
                  ? path === href || path.startsWith(`${href}/`)
                  : path === href || (href !== '/dashboard' && path.startsWith(href));
            return (
              <Link
                key={href}
                href={href}
                onClick={() => setOpen(false)}
                className={cn(
                  'flex items-center gap-2 rounded px-2 py-2 text-xs font-medium',
                  active ? 'bg-slate-800 text-teal-300' : 'text-slate-300 hover:bg-slate-900'
                )}
              >
                <Icon className="h-4 w-4 shrink-0 opacity-80" />
                {label}
              </Link>
            );
          })}
        </nav>
        <div className="mt-6 space-y-1 border-t border-slate-800 px-2 pt-3">
          <button
            type="button"
            className="block w-full text-left text-xs text-slate-300 hover:text-red-200"
            onClick={async () => {
              try {
                await fetch('/api/auth/logout', {
                  method: 'POST',
                  credentials: 'same-origin',
                  cache: 'no-store',
                });
              } catch {
                /* ignore */
              }
              try {
                const { clearStoredBriefingCredentials } = await import('@/lib/clientAiCredentials');
                clearStoredBriefingCredentials();
              } catch {
                /* ignore */
              }
              // 하드 이동 + 캐시 무시
              window.location.replace('/login');
            }}
          >
            로그아웃
          </button>
        </div>
      </aside>
      {open ? (
        <div className="fixed inset-0 z-[50] bg-black/50 lg:hidden" onClick={() => setOpen(false)} aria-hidden />
      ) : null}
    </>
  );
}
