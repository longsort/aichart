'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import AppSiteLogin from '@/app/components/AppSiteLogin';
import { homePathForUser } from '@/lib/appSiteAuthClient';

/** 전용 로그인 URL — 허용 계정만 · 익명 홈 차단 */
export default function LoginPage() {
  const router = useRouter();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/auth/session', { credentials: 'same-origin' });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (data?.authenticated) {
          router.replace(homePathForUser(data.user, data.role));
          return;
        }
      } catch {
        /* anon */
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (!ready) {
    return (
      <div style={{ minHeight: '50vh', display: 'grid', placeItems: 'center', color: '#94a3b8' }}>
        접속 확인 중…
      </div>
    );
  }

  // next= 쿼리 무시 — finishLogin 이 아이디별 홈으로 보냄 (u1→/dashboard, aichart*→/)
  return <AppSiteLogin />;
}
