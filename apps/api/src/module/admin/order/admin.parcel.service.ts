import { ServiceErrorCode } from '@app/common/exception/dto/exception.dto';
import { ServiceError } from '@app/common/exception/service.error';
import { OrderParcelEntity } from '@app/repository/entity/order-parcel.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import {
  DeliveryStage,
  OrderEventType,
  OrderStatus,
  ParcelStatus,
} from '@app/repository/enum/order.enum';
import {
  getInitialParcelStatus,
  getOrderStageFromParcels,
  getParcelStage,
  getParcelsDeliveredAt,
  getUnassignedQuantity,
  isHandedOver,
} from '@app/repository/helper/parcel-status.helper';
import {
  getOpenRefund,
  getRefundedAmount,
} from '@app/repository/helper/refund.helper';
import { OrderParcelRepositoryService } from '@app/repository/service/order-parcel.repository.service';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { RefundRepositoryService } from '@app/repository/service/refund.repository.service';
import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import {
  PatchAdminOrderParcelRequest,
  PostAdminOrderParcelRequest,
  PostAdminOrderParcelStatusRequest,
} from './admin.parcel.dto';

/** 박스를 고치는 작업은 모두 주문 행을 먼저 잠근다 (수량 초과·단계 계산이 겹치지 않게) */
@Injectable()
export class AdminParcelService {
  constructor(
    private readonly orderRepositoryService: OrderRepositoryService,
    private readonly orderParcelRepositoryService: OrderParcelRepositoryService,
    private readonly refundRepositoryService: RefundRepositoryService,
  ) {}

  @Transactional()
  async create(
    adminId: number,
    orderId: number,
    dto: PostAdminOrderParcelRequest,
  ): Promise<number> {
    const order = await this.orderRepositoryService.findByIdForUpdate(orderId);

    this.assertCanAddParcel(orderId, order);
    await this.assertAssignable(orderId, dto);

    const status = getInitialParcelStatus(order.deliveryStage);
    const deliveryStage = getParcelStage(status, order.deliveryStage);
    const parcel = await this.orderParcelRepositoryService.create({
      orderId,
      status,
      deliveryStage,
      items: dto.items.map(({ orderItemId, quantity }) => ({
        orderItemId,
        quantity,
      })),
    });

    await this.orderParcelRepositoryService.saveEvents([
      {
        parcelId: parcel.id,
        status,
        occurredAt: new Date(),
        adminId,
        message: null,
      },
    ]);
    await this.saveOrderEvent(
      adminId,
      parcel,
      OrderEventType.PARCEL_CREATED,
      dto.items.map((x) => `${x.orderItemId}×${x.quantity}`).join(', '),
    );
    await this.refreshOrderStage(adminId, order);

    return parcel.id;
  }

