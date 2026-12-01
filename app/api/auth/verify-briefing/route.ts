import { NextRequest, NextResponse } from 'next/server';
import {
  verifyBriefingLoginBody,
  buildSiteAuthToken,
  APP_SITE_COOKIE,
  siteAuthCookieOptions,
  homePathForUser,
} from '@/lib/appSiteAuth';
import { getClientIp, isTrustedLoginIp } from '@/lib/auth/client-ip';
import {
  canSendOtp,
  createOtpChallenge,
  generateOtpCode,
  recordOtpSend,
  otpTtlMinutes,
  writeAdminOtpFallback,
  OTP_RESEND_COOLDOWN_SEC,
} from '@/lib/auth/login-otp-store';

export const dynamic = 'force-dynamic';

/** 외부 IP OTP 대상 — WMS 계정 u1 만 (aichart* 는 OTP 없음) */
function requiresForeignIpOtp(user: string): boolean {
  return String(user || '')
    .trim()
    .toLowerCase() === 'u1';
}

function issueSession(
  user: string,
  role: Parameters<typeof buildSiteAuthToken>[1],
  redirectTo: string,
) {
  const res = NextResponse.json({
    ok: true,
    user,
    role,
    redirectTo,
    otpRequired: false,
  });
  res.cookies.set(APP_SITE_COOKIE, buildSiteAuthToken(user, role), siteAuthCookieOptions());
  return res;
}

/**
 * 앱 로그인 검증.
 * - 신뢰 IP → 즉시 세션
 * - 외부 IP + u1 → 6자리 OTP (admin_file /settings/otp) — 메일·Resend 사용 안 함
 * - 외부 IP + aichart* 등 → 즉시 세션 (차트 홈), OTP 없음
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

    const ip = getClientIp(req);
    const redirectTo = homePathForUser(result.user, result.role);

    if (isTrustedLoginIp(ip) || !requiresForeignIpOtp(result.user)) {
      return issueSession(result.user, result.role, redirectTo);
    }

    // --- u1 + 외부 IP: OTP (관리자 파일만) ---
    const rate = canSendOtp(ip);
    if (rate.ok === false) {
      return NextResponse.json(
        { ok: false, error: rate.error, retryAfterSec: rate.retryAfterSec },
        { status: 429 },
      );
    }

    const code = generateOtpCode();
    const challenge = createOtpChallenge({
      user: result.user,
      role: result.role,
      ip,
      code,
    });
    recordOtpSend(ip);
    writeAdminOtpFallback({
      user: result.user,
      ip,
      code,
      challengeId: challenge.id,
    });

    const warning =
      '관리자에게 6자리 인증 코드를 요청한 뒤 입력하세요. 「재전송」으로 새 코드를 받을 수 있습니다.';

    return NextResponse.json({
      ok: true,
      otpRequired: true,
      needsOtp: true,
      challengeId: challenge.id,
      user: result.user,
      role: result.role,
      redirectTo,
      otpHint: {
        expiresMinutes: otpTtlMinutes(),
        ip,
        channel: 'admin_file',
        mailed: false,
        warning,
        resendCooldownSec: OTP_RESEND_COOLDOWN_SEC,
      },
      message: warning,
    });
  } catch {
    return NextResponse.json({ ok: false, error: '요청 형식 오류' }, { status: 400 });
  }
}
