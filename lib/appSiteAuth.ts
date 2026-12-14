/**
 * 사이트·AI 공통 앱 로그인 (서버 전용).
 * 역할: charts(차트) / inventory(재고) / both(둘 다) / master_admin(마스터)
 * 레거시 `user` 는 charts 로 취급.
 */
import crypto from 'crypto';
import { verifyUser } from '@/lib/serverUsers';

/**
 * 현재 세션 쿠키 이름.
 * 예전 sticky 7일 쿠키(`ailongshort-site`)와 분리해, 로그인·미들웨어가 같은 이름만 본다.
 * (VPS 에서 발급명과 middleware 하드코드가 어긋나면 u1 로그인 후 /dashboard 진입 실패)
 */
export const APP_SITE_COOKIE = 'ailongshort-site-sess';

/** 로그아웃 시 함께 지울 레거시 쿠키 (sticky remember-me 잔존 방지) */
export const APP_SITE_COOKIE_LEGACY = 'ailongshort-site';

/** 앱 역할 — 로그인 후 어느 화면으로 갈지·무엇을 열 수 있는지 */
export type AppRole = 'master_admin' | 'charts' | 'inventory' | 'both' | 'user';

export type AppAuthPayload = { exp: number; user: string; role: AppRole };

export function getAppSessionSecret(): string {
  return process.env.APP_SESSION_SECRET?.trim() || 'ailongshort-dev-session-secret';
}

/** 저장·쿠키에 섞인 옛 role 값을 정규화 */
export function normalizeAppRole(role: string | undefined | null): Exclude<AppRole, 'user'> {
  const r = String(role || '').trim().toLowerCase();
  if (r === 'master_admin') return 'master_admin';
  if (r === 'inventory') return 'inventory';
  if (r === 'both') return 'both';
  if (r === 'charts' || r === 'user') return 'charts';
  return 'charts';
}

export function canAccessCharts(role: string | undefined | null): boolean {
  const r = normalizeAppRole(role);
  return r === 'charts' || r === 'both' || r === 'master_admin';
}

export function canAccessInventory(role: string | undefined | null): boolean {
  const r = normalizeAppRole(role);
  return r === 'inventory' || r === 'both' || r === 'master_admin';
}

/** 로그인 직후 보낼 기본 경로 (역할만 — 가능하면 homePathForUser 사용) */
export function homePathForRole(role: string | undefined | null): string {
  const r = normalizeAppRole(role);
  if (r === 'inventory') return '/dashboard';
  return '/';
}

/**
 * 로그인 직후 목적지 — 계정(아이디) 우선, 역할은 폴백.
 * - u1 → WMS 재고 `/dashboard`
 * - aichart* → 퓨전 개인연구 `/fusion-research` (11:00 KST 이전 라이브와 동일)
 * - 그 외 → 역할 기본 경로
 */
export function homePathForUser(
  user: string | undefined | null,
  role?: string | undefined | null,
): string {
  const u = String(user || '')
    .trim()
    .toLowerCase();
  if (u === 'u1') return '/dashboard';
  if (u.startsWith('aichart')) return '/fusion-research';
  return homePathForRole(role);
}

/** 재고(WMS) 홈으로 보내야 하는 계정 */
export function isInventoryHomeUser(user: string | undefined | null): boolean {
  return String(user || '').trim().toLowerCase() === 'u1';
}

/** 차트 홈 계정 (aichart*) */
export function isChartHomeUser(user: string | undefined | null): boolean {
  return String(user || '').trim().toLowerCase().startsWith('aichart');
}

/** 클라이언트에서 넘어온 문자열 정리 (전각·공백·IME 이슈 완화) */
function normalizeLoginField(s: unknown, lower = false): string {
  let t = String(s ?? '')
    .normalize('NFKC')
    .trim();
  if (lower) t = t.toLowerCase();
  return t;
}

export async function verifyBriefingLoginBody(
  body: { briefingLogin?: { user?: string; password?: string } }
): Promise<{ ok: true; user: string; role: AppRole } | { ok: false; error: string }> {
  const u = normalizeLoginField(body.briefingLogin?.user, true);
  const p = normalizeLoginField(body.briefingLogin?.password, false);
  const found = await verifyUser(u, p);
  if (found) return { ok: true, user: found.user, role: normalizeAppRole(found.role) };
  return { ok: false, error: '아이디·비밀번호가 올바르지 않습니다.' };
}