  private assertCanAddParcel(orderId: number, order: OrderEntity | null) {
    if (!order) {
      throw new ServiceError(
        `No exist order ID: ${orderId}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );
    }

    if (
      order.status !== OrderStatus.PAID ||
      order.deliveryStage === DeliveryStage.DELIVERED
    ) {
      throw new ServiceError(
        `Cannot add a parcel to order ${orderId} (status=${order.status}, deliveryStage=${order.deliveryStage})`,
        ServiceErrorCode.CONFLICT,
      );
    }
  }

  /** 다른 박스에 담은 수량까지 더해 주문 수량을 넘지 않는지 본다 */
  private async assertAssignable(
    orderId: number,
    dto: PostAdminOrderParcelRequest,
  ) {
    const [items, parcels] = await Promise.all([
      this.orderRepositoryService.findItemsByOrderId(orderId),
      this.orderParcelRepositoryService.findByOrderIds([orderId]),
    ]);
    const invalid = dto.items.filter(({ orderItemId, quantity }) => {
      const item = items.find((x) => x.id === orderItemId);

      return !item || quantity > getUnassignedQuantity(item, parcels);
    });

    if (invalid.length > 0) {
      throw new ServiceError(
        `Not enough unassigned quantity: ${invalid.map((x) => x.orderItemId).join(', ')}`,
        ServiceErrorCode.CONFLICT,
        { orderItemIds: invalid.map((x) => x.orderItemId) },
      );
    }
  }

  @Transactional()
  async changeStatus(
    adminId: number,
    dto: PostAdminOrderParcelStatusRequest,
  ): Promise<void> {
    const now = new Date();
    const deliveredAt = this.parseDeliveredAt(dto, now);
    const { orders, parcels } = await this.lock([...new Set(dto.parcelIds)]);

    await this.assertCanHandOver(dto.status, orders, parcels);

    // 같은 상태로 다시 누른 박스는 건드리지 않는다 (수령 시각을 지우지 않게)
    const changed = parcels.filter(
      (parcel) => parcel.status !== dto.status || deliveredAt,
    );

    for (const parcel of changed) {
      const deliveryStage = getParcelStage(dto.status, parcel.deliveryStage);

      await this.orderParcelRepositoryService.update(parcel.id, {
        status: dto.status,
        deliveryStage,
        handedOverAt: this.resolveHandedOverAt(parcel, dto.status, now),
        deliveredAt,
      });
    }

    if (changed.length > 0) {
      await this.orderParcelRepositoryService.saveEvents(
        changed.map((parcel) => ({
          parcelId: parcel.id,
          status: dto.status,
          occurredAt: deliveredAt ?? now,
          adminId,
          message: this.describeChange(parcel, dto, deliveredAt),
        })),
      );
    }

    for (const order of orders) {
      await this.refreshOrderStage(adminId, order);
    }
  }

  /**
   * 취소됐거나 취소·전액 환불이 진행 중인 주문은 새로 내보내지 못한다 (돈과 물건이 같이 나간다).
   * 이미 나간 박스를 출고 전으로 되돌리는 것도 막는다 — 되돌리면 반송을 기록할 수 없다.
   * 나간 박스끼리, 출고 전 단계끼리의 변경은 막지 않는다.
   */
  private async assertCanHandOver(
    status: ParcelStatus,
    orders: OrderEntity[],
    parcels: OrderParcelEntity[],
  ) {
    const blocked: number[] = [];

    for (const order of orders) {
      const crosses = parcels.some(
        (parcel) =>
          parcel.orderId === order.id &&
          isHandedOver(parcel.deliveryStage) !==
            isHandedOver(getParcelStage(status, parcel.deliveryStage)),
      );

      if (crosses && (await this.isClosing(order))) {
        blocked.push(order.id);
      }
    }

    if (blocked.length > 0) {
      throw new ServiceError(
        `Orders are canceled or being canceled: ${blocked.join(', ')}`,
        ServiceErrorCode.CONFLICT,
        { orderIds: blocked },
      );
    }
  }

  private async isClosing(order: OrderEntity): Promise<boolean> {
    if (order.status !== OrderStatus.PAID || order.cancellationRequestedAt) {
      return true;
    }

    const refunds = await this.refundRepositoryService.findAllByOrderId(
      order.id,
    );
    const open = getOpenRefund(refunds);

    // 일부만 돌려주는 환불이면 남은 상품은 보내야 한다
    return (
      !!open && getRefundedAmount(refunds) + open.amount >= order.totalAmount
    );
  }

  /** 넘긴 시각은 배송 시작을 누를 때만 안다. 건너뛰고 수령 완료로 바꾸면 비워 둔다 */
  private resolveHandedOverAt(
    parcel: OrderParcelEntity,
    status: ParcelStatus,
    now: Date,
  ): Date | null {
    if (!isHandedOver(getParcelStage(status, parcel.deliveryStage))) {
      return null;
    }

    return (
      parcel.handedOverAt ?? (status === ParcelStatus.SHIPPED ? now : null)
    );
  }

  /** 수령 시각은 구매확정 기한의 기준이라 모르면 비워 둔다 */
  private parseDeliveredAt(
    dto: PostAdminOrderParcelStatusRequest,
    now: Date,
  ): Date | null {
    const given = dto.deliveredAt ? new Date(dto.deliveredAt) : null;

    if (
      given &&
      // 없는 시각(NaN)도 여기서 걸린다
      (dto.status !== ParcelStatus.DELIVERED ||
        !(given.getTime() <= now.getTime()))
    ) {
      throw new ServiceError(
        'deliveredAt is only for DELIVERED and cannot be in the future',
        ServiceErrorCode.BAD_REQUEST,
      );
    }

    return given;
  }

  /** 수령 시각을 덮거나 지울 때 이전 값을 이력에 남긴다 */
  private describeChange(
    parcel: OrderParcelEntity,
    dto: PostAdminOrderParcelStatusRequest,
    deliveredAt: Date | null,
  ): string {
    const iso = (value: Date | null) => value?.toISOString() ?? '-';
    const parts = [`${parcel.status} → ${dto.status}`];

    if (parcel.deliveredAt || dto.status === ParcelStatus.DELIVERED) {
      parts.push(
        `deliveredAt ${iso(parcel.deliveredAt)} → ${iso(deliveredAt)}`,
      );
    }

    return [...parts, dto.note?.trim()].filter(Boolean).join(' · ');
  }

  @Transactional()
  async updateTracking(
    adminId: number,
    parcelId: number,
    dto: PatchAdminOrderParcelRequest,
  ): Promise<void> {
    const {
      parcels: [parcel],
    } = await this.lock([parcelId]);
    const fields: Partial<Pick<OrderParcelEntity, 'carrier' | 'trackingNo'>> =
      {};

    for (const key of ['carrier', 'trackingNo'] as const) {
      if (dto[key] !== undefined) {
        fields[key] = dto[key]?.trim() || null;
      }
    }

    if (Object.keys(fields).length === 0) {
      throw new ServiceError(
        'carrier or trackingNo is required',
        ServiceErrorCode.BAD_REQUEST,
      );
    }

    const merged = { ...parcel, ...fields };

    await this.orderParcelRepositoryService.update(parcelId, fields);
    await this.saveOrderEvent(
      adminId,
      parcel,
      OrderEventType.PARCEL_UPDATED,
      `${merged.carrier ?? '-'} / ${merged.trackingNo ?? '-'}`,
    );
  }

  @Transactional()
  async remove(adminId: number, parcelId: number): Promise<void> {
    const {
      orders: [order],
      parcels: [parcel],
    } = await this.lock([parcelId]);

    if (isHandedOver(parcel.deliveryStage)) {
      throw new ServiceError(
        `Parcel ${parcelId} was already handed over to the carrier`,
        ServiceErrorCode.CONFLICT,
      );
    }

    await this.orderParcelRepositoryService.remove(parcelId);
    await this.saveOrderEvent(adminId, parcel, OrderEventType.PARCEL_DELETED);
    await this.refreshOrderStage(adminId, order);
  }

  /** 주문을 잠근 뒤 박스를 다시 읽는다. 하나라도 없으면 404 */
  private async lock(
    parcelIds: number[],
  ): Promise<{ orders: OrderEntity[]; parcels: OrderParcelEntity[] }> {
    const found = await this.orderParcelRepositoryService.findByIds(parcelIds);
    const orders = await this.orderRepositoryService.findByIdsForUpdate([
      ...new Set(found.map((parcel) => parcel.orderId)),
    ]);
    const parcels =
      await this.orderParcelRepositoryService.findByIds(parcelIds);
    const missing = parcelIds.filter(
      (id) => !parcels.some((parcel) => parcel.id === id),
    );

    if (missing.length > 0) {
      throw new ServiceError(
        `No exist parcel ID: ${missing.join(', ')}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );
    }

    return { orders, parcels };
  }

