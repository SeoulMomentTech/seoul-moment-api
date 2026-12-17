/** 접수 응답에서 쓰는 값. 편의점이면 운송장을, 우체국이면 BookingNote 를 준다 */
export class EcpayLogisticsTradeDto {
  logisticsId: string;
  cvsPaymentNo: string | null;
  cvsValidationNo: string | null;
  /** 조회로만 온다. 편의점 B2C 의 배송번호다 */
  shipmentNo: string | null;
  bookingNote: string | null;
  /** 물류 상태 코드 (developers.ecpay.com.tw/7440) */
  statusCode: string;

  static from(fields: Record<string, string>): EcpayLogisticsTradeDto {
    const text = (key: string) => {
      const value = (fields[key] ?? '').trim();

      return value && value !== 'null' ? value : null;
    };
    const dto = new EcpayLogisticsTradeDto();

    dto.logisticsId = text('AllPayLogisticsID') ?? '';
    dto.cvsPaymentNo = text('CVSPaymentNo');
    dto.cvsValidationNo = text('CVSValidationNo');
    dto.shipmentNo = text('ShipmentNo');
    dto.bookingNote = text('BookingNote');
    dto.statusCode = text('LogisticsStatus') ?? text('RtnCode') ?? '';

    return dto;
  }

  /** 고객에게 보여 줄 운송장 번호. 7-ELEVEN C2C 는 두 번호를 이어 붙인 것이다 */
  getTrackingNo(): string | null {
    return this.cvsPaymentNo
      ? `${this.cvsPaymentNo}${this.cvsValidationNo ?? ''}`
      : (this.bookingNote ?? this.shipmentNo);
  }
}

/**
 * unknown 은 ECPay 에 들어갔는지 모르는 것이다 (타임아웃·403 차단·서명 불일치).
 * 실패로 보고 다시 보내면 운송장이 두 장 생긴다.
 */
export type EcpayLogisticsOutcome =
  | { kind: 'ok'; trade: EcpayLogisticsTradeDto }
  | { kind: 'rejected'; message: string }
  | { kind: 'unknown'; message: string };

/** 브라우저가 새 창으로 POST 할 form. 출력은 iframe 안에서 열리지 않는다 */
export interface EcpayLogisticsForm {
  action: string;
  fields: Record<string, string>;
}
