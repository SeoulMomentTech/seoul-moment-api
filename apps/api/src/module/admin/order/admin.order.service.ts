import { DatabaseSort } from '@app/common/enum/global.enum';
import { ServiceErrorCode } from '@app/common/exception/dto/exception.dto';
import { ServiceError } from '@app/common/exception/service.error';
import { OrderParcelEntity } from '@app/repository/entity/order-parcel.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import { LanguageCode } from '@app/repository/enum/language.enum';
import {
  OrderRequestStatus,
  OrderRequestType,
} from '@app/repository/enum/order-request.enum';
import {
  DeliveryStage,
  FulfillmentTimerState,
  OrderEventType,
  OrderStatus,
} from '@app/repository/enum/order.enum';
import { hasOpenKoreaCancel } from '@app/repository/helper/order-quantity.helper';
import { getTimerState } from '@app/repository/helper/order-status.helper';
import {
  excludeCanceledParcels,
  getOrderStageFromParcels,
  getParcelsDeliveredAt,
  hasUnassigned,
  isHandedOver,
} from '@app/repository/helper/parcel-status.helper';
import { getOpenRefund } from '@app/repository/helper/refund.helper';
import { OrderParcelRepositoryService } from '@app/repository/service/order-parcel.repository.service';
import { OrderRequestRepositoryService } from '@app/repository/service/order-request.repository.service';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { PaymentRepositoryService } from '@app/repository/service/payment.repository.service';
import { RefundRepositoryService } from '@app/repository/service/refund.repository.service';
import { ShipmentRepositoryService } from '@app/repository/service/shipment.repository.service';
import { Injectable } from '@nestjs/common';
import moment from 'moment-timezone';
import { Transactional } from 'typeorm-transactional';

import {
  GetAdminOrderDetailResponse,
  GetAdminOrderListItemResponse,
  GetAdminOrderListRequest,
  GetAdminOrderSummaryResponse,
  PatchAdminOrderLocalDeliveryRequest,
  PostAdminOrderDeliveryStageRequest,
  PostAdminOrderPurchaseRequest,
} from './admin.order.dto';
import { ParcelLogisticsService } from '../../logistics/parcel-logistics.service';
import { ParcelProgressService } from '../../logistics/parcel-progress.service';

/** 날짜 경계는 모두 대만 현지 기준이다 (명세 v6 §9A.2) */
const TZ = 'Asia/Taipei';

@Injectable()
export class AdminOrderService {
  constructor(
    private readonly orderRepositoryService: OrderRepositoryService,
    private readonly paymentRepositoryService: PaymentRepositoryService,
    private readonly shipmentRepositoryService: ShipmentRepositoryService,
    private readonly refundRepositoryService: RefundRepositoryService,
    private readonly orderParcelRepositoryService: OrderParcelRepositoryService,
    private readonly parcelLogisticsService: ParcelLogisticsService,
    private readonly parcelProgressService: ParcelProgressService,
    private readonly orderRequestRepositoryService: OrderRequestRepositoryService,
  ) {}

  async getSummary(): Promise<GetAdminOrderSummaryResponse> {
    const now = new Date();
    const todayStart = moment.tz(now, TZ).startOf('day').toDate();
    const counts = await this.orderRepositoryService.countAdminSummary(
      todayStart,
      now,
    );

    return GetAdminOrderSummaryResponse.from(counts, now);
  }