  /** 주문의 배송 단계와 수령 시각을 박스에 맞춘다. 주문 수령 시각은 마지막 박스의 것이다 */
  private async refreshOrderStage(adminId: number, order: OrderEntity) {
    const [items, parcels] = await Promise.all([
      this.orderRepositoryService.findItemsByOrderId(order.id),
      this.orderParcelRepositoryService.findByOrderIds([order.id]),
    ]);

    if (order.status !== OrderStatus.PAID || parcels.length === 0) {
      return;
    }

    const stage = getOrderStageFromParcels(order.deliveryStage, items, parcels);
    const deliveredAt =
      stage === DeliveryStage.DELIVERED ? getParcelsDeliveredAt(parcels) : null;

    if (
      stage === order.deliveryStage &&
      deliveredAt?.getTime() === order.deliveredAt?.getTime()
    ) {
      return;
    }

    await this.orderRepositoryService.updateDeliveryStage(
      [order.id],
      stage,
      deliveredAt,
    );
    await this.orderRepositoryService.saveEvents([
      {
        orderId: order.id,
        type: OrderEventType.DELIVERY_STAGE_CHANGED,
        adminId,
        userId: null,
        message: `${order.deliveryStage} → ${stage} (parcel)`,
      },
    ]);
  }

  private async saveOrderEvent(
    adminId: number,
    parcel: OrderParcelEntity,
    type: OrderEventType,
    detail?: string,
  ) {
    await this.orderRepositoryService.saveEvents([
      {
        orderId: parcel.orderId,
        type,
        adminId,
        userId: null,
        message: [`#${parcel.id}`, detail].filter(Boolean).join(' '),
      },
    ]);
  }
}
