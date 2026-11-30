'use client';

import { useRouter } from 'next/navigation';
import { useTransition, type ReactNode } from 'react';
import type { SoftActionResult } from '@/lib/wms/safe-return';

type ServerAction = (formData: FormData) => Promise<SoftActionResult | void>;

/**
 * 서버 액션 제출 시 스크롤·필터 URL·행 포커스 유지.
 * `_soft=1` 로 redirect 없이 revalidate → router.refresh.
 */
export function StickyActionForm({
  action,
  children,
  className,
  id,
  rowKey,
}: {
  action: ServerAction;
  children: ReactNode;
  className?: string;
  id?: string;
  /** 제출 후 다시 찾을 행 (data-row-key) */
  rowKey?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <form
      id={id}
      className={className}
      data-pending={pending ? '1' : undefined}
      action={(formData) => {
        formData.set('_soft', '1');
        const current = typeof window !== 'undefined'
          ? window.location.pathname + window.location.search
          : '';
        const existing = String(formData.get('returnTo') || '').trim();
        if (!existing || existing.indexOf('?') < 0) {
          if (current) formData.set('returnTo', current);
        }
        const scrollY = typeof window !== 'undefined' ? window.scrollY : 0;
        const activeRow =
          typeof document !== 'undefined'
            ? (document.activeElement as HTMLElement | null)?.closest('tr')
            : null;
        const key =
          rowKey ||
          activeRow?.getAttribute('data-row-key') ||
          '';

        startTransition(async () => {
          let result: SoftActionResult | void;
          try {
            result = await action(formData);
          } catch {
            // NEXT_REDIRECT 등 — soft 미적용 레거시
            result = undefined;
          }
          if (result?.err && typeof window !== 'undefined') {
            window.alert(result.err);
          }
          router.refresh();
          requestAnimationFrame(() => {
            if (typeof window !== 'undefined') {
              window.scrollTo(0, scrollY);
            }
            if (key && typeof document !== 'undefined') {
              const el = document.querySelector(
                `tr[data-row-key="${CSS.escape(key)}"]`,
              ) as HTMLElement | null;
              el?.scrollIntoView({ block: 'nearest' });
            }
          });
        });
      }}
    >
      {children}
    </form>
  );
}
