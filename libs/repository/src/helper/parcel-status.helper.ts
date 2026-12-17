import { OrderItemEntity } from '../entity/order-item.entity';
import { OrderParcelEntity } from '../entity/order-parcel.entity';
import { LanguageCode } from '../enum/language.enum';
import { DeliveryStage, ParcelStatus, ShippingType } from '../enum/order.enum';

/** LANGUAGES 순서 [한국어, 영어, 대만 중국어] — 1차 개발 가이드의 상태표 문구 */
const LABEL: Record<ParcelStatus, [string, string, string]> = {
  PREPARING: ['상품 준비 중', 'Preparing', '商品準備中'],
  KR_PREPARING: ['한국 상품 준비 중', 'Preparing in Korea', '韓國備貨中'],
  KR_SHIPPED: ['한국 출고 완료', 'Shipped from Korea', '韓國已出貨'],
  INTERNATIONAL_TRANSIT: [
    '국제 운송 중',
    'International transit',
    '國際運送中',
  ],
  CUSTOMS_CLEARANCE: ['통관 중', 'Customs clearance', '清關中'],
  TW_WAREHOUSE_RECEIVED: [
    '대만 창고 입고',
    'Arrived at Taiwan warehouse',
    '已抵達台灣倉庫',
  ],
  INSPECTING: ['상품 검수 중', 'Inspecting', '商品檢驗中'],
  SHIPPED: ['배송 시작', 'Shipped', '已出貨'],
  IN_TRANSIT: ['운송 중', 'In transit', '運送中'],
  OUT_FOR_DELIVERY: ['배달 중', 'Out for delivery', '配送中'],
  READY_FOR_PICKUP: ['픽업 대기 중', 'Ready for pickup', '待取貨'],
  DELIVERED: ['수령 완료', 'Received', '已取貨'],
  PICKUP_EXPIRED: ['수령 기한 초과', 'Pickup expired', '逾期未取'],
  POST_OFFICE_HOLD: ['우체국 수령 전환', 'Held at post office', '轉郵局招領'],
  DELIVERY_FAILED: ['배송 실패', 'Delivery failed', '投遞失敗'],
  DELIVERY_REFUSED: ['수령 거부', 'Delivery refused', '拒收'],
  RETURN_IN_TRANSIT: ['반송 중', 'Returning', '退回中'],
  RETURNED_TO_HUB: [
    '물류센터 반송 완료',
    'Returned to logistics center',
    '已退回物流中心',
  ],
  RETURN_READY_FOR_PICKUP: [
    '판매자 회수 대기',
    'Awaiting seller collection',
    '等待賣家取回',
  ],
  RETURN_COMPLETED: ['반송 완료', 'Returned to seller', '已退回賣家'],
  SHIPMENT_DELAYED: ['출고 지연', 'Shipment delayed', '出貨延遲'],
  DELIVERY_DELAYED: ['배송 지연', 'Delivery delayed', '配送延遲'],
  STORE_RESELECTION: [
    '편의점 재선택 필요',
    'Choose another store',
    '請重新選擇取貨門市',
  ],
  PACKAGE_OVERSIZED: ['배송 규격 초과', 'Package oversized', '包裹超材'],
  PACKAGE_LOST: ['상품 분실', 'Package lost', '包裹遺失'],
  PACKAGE_DAMAGED: ['상품 파손', 'Package damaged', '包裹破損'],
  DELIVERY_EXCEPTION: [
    '배송 이상 확인 중',
    'Checking a delivery issue',
    '物流異常處理中',
  ],
  LOGISTICS_CREATE_FAILED: [
    '배송 접수 오류',
    'Shipment registration failed',
    '物流建單失敗',
  ],
};

