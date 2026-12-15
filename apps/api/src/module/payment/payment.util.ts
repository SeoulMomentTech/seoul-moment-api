import { randomBytes, randomInt } from 'crypto';

/**
 * 결제 시도 거래번호. ECPay MerchantTradeNo 제약(영숫자, 20자 이하, 재사용 불가)을 따른다.
 *
 * 접두사 + yyMMdd(대만 날짜) + 난수 10자리 (예: SM2612144820395716). 순번이 드러나지 않게
 * id 를 쓰지 않는다. ECPay 공개 테스트 상점은 전 세계 개발자가 같이 쓰지만 난수라 남의 번호와도
 * 겹치지 않는다.
 *
 * shortcut: 하루 100억 칸이라 겹치는지 확인하지 않는다. 겹치면 UNIQUE 가 막아 결제 시작이
 * 한 번 실패하고 다시 누르면 된다. 하루 결제 시도가 수만 건을 넘으면 빈 번호 확인을 넣는다.
 */
export function buildMerchantTradeNo(
  prefix: string,
  now: Date = new Date(),
): string {
  const safePrefix = prefix.replace(/[^A-Za-z0-9]/g, '').slice(0, 4) || 'SM';
  const yymmdd = new Date(now.getTime() + 8 * 60 * 60 * 1000)
    .toISOString()
    .slice(2, 10)
    .replace(/-/g, '');

  return `${safePrefix}${yymmdd}${String(randomInt(1e10)).padStart(10, '0')}`;
}

/** handoff · 결과 페이지용 토큰. URL 경로에 그대로 들어가도록 base64url 로 만든다 */
export function createPaymentAccessToken(): string {
  return randomBytes(24).toString('base64url');
}

export function minutesAgo(minutes: number, now: Date = new Date()): Date {
  return new Date(now.getTime() - minutes * 60 * 1000);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
