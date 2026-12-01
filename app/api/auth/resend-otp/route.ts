import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/auth/client-ip';
import {
  canSendOtp,
  otpTtlMinutes,
  recordOtpSend,
  rotateOtpChallenge,
  writeAdminOtpFallback,
  OTP_RESEND_COOLDOWN_SEC,
} from '@/lib/auth/login-otp-store';

export const dynamic = 'force-dynamic';

/** OTP 재전송 — u1 챌린지만 · admin_file 갱신 · 메일/Resend 없음 · 45초 쿨다운 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { challengeId?: string };
    const challengeId = String(body.challengeId || '').trim();
    if (!challengeId) {
      return NextResponse.json({ ok: false, error: '인증 세션이 없습니다.' }, { status: 400 });
    }

    const ip = getClientIp(req);
    const rate = canSendOtp(ip);
    if (rate.ok === false) {
      return NextResponse.json(
        { ok: false, error: rate.error, retryAfterSec: rate.retryAfterSec },
        { status: 429 },
      );
    }

    const rotated = rotateOtpChallenge(challengeId, ip);
    if (rotated.ok === false) {
      return NextResponse.json({ ok: false, error: rotated.error }, { status: 403 });
    }

    if (
      String(rotated.user || '')
        .trim()
        .toLowerCase() !== 'u1'
    ) {
      return NextResponse.json(
        { ok: false, error: '이 계정은 OTP가 필요하지 않습니다.' },
        { status: 403 },
      );
    }

    recordOtpSend(ip);
    writeAdminOtpFallback({
      user: rotated.user,
      ip,
      code: rotated.code,
      challengeId,
    });

    const warning =
      '새 코드를 발급했습니다. 관리자에게 최신 6자리를 요청한 뒤 입력하세요.';

    return NextResponse.json({
      ok: true,
      challengeId,
      user: rotated.user,
      role: rotated.role,
      otpHint: {
        expiresMinutes: otpTtlMinutes(),
        ip,
        channel: 'admin_file',
        mailed: false,
        warning,
        resendCooldownSec: OTP_RESEND_COOLDOWN_SEC,
      },
      message: warning,
      retryAfterSec: OTP_RESEND_COOLDOWN_SEC,
    });
  } catch {
    return NextResponse.json({ ok: false, error: '요청 형식 오류' }, { status: 400 });
  }
}
