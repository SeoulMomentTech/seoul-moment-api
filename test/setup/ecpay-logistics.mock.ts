import { ExternalEcpayLogisticsService } from '@app/external/ecpay/ecpay-logistics.service';
import { generateCheckMacValue } from '@app/external/ecpay/ecpay.check-mac';
import { INestApplication } from '@nestjs/common';
import { of, throwError } from 'rxjs';

/** ECPay 공개 테스트 상점 */
const KEYS: Record<string, [string, string]> = {
  '2000933': ['XBERn1YOvpM9nfZc', 'h1ONHk4P4yqbl5LK'],
  '2000132': ['5294y06JbISpM5x9', 'v77hoKGq4kWxNNIS'],
};

type Fields = Record<string, string>;
type Reply = string | { status: number; data: string } | Error;

/** 테스트 상점 키로 서명한다 (ECPay 가 보내는 알림·응답 흉내) */
export function signLogistics(fields: Fields): Fields {
  const [key, iv] = KEYS[fields.MerchantID];

  return {
    ...fields,
    CheckMacValue: generateCheckMacValue(fields, key, iv, 'md5'),
  };
}

/** ECPay 물류 HTTP 를 가로챈다. 경로마다 응답을 주고, 보낸 값은 반환값으로 본다 */
export function mockEcpayLogistics(
  app: INestApplication,
  replies: Record<string, (sent: Fields) => Reply>,
) {
  const httpService = app.get(ExternalEcpayLogisticsService)['httpService'];
  const calls: { path: string; sent: Fields }[] = [];
  const post = (url: string, body: string) => {
    const path = new URL(url).pathname;
    const sent = Object.fromEntries(new URLSearchParams(body));
    const reply = replies[path]?.(sent) ?? new Error(`unexpected ${path}`);

    calls.push({ path, sent });

    return reply instanceof Error
      ? throwError(() => reply)
      : of(typeof reply === 'string' ? { status: 200, data: reply } : reply);
  };

  jest.spyOn(httpService, 'post').mockImplementation(post as never);

  return calls;
}

let sequence = 1_000_000;

/** 접수 성공 응답. 편의점 C2C 는 寄貨編號, 우체국은 BookingNote 를 준다 */
export function createdReply(sent: Fields): string {
  const id = String(++sequence);
  const type = sent.LogisticsSubType;
  const fields = signLogistics({
    MerchantID: sent.MerchantID,
    MerchantTradeNo: sent.MerchantTradeNo,
    RtnCode: '300',
    RtnMsg: '訂單處理中',
    AllPayLogisticsID: id,
    LogisticsType: sent.LogisticsType,
    LogisticsSubType: type,
    GoodsAmount: sent.GoodsAmount,
    UpdateStatusDate: '2026/12/17 12:00:00',
    CVSPaymentNo: type.endsWith('C2C') ? `C${id}` : '',
    CVSValidationNo: type === 'UNIMARTC2C' ? '1234' : '',
    BookingNote: type === 'POST' ? `P${id}` : '',
  });

  return `1|${new URLSearchParams(fields).toString()}`;
}

/** 조회 성공 응답 */
export function queryReply(sent: Fields, over: Fields = {}): string {
  return new URLSearchParams(
    signLogistics({
      MerchantID: sent.MerchantID,
      MerchantTradeNo: sent.MerchantTradeNo,
      AllPayLogisticsID: '7777777',
      LogisticsStatus: '300',
      ShipmentNo: '82421053992',
      CVSPaymentNo: '',
      CVSValidationNo: '',
      BookingNote: '',
      ...over,
    }),
  ).toString();
}
