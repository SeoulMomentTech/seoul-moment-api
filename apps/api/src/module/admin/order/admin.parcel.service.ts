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
import { getCancelingQuantity } from '@app/repository/helper/order-quantity.helper';
import {
  getInitialParcelStatus,
  getParcelStage,
  getUnassignedQuantity,
  isHandedOver,
} from '@app/repository/helper/parcel-status.helper';
import { LogisticsRepositoryService } from '@app/repository/service/logistics.repository.service';
import { OrderParcelRepositoryService } from '@app/repository/service/order-parcel.repository.service';
import { OrderRequestRepositoryService } from '@app/repository/service/order-request.repository.service';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import {
  PatchAdminOrderParcelRequest,
  PostAdminOrderParcelRequest,
  PostAdminOrderParcelStatusRequest,
} from './admin.parcel.dto';
import { ParcelProgressService } from '../../logistics/parcel-progress.service';

/** 박스를 고치는 작업은 모두 주문 행을 먼저 잠근다 (수량 초과·단계 계산이 겹치지 않게) */
/** 날짜 없이 바꾸면 적어 둔 수령일을 유지한다. 수령이 취소된 상태면 지운다 */
function resolveDeliveredAt(
  parcel: OrderParcelEntity,
  status: ParcelStatus,
  given: Date | null,
): Date | null {
  return getParcelStage(status, parcel.deliveryStage) ===
    DeliveryStage.DELIVERED
    ? (given ?? parcel.deliveredAt)
    : null;
}

@Injectable()
export class AdminParcelService {
  constructor(
    private readonly orderRepositoryService: OrderRepositoryService,
    private readonly orderParcelRepositoryService: OrderParcelRepositoryService,
    private readonly parcelProgressService: ParcelProgressService,
    private readonly logisticsRepositoryService: LogisticsRepositoryService,
    private readonly orderRequestRepositoryService: OrderRequestRepositoryService,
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
    await this.parcelProgressService.refreshOrderStage(adminId, order);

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

  /** 다른 박스에 담았거나 취소·취소 접수한 수량을 빼고 남은 만큼만 담는다 */
  private async assertAssignable(
    orderId: number,
    dto: PostAdminOrderParcelRequest,
  ) {
    const [items, parcels, requests] = await Promise.all([
      this.orderRepositoryService.findItemsByOrderId(orderId),
      this.orderParcelRepositoryService.findByOrderIds([orderId]),
      this.orderRequestRepositoryService.findByOrderIds([orderId]),
    ]);
    const invalid = dto.items.filter(({ orderItemId, quantity }) => {
      const item = items.find((x) => x.id === orderItemId);

      return (
        !item ||
        quantity >
          getUnassignedQuantity(item, parcels) -
            getCancelingQuantity(item, requests)
      );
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
    const { orders, parcels } = await this.parcelProgressService.lock([
      ...new Set(dto.parcelIds),
    ]);

    await this.assertCanHandOver(dto.status, orders, parcels);

    // 같은 상태로 다시 누른 박스는 건드리지 않는다 (수령 시각을 지우지 않게)
    const changed = parcels.filter(
      (parcel) => parcel.status !== dto.status || deliveredAt,
    );

    for (const parcel of changed) {
      await this.orderParcelRepositoryService.update(parcel.id, {
        status: dto.status,
        deliveryStage: getParcelStage(dto.status, parcel.deliveryStage),
        handedOverAt: this.resolveHandedOverAt(parcel, dto.status, now),
        deliveredAt: resolveDeliveredAt(parcel, dto.status, deliveredAt),
      });
    }

    if (changed.length > 0) {
      await this.orderParcelRepositoryService.saveEvents(
        changed.map((parcel) => ({
          parcelId: parcel.id,
          status: dto.status,
          occurredAt: deliveredAt ?? now,
          adminId,
          message: this.describeChange(
            parcel,
            dto,
            resolveDeliveredAt(parcel, dto.status, deliveredAt),
          ),
        })),
      );
    }

    for (const order of orders) {
      await this.parcelProgressService.refreshOrderStage(adminId, order);
    }
  }

  /**
   * 발송 금지인 박스는 새로 내보내지 못한다 (돈과 물건이 같이 나간다).
   * 되돌리면 발송 금지가 되는 박스를 출고 전으로 되돌리는 것도 막는다 — 반송을 기록할 수 없다.
   * 나간 박스끼리, 출고 전 단계끼리의 변경은 막지 않는다.
   */
  private async assertCanHandOver(
    status: ParcelStatus,
    orders: OrderEntity[],
    parcels: OrderParcelEntity[],
  ) {
    const crossing = parcels.filter(
      (parcel) =>
        isHandedOver(parcel.deliveryStage) !==
        isHandedOver(getParcelStage(status, parcel.deliveryStage)),
    );
    const blockedIds = await this.parcelProgressService.findBlockedParcelIds(
      orders,
      crossing.map((parcel) => parcel.id),
    );
    const blocked = crossing.filter((x) => blockedIds.includes(x.id));

    if (blocked.length > 0) {
      throw new ServiceError(
        `Parcels contain canceled items: ${blocked.map((x) => x.id).join(', ')}`,
        ServiceErrorCode.CONFLICT,
        {
          orderIds: [...new Set(blocked.map((x) => x.orderId))],
          parcelIds: blocked.map((x) => x.id),
        },
      );
    }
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
    } = await this.parcelProgressService.lock([parcelId]);
    const fields: Partial<
      Pick<OrderParcelEntity, 'carrier' | 'trackingNo' | 'isConfirmationHeld'>
    > = {};

    for (const key of ['carrier', 'trackingNo'] as const) {
      if (dto[key] !== undefined) {
        fields[key] = dto[key]?.trim() || null;
      }
    }

    if (typeof dto.isConfirmationHeld === 'boolean') {
      fields.isConfirmationHeld = dto.isConfirmationHeld;
    }

    if (Object.keys(fields).length === 0) {
      throw new ServiceError(
        'carrier, trackingNo or isConfirmationHeld is required',
        ServiceErrorCode.BAD_REQUEST,
      );
    }

    const merged = { ...parcel, ...fields };

    await this.orderParcelRepositoryService.update(parcelId, fields);
    await this.saveOrderEvent(
      adminId,
      parcel,
      OrderEventType.PARCEL_UPDATED,
      `${merged.carrier ?? '-'} / ${merged.trackingNo ?? '-'}${merged.isConfirmationHeld ? ' / 구매확정 보류' : ''}`,
    );
  }

  @Transactional()
  async remove(adminId: number, parcelId: number): Promise<void> {
    const {
      orders: [order],
      parcels: [parcel],
    } = await this.parcelProgressService.lock([parcelId]);

    if (isHandedOver(parcel.deliveryStage)) {
      throw new ServiceError(
        `Parcel ${parcelId} was already handed over to the carrier`,
        ServiceErrorCode.CONFLICT,
      );
    }

    const active = await this.logisticsRepositoryService.findActiveByParcelIds([
      parcelId,
    ]);

    // 접수를 남긴 채 지우면 ECPay 상태 알림이 갈 박스가 없어진다
    if (active.length > 0) {
      throw new ServiceError(
        `Parcel ${parcelId} is registered with the carrier. Cancel the registration first`,
        ServiceErrorCode.CONFLICT,
      );
    }

    await this.orderParcelRepositoryService.remove(parcelId);
    await this.saveOrderEvent(adminId, parcel, OrderEventType.PARCEL_DELETED);
    await this.parcelProgressService.refreshOrderStage(adminId, order);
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
