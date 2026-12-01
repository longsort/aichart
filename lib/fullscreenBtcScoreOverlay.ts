import type { AnalyzeResponse, Candle } from '@/types';

export type FullscreenBtcScoreSnapshot = {
  candleScore: number | null;
  longScore: number | null;
  shortScore: number | null;
  rsiTotal: number | null;
  confidence: number | null;
  aiZoneLong: number | null;
  aiZoneShort: number | null;
  zoneScore: number | null;
  volatilityTrend: number | null;
  composite: number | null;
  verdict: string | null;
};

export type FullscreenBtcScoreMarker = {
  time: number;
  position: 'aboveBar' | 'belowBar';
  shape: 'circle';
  color: string;
  text: string;
};

function clamp01to100(n: unknown): number | null {
  const v = Number(n);
  if (!Number.isFinite(v)) return null;
  return Math.max(0, Math.min(100, v));
}

function pickNum(...vals: unknown[]): number | null {
  for (const v of vals) {
    const n = clamp01to100(v);
    if (n != null) return n;
  }
  return null;
}

/** Gather existing 0–100 score signals already produced by analyze engines. */
export function gatherFullscreenBtcScores(analysis: AnalyzeResponse | null | undefined): FullscreenBtcScoreSnapshot {
  if (!analysis) {
    return {
      candleScore: null,
      longScore: null,
      shortScore: null,
      rsiTotal: null,
      confidence: null,
      aiZoneLong: null,
      aiZoneShort: null,
      zoneScore: null,
      volatilityTrend: null,
      composite: null,
      verdict: null,
    };
  }
  const a = analysis as AnalyzeResponse & {
    longScore?: number;
    shortScore?: number;
    confidence?: number;
    verdict?: string;
    rsiDivergenceSignal?: { totalScore?: number; longScore?: number; shortScore?: number; verdict?: string };
    aiZoneSignal?: { longScore?: number; shortScore?: number; confidence?: number; verdict?: string };
    zoneSignal?: { score?: number };
    volatilityTrendScore?: { score?: number; totalScore?: number; value?: number };
    candleScores?: Array<{ score?: number }>;
  };

  const lastCandle = Array.isArray(a.candleScores) && a.candleScores.length
    ? a.candleScores[a.candleScores.length - 1]
    : null;
  const candleScore = pickNum(lastCandle?.score);
  const longScore = pickNum(a.longScore, a.rsiDivergenceSignal?.longScore, a.aiZoneSignal?.longScore);
  const shortScore = pickNum(a.shortScore, a.rsiDivergenceSignal?.shortScore, a.aiZoneSignal?.shortScore);
  const rsiTotal = pickNum(a.rsiDivergenceSignal?.totalScore);
  const confidence = pickNum(a.confidence, a.aiZoneSignal?.confidence);
  const aiZoneLong = pickNum(a.aiZoneSignal?.longScore);
  const aiZoneShort = pickNum(a.aiZoneSignal?.shortScore);
  const zoneScore = pickNum(a.zoneSignal?.score);
  const volatilityTrend = pickNum(
    a.volatilityTrendScore?.score,
    a.volatilityTrendScore?.totalScore,
    a.volatilityTrendScore?.value
  );

  const parts = [candleScore, longScore, shortScore, rsiTotal, confidence, zoneScore, volatilityTrend].filter(
    (x): x is number => typeof x === 'number'
  );
  const composite = parts.length ? Math.round(parts.reduce((s, x) => s + x, 0) / parts.length) : null;
  const verdict =
    a.aiZoneSignal?.verdict ||
    a.rsiDivergenceSignal?.verdict ||
    a.verdict ||
    null;

  return {
    candleScore,
    longScore,
    shortScore,
    rsiTotal,
    confidence,
    aiZoneLong,
    aiZoneShort,
    zoneScore,
    volatilityTrend,
    composite,
    verdict: verdict != null ? String(verdict) : null,
  };
}

/** Continuous 0–100 candle score line (same times as chart candles). */
export function buildFullscreenBtcScoreLineData(
  analysis: AnalyzeResponse | null | undefined,
  candles: Candle[]
): Array<{ time: number; value: number }> {
  if (!analysis || !candles.length) return [];
  const scores = analysis.candleScores;
  if (!Array.isArray(scores) || !scores.length) return [];
  const src =
    Array.isArray(analysis.candles) && analysis.candles.length >= candles.length
      ? analysis.candles
      : candles;
  const out: Array<{ time: number; value: number }> = [];
  for (const row of scores) {
    const idx = Number(row.index);
    if (!Number.isFinite(idx) || idx < 0 || idx >= src.length) continue;
    const t = Number(src[idx]?.time);
    const sc = clamp01to100(row.score);
    if (!Number.isFinite(t) || sc == null) continue;
    out.push({ time: t, value: sc });
  }
  out.sort((a, b) => a.time - b.time);
  return out;
}

/**
 * Draw 0–100 scores on candles (markers). Broader than C↑ strong-only filter
 * so the fullscreen BTC desk shows the score trail continuously.
 */
export function buildFullscreenBtcScoreMarkers(params: {
  analysis: AnalyzeResponse | null | undefined;
  candles: Candle[];
  maxMarkers?: number;
}): FullscreenBtcScoreMarker[] {
  const { analysis, candles, maxMarkers = 80 } = params;
  if (!analysis || !candles.length) return [];
  const scores = analysis.candleScores;
  if (!Array.isArray(scores) || !scores.length) return [];
  const src =
    Array.isArray(analysis.candles) && analysis.candles.length >= 2 ? analysis.candles : candles;
  const candleSet = new Set(candles.map((c) => Number(c.time)));
  const candidates: FullscreenBtcScoreMarker[] = [];
  for (const row of scores) {
    const idx = Number(row.index);
    if (!Number.isFinite(idx) || idx < 0 || idx >= src.length) continue;
    const t = Number(src[idx]?.time);
    const sc = clamp01to100(row.score);
    if (!Number.isFinite(t) || sc == null || !candleSet.has(t)) continue;
    // Skip near-neutral noise; keep directional / strong bars.
    if (sc > 42 && sc < 58) continue;
    const bullish = row.bullish === true || (row.bullish !== false && sc >= 50);
    const rounded = Math.round(sc);
    if (bullish) {
      candidates.push({
        time: t,
        position: 'belowBar',
        shape: 'circle',
        color: sc >= 70 ? '#4ADE80' : '#86EFAC',
        text: `C↑${rounded}`,
      });
    } else {
      candidates.push({
        time: t,
        position: 'aboveBar',
        shape: 'circle',
        color: sc >= 70 ? '#F87171' : '#FCA5A5',
        text: `C↓${rounded}`,
      });
    }
  }
  // Prefer latest bars.
  candidates.sort((a, b) => b.time - a.time);
  const seen = new Set<number>();
  const out: FullscreenBtcScoreMarker[] = [];
  for (const m of candidates) {
    if (seen.has(m.time)) continue;
    seen.add(m.time);
    out.push(m);
    if (out.length >= maxMarkers) break;
  }
  return out;
}
