import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/auth/client-ip';
import {
  canSendOtp,
  otpTtlMinutes,
  recordOtpSend,
  rotateOtpChallenge,
  OTP_RESEND_COOLDOWN_SEC,
} from '@/lib/auth/login-otp-store';
import { sendLoginOtpEmail } from '@/lib/auth/send-login-otp-email';

export const dynamic = 'force-dynamic';

/** OTP 재전송 — u1 · stale challengeId/IP 로밍 복구 · admin_file + optional SMTP */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { challengeId?: string; user?: string };
    const challengeId = String(body.challengeId || '').trim();
    const userHint = String(body.user || 'u1').trim().toLowerCase() || 'u1';
    const ip = getClientIp(req);
    const ua = req.headers.get('user-agent') || undefined;

    // 쿨다운은 soft — IP 바뀌면 새 버킷. 실패해도 rotate 먼저 시도하지 않고 안내.
    const rate = canSendOtp(ip);
    if (rate.ok === false) {
      return NextResponse.json(
        { ok: false, error: rate.error, retryAfterSec: rate.retryAfterSec },
        { status: 429 },
      );
    }

    const rotated = rotateOtpChallenge(challengeId, ip, { user: userHint });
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
    const mail = await sendLoginOtpEmail({
      user: rotated.user,
      ip,
      code: rotated.code,
      challengeId: rotated.challengeId,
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
      '새 코드를 발급했습니다. 관리자에게 최신 6자리를 요청한 뒤 입력하세요.';

    return NextResponse.json({
      ok: true,
      challengeId: rotated.challengeId,
      user: rotated.user,
      role: rotated.role,
      otpHint: {
        expiresMinutes: otpTtlMinutes(),
        ip,
        channel: mail.channel,
        mailed,
        warning: mailed ? undefined : warning,
        resendCooldownSec: OTP_RESEND_COOLDOWN_SEC,
      },
      message: mailed
        ? '인증 코드를 다시 보냈습니다. 최신 메일 코드를 입력하세요.'
        : warning,
      retryAfterSec: OTP_RESEND_COOLDOWN_SEC,
    });
  } catch {
    return NextResponse.json({ ok: false, error: '요청 형식 오류' }, { status: 400 });
  }
}
