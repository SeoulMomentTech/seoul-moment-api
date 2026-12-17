import { ServiceErrorCode } from '@app/common/exception/dto/exception.dto';
import { ServiceError } from '@app/common/exception/service.error';
import { OrderParcelEntity } from '@app/repository/entity/order-parcel.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import {
  DeliveryStage,
  OrderEventType,
  OrderStatus,
} from '@app/repository/enum/order.enum';
import {
  getOrderStageFromParcels,
  getParcelsDeliveredAt,
} from '@app/repository/helper/parcel-status.helper';
import {
  getOpenRefund,
  getRefundedAmount,
} from '@app/repository/helper/refund.helper';
import { OrderParcelRepositoryService } from '@app/repository/service/order-parcel.repository.service';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { RefundRepositoryService } from '@app/repository/service/refund.repository.service';
import { Injectable } from '@nestjs/common';

/** 관리자 입력·접수·물류사 알림이 같이 쓰는 박스 공통 규칙. 트랜잭션 안에서 부른다 */
@Injectable()
export class ParcelProgressService {
  constructor(
    private readonly orderRepositoryService: OrderRepositoryService,
    private readonly orderParcelRepositoryService: OrderParcelRepositoryService,
    private readonly refundRepositoryService: RefundRepositoryService,
  ) {}

  /** 주문을 잠근 뒤 박스를 다시 읽는다. 하나라도 없으면 404 */
  async lock(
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

  /** 취소됐거나 취소·전액 환불이 진행 중인 주문. 새로 내보내면 안 된다 */
  async isClosing(order: OrderEntity): Promise<boolean> {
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

  /** 내보내면 안 되는 박스. 접수·출력·운송사 인계를 막고 화면에 '발송 금지'로 보여 준다 */
  async findBlockedParcelIds(
    orders: OrderEntity[],
    parcels: OrderParcelEntity[],
  ): Promise<number[]> {
    const closing: number[] = [];

    for (const order of orders) {
      if (await this.isClosing(order)) {
        closing.push(order.id);
      }
    }

    return parcels
      .filter((parcel) => closing.includes(parcel.orderId))
      .map((parcel) => parcel.id);
  }

  /** 주문의 배송 단계와 수령 시각을 박스에 맞춘다. 주문 수령 시각은 마지막 박스의 것이다 */
  async refreshOrderStage(adminId: number | null, order: OrderEntity) {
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
}
