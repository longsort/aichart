import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/auth/client-ip';
import {
  canSendOtp,
  otpTtlMinutes,
  recordOtpSend,
  rotateOtpChallenge,
  OTP_RESEND_COOLDOWN_SEC,
} from '@/lib/auth/login-otp-store';
import { loginOtpRecipient, sendLoginOtpEmail } from '@/lib/auth/send-login-otp-email';

export const dynamic = 'force-dynamic';

/** OTP 재전송 — 같은 challengeId, 새 6자리 코드 · 45초 쿨다운 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { challengeId?: string };
    const challengeId = String(body.challengeId || '').trim();
    if (!challengeId) {
      return NextResponse.json({ ok: false, error: '인증 세션이 없습니다.' }, { status: 400 });
    }

    const ip = getClientIp(req);
    const ua = req.headers.get('user-agent') || undefined;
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

    recordOtpSend(ip);
    const mail = await sendLoginOtpEmail({
      user: rotated.user,
      ip,
      code: rotated.code,
      challengeId,
      userAgent: ua,
    });
    if (mail.ok === false) {
      return NextResponse.json(
        { ok: false, error: mail.error, channel: mail.channel },
        { status: 503 },
      );
    }

    const mailed = mail.channel === 'resend' || mail.channel === 'smtp';
    return NextResponse.json({
      ok: true,
      challengeId,
      user: rotated.user,
      role: rotated.role,
      otpHint: {
        to: maskEmail(loginOtpRecipient()),
        expiresMinutes: otpTtlMinutes(),
        ip,
        channel: mail.channel,
        mailed,
        warning: mail.warning || undefined,
        resendCooldownSec: OTP_RESEND_COOLDOWN_SEC,
      },
      message: mailed
        ? '인증 코드를 다시 보냈습니다. 최신 메일 코드를 입력하세요.'
        : mail.warning ||
          '재전송했지만 이메일이 발송되지 않았습니다(메일 미설정). 관리자에게 최신 코드를 요청하세요.',
      retryAfterSec: OTP_RESEND_COOLDOWN_SEC,
    });
  } catch {
    return NextResponse.json({ ok: false, error: '요청 형식 오류' }, { status: 400 });
  }
}

function maskEmail(email: string): string {
  const [local, domain] = String(email).split('@');
  if (!domain) return '***';
  const head = local.slice(0, 2);
  return `${head}***@${domain}`;
}
