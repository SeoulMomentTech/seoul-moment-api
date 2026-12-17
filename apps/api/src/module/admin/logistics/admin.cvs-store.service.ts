import { ServiceErrorCode } from '@app/common/exception/dto/exception.dto';
import { ServiceError } from '@app/common/exception/service.error';
import { ExternalEcpayLogisticsService } from '@app/external/ecpay/ecpay-logistics.service';
import { LogisticsOrderEntity } from '@app/repository/entity/logistics-order.entity';
import { OrderParcelEntity } from '@app/repository/entity/order-parcel.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import {
  LogisticsOrderStatus,
  ParcelRegisterFailure,
} from '@app/repository/enum/logistics.enum';
import {
  OrderEventType,
  OrderStatus,
  ParcelStatus,
  CvsChain,
} from '@app/repository/enum/order.enum';
import {
  getParcelStage,
  isHandedOver,
} from '@app/repository/helper/parcel-status.helper';
import { LogisticsRepositoryService } from '@app/repository/service/logistics.repository.service';
import { OrderParcelRepositoryService } from '@app/repository/service/order-parcel.repository.service';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { AdminParcelRegisterResultResponse } from './admin.logistics.dto';
import { CvsStoreService } from '../../logistics/cvs-store.service';
import { GetCvsStoreResponse } from '../../logistics/logistics.dto';
import { ParcelProgressService } from '../../logistics/parcel-progress.service';
import { toCvsChain } from '../../shipping/shipping-quote';

/** 고른 매장이 문을 닫았을 때 수령 매장을 바꾼다. 배송비는 다시 계산하지 않는다 */
@Injectable()
export class AdminCvsStoreService {
  constructor(
    private readonly cvsStoreService: CvsStoreService,
    private readonly orderRepositoryService: OrderRepositoryService,
    private readonly orderParcelRepositoryService: OrderParcelRepositoryService,
    private readonly logisticsRepositoryService: LogisticsRepositoryService,
    private readonly parcelProgressService: ParcelProgressService,
    private readonly ecpayLogisticsService: ExternalEcpayLogisticsService,
  ) {}

  /**
   * 주문의 매장은 항상 바꾸고(다음 접수부터 새 매장), 이미 접수한 박스는 ECPay 에 변경을 요청한다.
   * ECPay 가 거절한 박스는 옛 매장 그대로라 결과를 박스별로 돌려준다.
   */
  async changeStore(
    adminId: number,
    orderId: number,
    storeToken: string,
  ): Promise<AdminParcelRegisterResultResponse[]> {
    const store = await this.cvsStoreService.getStore(storeToken);
    const parcels = await this.saveOrderStore(adminId, orderId, store);
    const registrations =
      await this.logisticsRepositoryService.findActiveByParcelIds(
        parcels.map((parcel) => parcel.id),
      );
    const results: AdminParcelRegisterResultResponse[] = [];

    for (const parcel of parcels) {
      const rejection = await this.updateAtEcpay(
        registrations.find((x) => x.parcelId === parcel.id),
        store,
      );

      if (!rejection) {
        await this.resumeParcel(adminId, parcel.id);
      }

      results.push({
        parcelId: parcel.id,
        isSuccess: !rejection,
        trackingNo: parcel.trackingNo ?? null,
        failure: rejection && ParcelRegisterFailure.REJECTED,
        message: rejection,
      });
    }

    return results;
  }

  /** 새 매장이 필요한 박스(출고 전이거나 매장 재선택 상태)를 돌려준다 */
  @Transactional()
  async saveOrderStore(
    adminId: number,
    orderId: number,
    store: GetCvsStoreResponse,
  ): Promise<OrderParcelEntity[]> {
    const { shipping } = await this.lockChangeable(orderId, store);

    await this.orderRepositoryService.updateCvsStore(orderId, {
      cvsStoreId: store.storeId,
      cvsStoreName: store.storeName,
      cvsStoreAddress: store.storeAddress,
      cvsStoreTelephone: store.storeTelephone,
      cvsOutside: store.isOutsideIsland,
    });
    await this.orderRepositoryService.saveEvents([
      {
        orderId,
        type: OrderEventType.CVS_STORE_CHANGED,
        adminId,
        userId: null,
        message: `${shipping.cvsStoreId} → ${store.storeId} ${store.storeName}`,
      },
    ]);

    const parcels = await this.orderParcelRepositoryService.findByOrderIds([
      orderId,
    ]);

    return parcels.filter(
      (parcel) =>
        !isHandedOver(parcel.deliveryStage) ||
        parcel.status === ParcelStatus.STORE_RESELECTION,
    );
  }

  private async lockChangeable(
    orderId: number,
    store: GetCvsStoreResponse,
  ): Promise<OrderEntity> {
    await this.orderRepositoryService.findByIdForUpdate(orderId);

    const [order] = await this.orderRepositoryService.findWithItemsByIds([
      orderId,
    ]);

    if (!order) {
      throw new ServiceError(
        `No exist order ID: ${orderId}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );
    }

    if (
      order.status !== OrderStatus.PAID ||
      toCvsChain(order.shipping.cvsLogisticsSubType) !== store.chain ||
      // 외섬 매장은 7-ELEVEN 만 보낼 수 있다 (주문할 때와 같은 규칙)
      (store.isOutsideIsland && store.chain !== CvsChain.UNIMART)
    ) {
      throw new ServiceError(
        `Order ${orderId} cannot use the store (status=${order.status}, chain=${store.chain})`,
        ServiceErrorCode.CONFLICT,
      );
    }

    return order;
  }

  /** 거절됐으면 이유를, 바꿨거나 바꿀 접수가 없으면 null 을 준다 */
  private async updateAtEcpay(
    registration: LogisticsOrderEntity | undefined,
    store: GetCvsStoreResponse,
  ): Promise<string | null> {
    if (!registration || registration.receiverStoreId === store.storeId) {
      return null;
    }

    if (registration.status !== LogisticsOrderStatus.CREATED) {
      return 'registration result is not known yet';
    }

    const outcome = await this.ecpayLogisticsService.updateStore(
      registration.channel,
      store.storeId,
      {
        MerchantID: registration.merchantId,
        AllPayLogisticsID: registration.logisticsId,
        CVSPaymentNo: registration.cvsPaymentNo ?? '',
        ...(registration.cvsValidationNo
          ? { CVSValidationNo: registration.cvsValidationNo }
          : {}),
      },
    );

    if (outcome.kind !== 'ok') {
      return outcome.message;
    }

    await this.logisticsRepositoryService.updateFrom(
      registration.id,
      LogisticsOrderStatus.CREATED,
      { receiverStoreId: store.storeId },
    );

    return null;
  }

  /** 매장 재선택 상태를 푼다 */
  @Transactional()
  async resumeParcel(adminId: number, parcelId: number): Promise<void> {
    const {
      orders: [order],
      parcels: [parcel],
    } = await this.parcelProgressService.lock([parcelId]);

    if (parcel.status !== ParcelStatus.STORE_RESELECTION) {
      return;
    }

    const status = isHandedOver(parcel.deliveryStage)
      ? ParcelStatus.IN_TRANSIT
      : ParcelStatus.PREPARING;

    await this.orderParcelRepositoryService.update(parcelId, {
      status,
      deliveryStage: getParcelStage(status, parcel.deliveryStage),
    });
    await this.orderParcelRepositoryService.saveEvents([
      {
        parcelId,
        status,
        occurredAt: new Date(),
        adminId,
        message: `${parcel.status} → ${status} · store changed`,
      },
    ]);
    await this.parcelProgressService.refreshOrderStage(adminId, order);
  }
}