  async getList(
    query: GetAdminOrderListRequest,
    language?: LanguageCode,
  ): Promise<[GetAdminOrderListItemResponse[], number]> {
    this.assertValidDates(query);

    const now = new Date();
    const [orders, total] = await this.orderRepositoryService.findAdminPage(
      {
        chip: query.chip,
        keyword: query.search?.trim() || undefined,
        paidFrom: query.paidFrom
          ? moment.tz(query.paidFrom, TZ).startOf('day').toDate()
          : undefined,
        // 끝 날짜는 그날 포함이라 다음 날 0시 미만으로 자른다
        paidTo: query.paidTo
          ? moment.tz(query.paidTo, TZ).add(1, 'day').startOf('day').toDate()
          : undefined,
        deliveryStage: query.deliveryStage,
        skip: (query.page - 1) * query.count,
        take: query.count,
        ascending: query.sort === DatabaseSort.ASC,
      },
      now,
    );

    const requests = await this.orderRequestRepositoryService.findByOrderIds(
      orders.map((order) => order.id),
    );
    const requested = await this.orderRepositoryService.findWithItemsByIds([
      ...new Set(requests.map((request) => request.orderId)),
    ]);

    return [
      orders.map((order) =>
        GetAdminOrderListItemResponse.from(
          order,
          now,
          language,
          requests.filter((request) => request.orderId === order.id),
          requested.find((x) => x.id === order.id)?.items,
        ),
      ),
      total,
    ];
  }

  /** 2026-13-45 같은 값은 정규식을 통과하므로 달력으로 한 번 더 본다 */
  private assertValidDates(query: GetAdminOrderListRequest) {
    for (const value of [query.paidFrom, query.paidTo]) {
      if (value && !moment(value, 'YYYY-MM-DD', true).isValid()) {
        throw new ServiceError(
          `Invalid date: ${value}`,
          ServiceErrorCode.BAD_REQUEST,
        );
      }
    }
  }

