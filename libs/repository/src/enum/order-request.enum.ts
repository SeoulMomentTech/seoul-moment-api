/** 접수번호 앞자리가 갈린다 — 취소 CN, 반품 RF */
export enum OrderRequestType {
  CANCEL = 'CANCEL',
  RETURN = 'RETURN',
}

/** 접수를 어떻게 처리하는지 */
export enum OrderRequestKind {
  /** 접수와 함께 취소가 확정되고 환불이 시작된다 */
  INSTANT_CANCEL = 'INSTANT_CANCEL',
  /** 아직 보내지 않았지만 관리자가 확인한 뒤 취소한다 */
  CANCEL_REVIEW = 'CANCEL_REVIEW',
  /** 이미 배송이 시작돼 회수가 필요한 철회 */
  WITHDRAWAL = 'WITHDRAWAL',
  /** 수령 뒤 기한 안의 반품 */
  RETURN = 'RETURN',
  /** 기한이 지난 뒤의 하자·오배송 등 상품 문제 */
  PRODUCT_ISSUE = 'PRODUCT_ISSUE',
}

export enum OrderRequestStatus {
  REQUESTED = 'REQUESTED',
  /** 승인돼 수량이 빠졌다. 환불 결과는 refund 로 본다 */
  APPROVED = 'APPROVED',
  /** 환불 없이 끝났다 (고객이 거둠·반려·교환 등). 수량은 원래대로 돌아간다 */
  CLOSED = 'CLOSED',
}

export enum OrderRequestReason {
  CHANGE_OF_MIND = 'CHANGE_OF_MIND',
  CHANGE_OPTION = 'CHANGE_OPTION',
  CHANGE_ADDRESS = 'CHANGE_ADDRESS',
  CHANGE_PAYMENT = 'CHANGE_PAYMENT',
  DELIVERY_DELAY = 'DELIVERY_DELAY',
  DEFECTIVE = 'DEFECTIVE',
  WRONG_ITEM = 'WRONG_ITEM',
  DAMAGED = 'DAMAGED',
  MISSING = 'MISSING',
  NOT_AS_DESCRIBED = 'NOT_AS_DESCRIBED',
  OTHER = 'OTHER',
}

export const CANCEL_REASONS = [
  OrderRequestReason.CHANGE_OF_MIND,
  OrderRequestReason.CHANGE_OPTION,
  OrderRequestReason.CHANGE_ADDRESS,
  OrderRequestReason.CHANGE_PAYMENT,
  OrderRequestReason.DELIVERY_DELAY,
  OrderRequestReason.OTHER,
];

export const RETURN_REASONS = [
  OrderRequestReason.CHANGE_OF_MIND,
  OrderRequestReason.DEFECTIVE,
  OrderRequestReason.WRONG_ITEM,
  OrderRequestReason.DAMAGED,
  OrderRequestReason.MISSING,
  OrderRequestReason.NOT_AS_DESCRIBED,
  OrderRequestReason.OTHER,
];
