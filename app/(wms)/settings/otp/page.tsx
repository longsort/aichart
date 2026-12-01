import Link from 'next/link';
import { WmsCard, WmsPageHeader } from '@/components/wms/wms-shell';
import { AdminOtpPanel } from '@/components/wms/admin-otp-panel';

/** 마스터 관리자용 — 외부 IP OTP 최신 코드 (메일 폴백) */
export default function SettingsOtpPage() {
  return (
    <>
      <WmsPageHeader
        title="로그인 OTP (관리자)"
        subtitle="u1 외부 IP OTP · admin_file · 익명 노출 없음"
      />
      <p className="mb-3 text-sm">
        <Link href="/settings" className="text-teal-300 underline-offset-2 hover:underline">
          ← 설정
        </Link>
      </p>
      <WmsCard title="최신 OTP">
        <AdminOtpPanel />
      </WmsCard>
    </>
  );
}