/** 저절로 풀리지 않아 관리자가 봐야 하는 상태 */
export const PROBLEM_PARCEL_STATUSES = [
  ParcelStatus.PICKUP_EXPIRED,
  ParcelStatus.DELIVERY_FAILED,
  ParcelStatus.DELIVERY_REFUSED,
  ParcelStatus.RETURN_IN_TRANSIT,
  ParcelStatus.RETURNED_TO_HUB,
  ParcelStatus.RETURN_READY_FOR_PICKUP,
  ParcelStatus.RETURN_COMPLETED,
  ParcelStatus.DELIVERY_DELAYED,
  ParcelStatus.STORE_RESELECTION,
  ParcelStatus.PACKAGE_OVERSIZED,
  ParcelStatus.PACKAGE_LOST,
  ParcelStatus.PACKAGE_DAMAGED,
  ParcelStatus.DELIVERY_EXCEPTION,
  ParcelStatus.LOGISTICS_CREATE_FAILED,
];

const LANGUAGES = [
  LanguageCode.KOREAN,
  LanguageCode.ENGLISH,
  LanguageCode.TAIWAN,
];

/** 주소배송 수령 완료는 대만 화면에서 取貨(픽업)가 아니라 送達(배달)로 쓴다 */
export function getParcelStatusLabel(
  status: ParcelStatus,
  shippingType?: ShippingType,
  language?: LanguageCode,
): string {
  if (
    status === ParcelStatus.DELIVERED &&
    shippingType === ShippingType.HOME &&
    language === LanguageCode.TAIWAN
  ) {
    return '已送達';
  }

  // 모르는 언어는 한국어
  return LABEL[status][Math.max(LANGUAGES.indexOf(language), 0)];
}

/**
 * 상태가 가리키는 배송 6단계. null 은 어디쯤인지 말하지 않는 상태라 직전 단계를 유지한다.
 * 해외배송 중은 실제 국제운송이 시작된 때만이라 한국 출고 완료는 아직 준비 중이다.
 */
const STAGE: Record<ParcelStatus, DeliveryStage | null> = {
  PREPARING: DeliveryStage.PREPARING_ORDER,
  KR_PREPARING: DeliveryStage.PREPARING_ORDER,
  KR_SHIPPED: DeliveryStage.PREPARING_ORDER,
  INTERNATIONAL_TRANSIT: DeliveryStage.INTERNATIONAL_SHIPPING,
  CUSTOMS_CLEARANCE: DeliveryStage.ARRIVED_TAIWAN,
  TW_WAREHOUSE_RECEIVED: DeliveryStage.ARRIVED_TAIWAN,
  INSPECTING: DeliveryStage.ARRIVED_TAIWAN,
  SHIPPED: DeliveryStage.LOCAL_DELIVERY,
  IN_TRANSIT: DeliveryStage.LOCAL_DELIVERY,
  OUT_FOR_DELIVERY: DeliveryStage.LOCAL_DELIVERY,
  READY_FOR_PICKUP: DeliveryStage.LOCAL_DELIVERY,
  DELIVERED: DeliveryStage.DELIVERED,
  PICKUP_EXPIRED: DeliveryStage.LOCAL_DELIVERY,
  POST_OFFICE_HOLD: DeliveryStage.LOCAL_DELIVERY,
  DELIVERY_FAILED: DeliveryStage.LOCAL_DELIVERY,
  DELIVERY_REFUSED: DeliveryStage.LOCAL_DELIVERY,
  RETURN_IN_TRANSIT: DeliveryStage.LOCAL_DELIVERY,
  RETURNED_TO_HUB: DeliveryStage.LOCAL_DELIVERY,
  RETURN_READY_FOR_PICKUP: DeliveryStage.LOCAL_DELIVERY,
  RETURN_COMPLETED: DeliveryStage.LOCAL_DELIVERY,
  SHIPMENT_DELAYED: null,
  DELIVERY_DELAYED: null,
  STORE_RESELECTION: null,
  PACKAGE_OVERSIZED: null,
  PACKAGE_LOST: null,
  PACKAGE_DAMAGED: null,
  DELIVERY_EXCEPTION: null,
  LOGISTICS_CREATE_FAILED: null,
};

