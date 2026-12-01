'use client';

import dynamic from 'next/dynamic';
import SiteAuthBootstrap from '@/app/components/SiteAuthBootstrap';

/** 전체화면 BTCUSDT 선물 전용 진입 — 0~100 점수 오버레이 모드 */
const HomePageContent = dynamic(() => import('../../HomePageContent'), {
  ssr: false,
  loading: () => (
    <div
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        background: '#060e1b',
        color: '#94a3b8',
        fontFamily: 'system-ui, sans-serif',
        fontSize: 14,
      }}
    >
      BTC 전체화면 차트 준비 중…
    </div>
  ),
});

export default function FullscreenBtcTradingPage() {
  return (
    <SiteAuthBootstrap>
      <HomePageContent initialUiMode="FULLSCREEN_BTC" lockSymbol="BTCUSDT" />
    </SiteAuthBootstrap>
  );
}
