import { NextRequest, NextResponse } from 'next/server';
import {
  APP_SITE_COOKIE,
  APP_SITE_COOKIE_LEGACY,
  clearSiteAuthCookieOptions,
  clearAllSiteAuthSetCookieHeaders,
} from '@/lib/appSiteAuth';

export const dynamic = 'force-dynamic';

function applyClearCookies(res: NextResponse) {
  res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  const clearOpts = clearSiteAuthCookieOptions();
  res.cookies.set(APP_SITE_COOKIE, '', clearOpts);
  res.cookies.set(APP_SITE_COOKIE_LEGACY, '', clearOpts);
  for (const header of clearAllSiteAuthSetCookieHeaders()) {
    res.headers.append('Set-Cookie', header);
  }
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
