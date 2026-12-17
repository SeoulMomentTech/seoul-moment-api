import { ServiceErrorCode } from '@app/common/exception/dto/exception.dto';
import { ServiceError } from '@app/common/exception/service.error';
import { OrderItemEntity } from '@app/repository/entity/order-item.entity';
import { OrderParcelEntity } from '@app/repository/entity/order-parcel.entity';
import { OrderRequestItemEntity } from '@app/repository/entity/order-request-item.entity';
import { OrderRequestEntity } from '@app/repository/entity/order-request.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import { RefundEntity } from '@app/repository/entity/refund.entity';
import {
  OrderRequestKind,
  OrderRequestReason,
  OrderRequestStatus,
  OrderRequestType,
} from '@app/repository/enum/order-request.enum';
import { OrderEventType, OrderStatus } from '@app/repository/enum/order.enum';
import {
  ItemQuantity,
  getCancelKind,
  getCancelingQuantity,
  getItemQuantity,
  mergeCancelKinds,
} from '@app/repository/helper/order-quantity.helper';
import {
  getOpenRefund,
  getRefundedAmount,
} from '@app/repository/helper/refund.helper';
import { OrderParcelRepositoryService } from '@app/repository/service/order-parcel.repository.service';
import { OrderRequestRepositoryService } from '@app/repository/service/order-request.repository.service';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { PaymentRepositoryService } from '@app/repository/service/payment.repository.service';
import { RefundRepositoryService } from '@app/repository/service/refund.repository.service';
import { ShippingRepositoryService } from '@app/repository/service/shipping.repository.service';
import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import {
  NO_REFUND,
  RefundBreakdown,
  calculateCancelRefund,
  getRefundTotal,
} from './cancel-refund';
import {
  OrderCancelItemRequest,
  OrderRequestResponse,
  OrderReturnItemRequest,
  PostUserOrderCancelPreviewResponse,
  PostUserOrderItemCancelRequest,
  PostUserOrderReturnRequest,
} from './order-request.dto';
import { ParcelProgressService } from '../logistics/parcel-progress.service';
import { StockReservationService } from '../payment/stock-reservation.service';
import { RefundService } from '../refund/refund.service';

/** 접수를 판단하는 데 필요한 주문의 지금 모습 */
interface RequestContext {
  order: OrderEntity;
  parcels: OrderParcelEntity[];
  requests: OrderRequestEntity[];
  refunds: RefundEntity[];
  now: Date;
}

interface RequestLine {
  item: OrderItemEntity;
  quantity: number;
  state: ItemQuantity;
}

interface CancelPlan {
  kind: OrderRequestKind;
  /** 철회는 회수하고 확인한 뒤 관리자가 정하므로 null */
  refund: RefundBreakdown | null;
}

/**
 * 상품·수량 단위 취소(CN)와 반품(RF) 접수.
 *
 * 접수와 승인은 주문 행을 잠그고 수량부터 다시 계산한다 — 출고·발주·다른 접수와 동시에 와도
 * 같은 수량이 두 번 취소되지 않는다. 돈을 보내는 일은 커밋한 뒤에 하고, 실패해도 접수와
 * 승인은 그대로다 (못 보낸 환불은 5분마다 다시 보내고, 거절된 환불은 관리자가 처리한다).
 */
@Injectable()
export class OrderRequestService {
  constructor(
    private readonly orderRepositoryService: OrderRepositoryService,
    private readonly orderParcelRepositoryService: OrderParcelRepositoryService,
    private readonly orderRequestRepositoryService: OrderRequestRepositoryService,
    private readonly refundRepositoryService: RefundRepositoryService,
    private readonly paymentRepositoryService: PaymentRepositoryService,
    private readonly shippingRepositoryService: ShippingRepositoryService,
    private readonly stockReservationService: StockReservationService,
    private readonly parcelProgressService: ParcelProgressService,
    private readonly refundService: RefundService,
  ) {}

