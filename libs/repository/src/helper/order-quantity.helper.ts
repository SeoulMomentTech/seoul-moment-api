import { isQuickCancelPeriod } from './order-status.helper';
import {
  getUnassignedQuantity,
  isHandedOver,
  isParcelStarted,
} from './parcel-status.helper';
import { OrderItemEntity } from '../entity/order-item.entity';
import { OrderParcelEntity } from '../entity/order-parcel.entity';
import { OrderRequestEntity } from '../entity/order-request.entity';
import { OrderEntity } from '../entity/order.entity';
import {
  OrderRequestKind,
  OrderRequestStatus,
  OrderRequestType,
} from '../enum/order-request.enum';
import { DeliveryStage, OrderStatus, PurchaseStatus } from '../enum/order.enum';
import { ShipFrom } from '../enum/product.enum';

const DAY_MS = 24 * 60 * 60 * 1000;
const TAIPEI_OFFSET_MS = 8 * 60 * 60 * 1000;
/** 수령 다음 날부터 세는 반품 기한 */
const RETURN_DAYS = 7;

function startOfTaipeiDay(time: Date): number {
  return (
    Math.floor((time.getTime() + TAIPEI_OFFSET_MS) / DAY_MS) * DAY_MS -
    TAIPEI_OFFSET_MS
  );
}

/** 자동 구매확정 시각. 이 전까지 반품을 접수한다 (12/17 수령 → 대만 12/25 00:00) */
export function getConfirmsAt(deliveredAt: Date): Date {
  return new Date(startOfTaipeiDay(deliveredAt) + (RETURN_DAYS + 1) * DAY_MS);
}

/** 이 시각보다 먼저 수령한 상품은 지금 구매확정한다 */
export function getConfirmCutoff(now: Date): Date {
  return new Date(startOfTaipeiDay(now) - RETURN_DAYS * DAY_MS);
}

/** 한 주문상품의 수량이 지금 어디에 있는지. parcels·requests 는 그 주문의 전부 */
export interface ItemQuantity {
  /** 처리를 기다리는 취소·반품 접수 수량 */
  requested: number;
  /** 아직 운송사에 넘기지 않았고 취소 접수도 없는 수량. 새로 보내도 되는 만큼이다 */
  unshipped: number;
  cancelable: number;
  returnable: number;
  /** returnable 중 기한 안인 수량. 수령일을 모르면 기한 안으로 본다 */
  returnableInTime: number;
}

const clamp = (value: number) => Math.max(0, value);
const sumQuantity = (lots: { quantity: number }[]) =>
  lots.reduce((sum, lot) => sum + lot.quantity, 0);

type Lot = Pick<OrderEntity, 'deliveryStage' | 'deliveredAt'> & {
  quantity: number;
};

/**
 * 이 상품이 어디에 몇 개씩 있는지. 박스에 담지 않은 수량은 주문의 배송 단계를 따른다.
 * 박스가 있는 주문의 수령일은 박스의 것이라, 담지 않은 수량은 수령일을 모르는 것으로 본다.
 */
function getLots(
  order: OrderEntity,
  item: OrderItemEntity,
  parcels: OrderParcelEntity[],
): Lot[] {
  const packed = parcels.flatMap((parcel) =>
    parcel.items
      .filter((x) => x.orderItemId === item.id)
      .map((x) => ({ ...pickDelivery(parcel), quantity: x.quantity })),
  );
  const loose = getUnassignedQuantity(item, parcels);

  if (loose <= 0) {
    return packed;
  }

  return [
    ...packed,
    {
      deliveryStage: order.deliveryStage,
      deliveredAt: parcels.length === 0 ? order.deliveredAt : null,
      quantity: loose,
    },
  ];
}

function pickDelivery({
  deliveryStage,
  deliveredAt,
}: Pick<OrderEntity, 'deliveryStage' | 'deliveredAt'>) {
  return { deliveryStage, deliveredAt };
}

function sumOpen(
  item: OrderItemEntity,
  requests: OrderRequestEntity[],
  type: OrderRequestType,
): number {
  return requests
    .filter((x) => x.type === type && x.status === OrderRequestStatus.REQUESTED)
    .flatMap((x) => x.items)
    .filter((x) => x.orderItemId === item.id)
    .reduce((sum, x) => sum + x.quantity, 0);
}

/** 처리를 기다리는 취소 접수 수량. 새 박스에 담지 않는다 */
export function getCancelingQuantity(
  item: OrderItemEntity,
  requests: OrderRequestEntity[],
): number {
  return sumOpen(item, requests, OrderRequestType.CANCEL);
}

/** 운송사에 넘긴 수량 */
export function getHandedOverQuantity(
  order: OrderEntity,
  item: OrderItemEntity,
  parcels: OrderParcelEntity[],
): number {
  return sumQuantity(
    getLots(order, item, parcels).filter((lot) =>
      isHandedOver(lot.deliveryStage),
    ),
  );
}

/**
 * 받은 수량 중 아직 기한 안인 수량. 기한 안에 이미 반품한 수량은, 그때 기한 안이던 박스 중
 * 먼저 끝나는 것부터 쓴 것으로 본다 (나눠 신청해서 기한이 지난 박스까지 반품하지 못하게).
 */