  async getDetail(
    id: number,
    language?: LanguageCode,
  ): Promise<GetAdminOrderDetailResponse> {
    const order = await this.orderRepositoryService.findAdminDetail(id);

    if (!order) {
      throw new ServiceError(
        `No exist order ID: ${id}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );
    }

    const [payments, shipments, events, refunds, parcels, requests] =
      await Promise.all([
        this.paymentRepositoryService.findByOrderIds([order.id]),
        this.shipmentRepositoryService.findByOrderId(order.id),
        this.orderRepositoryService.findEventsByOrderId(order.id),
        this.refundRepositoryService.findAllByOrderId(order.id),
        this.orderParcelRepositoryService.findByOrderIds([order.id]),
        this.orderRequestRepositoryService.findByOrderIds([order.id]),
      ]);
    const parcelEvents = await this.orderParcelRepositoryService.findEvents(
      parcels.map((parcel) => parcel.id),
    );
    const parcelLogistics = await this.parcelLogisticsService.describe(
      [order],
      parcels,
    );

    return GetAdminOrderDetailResponse.from(
      order,
      payments,
      new Date(),
      language,
      {
        shipments,
        events,
        refunds,
        parcels,
        parcelEvents,
        parcelLogistics,
        requests,
      },
    );
  }

  /**
   * 한국 발주 시작. 24시간이 지나야 하고(READY), 그 전이면 사유를 남긴 조기 발주만 된다.
   * 취소·계약해제가 접수됐거나 이미 발주한 주문은 막는다. 실제 공급처 주문은 자동으로
   * 나가지 않으므로 발주번호는 관리자가 입력한다.
   */
  @Transactional()
  async startPurchase(
    adminId: number,
    id: number,
    dto: PostAdminOrderPurchaseRequest,
  ): Promise<void> {
    await this.findOrThrow(id);

    const order = await this.orderRepositoryService.findByIdForUpdate(id);
    const now = new Date();
    const { isEarly, earlyReason } = this.checkPurchasable(order, dto, now);

    await this.assertNoOpenCancel(id);

    const updated = await this.orderRepositoryService.markPurchased(id, {
      supplierOrderedAt: now,
      supplierOrderNo: dto.supplierOrderNo?.trim() || null,
      purchaseOverrideReason: isEarly ? earlyReason : null,
      purchasedByAdminId: adminId,
    });

    // 읽은 뒤 취소가 접수되거나 다른 관리자가 먼저 발주했다
    if (!updated) {
      throw new ServiceError(
        `Order ${id} was changed and can no longer be purchased`,
        ServiceErrorCode.CONFLICT,
      );
    }

    await this.orderRepositoryService.saveEvents([
      {
        orderId: id,
        type: OrderEventType.PURCHASED,
        adminId,
        userId: null,
        message: isEarly ? `early: ${earlyReason}` : null,
      },
    ]);
  }

  /** 취소할지 정해지지 않은 상품까지 사지 않게 한다 */
  private async assertNoOpenCancel(id: number) {
    const [items, requests] = await Promise.all([
      this.orderRepositoryService.findItemsByOrderId(id),
      this.orderRequestRepositoryService.findByOrderIds([id]),
    ]);

    if (hasOpenKoreaCancel(items, requests)) {
      throw new ServiceError(
        `Order ${id} has an open cancel request. Approve or close it first`,
        ServiceErrorCode.CONFLICT,
      );
    }
  }

  /** 상품 단위 접수로 전체를 취소한 주문은 그 접수를 종료하면 같이 풀린다 */
  private async assertNoItemCancel(id: number) {
    const requests = await this.orderRequestRepositoryService.findByOrderIds([
      id,
    ]);

    if (
      requests.some(
        (request) =>
          request.type === OrderRequestType.CANCEL &&
          request.status === OrderRequestStatus.REQUESTED,
      )
    ) {
      throw new ServiceError(
        `Order ${id} has an open cancel request. Close it instead`,
        ServiceErrorCode.CONFLICT,
      );
    }
  }

  /** 접수된 취소·계약해제를 되돌린다 (고객이 철회했을 때). 다시 발주할 수 있게 된다 */
  @Transactional()
  async withdrawCancelRequest(adminId: number, id: number): Promise<void> {
    const order = await this.findOrThrow(id);

    // 환불 요청을 남긴 채 철회하면 발주된 주문이 나중에 환불 완료로 취소될 수 있다
    if (
      getOpenRefund(await this.refundRepositoryService.findAllByOrderId(id))
    ) {
      throw new ServiceError(
        `Order ${id} has an open refund. Finish or cancel it first`,
        ServiceErrorCode.CONFLICT,
      );
    }

    await this.assertNoItemCancel(id);

    const withdrawn =
      await this.orderRepositoryService.withdrawCancellation(id);

    if (!withdrawn) {
      throw new ServiceError(
        `Order ${id} has no open cancellation request`,
        ServiceErrorCode.CONFLICT,
      );
    }

    await this.orderRepositoryService.saveEvents([
      {
        orderId: id,
        type: OrderEventType.CANCEL_REQUEST_WITHDRAWN,
        adminId,
        userId: null,
        message: order.cancellationReason,
      },
    ]);
  }

  /**
   * 배송 단계 수동 변경 (여러 주문 한 번에). 통관 상태·발주 여부와 묶지 않는다 —
   * 대만 도착을 통관 완료로, 통관 완료를 국내배송 시작으로 자동 처리하지 않는다.
   */
  @Transactional()
  async changeDeliveryStage(
    adminId: number,
    dto: PostAdminOrderDeliveryStageRequest,
  ): Promise<void> {
    const deliveredAt = this.resolveDeliveredAt(dto);
    const ids = [...new Set(dto.orderIds)];
    const paid = await this.lockPaidOrders(ids);
    await this.assertCanHandOver(paid, dto.deliveryStage);
    const parcels = await this.assertFollowsParcels(ids, dto);

    // 같은 단계로 다시 누른 주문은 건드리지 않는다 (수령 시각을 덮지 않게)
    const changed = paid.filter(
      (order) => order.deliveryStage !== dto.deliveryStage || dto.deliveredAt,
    );

    if (changed.length === 0) {
      return;
    }

    const receivedAt = (order: OrderEntity) => {
      const own = parcels.filter((parcel) => parcel.orderId === order.id);

      return deliveredAt && own.length > 0
        ? getParcelsDeliveredAt(own)
        : deliveredAt;
    };

    for (const order of changed) {
      await this.orderRepositoryService.updateDeliveryStage(
        [order.id],
        dto.deliveryStage,
        receivedAt(order),
      );
    }

    await this.orderRepositoryService.saveEvents(
      changed.map((order) => ({
        orderId: order.id,
        type: OrderEventType.DELIVERY_STAGE_CHANGED,
        adminId,
        userId: null,
        message: this.describeStageChange(
          order,
          dto.deliveryStage,
          receivedAt(order),
        ),
      })),
    );
  }

  /** 취소되는 중이거나 취소 접수가 남은 주문은 새로 넘기거나 출고 전으로 되돌리지 못한다 (박스와 같은 규칙) */
  private async assertCanHandOver(orders: OrderEntity[], stage: DeliveryStage) {
    const crossing = orders.filter(
      (order) => isHandedOver(stage) !== isHandedOver(order.deliveryStage),
    );
    const requests = await this.orderRequestRepositoryService.findByOrderIds(
      crossing.map((order) => order.id),
    );
    const blocked: number[] = [];

    for (const order of crossing) {
      const hasOpenCancel = requests.some(
        (x) =>
          x.orderId === order.id &&
          x.type === OrderRequestType.CANCEL &&
          x.status === OrderRequestStatus.REQUESTED,
      );

      if (
        hasOpenCancel ||
        (await this.parcelProgressService.isClosing(order))
      ) {
        blocked.push(order.id);
      }
    }

    if (blocked.length > 0) {
      throw new ServiceError(
        `Orders are being canceled: ${blocked.join(', ')}`,
        ServiceErrorCode.CONFLICT,
        { orderIds: blocked },
      );
    }
  }

  /** 하나라도 없거나 결제 완료가 아니면 전부 막는다 */
  private async lockPaidOrders(ids: number[]): Promise<OrderEntity[]> {
    const orders = await this.orderRepositoryService.findByIdsForUpdate(ids);
    const paid = orders.filter((order) => order.status === OrderStatus.PAID);

    if (paid.length !== ids.length) {
      const invalid = ids.filter((x) => !paid.some((order) => order.id === x));

      throw new ServiceError(
        `Orders not found or not paid: ${invalid.join(', ')}`,
        ServiceErrorCode.CONFLICT,
      );
    }

    return paid;
  }

  /**
   * 상품을 모두 담은 주문의 단계는 박스가 정한다. 담지 않은 상품이 남았으면(품절로 부분 환불한
   * 상품 등) 직접 바꿀 수 있지만, 박스로 다시 계산해도 같은 값인 단계까지만이다.
   * 수령 시각은 박스의 것을 쓰므로 같이 보내면 막는다.
   */
  private async assertFollowsParcels(
    orderIds: number[],
    dto: PostAdminOrderDeliveryStageRequest,
  ): Promise<OrderParcelEntity[]> {
    const stage = dto.deliveryStage;
    const parcels =
      await this.orderParcelRepositoryService.findByOrderIds(orderIds);
    const blocked: number[] = [];
    const live: OrderParcelEntity[] = [];

    for (const orderId of new Set(parcels.map((parcel) => parcel.orderId))) {
      const items =
        await this.orderRepositoryService.findItemsByOrderId(orderId);
      const own = excludeCanceledParcels(
        items,
        parcels.filter((parcel) => parcel.orderId === orderId),
      );

      if (own.length === 0) {
        continue;
      }

      live.push(...own);

      if (
        dto.deliveredAt ||
        !hasUnassigned(items, own) ||
        getOrderStageFromParcels(stage, items, own) !== stage
      ) {
        blocked.push(orderId);
      }
    }

    if (blocked.length > 0) {
      throw new ServiceError(
        `Delivery stage follows the parcels. Change the parcel status instead: ${blocked.join(', ')}`,
        ServiceErrorCode.CONFLICT,
        { orderIds: blocked },
      );
    }

    return live;
  }

  /** 수령 시각은 법정 기간의 기준이라, 덮거나 지울 때 이전 값을 이력에 남긴다 */
  private describeStageChange(
    order: OrderEntity,
    to: DeliveryStage,
    deliveredAt: Date | null,
  ): string {
    const stages = `${order.deliveryStage} → ${to}`;

    if (!order.deliveredAt && !deliveredAt) {
      return stages;
    }

    const iso = (value: Date | null) => value?.toISOString() ?? '-';

    return `${stages} (deliveredAt ${iso(order.deliveredAt)} → ${iso(deliveredAt)})`;
  }

  /** 수령 시각은 배송 완료일 때만 있다. 생략하면 지금 */
  private resolveDeliveredAt(
    dto: PostAdminOrderDeliveryStageRequest,
  ): Date | null {
    const isDelivered = dto.deliveryStage === DeliveryStage.DELIVERED;
    const now = new Date();
    const given = dto.deliveredAt ? new Date(dto.deliveredAt) : null;

    if (given && (!isDelivered || given.getTime() > now.getTime())) {
      throw new ServiceError(
        'deliveredAt is only for DELIVERED and cannot be in the future',
        ServiceErrorCode.BAD_REQUEST,
      );
    }

    return isDelivered ? (given ?? now) : null;
  }

  @Transactional()
  async updateLocalDelivery(
    adminId: number,
    id: number,
    dto: PatchAdminOrderLocalDeliveryRequest,
  ): Promise<void> {
    const order = await this.findOrThrow(id);
    const fields: Partial<
      Pick<OrderEntity, 'localCarrier' | 'localTrackingNo'>
    > = {};

    for (const key of ['localCarrier', 'localTrackingNo'] as const) {
      if (dto[key] !== undefined) {
        fields[key] = dto[key]?.trim() || null;
      }
    }

    if (Object.keys(fields).length === 0) {
      throw new ServiceError(
        'localCarrier or localTrackingNo is required',
        ServiceErrorCode.BAD_REQUEST,
      );
    }

    if (order.status !== OrderStatus.PAID) {
      throw new ServiceError(
        `Order ${id} is not a paid order (status=${order.status})`,
        ServiceErrorCode.CONFLICT,
      );
    }

    const merged = { ...order, ...fields };

    await this.orderRepositoryService.updateLocalDelivery(id, fields);
    await this.orderRepositoryService.saveEvents([
      {
        orderId: id,
        type: OrderEventType.LOCAL_DELIVERY_UPDATED,
        adminId,
        userId: null,
        message: `${merged.localCarrier ?? '-'} / ${merged.localTrackingNo ?? '-'}`,
      },
    ]);
  }

  private async findOrThrow(id: number): Promise<OrderEntity> {
    const order = await this.orderRepositoryService.findById(id);

    if (!order) {
      throw new ServiceError(
        `No exist order ID: ${id}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );
    }

    return order;
  }

  /** 발주할 수 있는 상태인지 보고, 조기 발주인지와 그 사유를 돌려준다 */
  private checkPurchasable(
    order: OrderEntity,
    dto: PostAdminOrderPurchaseRequest,
    now: Date,
  ): { isEarly: boolean; earlyReason?: string } {
    const state = getTimerState(order, now);
    const isEarly =
      state === FulfillmentTimerState.WAITING ||
      state === FulfillmentTimerState.SOON;

    if (!isEarly && state !== FulfillmentTimerState.READY) {
      throw new ServiceError(
        `Order ${order.id} cannot be purchased (state=${state})`,
        ServiceErrorCode.CONFLICT,
      );
    }

    const earlyReason = dto.earlyReason?.trim();

    if (isEarly && !earlyReason) {
      throw new ServiceError(
        'earlyReason is required before the 24h wait has passed',
        ServiceErrorCode.BAD_REQUEST,
      );
    }

    return { isEarly, earlyReason };
  }
}
