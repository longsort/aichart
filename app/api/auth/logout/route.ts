import { NextRequest, NextResponse } from 'next/server';
import {
  APP_SITE_COOKIE,
  clearSiteAuthCookieOptions,
  clearSiteAuthSetCookieHeader,
} from '@/lib/appSiteAuth';

export const dynamic = 'force-dynamic';

function applyClearCookies(res: NextResponse) {
  res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.cookies.set(APP_SITE_COOKIE, '', clearSiteAuthCookieOptions());
  res.headers.append('Set-Cookie', clearSiteAuthSetCookieHeader(false));
  res.headers.append('Set-Cookie', clearSiteAuthSetCookieHeader(true));
  res.headers.append(
    'Set-Cookie',
    `${APP_SITE_COOKIE}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax`,
  );
  res.headers.append(
    'Set-Cookie',
    `${APP_SITE_COOKIE}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=None; Secure`,
  );
  return res;
}

/**
 * 로그아웃 — 세션 쿠키 완전 삭제.
 * secure 미스매치·캐시로 잔존하지 않게 여러 Set-Cookie 변형으로 지움.
 */
export async function POST() {
  return applyClearCookies(NextResponse.json({ ok: true }));
}

/** 주소창/링크용 — 쿠키 지운 뒤 /login */
export async function GET(req: NextRequest) {
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = '';
  return applyClearCookies(NextResponse.redirect(url));
}
