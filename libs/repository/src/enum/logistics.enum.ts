/** 박스를 보내는 방식. 값은 ECPay LogisticsSubType 그대로다 */
export enum LogisticsChannel {
  /** 7-ELEVEN 店到店 — 매장에 맡긴다 */
  UNIMARTC2C = 'UNIMARTC2C',
  /** 7-ELEVEN 大宗寄倉 — 물류센터에 맡긴다 */
  UNIMART = 'UNIMART',
  FAMIC2C = 'FAMIC2C',
  FAMI = 'FAMI',
  /** 중화우정 주소배송 (본섬만) */
  POST = 'POST',
}

/** 관리자 배송 접수 화면의 탭 */
export enum ParcelRegistrationFilter {
  /** 아직 접수하지 않은 출고 전 박스 (결과를 모르는 접수 포함) */
  TO_REGISTER = 'TO_REGISTER',
  /** 접수했고 아직 운송사에 넘기지 않은 박스 — 출력·취소 대상 */
  REGISTERED = 'REGISTERED',
  /** 관리자가 손봐야 하는 박스 (반송·분실·매장 재선택 …) */
  PROBLEM = 'PROBLEM',
}

/** ECPay 접수 한 번의 상태. 배송 상태(ParcelStatus)와 다르다 */
export enum LogisticsOrderStatus {
  /** 보냈지만 결과를 아직 모른다. 다시 접수하면 조회부터 한다 */
  REQUESTED = 'REQUESTED',
  CREATED = 'CREATED',
  FAILED = 'FAILED',
  CANCELED = 'CANCELED',
}

/** 접수할 수 없거나 실패한 이유. 앞의 일곱 개는 채널마다 다르고 나머지는 박스 자체의 이유다 */
export enum ParcelRegisterFailure {
  /** 설정에서 꺼 둔 채널 */
  CHANNEL_DISABLED = 'CHANNEL_DISABLED',
  /** 고객이 고른 수령 방법·편의점 브랜드와 다르다 */
  CHANNEL_MISMATCH = 'CHANNEL_MISMATCH',
  /** 이 채널로 보낼 수 없게 막아 둔 상품이 들어 있다 */
  PRODUCT_RESTRICTED = 'PRODUCT_RESTRICTED',
  /** 우체국 자동 접수는 본섬만 된다 */
  REMOTE_ISLAND = 'REMOTE_ISLAND',
  /** 편의점 박스 상품금액 1~20,000 을 벗어남 */
  INVALID_AMOUNT = 'INVALID_AMOUNT',
  /** 우체국은 무게가 필요한데 주문 시점 무게가 없다 */
  MISSING_WEIGHT = 'MISSING_WEIGHT',
  OVER_WEIGHT = 'OVER_WEIGHT',
  NO_PARCEL = 'NO_PARCEL',
  ALREADY_REGISTERED = 'ALREADY_REGISTERED',
  /** 이미 운송사에 넘긴 박스 */
  HANDED_OVER = 'HANDED_OVER',
  /** 결제 완료가 아니거나 취소·전액 환불이 진행 중 */
  ORDER_CLOSED = 'ORDER_CLOSED',
  /** 발송인 정보가 비어 있다. 우체국은 우편번호·주소까지 필요하다 */
  SENDER_REQUIRED = 'SENDER_REQUIRED',
  /** 받는 분 이름·휴대폰·주소가 ECPay 규칙에 안 맞는다 */
  INVALID_RECIPIENT = 'INVALID_RECIPIENT',
  /** ECPay 가 거절했다. message 에 사유가 있다 */
  REJECTED = 'REJECTED',
  /** 접수됐는지 아직 모른다. 잠시 뒤 다시 접수하면 조회부터 한다 */
  RESULT_UNKNOWN = 'RESULT_UNKNOWN',
}
