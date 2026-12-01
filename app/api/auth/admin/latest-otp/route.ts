import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { APP_SITE_COOKIE, verifySiteAuthToken } from '@/lib/appSiteAuth';
import { readLatestAdminOtp } from '@/lib/auth/login-otp-store';
import { describeMailTransport } from '@/lib/auth/send-login-otp-email';

export const dynamic = 'force-dynamic';

/** 로그인된 마스터 관리자만 — 익명·일반 계정에 OTP 절대 노출 금지 */
function canRevealOtp(user: string, role: string): boolean {
  const u = String(user || '')
    .trim()
    .toLowerCase();
  const r = String(role || '')
    .trim()
    .toLowerCase();
  return r === 'master_admin' || u === 'aichart1';
}

/**
 * GET — 메일 미설정 시 admin_file 최신 OTP 확인용.
 * 세션 쿠키 + allowlisted admin 필수.
 */
export async function GET() {
  const token = cookies().get(APP_SITE_COOKIE)?.value;
  const auth = verifySiteAuthToken(token);
  if (!auth) {
    return NextResponse.json({ ok: false, error: '로그인이 필요합니다.' }, { status: 401 });
  }
  if (!canRevealOtp(auth.user, auth.role)) {
    return NextResponse.json(
      { ok: false, error: '마스터 관리자만 최신 OTP를 볼 수 있습니다.' },
      { status: 403 },
    );
  }

  const latest = readLatestAdminOtp();
  const transport = describeMailTransport();
  return NextResponse.json({
    ok: true,
    mail: {
      to: transport.to,
      resendConfigured: transport.resend,
      smtpConfigured: transport.smtp,
      liveMail: transport.resend || transport.smtp,
    },
    latest: latest
      ? {
          at: latest.at,
          user: latest.user,
          ip: latest.ip,
          code: latest.code,
          challengeId: latest.challengeId,
          expiresMin: latest.expiresMin,
        }
      : null,
  });
}
