import { NextResponse } from 'next/server';
import {
  APP_SITE_COOKIE,
  clearSiteAuthCookieOptions,
  clearSiteAuthSetCookieHeader,
} from '@/lib/appSiteAuth';

export const dynamic = 'force-dynamic';

/**
 * 로그아웃 — 세션 쿠키를 로그인과 동일한 속성으로 삭제.
 * 과거 production+HTTP 에서 secure 미스매치로 쿠키가 안 지워지던 문제 방지:
 * secure true/false 둘 다 Set-Cookie 로 추가 삭제.
 */
export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(APP_SITE_COOKIE, '', clearSiteAuthCookieOptions());
  // 잔존 쿠키(secure 플래그 불일치) 제거
  res.headers.append('Set-Cookie', clearSiteAuthSetCookieHeader(false));
  res.headers.append('Set-Cookie', clearSiteAuthSetCookieHeader(true));
  return res;
}
