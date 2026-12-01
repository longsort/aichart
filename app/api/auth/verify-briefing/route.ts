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
  OTP_RESEND_COOLDOWN_SEC,
} from '@/lib/auth/login-otp-store';
import { sendLoginOtpEmail } from '@/lib/auth/send-login-otp-email';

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
 * - 외부 IP + u1 → 6자리 OTP: admin_file 필수 + SMTP_* 있으면 Gmail 발송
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
    const ua = req.headers.get('user-agent') || undefined;
    const redirectTo = homePathForUser(result.user, result.role);

    if (isTrustedLoginIp(ip) || !requiresForeignIpOtp(result.user)) {
      return issueSession(result.user, result.role, redirectTo);
    }

    // --- u1 + 외부 IP: OTP ---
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

    // admin_file always; SMTP/Resend only if env set (no invented keys)
    const mail = await sendLoginOtpEmail({
      user: result.user,
      ip,
      code,
      challengeId: challenge.id,
      userAgent: ua,
    });
    if (mail.ok === false) {
      return NextResponse.json(
        { ok: false, error: mail.error, channel: mail.channel },
        { status: 503 },
      );
    }

    const mailed = mail.channel === 'smtp' || mail.channel === 'resend';
    const warning =
      mail.warning ||
      '관리자에게 6자리 인증 코드를 요청한 뒤 입력하세요. 「재전송」으로 새 코드를 받을 수 있습니다.';
    const message = mailed
      ? '외부 IP입니다. 관리자 이메일로 인증 코드를 보냈습니다. 코드를 입력하세요.'
      : warning;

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
        channel: mail.channel,
        mailed,
        warning: mailed ? undefined : warning,
        resendCooldownSec: OTP_RESEND_COOLDOWN_SEC,
      },
      message,
    });
  } catch {
    return NextResponse.json({ ok: false, error: '요청 형식 오류' }, { status: 400 });
  }
}
