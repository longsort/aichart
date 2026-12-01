/**
 * 로그인 OTP 챌린지 저장소 — 메모리 + data/login-otp-store.json
 * (PM2 fork 단일 프로세스 기준)
 */
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type LoginOtpChallenge = {
  id: string;
  user: string;
  role: string;
  ip: string;
  codeHash: string;
  createdAt: number;
  expiresAt: number;
  attempts: number;
};

const OTP_TTL_MS = 10 * 60 * 1000; // 10분
/** 만료 판정 시계 오차 허용 */
const EXPIRY_SKEW_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const STORE_FILE = path.join(process.cwd(), 'data', 'login-otp-store.json');

type StoreFile = {
  challenges: LoginOtpChallenge[];
  /** IP → send timestamps (rate limit) */
  sendLog: Record<string, number[]>;
};

const mem: StoreFile = { challenges: [], sendLog: {} };

function loadFromDisk(): void {
  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8')) as StoreFile;
      mem.challenges = Array.isArray(raw.challenges) ? raw.challenges : [];
      mem.sendLog = raw.sendLog && typeof raw.sendLog === 'object' ? raw.sendLog : {};
    }
  } catch {
    /* keep current mem */
  }
}

/** 매 호출 디스크 재동기화 — 재시작·다중 컨텍스트·이전 ensureLoaded-once 버그 방지 */
function ensureLoaded() {
  loadFromDisk();
  prune();
}

function persist() {
  try {
    fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true });
    fs.writeFileSync(STORE_FILE, JSON.stringify(mem, null, 0), { mode: 0o600 });
  } catch {
    /* ignore disk errors — memory still works */
  }
}

function prune() {
  const now = Date.now();
  mem.challenges = mem.challenges.filter((c) => c.expiresAt + EXPIRY_SKEW_MS > now);
  for (const [ip, times] of Object.entries(mem.sendLog)) {
    const kept = times.filter((t) => now - t < 15 * 60 * 1000);
    if (kept.length) mem.sendLog[ip] = kept;
    else delete mem.sendLog[ip];
  }
}

/**
 * 이메일/붙여넣기용 코드 정규화:
 * NFKC → 공백·하이픈 제거 → 전각 숫자→ASCII → 숫자만.
 */
export function normalizeOtpCode(raw: unknown): string {
  let s = String(raw ?? '')
    .normalize('NFKC')
    .trim();
  s = s.replace(/[\s\-_.]/g, '');
  // 전각 숫자 이미 NFKC로 ASCII 되는 경우가 많음; 남은 비숫자 제거
  s = s.replace(/\D/g, '');
  return s.slice(0, 8);
}

export function hashOtpCode(code: string): string {
  const normalized = normalizeOtpCode(code);
  return crypto.createHash('sha256').update(`otp:${normalized}`).digest('hex');
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 999999));
}

