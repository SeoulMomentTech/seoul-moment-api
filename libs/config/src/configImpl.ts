import { SupportEnv } from './enum/config.enum';

export interface ConfigImpl {
  // App Config
  NODE_ENV: SupportEnv;
  PORT: number;
  API_VERSION: string;
  IMAGE_DOMAIN_NAME: string;

  AWS_ACCESS_KEY_ID: string;
  AWS_SECRET_ACCESS_KEY: string;
  AWS_REGION: string;
  AWS_S3_BUCKET_NAME: string;

  // Database Config (PostgreSQL)
  DATABASE_HOST: string;
  DATABASE_PORT: number;
  DATABASE_USERNAME: string;
  DATABASE_PASSWORD: string;
  DATABASE_NAME: string;

  // JWT Config
  JWT_SECRET: string;
  JWT_EXPIRES_IN: string;

  // Redis Config (Optional)
  REDIS_HOST?: string;
  REDIS_PORT?: number;
  REDIS_DB?: number;

  // Google api
  GOOGLE_SHEET_SERVICE_EMAIL: string;
  GOOGLE_SHEET_SERVICE_PRIMARY: string;
  GOOGLE_OAUTH_CLIENT_ID: string;

  // LINE Login (id_token audience = channel ID)
  LINE_CHANNEL_ID: string;
  /** LINE Bot 전용 API 를 부를 때 요구하는 공유 시크릿 */
  LINE_BOT_API_KEY: string;
  /**
   * LINE 공식계정(Messaging API) 채널 액세스 토큰. 결제 완료 메시지를 보낸다.
   * LINE 로그인 채널과 같은 프로바이더여야 userId 가 맞는다. 비우면 LINE 메시지를 보내지 않는다
   */
  LINE_MESSAGING_ACCESS_TOKEN: string;

  SERPER_URL: string;
  SERPER_API_KEY: string;

  RECAPTCHA_SECRET_KEY: string;

  GOOGLE_APP_PASS: string;

  OPENAI_API_KEY: string;

  // Gemini (AI 상담)
  GEMINI_API_KEY: string;
  GEMINI_MODEL: string;

  OPENSEARCH_HOST: string;
  OPENSEARCH_NAME: string;
  OPENSEARCH_PASS: string;

  TWSMS_API_URL: string;
  TWSMS_USER: string;
  TWSMS_PASS: string;

  // 결제 — ECPay 통합결제 · LINE Pay
  ECPAY_MERCHANT_ID: string;
  ECPAY_HASH_KEY: string;
  ECPAY_HASH_IV: string;
  /** ECPay 결제 호스트 (payment-stage / payment) */
  ECPAY_PAYMENT_URL: string;
  /**
   * 카드 거래 조회(QueryTrade)에 쓰는 商家檢查碼 — 廠商後台 > 信用卡收單 > 信用卡授權資訊.
   * 비어 있으면 카드 환불 API 를 쓰지 않고 수동 환불로 둔다
   */
  ECPAY_CREDIT_CHECK_CODE: string;
  /** LINE Pay 채널. LINE 로그인 채널(LINE_CHANNEL_ID)과 다르다 */
  LINE_PAY_CHANNEL_ID: string;
  LINE_PAY_CHANNEL_SECRET: string;
  /** LINE Pay API 호스트 (sandbox-api-pay / api-pay) */
  LINE_PAY_API_URL: string;
  /** PG 가 콜백·리다이렉트할 이 API 의 공개 URL (ECPay 는 HTTPS 443 정식 도메인만 받는다) */
  PAYMENT_CALLBACK_BASE_URL: string;
  /** 결제 결과 페이지가 있는 프론트 주소. 비우면 서버가 간단한 결과 페이지를 그린다 */
  STOREFRONT_BASE_URL: string;
  /** 관리자 화면 주소. 편의점 매장 재지정 때 전자지도에서 돌아온다. 비우면 토큰만 보여준다 */
  ADMIN_BASE_URL: string;
  /** 편의점 전자지도 returnUrl 로 localhost·127.0.0.1(포트 무관)도 받는다. 프론트 로컬 개발용 — 운영은 false */
  ALLOW_LOCALHOST_RETURN_URL: boolean;
  /** 결제 오픈 전 구매(주문서·주문 생성·결제 시작)를 허용할 회원 이메일(DB 에 저장된 그대로, 대소문자까지 일치). 비우면 모두 허용 */
  PURCHASE_ALLOWED_EMAILS: string[];
  /** 거래번호 접두사 (영문 대문자 2자). 공용 테스트 상점에서 남의 번호와 겹치지 않게 환경마다 다르게 둔다 */
  PAYMENT_TRADE_NO_PREFIX: string;
  // ECPay 전자발표 (B2C). 운영은 결제와 같은 상점·키, 테스트 상점은 결제와 다르다
  ECPAY_INVOICE_MERCHANT_ID: string;
  ECPAY_INVOICE_HASH_KEY: string;
  ECPAY_INVOICE_HASH_IV: string;
  /** 전자발표 호스트 (einvoice-stage / einvoice) */
  ECPAY_INVOICE_URL: string;
  // ECPay 물류. 편의점 C2C 접수와 전자지도에 쓴다
  ECPAY_LOGISTICS_MERCHANT_ID: string;
  ECPAY_LOGISTICS_HASH_KEY: string;
  ECPAY_LOGISTICS_HASH_IV: string;
  /** B2C(大宗寄倉)·우체국 접수용 상점. 비우면 위의 C2C 상점을 같이 쓴다 */
  ECPAY_LOGISTICS_B2C_MERCHANT_ID: string;
  ECPAY_LOGISTICS_B2C_HASH_KEY: string;
  ECPAY_LOGISTICS_B2C_HASH_IV: string;
  /** 물류 호스트 (logistics-stage / logistics) */
  ECPAY_LOGISTICS_URL: string;
  /** 관리자가 채널을 정하기 전의 기본값이자 둘 다 켰을 때 전자지도가 먼저 쓰는 쪽. 'C2C' 또는 'B2C' */
  ECPAY_LOGISTICS_TYPE: string;
}
