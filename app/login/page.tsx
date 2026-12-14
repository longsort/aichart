'use client';

import { useEffect } from 'react';
import AppSiteLogin from '@/app/components/AppSiteLogin';
import { homePathForUser } from '@/lib/appSiteAuthClient';

/**
 * 전용 로그인 URL.
 * 세션 확인이 끝나기 전에도 아이디/비밀번호 폼을 즉시 보여
 * 「접속 확인 중…」에 영원히 갇히지 않게 한다.
 * (세션 API·미들웨어 쿠키명 불일치 시 soft redirect 루프가 그 증상)
 */
export default function LoginPage() {
  useEffect(() => {
    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), 4000);

    (async () => {
      try {
        const res = await fetch('/api/auth/session', {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: ac.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!data?.authenticated) return;
        const home = homePathForUser(data.user, data.role);
        // soft router.replace 는 미들웨어 307 과 루프 → hard navigate
        window.location.replace(home);
      } catch {
        /* 익명·타임아웃 — 폼 유지 */
      }
    })();

    return () => {
      ac.abort();
      window.clearTimeout(timer);
    };
  }, []);

  // next= 쿼리 무시 — finishLogin 이 아이디별 홈으로 보냄 (u1→/dashboard, aichart*→/)
  return <AppSiteLogin />;
}