  /** 저장하지 않는다 */
  async previewCancel(
    userId: number,
    orderId: number,
    items: OrderCancelItemRequest[],
  ): Promise<PostUserOrderCancelPreviewResponse> {
    await this.assertOwner(userId, orderId);

    const context = await this.load(orderId);
    const { kind, refund } = await this.planCancel(
      context,
      this.toLines(context, items, 'cancelable'),
    );

    return PostUserOrderCancelPreviewResponse.from(kind, refund);
  }

  async cancel(
    userId: number,
    orderId: number,
    dto: PostUserOrderItemCancelRequest,
  ): Promise<OrderRequestResponse> {
    await this.assertOwner(userId, orderId);

    const { requestId, refund } = await this.acceptCancel(userId, orderId, dto);

    if (refund) {
      await this.refundService.sendPrepared(null, refund);
    }

    return this.describe(requestId);
  }

  async return(
    userId: number,
    orderId: number,
    dto: PostUserOrderReturnRequest,
  ): Promise<OrderRequestResponse> {
    await this.assertOwner(userId, orderId);

    return this.describe(await this.acceptReturn(userId, orderId, dto));
  }

  /** 지금 다시 계산한 예상 환불액. 취소 확인(CANCEL_REVIEW)이 아니면 null */
  async estimate(request: OrderRequestEntity): Promise<RefundBreakdown | null> {
    if (
      request.status !== OrderRequestStatus.REQUESTED ||
      request.kind !== OrderRequestKind.CANCEL_REVIEW
    ) {
      return null;
    }

    return this.calculateRefund(
      await this.load(request.orderId),
      request.items,
    );
  }

  /**
   * 접수를 확정한다. 주문 행을 잠근 트랜잭션 안에서 부르고, 돌려받은 환불은 커밋한 뒤
   * sendPrepared 로 보낸다. 돌려줄 금액이 0이면 null.
   */
  async settle(
    adminId: number | null,
    request: OrderRequestEntity,
    amount: RefundBreakdown,
    note: string | null,
  ): Promise<RefundEntity | null> {
    const { orderId, items, type } = request;
    const order = await this.orderRepositoryService.findByIdForUpdate(orderId);
    const isCancel = type === OrderRequestType.CANCEL;

    if (isCancel) {
      await this.stockReservationService.releaseItems(order, items);
    }

    await this.addSettledQuantity(request);
    await this.orderRequestRepositoryService.update(request.id, {
      ...amount,
      status: OrderRequestStatus.APPROVED,
      handledByAdminId: adminId,
      handledAt: new Date(),
      adminNote: note,
    });

    const total = getRefundTotal(amount);
    await this.log(
      request,
      OrderEventType.REQUEST_APPROVED,
      { adminId, userId: null },
      `NT$${total} ${note ?? ''}`,
    );

    const refund =
      total > 0
        ? await this.refundService.prepare(adminId, order, {
            amount: total,
            reason: `${request.requestNumber} ${note ?? ''}`,
            orderRequestId: request.id,
          })
        : null;

    if (!refund && isCancel && (await this.isAllCanceled(orderId))) {
      await this.refundService.cancelOrder(order);
    } else {
      await this.parcelProgressService.refreshOrderStage(adminId, order);
    }

    return refund;
  }

  async log(
    request: OrderRequestEntity,
    type: OrderEventType,
    by: { adminId: number | null; userId: number | null },
    message: string,
  ) {
    const items = request.items
      .map((item) => `${item.orderItemId}×${item.quantity}`)
      .join(', ');

    await this.orderRepositoryService.saveEvents([
      {
        orderId: request.orderId,
        type,
        ...by,
        message:
          `${request.requestNumber} ${request.kind} [${items}] ${message}`.trim(),
      },
    ]);
  }