/** remember-me 선택 시에만 쓰는 장기 쿠키 (기본은 세션 쿠키) */
const COOKIE_REMEMBER_MAX_AGE_SEC = 60 * 60 * 24 * 7; // 7일
/** 세션 토큰 만료(브라우저 안 닫아도 하루 넘기면 재로그인) */
const SESSION_TOKEN_TTL_MS = 60 * 60 * 12 * 1000; // 12시간

export function buildSiteAuthToken(
  user: string,
  role: AppRole,
  opts?: { remember?: boolean },
): string {
  const ttlMs = opts?.remember ? COOKIE_REMEMBER_MAX_AGE_SEC * 1000 : SESSION_TOKEN_TTL_MS;
  const exp = Date.now() + ttlMs;
  const normalized = normalizeAppRole(role);
  const payloadObj: AppAuthPayload = { exp, user, role: normalized };
  const payload = JSON.stringify(payloadObj);
  const secret = getAppSessionSecret();
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const b64 = Buffer.from(payload, 'utf8').toString('base64url');
  return `${b64}.${sig}`;
}

export function verifySiteAuthToken(token: string | undefined | null): AppAuthPayload | null {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const dot = token.lastIndexOf('.');
  const b64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!b64 || !sig || !/^[0-9a-f]+$/i.test(sig)) return null;
  try {
    const payload = Buffer.from(b64, 'base64url').toString('utf8');
    const secret = getAppSessionSecret();
    const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(sig, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const data = JSON.parse(payload) as Partial<AppAuthPayload>;
    if (typeof data.exp !== 'number' || Date.now() >= data.exp) return null;
    if (typeof data.user !== 'string' || !data.user.trim()) return null;
    const role = normalizeAppRole(data.role);
    return { exp: data.exp, user: data.user, role };
  } catch {
    return null;
  }
}

/**
 * 세션 쿠키 옵션.
 * - 기본: Max-Age 없음(브라우저 종료 시 삭제) — sticky remember-me 아님
 * - remember=true: 7일 Max-Age
 * - secure 는 APP_USE_HTTPS 와 로그인/로그아웃이 반드시 동일해야 삭제됨
 */
export function siteAuthCookieOptions(opts?: { remember?: boolean }) {
  const useHttps = process.env.APP_USE_HTTPS === 'true';
  const base = {
    httpOnly: true as const,
    sameSite: 'lax' as const,
    path: '/',
    secure: useHttps,
  };
  if (opts?.remember) {
    return { ...base, maxAge: COOKIE_REMEMBER_MAX_AGE_SEC };
  }
  return base;
}

/** 로그아웃용 — 로그인과 같은 path/sameSite/secure 로 Max-Age=0 */
export function clearSiteAuthCookieOptions() {
  const useHttps = process.env.APP_USE_HTTPS === 'true';
  return {
    httpOnly: true as const,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: 0,
    expires: new Date(0),
    secure: useHttps,
  };
}

/**
 * Set-Cookie 헤더 문자열 (secure true/false 둘 다 지울 때 append 용).
 * Next cookies.set 은 같은 이름을 덮어쓰므로 미스매치 잔존 쿠키는 헤더로 추가 삭제.
 */
export function clearSiteAuthSetCookieHeader(
  secure: boolean,
  cookieName: string = APP_SITE_COOKIE,
): string {
  const parts = [
    `${cookieName}=`,
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'HttpOnly',
    'SameSite=Lax',
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/** 현재 세션 + 레거시 sticky 쿠키 이름을 모두 지우는 Set-Cookie 헤더 목록 */
export function clearAllSiteAuthSetCookieHeaders(): string[] {
  const names = [APP_SITE_COOKIE, APP_SITE_COOKIE_LEGACY];
  const out: string[] = [];
  for (const name of names) {
    out.push(clearSiteAuthSetCookieHeader(false, name));
    out.push(clearSiteAuthSetCookieHeader(true, name));
    out.push(
      `${name}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax`,
    );
    out.push(
      `${name}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=None; Secure`,
    );
  }
  return out;
}
