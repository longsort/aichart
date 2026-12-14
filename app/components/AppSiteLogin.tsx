'use client';

import { useEffect, useState } from 'react';
import AppDisclaimerBanner from './AppDisclaimerBanner';
import { setStoredBriefingCredentials } from '@/lib/clientAiCredentials';
import { useVisitorCount } from '@/lib/useVisitorCount';
import { homePathForUser } from '@/lib/appSiteAuthClient';

type Props = {
  /** role 을 넘기면 호출측에서 리다이렉트. 없으면 역할 기본 경로로 이동 */
  onLoggedIn?: (user: string, role: string) => void;
};

const OTP_SS_KEY = 'ailongshort-login-otp-pending';

/** 사이트 로그인 — 아이디/비밀번호만. OTP 게이트 없음. */
export default function AppSiteLogin({ onLoggedIn }: Props) {
  const visitor = useVisitorCount();
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // 예전 OTP 대기 화면이 sessionStorage 에 남아 있으면 제거
  useEffect(() => {
    try {
      sessionStorage.removeItem(OTP_SS_KEY);
    } catch {
      /* ignore */
    }
  }, []);

  const finishLogin = (authedUser: string, role: string, redirectTo?: string) => {
    setStoredBriefingCredentials(authedUser, password);
    const to = homePathForUser(authedUser, role) || redirectTo || '/';
    if (onLoggedIn) {
      onLoggedIn(authedUser, role);
    }
    window.location.assign(to);
  };

  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const u = user.trim();
    if (!u || !password) {
      setError('아이디와 비밀번호를 입력하세요.');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch('/api/auth/verify-briefing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ briefingLogin: { user: u, password } }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || '로그인에 실패했습니다.');
        return;
      }
      // 서버가 예전 OTP 응답을 주더라도 무시 — 세션 쿠키 없으면 실패로 처리
      if (data.otpRequired || data.needsOtp || data.challengeId) {
        setError('로그인 서버가 OTP를 요구합니다. 관리자에게 OTP 비활성 배포를 요청하세요.');
        return;
      }
      finishLogin(String(data.user || u), String(data.role || 'charts'), data.redirectTo);
    } catch {
      setError('연결 오류입니다. 서버가 실행 중인지 확인하세요.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="site-login-wrap" role="dialog" aria-labelledby="site-login-title">
      <div className="card site-login-card">
        <h1 id="site-login-title" className="site-login-title">
          로그인
        </h1>
        <p className="subtle" style={{ marginBottom: 20 }}>
          허용된 계정으로만 접속할 수 있습니다.
          {visitor.count != null && (
            <span style={{ marginLeft: 10, color: 'var(--muted)' }}>· 현재 {visitor.count}명 접속</span>
          )}
        </p>

        <form onSubmit={submitPassword} className="site-login-form" key="pw-form">
          <label className="site-login-label">
            <span>아이디</span>
            <input
              className="select-pill site-login-input"
              type="text"
              autoComplete="username"
              value={user}
              onChange={(e) => setUser(e.target.value)}
              placeholder="아이디 입력"
              disabled={loading}
            />
          </label>
          <label className="site-login-label">
            <span>비밀번호</span>
            <input
              className="select-pill site-login-input"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              disabled={loading}
            />
          </label>
          {error && (
            <div className="site-login-error" role="alert">
              {error}
            </div>
          )}
          <button type="submit" className="tool-chip tool-chip-button site-login-submit" disabled={loading}>
            {loading ? '확인 중...' : '접속'}
          </button>
        </form>
        <AppDisclaimerBanner variant="login" />
      </div>
      <style jsx>{`
        .site-login-wrap {
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 24px;
        }
        .site-login-card {
          width: 100%;
          max-width: 420px;
          padding: 28px;
        }
        .site-login-title {
          font-size: 22px;
          font-weight: 800;
          margin: 0 0 8px;
        }
        .site-login-form {
          display: flex;
          flex-direction: column;
          gap: 14px;
        }
        .site-login-label {
          display: flex;
          flex-direction: column;
          gap: 6px;
          font-size: 13px;
          color: var(--muted);
        }
        .site-login-input {
          width: 100%;
        }
        .site-login-error {
          font-size: 13px;
          color: #ff9b9b;
        }
        .site-login-submit {
          margin-top: 8px;
          padding: 12px 16px;
          font-weight: 700;
        }
      `}</style>
    </div>
  );
}