  @Transactional()
  private async acceptCancel(
    userId: number,
    orderId: number,
    dto: PostUserOrderItemCancelRequest,
  ): Promise<{ requestId: number; refund: RefundEntity | null }> {
    const { context, existing } = await this.lock(
      orderId,
      dto.requestKey,
      OrderRequestType.CANCEL,
    );

    if (existing) {
      return { requestId: existing.id, refund: null };
    }

    const lines = this.toLines(context, dto.items, 'cancelable');
    const plan = await this.planCancel(context, lines);

    this.assertExpected(plan, dto.expectedRefundAmount ?? null);

    const request = await this.create(context, userId, {
      requestKey: dto.requestKey,
      type: OrderRequestType.CANCEL,
      kind: plan.kind,
      amount: plan.refund ?? NO_REFUND,
      items: dto.items.map((item) => toRequestItem(item, false)),
    });

    // 남은 상품을 모두 취소하면 주문 전체 취소와 같다 — 발주와 다른 접수를 막는다
    if (cancelsWholeOrder(context, lines)) {
      await this.orderRepositoryService.requestCancellation(
        orderId,
        userId,
        request.requestNumber,
        context.now,
      );
    }

    return {
      requestId: request.id,
      refund:
        plan.kind === OrderRequestKind.INSTANT_CANCEL
          ? await this.settle(null, request, plan.refund, null)
          : null,
    };
  }

  @Transactional()
  private async acceptReturn(
    userId: number,
    orderId: number,
    dto: PostUserOrderReturnRequest,
  ): Promise<number> {
    const { context, existing } = await this.lock(
      orderId,
      dto.requestKey,
      OrderRequestType.RETURN,
    );

    if (existing) {
      return existing.id;
    }

    const items = this.toLines(context, dto.items, 'returnable').map(
      ({ quantity, state }, index) =>
        toRequestItem(dto.items[index], quantity > state.returnableInTime),
    );
    const isOverdue = items.some((item) => item.isOverdue);

    // 기한이 지나면 하자·오배송 같은 상품 문제만 받는다. 사유를 안 골랐으면 관리자가 확인한다
    const refused = items.filter(
      (item) =>
        item.isOverdue && item.reason === OrderRequestReason.CHANGE_OF_MIND,
    );

    if (refused.length > 0) {
      throw new ServiceError(
        'The return period has passed. Only product issues can be requested',
        ServiceErrorCode.CONFLICT,
        { orderItemIds: refused.map((item) => item.orderItemId) },
      );
    }

    const request = await this.create(context, userId, {
      requestKey: dto.requestKey,
      type: OrderRequestType.RETURN,
      kind: isOverdue
        ? OrderRequestKind.PRODUCT_ISSUE
        : OrderRequestKind.RETURN,
      amount: NO_REFUND,
      items,
    });

    return request.id;
  }

  private async create(
    { order, now }: RequestContext,
    userId: number,
    fields: Pick<OrderRequestEntity, 'requestKey' | 'type' | 'kind'> & {
      amount: RefundBreakdown;
      items: NewRequestItem[];
    },
  ): Promise<OrderRequestEntity> {
    const { amount, ...rest } = fields;
    const request = await this.orderRequestRepositoryService.create({
      ...rest,
      ...amount,
      requestNumber: await this.newRequestNumber(fields.type, now),
      orderId: order.id,
      userId,
      requestedAt: now,
    });

    await this.log(
      request,
      OrderEventType.REQUEST_CREATED,
      { adminId: null, userId },
      '',
    );

    return request;
  }

  private async newRequestNumber(
    type: OrderRequestType,
    now: Date,
  ): Promise<string> {
    for (;;) {
      const number = OrderEntity.buildOrderNumber(
        now,
        type === OrderRequestType.CANCEL ? 'CN' : 'RF',
      );

      if (!(await this.orderRequestRepositoryService.existsByNumber(number))) {
        return number;
      }
    }
  }