function codesEqual(aHash: string, code: string): boolean {
  try {
    const a = Buffer.from(aHash, 'hex');
    const b = Buffer.from(hashOtpCode(code), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** 재전송 쿨다운(초) — 하드 블록이 아니라 짧은 대기 */
export const OTP_RESEND_COOLDOWN_SEC = 45;
const RESEND_COOLDOWN_MS = OTP_RESEND_COOLDOWN_SEC * 1000;
/** 시간당 상한(남용 방지) — 쿨다운과 별도 */
const MAX_SENDS_PER_HOUR = 30;
const SEND_WINDOW_MS = 60 * 60 * 1000;

/**
 * 발송 가능 여부.
 * - 직전 발송 후 45초 쿨다운 (재전송 1회에 즉시 차단하지 않음)
 * - 시간당 30회 상한
 */
export function canSendOtp(
  ip: string,
): { ok: true } | { ok: false; error: string; retryAfterSec: number } {
  ensureLoaded();
  const now = Date.now();
  const times = (mem.sendLog[ip] || []).filter((t) => now - t < SEND_WINDOW_MS);
  mem.sendLog[ip] = times;
  if (times.length >= MAX_SENDS_PER_HOUR) {
    const oldest = Math.min(...times);
    const retryAfterSec = Math.max(1, Math.ceil((SEND_WINDOW_MS - (now - oldest)) / 1000));
    return {
      ok: false,
      error: `OTP 요청이 너무 많습니다. ${retryAfterSec}초 후 다시 시도하세요.`,
      retryAfterSec,
    };
  }
  if (times.length > 0) {
    const last = Math.max(...times);
    const waitMs = RESEND_COOLDOWN_MS - (now - last);
    if (waitMs > 0) {
      const retryAfterSec = Math.max(1, Math.ceil(waitMs / 1000));
      return {
        ok: false,
        error: `${retryAfterSec}초 후 재전송할 수 있습니다.`,
        retryAfterSec,
      };
    }
  }
  return { ok: true };
}

/** 운영/진단 — sendLog 비우기 (잘못된 하드 리밋 해제) */
export function clearOtpSendLog(ip?: string) {
  ensureLoaded();
  if (ip) delete mem.sendLog[ip];
  else mem.sendLog = {};
  persist();
}

export function recordOtpSend(ip: string) {
  ensureLoaded();
  const times = mem.sendLog[ip] || [];
  times.push(Date.now());
  mem.sendLog[ip] = times;
  persist();
}

/** 같은 사용자의 이전 챌린지 전부 폐기 (IP 무관 — CGNAT 로밍 대비) */
function invalidateOlderChallenges(user: string, _ip?: string, keepId?: string) {
  const u = user.trim().toLowerCase();
  mem.challenges = mem.challenges.filter((c) => {
    if (keepId && c.id === keepId) return true;
    if (c.user.trim().toLowerCase() === u) return false;
    return true;
  });
}

function latestChallengeForUser(user: string): LoginOtpChallenge | undefined {
  const u = user.trim().toLowerCase();
  return mem.challenges
    .filter((x) => x.user.trim().toLowerCase() === u)
    .sort((a, b) => b.createdAt - a.createdAt)[0];
}

export function createOtpChallenge(input: {
  user: string;
  role: string;
  ip: string;
  code: string;
}): LoginOtpChallenge {
  ensureLoaded();
  const now = Date.now();
  const normalized = normalizeOtpCode(input.code);
  invalidateOlderChallenges(input.user, input.ip);
  const challenge: LoginOtpChallenge = {
    id: crypto.randomBytes(16).toString('hex'),
    user: input.user,
    role: input.role,
    ip: input.ip,
    codeHash: hashOtpCode(normalized),
    createdAt: now,
    expiresAt: now + OTP_TTL_MS,
    attempts: 0,
  };
  mem.challenges.push(challenge);
  persist();
  return challenge;
}

/**
 * 재전송 — 가능하면 같은 challengeId 유지, 새 코드·만료·attempts·현재 IP 갱신.
 * id 없거나 폐기됐으면 user(또는 u1)의 최신 챌린지로 복구.
 */
export function rotateOtpChallenge(
  id: string,
  ip: string,
  opts?: { user?: string },
):
  | { ok: true; code: string; user: string; role: string; expiresAt: number; challengeId: string }
  | { ok: false; error: string } {
  ensureLoaded();
  let c = id ? mem.challenges.find((x) => x.id === id) : undefined;
  if (!c && opts?.user) c = latestChallengeForUser(opts.user);
  if (!c) c = latestChallengeForUser('u1');
  if (!c) {
    return { ok: false, error: '인증 세션이 만료되었거나 없습니다. 다시 로그인하세요.' };
  }
  if (Date.now() >= c.expiresAt + EXPIRY_SKEW_MS) {
    mem.challenges = mem.challenges.filter((x) => x.id !== c!.id);
    persist();
    return { ok: false, error: 'OTP가 만료되었습니다. 다시 로그인하세요.' };
  }
  const code = generateOtpCode();
  const now = Date.now();
  c.codeHash = hashOtpCode(code);
  c.createdAt = now;
  c.expiresAt = now + OTP_TTL_MS;
  c.attempts = 0;
  // IP 로밍 — 재전송 시 현재 요청 IP로 갱신
  if (ip && ip !== '0.0.0.0') c.ip = ip;
  persist();
  return {
    ok: true,
    code,
    user: c.user,
    role: c.role,
    expiresAt: c.expiresAt,
    challengeId: c.id,
  };
}

export function verifyOtpChallenge(
  id: string,
  code: string,
  ip: string,
):
  | { ok: true; user: string; role: string }
  | { ok: false; error: string } {
  ensureLoaded();
  const normalized = normalizeOtpCode(code);
  if (!/^\d{6}$/.test(normalized)) {
    return { ok: false, error: '6자리 숫자 인증 코드를 입력하세요.' };
  }

  const byCode = () =>
    mem.challenges
      .filter((x) => codesEqual(x.codeHash, normalized))
      .sort((a, b) => b.createdAt - a.createdAt)[0];

  let c = id ? mem.challenges.find((x) => x.id === id) : undefined;

  // id 는 있으나 코드가 다른(최신) 챌린지 것 — 코드 우선 복구 (stale challengeId)
  if (c && !codesEqual(c.codeHash, normalized)) {
    const matched = byCode();
    if (matched) {
      console.warn('[login-otp] challengeId/code mismatch — using code match', {
        staleId: c.id,
        matchedId: matched.id,
        challengeIp: matched.ip,
        requestIp: ip,
      });
      c = matched;
    }
  }

  // 챌린지 id 없음/폐기 — 코드가 맞는 최신 챌린지로 복구 (IP 무시)
  if (!c) {
    c = byCode();
    if (!c) {
      return { ok: false, error: '인증 세션이 만료되었거나 없습니다. 재전송 또는 다시 로그인하세요.' };
    }
  }

  if (Date.now() >= c.expiresAt + EXPIRY_SKEW_MS) {
    mem.challenges = mem.challenges.filter((x) => x.id !== c!.id);
    persist();
    return { ok: false, error: 'OTP가 만료되었습니다. 재전송 후 다시 입력하세요.' };
  }

  // IP soft — 불일치해도 코드 맞으면 통과 + 현재 IP로 갱신
  if (c.ip && ip && c.ip !== ip && ip !== '0.0.0.0') {
    console.warn('[login-otp] ip mismatch (allowed)', {
      challengeIp: c.ip,
      requestIp: ip,
      id: c.id,
    });
    c.ip = ip;
  }

  if (c.attempts >= MAX_ATTEMPTS) {
    mem.challenges = mem.challenges.filter((x) => x.id !== c!.id);
    persist();
    return { ok: false, error: 'OTP 시도 횟수를 초과했습니다. 재전송 후 다시 입력하세요.' };
  }

  c.attempts += 1;
  const ok = codesEqual(c.codeHash, normalized);
  if (!ok) {
    persist();
    return {
      ok: false,
      error: '인증 코드가 올바르지 않습니다. 최신 코드를 확인하거나 재전송하세요.',
    };
  }

  mem.challenges = mem.challenges.filter((x) => x.id !== c!.id);
  invalidateOlderChallenges(c.user);
  persist();
  return { ok: true, user: c.user, role: c.role };
}

/** 운영: u1 용 새 챌린지 강제 발급 (IP 로밍·세션 꼬임 복구) */
export function mintOtpForUser(input: {
  user: string;
  role: string;
  ip: string;
}): { challengeId: string; code: string; expiresAt: number } {
  const code = generateOtpCode();
  const challenge = createOtpChallenge({
    user: input.user,
    role: input.role,
    ip: input.ip || '0.0.0.0',
    code,
  });
  writeAdminOtpFallback({
    user: input.user,
    ip: input.ip || '0.0.0.0',
    code,
    challengeId: challenge.id,
  });
  return { challengeId: challenge.id, code, expiresAt: challenge.expiresAt };
}

export function otpTtlMinutes(): number {
  return Math.round(OTP_TTL_MS / 60000);
}

const ADMIN_OTP_FILE = () => path.join(process.cwd(), 'data', 'login-otp-admin.txt');
const ADMIN_OTP_HISTORY = 12;

/** 관리자 SSH·관리자 API용 — 항상 최신 코드 덮어쓰기 + 최근 N줄 이력 */
export function writeAdminOtpFallback(info: {
  user: string;
  ip: string;
  code: string;
  challengeId: string;
}) {
  try {
    const file = ADMIN_OTP_FILE();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const line = [
      new Date().toISOString(),
      `user=${info.user}`,
      `ip=${info.ip}`,
      `code=${info.code}`,
      `challenge=${info.challengeId}`,
      `expires_min=${otpTtlMinutes()}`,
    ].join(' | ');
    let prev: string[] = [];
    try {
      prev = fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
    } catch {
      /* first write */
    }
    const next = [line, ...prev.filter((l) => l !== line)].slice(0, ADMIN_OTP_HISTORY);
    fs.writeFileSync(file, `${next.join('\n')}\n`, { mode: 0o600 });
  } catch {
    /* ignore */
  }
}

export type AdminOtpRecord = {
  at: string;
  user: string;
  ip: string;
  code: string;
  challengeId: string;
  expiresMin: number;
  raw: string;
};

/** 최신 OTP (로그인된 관리자 API 전용 — 익명 노출 금지) */
export function readLatestAdminOtp(): AdminOtpRecord | null {
  try {
    const raw = fs.readFileSync(ADMIN_OTP_FILE(), 'utf8');
    const line = raw
      .split('\n')
      .map((s) => s.trim())
      .find(Boolean);
    if (!line) return null;
    const segs = line.split(' | ');
    const map: Record<string, string> = {};
    let at = '';
    for (const p of segs) {
      const i = p.indexOf('=');
      if (i < 0) {
        if (!at) at = p;
        continue;
      }
      map[p.slice(0, i)] = p.slice(i + 1);
    }
    const code = map.code || '';
    if (!code) return null;
    return {
      at: at || segs[0] || '',
      user: map.user || '',
      ip: map.ip || '',
      code,
      challengeId: map.challenge || '',
      expiresMin: Number(map.expires_min) || otpTtlMinutes(),
      raw: line,
    };
  } catch {
    return null;
  }
}
