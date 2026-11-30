import { redirect } from 'next/navigation';

/**
 * 구 「모피 입고대기」 — 공장 가공대기로 통합.
 * 북마크·옛 링크 호환용 리다이렉트.
 */
export default function MopiPendingRedirectPage() {
  redirect('/mopi/machining');
}