/** 수령 완료였다가 이상 상태가 되면 수령을 취소한 것이라 배송 중으로 돌아간다 */
export function getParcelStage(
  status: ParcelStatus,
  current: DeliveryStage,
): DeliveryStage {
  return (
    STAGE[status] ??
    (current === DeliveryStage.DELIVERED
      ? DeliveryStage.LOCAL_DELIVERY
      : current)
  );
}

/** 이미 단계가 나아간 주문에 박스를 만들 때의 첫 상태 */
export function getInitialParcelStatus(stage: DeliveryStage): ParcelStatus {
  switch (stage) {
    case DeliveryStage.INTERNATIONAL_SHIPPING:
      return ParcelStatus.INTERNATIONAL_TRANSIT;
    case DeliveryStage.ARRIVED_TAIWAN:
      return ParcelStatus.TW_WAREHOUSE_RECEIVED;
    case DeliveryStage.LOCAL_DELIVERY:
      return ParcelStatus.SHIPPED;
    default:
      return ParcelStatus.PREPARING;
  }
}

/** 운송사에 넘어간 단계인지. 출고 전 취소를 막는 기준이다 */
export function isHandedOver(stage: DeliveryStage): boolean {
  return (
    stage === DeliveryStage.LOCAL_DELIVERY || stage === DeliveryStage.DELIVERED
  );
}

/** 아직 박스에 담지 않은 수량 */
export function getUnassignedQuantity(
  item: Pick<OrderItemEntity, 'id' | 'quantity'>,
  parcels: OrderParcelEntity[],
): number {
  return parcels
    .flatMap((parcel) => parcel.items)
    .filter((x) => x.orderItemId === item.id)
    .reduce((left, x) => left - x.quantity, item.quantity);
}

/** 박스로 나눈 주문의 수령 시각 = 마지막 박스의 것. 하나라도 모르면 null */
export function getParcelsDeliveredAt(
  parcels: OrderParcelEntity[],
): Date | null {
  const times = parcels.map((parcel) => parcel.deliveredAt?.getTime());

  return times.every(Boolean) ? new Date(Math.max(...times)) : null;
}

export function hasUnassigned(
  items: OrderItemEntity[],
  parcels: OrderParcelEntity[],
): boolean {
  return items.some((item) => getUnassignedQuantity(item, parcels) > 0);
}

/** 물건이 아직 안 움직인 상태. 접수 오류·출고 지연은 보내기 전에 생긴다 */
const NOT_STARTED = [
  ParcelStatus.PREPARING,
  ParcelStatus.SHIPMENT_DELAYED,
  ParcelStatus.LOGISTICS_CREATE_FAILED,
];

/**
 * 박스로 계산한 주문의 배송 단계. 가장 뒤처진 박스를 따르므로 모두 수령해야 배송 완료다.
 * 담지 않은 상품이 남았으면 지금 단계(담지 않은 상품의 단계)보다 앞서가지 않는다.
 * 박스만 만들고 아무것도 움직이지 않았으면 주문 확인에 머물고(24시간 자동 환불 유지),
 * 하나라도 움직였으면 주문 확인을 벗어난다(출고된 주문이 자동 환불되지 않게).
 */
export function getOrderStageFromParcels(
  current: DeliveryStage,
  items: OrderItemEntity[],
  parcels: OrderParcelEntity[],
): DeliveryStage {
  const started = parcels.some(
    (x) =>
      !NOT_STARTED.includes(x.status) ||
      x.deliveryStage !== DeliveryStage.PREPARING_ORDER,
  );

  if (current === DeliveryStage.ORDER_CONFIRMED && !started) {
    return current;
  }

  const order = Object.values(DeliveryStage);
  const stages = parcels.map((x) => x.deliveryStage);

  if (hasUnassigned(items, parcels)) {
    stages.push(current);
  }

  const next = order[Math.min(...stages.map((x) => order.indexOf(x)))];

  return next === DeliveryStage.ORDER_CONFIRMED
    ? DeliveryStage.PREPARING_ORDER
    : next;
}
