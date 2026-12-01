'use client';

import dynamic from 'next/dynamic';
import SiteAuthBootstrap from '@/app/components/SiteAuthBootstrap';

/** 기존 차트 분석 진입점 — 모드 레일(AI분석/고래/합성/전체화면BTC) 유지 */
const HomePageContent = dynamic(() => import('../HomePageContent'), {
  ssr: false,
  loading: () => (
    <div
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        background: '#091320',
        color: '#94a3b8',
        fontFamily: 'system-ui, sans-serif',
        fontSize: 14,
      }}
    >
      차트 불러오는 중…
    </div>
  ),
});

export default function TradingPage() {
  return (
    <SiteAuthBootstrap>
      <HomePageContent />
    </SiteAuthBootstrap>
  );
}
