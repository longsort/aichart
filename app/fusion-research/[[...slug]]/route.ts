/**
 * aichart 로그인 후 진입: /fusion-research → 서버 로컬 127.0.0.1:18765 프록시.
 * 브라우저가 직접 18765에 붙지 않아도 되고, 워커는 별도 PM2로 상시 가동.
 */
import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
import { APP_SITE_COOKIE, verifySiteAuthToken } from '@/lib/appSiteAuth';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UPSTREAM = (process.env.FUSION_RESEARCH_UPSTREAM || 'http://127.0.0.1:18765').replace(/\/$/, '');
const PREFIX = '/fusion-research';

function rewriteAssetPaths(text: string, html: boolean): string {
  let out = text;
  if (html && !/<base\s/i.test(out)) {
    out = out.replace(/<head([^>]*)>/i, `<head$1><base href="${PREFIX}/">`);
  }
  if (html) {
    out = out.replace(/(href|src)=["']\/(?!\/)/g, `$1="${PREFIX}/`);
  }
  // Absolute /api → /fusion-research/api. Do NOT double-prefix if already under PREFIX.
  out = out.replace(/fetch\(['"]\/(?!fusion-research\/)/g, `fetch('${PREFIX}/`);
  out = out.replace(/fetch\(`\/(?!fusion-research\/)/g, 'fetch(`' + PREFIX + '/');
  return out;
}

async function proxy(req: NextRequest, slug: string[] | undefined): Promise<NextResponse> {
  const jar = await cookies();
  const token = jar.get(APP_SITE_COOKIE)?.value;
  const auth = verifySiteAuthToken(token);
  if (!auth) {
    return NextResponse.redirect(new URL('/login', req.url));
  }
  const id = String(auth.user || '').trim().toLowerCase();
  if (!id.startsWith('aichart') && auth.role !== 'master_admin') {
    return NextResponse.json({ ok: false, error: 'aichart 전용' }, { status: 403 });
  }

  const tail = (slug || []).map(encodeURIComponent).join('/');
  const destPath = tail ? `/${tail}` : '/';
  const url = new URL(req.url);
  const target = `${UPSTREAM}${destPath}${url.search || ''}`;

  const headers = new Headers();
  const pass = ['content-type', 'accept', 'accept-language'];
  for (const h of pass) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }

  const init: RequestInit = {
    method: req.method,
    headers,
    redirect: 'manual',
    cache: 'no-store',
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    init.body = await req.arrayBuffer();
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, init);
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        error: 'fusion_upstream_down',
        note: '서버에서 fusion-research-api(18765)가 꺼져 있습니다. PM2 확인.',
        detail: String(e).slice(0, 160),
      },
      { status: 502 }
    );
  }

  const ct = upstream.headers.get('content-type') || '';
  const outHeaders = new Headers();
  if (ct) outHeaders.set('content-type', ct);
  outHeaders.set('cache-control', 'no-store');
  // Auth cookie gate only · upstream is loopback 18765 · never forward Set-Cookie from research API
  outHeaders.set('x-content-type-options', 'nosniff');
  outHeaders.set('x-frame-options', 'SAMEORIGIN');
  outHeaders.set('referrer-policy', 'same-origin');
  outHeaders.set('permissions-policy', 'camera=(), microphone=(), geolocation=()');

  const loc = upstream.headers.get('location');
  if (loc) {
    try {
      const u = new URL(loc, UPSTREAM);
      if (u.origin === new URL(UPSTREAM).origin) {
        outHeaders.set('location', `${PREFIX}${u.pathname}${u.search}`);
      } else {
        outHeaders.set('location', loc);
      }
    } catch {
      outHeaders.set('location', loc);
    }
  }

  const htmlPaths = new Set([
    '/', '/eth-paper', '/lab', '/research', '/langgraph', '/cost', '/talk', '/ai-settings',
  ]);
  const looksHtml =
    ct.includes('text/html') ||
    destPath.endsWith('.html') ||
    htmlPaths.has(destPath);
  if (looksHtml) {
    const html = rewriteAssetPaths(await upstream.text(), true);
    outHeaders.set('content-type', ct || 'text/html; charset=utf-8');
    return new NextResponse(html, { status: upstream.status, headers: outHeaders });
  }
  // Critical: app.js uses fetch('/api/...') — rewrite so chart/collection UI works under /fusion-research
  if (
    ct.includes('javascript') ||
    ct.includes('ecmascript') ||
    (destPath.endsWith('.js') && !ct.includes('json'))
  ) {
    const js = rewriteAssetPaths(await upstream.text(), false);
    outHeaders.set('content-type', ct || 'application/javascript; charset=utf-8');
    return new NextResponse(js, { status: upstream.status, headers: outHeaders });
  }

  const buf = await upstream.arrayBuffer();
  return new NextResponse(buf, { status: upstream.status, headers: outHeaders });
}

type Ctx = { params: Promise<{ slug?: string[] }> };

export async function GET(req: NextRequest, ctx: Ctx) {
  const { slug } = await ctx.params;
  return proxy(req, slug);
}
export async function POST(req: NextRequest, ctx: Ctx) {
  const { slug } = await ctx.params;
  return proxy(req, slug);
}
export async function PUT(req: NextRequest, ctx: Ctx) {
  const { slug } = await ctx.params;
  return proxy(req, slug);
}
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { slug } = await ctx.params;
  return proxy(req, slug);
}
export async function DELETE(req: NextRequest, ctx: Ctx) {
  const { slug } = await ctx.params;
  return proxy(req, slug);
}
