import { NextRequest, NextResponse } from 'next/server';
import {
  verifyBriefingLoginBody,
  buildSiteAuthToken,
  APP_SITE_COOKIE,
  siteAuthCookieOptions,
  homePathForUser,
} from '@/lib/appSiteAuth';

export const dynamic = 'force-dynamic';

/**
 * 앱 로그인 검증 + HttpOnly 세션 쿠키 발급.
 * OTP 게이트 없음 — 아이디/비밀번호 성공 시 즉시 세션 (u1→/dashboard, aichart*→/).
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const result = await verifyBriefingLoginBody(
      body as { briefingLogin?: { user?: string; password?: string } },
    );
    if (result.ok === false) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 403 });
    }

    const redirectTo = homePathForUser(result.user, result.role);
    const res = NextResponse.json({
      ok: true,
      user: result.user,
      role: result.role,
      redirectTo,
      otpRequired: false,
      needsOtp: false,
    });
    res.cookies.set(
      APP_SITE_COOKIE,
      buildSiteAuthToken(result.user, result.role),
      siteAuthCookieOptions(),
    );
    return res;
  } catch {
    return NextResponse.json({ ok: false, error: '요청 형식 오류' }, { status: 400 });
  }
}
