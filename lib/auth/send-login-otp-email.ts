/**
 * 외부 IP 로그인 OTP 메일 (u1).
 * 우선순위: Gmail SMTP(SMTP_*) → Resend(선택) → 관리자 파일 폴백.
 * 키 없으면 admin_file 만 — 메일 키를 코드에 넣지 않음.
 */
import nodemailer from 'nodemailer';
import { otpTtlMinutes, writeAdminOtpFallback } from '@/lib/auth/login-otp-store';

export type OtpMailChannel = 'resend' | 'smtp' | 'admin_file';

export type OtpMailResult =
  | { ok: true; channel: OtpMailChannel; warning?: string }
  | { ok: false; error: string; channel?: OtpMailChannel };

export function loginOtpRecipient(): string {
  return (process.env.LOGIN_OTP_TO_EMAIL || 'rjatkek1234567@gmail.com').trim();
}

function mailFrom(): string {
  return (
    process.env.SMTP_FROM?.trim() ||
    process.env.SMTP_USER?.trim() ||
    'WMS Login <onboarding@resend.dev>'
  );
}

/** 진단용 — 어떤 전송 경로가 설정됐는지 */
export function describeMailTransport(): {
  to: string;
  resend: boolean;
  smtp: boolean;
  requireMail: boolean;
} {
  return {
    to: loginOtpRecipient(),
    resend: Boolean(process.env.RESEND_API_KEY?.trim()),
    smtp: Boolean(
      process.env.SMTP_HOST?.trim() &&
        process.env.SMTP_USER?.trim() &&
        process.env.SMTP_PASS?.trim(),
    ),
    requireMail: process.env.LOGIN_OTP_REQUIRE_MAIL === '1',
  };
}

export async function sendLoginOtpEmail(input: {
  user: string;
  ip: string;
  code: string;
  challengeId: string;
  userAgent?: string;
}): Promise<OtpMailResult> {
  const to = loginOtpRecipient();
  const when = new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' });
  const subject = `[WMS] 외부 IP 로그인 OTP · ${input.user} · ${input.ip}`;
  const text = [
    'WMS(ailongshort) 외부 IP 로그인 인증 코드입니다.',
    '',
    `계정: ${input.user}`,
    `IP: ${input.ip}`,
    `시각(Asia/Seoul): ${when}`,
    input.userAgent ? `UA: ${input.userAgent.slice(0, 180)}` : '',
    '',
    `인증 코드: ${input.code}`,
    `유효 시간: 약 ${otpTtlMinutes()}분`,
    '',
    '방문자가 로그인 화면에 이 코드를 입력하면 접속됩니다.',
    '본인이 요청하지 않았다면 무시하세요.',
  ]
    .filter(Boolean)
    .join('\n');

  const html = `<p>WMS(ailongshort) <strong>외부 IP 로그인</strong> 인증 코드입니다.</p>
<ul>
<li>계정: <code>${escapeHtml(input.user)}</code></li>
<li>IP: <code>${escapeHtml(input.ip)}</code></li>
<li>시각(Asia/Seoul): ${escapeHtml(when)}</li>
</ul>
<p style="font-size:28px;font-weight:700;letter-spacing:4px">${escapeHtml(input.code)}</p>
<p>유효 시간 약 ${otpTtlMinutes()}분 · 관리자가 방문자에게 코드를 알려 주세요.</p>`;

  // Always keep admin file copy (SSH fallback / mail delay)
  writeAdminOtpFallback(input);

  const transport = describeMailTransport();
  const failures: string[] = [];

  // 1) Gmail SMTP (preferred when SMTP_* set later)
  const host = process.env.SMTP_HOST?.trim();
  const user = process.env.SMTP_USER?.trim();
  const pass = process.env.SMTP_PASS?.trim();
  if (host && user && pass) {
    try {
      const port = Number(process.env.SMTP_PORT || 587);
      const transporter = nodemailer.createTransport({
        host,
        port: Number.isFinite(port) ? port : 587,
        secure: port === 465,
        auth: { user, pass },
      });
      await transporter.sendMail({
        from: mailFrom(),
        to,
        subject,
        text,
        html,
      });
      console.info('[login-otp] sent via smtp', { to, host, user: input.user });
      return { ok: true, channel: 'smtp' };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error('[login-otp] smtp error', e);
      failures.push(`SMTP error: ${msg}`);
    }
  }

  // 2) Resend (optional leftover — not required)
  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (resendKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: mailFrom(),
          to: [to],
          subject,
          text,
          html,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const detail = body.slice(0, 300);
        console.error('[login-otp] resend failed', res.status, detail);
        failures.push(`Resend HTTP ${res.status}: ${detail || res.statusText}`);
      } else {
        console.info('[login-otp] sent via resend', { to, user: input.user, ip: input.ip });
        return { ok: true, channel: 'resend' };
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error('[login-otp] resend error', e);
      failures.push(`Resend error: ${msg}`);
    }
  }

  const noTransport = !transport.resend && !transport.smtp;
  // 서버 로그에만 기술 상세 — 방문자 UI에는 부드러운 안내만
  const techDetail = noTransport
    ? `mail unset (need RESEND_API_KEY or SMTP_HOST/USER/PASS); code in data/login-otp-admin.txt; intended to=${to}`
    : `mail failed (${failures.join(' | ') || 'unknown'}); code in data/login-otp-admin.txt`;
  console.warn(`[login-otp] ${techDetail} user=${input.user} ip=${input.ip}`);

  const visitorWarning = noTransport
    ? '지금은 자동 이메일 대신 관리자가 코드를 확인해 드립니다. 관리자에게 6자리 코드를 요청한 뒤 입력하세요. 필요하면 「재전송」으로 새 코드를 받을 수 있습니다.'
    : '이메일 전송에 실패했습니다. 관리자에게 최신 코드를 요청하거나 「재전송」을 눌러 주세요.';

  // LOGIN_OTP_REQUIRE_MAIL=1 이면 파일 폴백 거절(거짓 "발송됨" 방지)
  if (transport.requireMail) {
    return {
      ok: false,
      error: noTransport
        ? 'OTP 이메일을 보낼 수 없습니다. 서버에 메일 설정을 추가해 주세요.'
        : 'OTP 메일 전송에 실패했습니다. 잠시 후 재전송해 주세요.',
      channel: 'admin_file',
    };
  }

  return { ok: true, channel: 'admin_file', warning: visitorWarning };
}

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