function countInTime(
  item: OrderItemEntity,
  delivered: Lot[],
  requests: OrderRequestEntity[],
  now: Date,
): number {
  const getDeadline = ({ deliveredAt }: Lot) =>
    deliveredAt
      ? getConfirmsAt(deliveredAt).getTime()
      : Number.MAX_SAFE_INTEGER;
  const lots = delivered
    .map((lot) => ({ ...lot }))
    .sort((a, b) => getDeadline(a) - getDeadline(b));
  const returns = requests
    .filter(
      (x) =>
        x.type === OrderRequestType.RETURN &&
        x.status !== OrderRequestStatus.CLOSED,
    )
    .sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime());

  for (const { items, requestedAt } of returns) {
    let left = sumQuantity(
      items.filter((x) => x.orderItemId === item.id && !x.isOverdue),
    );

    for (const lot of lots) {
      if (requestedAt.getTime() < getDeadline(lot)) {
        const taken = Math.min(left, lot.quantity);

        lot.quantity -= taken;
        left -= taken;
      }
    }
  }

  return sumQuantity(lots.filter((lot) => now.getTime() < getDeadline(lot)));
}

export function getItemQuantity(
  order: OrderEntity,
  item: OrderItemEntity,
  parcels: OrderParcelEntity[],
  requests: OrderRequestEntity[],
  now: Date,
): ItemQuantity {
  const canceling = sumOpen(item, requests, OrderRequestType.CANCEL);
  const returning = sumOpen(item, requests, OrderRequestType.RETURN);
  const delivered = getLots(order, item, parcels).filter(
    (lot) => lot.deliveryStage === DeliveryStage.DELIVERED,
  );
  // 취소는 아직 안 보낸 것부터 빠진다
  const unshipped = clamp(
    item.quantity -
      getHandedOverQuantity(order, item, parcels) -
      item.canceledQuantity -
      canceling,
  );
  const isOpen =
    order.status === OrderStatus.PAID && !order.cancellationRequestedAt;
  const remaining = isOpen
    ? clamp(
        item.quantity -
          item.canceledQuantity -
          item.returnedQuantity -
          canceling -
          returning,
      )
    : 0;
  const returnable = Math.min(
    remaining,
    clamp(sumQuantity(delivered) - item.returnedQuantity - returning),
  );

  return {
    requested: canceling + returning,
    unshipped,
    cancelable: remaining - returnable,
    returnable,
    returnableInTime: Math.min(
      returnable,
      countInTime(item, delivered, requests, now),
    ),
  };
}

/** 출고처를 입력하기 전 주문은 모두 한국 출고였다 */
function isFromKorea({ shipFrom }: OrderItemEntity): boolean {
  return !shipFrom || shipFrom === ShipFrom.KOREA;
}

/**
 * 한국 공급처에 이미 발주한 상품. 취소해도 우리 재고로 돌아오지 않는다.
 * 발주 기록 없이 움직이기 시작한 한국 출고 상품도 발주한 것으로 본다.
 */
export function isPurchased(
  order: OrderEntity,
  item: OrderItemEntity,
  parcels: OrderParcelEntity[],
): boolean {
  if (!isFromKorea(item)) {
    return false;
  }

  // 움직인 박스가 있으면 준비 중은 다른 상품의 박스가 올린 단계일 수 있다
  const beforeMoving = parcels.some(isParcelStarted)
    ? [DeliveryStage.ORDER_CONFIRMED, DeliveryStage.PREPARING_ORDER]
    : [DeliveryStage.ORDER_CONFIRMED];

  return (
    order.purchaseStatus === PurchaseStatus.ORDERED ||
    !beforeMoving.includes(order.deliveryStage) ||
    parcels.some(
      (parcel) =>
        isParcelStarted(parcel) &&
        parcel.items.some((x) => x.orderItemId === item.id),
    )
  );
}

/** 한국 출고 상품의 취소 접수가 처리를 기다리면 발주하지 않는다 — 발주하면 취소할 수량까지 사게 된다 */
export function hasOpenKoreaCancel(
  items: OrderItemEntity[],
  requests: OrderRequestEntity[],
): boolean {
  return items.some(
    (item) => isFromKorea(item) && getCancelingQuantity(item, requests) > 0,
  );
}

/**
 * 이 수량을 취소하면 어떻게 처리되는지 (회신 2026-12-17 즉시 취소 표).
 * 결제 후 24시간 안이고 한국 출고는 발주 전, 대만 출고는 발송 전이면 즉시 취소다.
 */
export function getCancelKind(
  order: OrderEntity,
  item: OrderItemEntity,
  parcels: OrderParcelEntity[],
  { unshipped }: ItemQuantity,
  quantity: number,
  now: Date,
): OrderRequestKind {
  if (quantity > unshipped) {
    return OrderRequestKind.WITHDRAWAL;
  }

  return isQuickCancelPeriod(order, now) && !isPurchased(order, item, parcels)
    ? OrderRequestKind.INSTANT_CANCEL
    : OrderRequestKind.CANCEL_REVIEW;
}

/** 여러 상품을 같이 고르면 가장 까다로운 쪽을 따른다 */
export function mergeCancelKinds(kinds: OrderRequestKind[]): OrderRequestKind {
  return (
    [OrderRequestKind.WITHDRAWAL, OrderRequestKind.CANCEL_REVIEW].find((x) =>
      kinds.includes(x),
    ) ?? OrderRequestKind.INSTANT_CANCEL
  );
}
