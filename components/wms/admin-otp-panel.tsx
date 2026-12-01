'use client';

import { useCallback, useEffect, useState } from 'react';

type Latest = {
  at: string;
  user: string;
  ip: string;
  code: string;
  challengeId: string;
  expiresMin: number;
};

type MailInfo = {
  to: string;
  resendConfigured: boolean;
  smtpConfigured: boolean;
  liveMail: boolean;
};

/**
 * 로그인된 마스터 관리자만 최신 OTP 표시.
 * 익명 로그인 화면에는 절대 붙이지 말 것.
 */
export function AdminOtpPanel() {
  const [err, setErr] = useState<string | null>(null);
  const [latest, setLatest] = useState<Latest | null>(null);
  const [mail, setMail] = useState<MailInfo | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await fetch('/api/auth/admin/latest-otp', {
        credentials: 'same-origin',
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401 || res.status === 403) {
        setErr(data.error || '관리자만 볼 수 있습니다.');
        setLatest(null);
        return;
      }
      if (!res.ok || !data.ok) {
        setErr(data.error || '불러오기 실패');
        return;
      }
      setLatest(data.latest || null);
      setMail(data.mail || null);
    } catch {
      setErr('연결 오류');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-3 text-sm text-slate-200">
      <p className="text-slate-400">
        외부 IP에서 <strong className="text-slate-200">u1</strong> 로그인 시 발급된 최신 6자리 코드입니다.
        관리자가 방문자에게 알려 주세요. 익명·aichart 계정에는 OTP가 없습니다.
      </p>
      {mail ? (
        <p className="text-xs text-slate-500">
          전달 경로: <code>admin_file</code> (메일/Resend 미사용)
          {mail.to ? (
            <>
              {' · '}
              참고 수신처 설정: <code>{mail.to}</code>
            </>
          ) : null}
        </p>
      ) : null}
      {loading ? <p className="text-slate-500">불러오는 중…</p> : null}
      {err ? (
        <p className="rounded border border-amber-800/50 bg-amber-950/30 px-3 py-2 text-amber-100">{err}</p>
      ) : null}
      {!loading && !err && !latest ? (
        <p className="text-slate-500">아직 기록된 OTP가 없습니다. 외부 IP에서 로그인 시도 후 새로고침하세요.</p>
      ) : null}
      {latest ? (
        <div className="rounded border border-slate-700 bg-slate-950/60 px-3 py-3">
          <p className="mb-2 text-xs text-slate-500">
            {latest.at} · 계정 <code>{latest.user}</code> · IP <code>{latest.ip}</code> · 약{' '}
            {latest.expiresMin}분 유효
          </p>
          <p className="text-3xl font-bold tracking-[0.35em] text-teal-300">{latest.code}</p>
        </div>
      ) : null}
      <button
        type="button"
        onClick={() => void load()}
        className="inline-flex min-h-9 items-center rounded-md bg-slate-700 px-3 text-sm font-semibold text-white hover:bg-slate-600"
      >
        새로고침
      </button>
    </div>
  );
}
