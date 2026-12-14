import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { homePathForUser, isChartHomeUser } from '@/lib/appSiteAuthClient';

/** 반드시 lib/appSiteAuth.ts 의 APP_SITE_COOKIE 과 동일 (`ailongshort-site-sess`) */
const COOKIE = 'ailongshort-site-sess';

function base64UrlToUtf8(b64url: string): string {
  const b64 = b64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64 + '==='.slice((b64.length + 3) % 4);
  const bin = atob(pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder('utf-8').decode(bytes);
}

/** 검증된 쿠키에서 user/role 추출 (Edge) */
function readSiteAuthPayload(
  token: string,
): { user: string; role?: string } | null {
  try {
    const dot = token.lastIndexOf('.');
    if (dot < 0) return null;
    const payload = JSON.parse(base64UrlToUtf8(token.slice(0, dot))) as {
      user?: string;
      role?: string;
      exp?: number;
    };
    if (typeof payload.user !== 'string' || !payload.user.trim()) return null;
    if (typeof payload.exp === 'number' && Date.now() >= payload.exp) return null;
    return { user: payload.user, role: payload.role };
  } catch {
    return null;
  }
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Edge 런타임 — lib/appSiteAuth.ts 의 Node HMAC 과 동일한 hex 출력 */
async function verifySiteAuthCookieEdge(token: string, secret: string): Promise<boolean> {
  if (!token.includes('.')) return false;
  const dot = token.lastIndexOf('.');
  const b64 = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!b64 || !sig || !/^[0-9a-f]+$/i.test(sig)) return false;
  try {
    const payload = base64UrlToUtf8(b64);
    const expected = await hmacSha256Hex(secret, payload);
    if (expected.length !== sig.length) return false;
    let ok = true;
    for (let i = 0; i < expected.length; i++) {
      if (expected.charCodeAt(i) !== sig.charCodeAt(i)) ok = false;
    }
    if (!ok) return false;
    const { exp } = JSON.parse(payload) as { exp?: number };
    return typeof exp === 'number' && Date.now() < exp;
  } catch {
    return false;
  }
}

const AUTH_WHITELIST_PREFIXES = [
  '/api/auth/verify-briefing',
  '/api/auth/verify-otp',
  '/api/auth/resend-otp',
  /** 회원가입 API는 403만 반환 — 화이트리스트에 두어 쿠키 없이 거절 응답 */
  '/api/auth/signup',
  '/api/auth/logout',
  '/api/auth/session',
  '/api/visitors',
  /** `/api/telegram/signal-capture` 는 사이트 로그인(쿠키) 필수 — 봇 토큰 악용·무인 스팸 방지 */
];

/** WMS·재고 페이지 — 미로그인 시 /login 리다이렉트 */
const PROTECTED_PAGE_PREFIXES = [
  '/dashboard',
  '/stock',
  '/mopi',
  '/items',
  '/inventory',
  '/moves',
  '/process',
  '/quality',
  '/safety',
  '/settings',
];

function isProtectedPage(pathname: string): boolean {
  return PROTECTED_PAGE_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const secret = process.env.APP_SESSION_SECRET?.trim() || 'ailongshort-dev-session-secret';

  // --- API ---
  if (pathname.startsWith('/api/')) {
    /** 서버 crontab — 각 라우트가 전용 `Secret`으로 검증 */
    if (pathname.startsWith('/api/cron/')) {
      return NextResponse.next();
    }
    /** PM2/크론 루프가 `fetch(/api/analyze?...)` 자기호출 — 로그인 쿠키 대신 1회 시크릿 */
    if (pathname.startsWith('/api/analyze')) {
      const want = (
        process.env.INTERNAL_ANALYZE_SECRET ||
        process.env.TELEGRAM_MULTITF_CRON_SECRET ||
        ''
      ).trim();
      if (want && request.headers.get('x-internal-analyze-secret') === want) {
        return NextResponse.next();
      }
    }
    if (AUTH_WHITELIST_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
      return NextResponse.next();
    }
    const raw = request.cookies.get(COOKIE)?.value;
    if (!raw || !(await verifySiteAuthCookieEdge(raw, secret))) {
      return NextResponse.json(
        { error: '로그인이 필요합니다.', code: 'SITE_AUTH_REQUIRED' },
        { status: 401 },
      );
    }
    return NextResponse.next();
  }

  const raw = request.cookies.get(COOKIE)?.value;
  const authed = Boolean(raw && (await verifySiteAuthCookieEdge(raw, secret)));
  const payload = authed && raw ? readSiteAuthPayload(raw) : null;

  const noStore = (res: NextResponse) => {
    res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.headers.set('Pragma', 'no-cache');
    return res;
  };

  // --- 미로그인: `/` 도 로그인 필수 (차트·WMS 모두 세션 후 진입) ---
  if (!authed && pathname === '/') {
    const url = request.nextUrl.clone();
    url.pathname = '/login';
    url.search = '';
    return noStore(NextResponse.redirect(url));
  }

  // --- 로그인 후 계정별 홈 (아이디 우선) ---
  // u1 → /dashboard, aichart* → `/` (주소는 `/`, 내용은 퓨전 개인연구 데스크)
  if (authed && payload && (pathname === '/login' || pathname === '/')) {
    const home = homePathForUser(payload.user, payload.role);
    if (pathname === '/login' || (pathname === '/' && home !== '/')) {
      const url = request.nextUrl.clone();
      url.pathname = home;
      url.search = '';
      return noStore(NextResponse.redirect(url));
    }
    // aichart 가 `/` 에 머물 때: 독수리 HomePage 대신 18765 퓨전 데스크 프록시
    if (pathname === '/' && isChartHomeUser(payload.user)) {
      const url = request.nextUrl.clone();
      url.pathname = '/fusion-research';
      url.search = '';
      return noStore(NextResponse.rewrite(url));
    }
  }

  // --- Pages: WMS 구역 ---
  if (isProtectedPage(pathname)) {
    if (!authed) {
      const url = request.nextUrl.clone();
      url.pathname = '/login';
      url.search = '';
      url.searchParams.set('next', pathname);
      return noStore(NextResponse.redirect(url));
    }
  }

  if (pathname === '/login') {
    return noStore(NextResponse.next());
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/api/:path*',
    '/',
    '/login',
    '/dashboard',
    '/dashboard/:path*',
    '/stock',
    '/stock/:path*',
    '/mopi',
    '/mopi/:path*',
    '/items',
    '/items/:path*',
    '/inventory',
    '/inventory/:path*',
    '/moves',
    '/moves/:path*',
    '/process',
    '/process/:path*',
    '/quality',
    '/quality/:path*',
    '/safety',
    '/safety/:path*',
    '/settings',
    '/settings/:path*',
  ],
};
