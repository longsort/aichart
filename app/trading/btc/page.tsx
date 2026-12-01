'use client';

import HomePageContent from '../../HomePageContent';

/** 전체화면 BTCUSDT 선물 전용 진입 — 0~100 점수 오버레이 모드 */
export default function FullscreenBtcTradingPage() {
  return <HomePageContent initialUiMode="FULLSCREEN_BTC" lockSymbol="BTCUSDT" />;
}