  /** 주문을 잠그고 읽는다. 같은 requestKey 로 이미 접수했으면 existing 을 채운다 */
  private async lock(
    orderId: number,
    requestKey: string,
    type: OrderRequestType,
  ) {
    await this.orderRepositoryService.findByIdForUpdate(orderId);
    const context = await this.load(orderId);
    const existing =
      context.requests.find((request) => request.requestKey === requestKey) ??
      null;

    if (existing && existing.type !== type) {
      throw new ServiceError(
        'requestKey is already used by another request',
        ServiceErrorCode.CONFLICT,
      );
    }

    if (!existing && context.order.status !== OrderStatus.PAID) {
      throw new ServiceError(
        `Order ${orderId} is not a paid order (status=${context.order.status})`,
        ServiceErrorCode.CONFLICT,
      );
    }

    return { context, existing };
  }

  private async load(orderId: number): Promise<RequestContext> {
    const [[order], parcels, requests, refunds] = await Promise.all([
      this.orderRepositoryService.findWithItemsByIds([orderId]),
      this.orderParcelRepositoryService.findByOrderIds([orderId]),
      this.orderRequestRepositoryService.findByOrderIds([orderId]),
      this.refundRepositoryService.findAllByOrderId(orderId),
    ]);

    return { order, parcels, requests, refunds, now: new Date() };
  }

  /** items 순서 그대로. 주문에 없는 상품은 404, 신청할 수 있는 수량보다 많으면 409 */
  private toLines(
    { order, parcels, requests, now }: RequestContext,
    items: (OrderCancelItemRequest | OrderReturnItemRequest)[],
    limit: 'cancelable' | 'returnable',
  ): RequestLine[] {
    const lines = items.map(({ orderItemId, quantity }) => {
      const item = order.items.find((x) => x.id === orderItemId);

      if (!item) {
        throw new ServiceError(
          `No exist order item ID: ${orderItemId}`,
          ServiceErrorCode.NOT_FOUND_DATA,
        );
      }

      return {
        item,
        quantity,
        state: getItemQuantity(order, item, parcels, requests, now),
      };
    });
    const over = lines.filter((line) => line.quantity > line.state[limit]);

    if (over.length > 0) {
      throw new ServiceError(
        `Quantity exceeds what can be requested (${limit})`,
        ServiceErrorCode.CONFLICT,
        {
          items: over.map((line) => ({
            orderItemId: line.item.id,
            availableQuantity: line.state[limit],
          })),
        },
      );
    }

    return lines;
  }

  private async planCancel(
    context: RequestContext,
    lines: RequestLine[],
  ): Promise<CancelPlan> {
    const { order, parcels, now } = context;
    const kind = mergeCancelKinds(
      lines.map(({ item, quantity, state }) =>
        getCancelKind(order, item, parcels, state, quantity, now),
      ),
    );

    if (kind === OrderRequestKind.WITHDRAWAL) {
      return { kind, refund: null };
    }

    const refund = await this.calculateRefund(
      context,
      lines.map(({ item, quantity }) => ({ orderItemId: item.id, quantity })),
    );

    return {
      kind:
        kind === OrderRequestKind.INSTANT_CANCEL &&
        getRefundTotal(refund) > 0 &&
        (await this.canRefundWithoutReview(context))
          ? kind
          : OrderRequestKind.CANCEL_REVIEW,
      refund,
    };
  }

  /** 사람이 금액을 정한 환불이 섞였거나 결제가 하나가 아니면 계산한 금액을 그대로 보낼 수 없다 */
  private async canRefundWithoutReview({
    order,
    requests,
    refunds,
  }: RequestContext): Promise<boolean> {
    const isInstant = (request?: OrderRequestEntity) =>
      request?.kind === OrderRequestKind.INSTANT_CANCEL;
    const paid = await this.paymentRepositoryService.findPaidByOrderId(
      order.id,
    );

    return (
      paid.length === 1 &&
      !getOpenRefund(refunds) &&
      refunds.every((refund) =>
        isInstant(requests.find((x) => x.id === refund.orderRequestId)),
      ) &&
      requests
        .filter((x) => x.status === OrderRequestStatus.APPROVED)
        .every(isInstant)
    );
  }

