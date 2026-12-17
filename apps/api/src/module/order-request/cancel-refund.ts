import { OrderItemEntity } from '@app/repository/entity/order-item.entity';
import { OrderRequestEntity } from '@app/repository/entity/order-request.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import { ShippingPolicyEntity } from '@app/repository/entity/shipping-policy.entity';
import { OrderRequestStatus } from '@app/repository/enum/order-request.enum';
import { ShippingType } from '@app/repository/enum/order.enum';

import {
  ShippingItem,
  quoteShipping,
  toCvsChain,
  toPostZone,
} from '../shipping/shipping-quote';

export type RefundBreakdown = Pick<
  OrderRequestEntity,
  | 'productRefundAmount'
  | 'koreaShippingRefundAmount'
  | 'domesticShippingRefundAmount'
>;

export const NO_REFUND: RefundBreakdown = {
  productRefundAmount: 0,
  koreaShippingRefundAmount: 0,
  domesticShippingRefundAmount: 0,
};

export function getRefundTotal(refund: RefundBreakdown): number {
  return (
    refund.productRefundAmount +
    refund.koreaShippingRefundAmount +
    refund.domesticShippingRefundAmount
  );
}

/** 총액에 맞춘다. 배송비 항목을 먼저 채우고 나머지를 상품 금액으로 본다 */
export function fitRefund(
  refund: RefundBreakdown,
  total: number,
): RefundBreakdown {
  const korea = Math.min(refund.koreaShippingRefundAmount, total);
  const domestic = Math.min(refund.domesticShippingRefundAmount, total - korea);

  return {
    productRefundAmount: total - korea - domestic,
    koreaShippingRefundAmount: korea,
    domesticShippingRefundAmount: domestic,
  };
}

function toShippingItem(item: OrderItemEntity, quantity: number): ShippingItem {
  const sides = [
    item.packageLengthCm,
    item.packageWidthCm,
    item.packageHeightCm,
  ];

  return {
    productItemId: item.productItemId,
    quantity,
    unitAmount: item.unitDiscountPrice,
    shipFrom: item.shipFrom,
    weightG: item.weightG,
    sizeCm: sides.every((side) => !!side)
      ? (sides.sort((a, b) => b - a) as [number, number, number])
      : null,
  };
}

/** 이 상품들만 보낼 때의 지금 배송비. 계산할 수 없으면 null */
function quoteItems(
  order: OrderEntity,
  items: ShippingItem[],
  policy: ShippingPolicyEntity,
) {
  const { shipping } = order;
  const { koreaFee, selected } = quoteShipping(
    items,
    policy,
    {
      shippingType: shipping.shippingType,
      postZone: toPostZone(shipping.city ?? '', order.isRemoteIsland),
      cvsChain: toCvsChain(shipping.cvsLogisticsSubType),
      isRemoteStore:
        shipping.shippingType === ShippingType.CVS && order.isRemoteIsland,
    },
    false,
  );

  return selected.isAvailable ? { koreaFee, domesticFee: selected.fee } : null;
}

/** 청구한 배송비에서 승인된 접수로 이미 돌려준 것을 뺀 잔액 */
function getShippingBalance(
  order: OrderEntity,
  requests: OrderRequestEntity[],
): Pick<
  RefundBreakdown,
  'koreaShippingRefundAmount' | 'domesticShippingRefundAmount'
> {
  const approved = requests.filter(
    (request) => request.status === OrderRequestStatus.APPROVED,
  );
  const left = (
    charged: number,
    key: 'koreaShippingRefundAmount' | 'domesticShippingRefundAmount',
  ) => approved.reduce((rest, request) => rest - request[key], charged);

  return {
    koreaShippingRefundAmount: Math.max(
      0,
      left(order.koreaShippingFee, 'koreaShippingRefundAmount'),
    ),
    domesticShippingRefundAmount: Math.max(
      0,
      left(
        order.shippingFeeApplied - order.koreaShippingFee,
        'domesticShippingRefundAmount',
      ),
    ),
  };
}

/**
 * 남은 상품으로 줄어든 배송비. 주문 뒤에 요금표가 바뀌어도 줄어든 만큼만 돌려주게
 * 처음 수량도 지금 요금으로 계산해 뺀다. 청구한 잔액은 넘지 않는다.
 */
function getShippingRefund(
  order: OrderEntity,
  remaining: ShippingItem[],
  balance: ReturnType<typeof getShippingBalance>,
  policy: ShippingPolicyEntity,
): typeof balance {
  const now = quoteItems(order, remaining, policy);
  const first = quoteItems(
    order,
    order.items.map((item) => toShippingItem(item, item.quantity)),
    policy,
  );

  if (!now || !first) {
    return { koreaShippingRefundAmount: 0, domesticShippingRefundAmount: 0 };
  }

  const getDue = (saved: number, charged: number, left: number) =>
    Math.max(0, Math.min(left, saved - (charged - left)));

  return {
    koreaShippingRefundAmount: getDue(
      first.koreaFee - now.koreaFee,
      order.koreaShippingFee,
      balance.koreaShippingRefundAmount,
    ),
    domesticShippingRefundAmount: getDue(
      first.domesticFee - now.domesticFee,
      order.shippingFeeApplied - order.koreaShippingFee,
      balance.domesticShippingRefundAmount,
    ),
  };
}

/** 취소한 상품의 실제 결제액. 지원 할인은 상품 금액 비율로 나눈다 */
function getProductRefund(order: OrderEntity, canceledAmount: number): number {
  const { totalProductAmount, internationalDiscount } = order;

  return totalProductAmount > 0
    ? Math.round(
        (canceledAmount * (totalProductAmount - internationalDiscount)) /
          totalProductAmount,
      )
    : 0;
}

/**
 * 이 수량을 취소하면 돌려줄 금액 (회신 2026-12-17).
 * 배송비는 남은 상품으로 다시 계산해 줄어든 만큼 돌려주고, 늘어도 더 받지 않는다.
 * 남은 상품이 없으면 남은 금액 전부다.
 */
export function calculateCancelRefund(source: {
  order: OrderEntity;
  canceling: { orderItemId: number; quantity: number }[];
  requests: OrderRequestEntity[];
  refundable: number;
  policy: ShippingPolicyEntity;
}): RefundBreakdown {
  const { order, canceling, refundable } = source;
  const balance = getShippingBalance(order, source.requests);
  const lines = order.items.map((item) => {
    const quantity =
      canceling.find((x) => x.orderItemId === item.id)?.quantity ?? 0;

    return {
      item,
      amount: item.unitDiscountPrice * quantity,
      left: item.quantity - item.canceledQuantity - quantity,
    };
  });
  const remaining = lines.filter((line) => line.left > 0);

  if (remaining.length === 0) {
    return fitRefund({ ...balance, productRefundAmount: 0 }, refundable);
  }

  // 박스 요금 전 주문의 배송비는 상품 수와 관계없는 요금이라 그대로 둔다
  const shipping =
    order.shippingBoxCount === null
      ? { koreaShippingRefundAmount: 0, domesticShippingRefundAmount: 0 }
      : getShippingRefund(
          order,
          remaining.map((line) => toShippingItem(line.item, line.left)),
          balance,
          source.policy,
        );
  const refund = {
    productRefundAmount: getProductRefund(
      order,
      lines.reduce((sum, line) => sum + line.amount, 0),
    ),
    ...shipping,
  };

  return fitRefund(refund, Math.min(getRefundTotal(refund), refundable));
}