  private async calculateRefund(
    { order, requests, refunds }: RequestContext,
    canceling: { orderItemId: number; quantity: number }[],
  ): Promise<RefundBreakdown> {
    // 진행 중인 환불도 곧 나갈 돈이다
    const spent =
      getRefundedAmount(refunds) + (getOpenRefund(refunds)?.amount ?? 0);

    return calculateCancelRefund({
      order,
      canceling,
      requests,
      refundable: Math.max(0, order.totalAmount - spent),
      policy: await this.shippingRepositoryService.getPolicy(),
    });
  }

  /** 안내한 금액과 지금 금액이 다르면 접수하지 않고 새 미리보기를 준다 */
  private assertExpected(
    { kind, refund }: CancelPlan,
    expected: number | null,
  ) {
    const actual = refund ? getRefundTotal(refund) : null;

    if (actual !== expected) {
      throw new ServiceError(
        `Refund amount changed: expected=${expected}, actual=${actual}`,
        ServiceErrorCode.CONFLICT,
        { preview: PostUserOrderCancelPreviewResponse.from(kind, refund) },
      );
    }
  }

  private async addSettledQuantity({
    orderId,
    items,
    type,
  }: OrderRequestEntity) {
    for (const { orderItemId, quantity } of items) {
      const isAdded = await this.orderRepositoryService.addSettledQuantity(
        orderItemId,
        type === OrderRequestType.CANCEL
          ? 'canceledQuantity'
          : 'returnedQuantity',
        quantity,
      );

      if (!isAdded) {
        throw new ServiceError(
          `Order ${orderId} item ${orderItemId} has fewer than ${quantity} left`,
          ServiceErrorCode.CONFLICT,
        );
      }
    }
  }

  private async isAllCanceled(orderId: number): Promise<boolean> {
    const items = await this.orderRepositoryService.findItemsByOrderId(orderId);

    return items.every((item) => item.canceledQuantity >= item.quantity);
  }

  private async assertOwner(userId: number, orderId: number) {
    const order = await this.orderRepositoryService.findById(orderId);

    if (order?.userId !== userId) {
      throw new ServiceError(
        `No exist order ID: ${orderId}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );
    }
  }

  private async describe(requestId: number): Promise<OrderRequestResponse> {
    const request =
      await this.orderRequestRepositoryService.findById(requestId);

    return OrderRequestResponse.from(
      request,
      await this.refundRepositoryService.findAllByOrderId(request.orderId),
    );
  }
}

/** 이 접수까지 승인되면 보낼 상품이 하나도 남지 않는지 */
function cancelsWholeOrder(
  { order, requests }: RequestContext,
  lines: RequestLine[],
): boolean {
  return order.items.every((item) => {
    const quantity = lines.find((x) => x.item.id === item.id)?.quantity ?? 0;

    return (
      item.canceledQuantity + getCancelingQuantity(item, requests) + quantity >=
      item.quantity
    );
  });
}

type NewRequestItem = Pick<
  OrderRequestItemEntity,
  'orderItemId' | 'quantity' | 'reason' | 'reasonDetail' | 'isOverdue'
>;

function toRequestItem(
  item: OrderCancelItemRequest | OrderReturnItemRequest,
  isOverdue: boolean,
): NewRequestItem {
  const isOther = item.reason === OrderRequestReason.OTHER;

  return {
    orderItemId: item.orderItemId,
    quantity: item.quantity,
    reason: item.reason ?? null,
    reasonDetail: (isOther && item.reasonDetail?.trim()) || null,
    isOverdue,
  };
}
