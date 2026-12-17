import { EcpayLogisticsTradeDto } from '@app/external/ecpay/ecpay-logistics.dto';
import { ExternalEcpayLogisticsService } from '@app/external/ecpay/ecpay-logistics.service';
import { parseTaipeiDateTime } from '@app/external/ecpay/ecpay.date';
import { LogisticsOrderEntity } from '@app/repository/entity/logistics-order.entity';
import { OrderParcelEntity } from '@app/repository/entity/order-parcel.entity';
import { LogisticsOrderStatus } from '@app/repository/enum/logistics.enum';
import {
  DeliveryStage,
  OrderEventType,
  ParcelStatus,
} from '@app/repository/enum/order.enum';
import {
  CANCELED_CODE,
  getParcelStatusByCode,
  isVoidedByCode,
} from '@app/repository/helper/logistics-status.helper';
import {
  getParcelStage,
  isHandedOver,
} from '@app/repository/helper/parcel-status.helper';
import { LogisticsRepositoryService } from '@app/repository/service/logistics.repository.service';
import { OrderParcelRepositoryService } from '@app/repository/service/order-parcel.repository.service';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { Injectable, Logger } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { LogisticsSettlementService } from './logistics-settlement.service';
import { ParcelProgressService } from './parcel-progress.service';

const ACK = '1|OK';

/** 운송사가 물건을 받기 전의 상태. 접수만 된 알림(300)은 이때만 반영한다 */
const BEFORE_REGISTERED = [
  ParcelStatus.PREPARING,
  ParcelStatus.SHIPMENT_DELAYED,
  ParcelStatus.LOGISTICS_CREATE_FAILED,
];

export interface LogisticsSignal {
  code: string;
  message: string | null;
  occurredAt: Date;
  /** 조회로 알아낸 상태는 언제 바뀌었는지 모른다 */
  isFromQuery: boolean;
}

/** ECPay 물류 상태를 박스에 반영한다 */
@Injectable()
export class LogisticsStatusService {
  private readonly logger = new Logger(LogisticsStatusService.name);

  constructor(
    private readonly logisticsRepositoryService: LogisticsRepositoryService,
    private readonly orderParcelRepositoryService: OrderParcelRepositoryService,
    private readonly orderRepositoryService: OrderRepositoryService,
    private readonly parcelProgressService: ParcelProgressService,
    private readonly settlementService: LogisticsSettlementService,
    private readonly ecpayLogisticsService: ExternalEcpayLogisticsService,
  ) {}

  /**
   * ServerReplyURL (developers.ecpay.com.tw/8827). 본문에 받는 분 이름·전화가 있어 로그에 남기지 않는다.
   * '1|OK' 가 아니면 ECPay 가 며칠간 다시 보낸다.
   */
  async handleNotify(body: Record<string, string>): Promise<string> {
    const tradeNo = String(body?.MerchantTradeNo ?? '').slice(0, 20);
    const row =
      await this.logisticsRepositoryService.findByMerchantTradeNo(tradeNo);

    if (!row) {
      this.logger.warn(`Unknown logistics trade: ${tradeNo}`);

      return '0|TradeNotFound';
    }

    const trade = EcpayLogisticsTradeDto.from(body);

    if (
      !this.ecpayLogisticsService.verify(row.channel, body) ||
      body.MerchantID !== row.merchantId ||
      !trade.logisticsId ||
      (row.logisticsId && row.logisticsId !== trade.logisticsId)
    ) {
      this.logger.warn(`Logistics notify verification failed: ${tradeNo}`);

      return '0|VerifyFailed';
    }

    const now = new Date();
    const reported = parseTaipeiDateTime(body.UpdateStatusDate);

    if (row.status === LogisticsOrderStatus.REQUESTED) {
      // 접수 응답은 못 받았지만 접수돼 있었다
      await this.settlementService.settle(row, trade);
    }

    await this.apply(row.id, {
      code: String(body.RtnCode ?? '').slice(0, 10),
      message: String(body.RtnMsg ?? '').slice(0, 200) || null,
      occurredAt: reported && reported < now ? reported : now,
      isFromQuery: false,
    });

    return ACK;
  }

  /** 같은 알림은 한 번만 저장하고, 더 이른 알림과 모르는 코드는 이력에만 남긴다 */
  @Transactional()
  async apply(logisticsOrderId: number, signal: LogisticsSignal) {
    const { parcelId } =
      await this.logisticsRepositoryService.findById(logisticsOrderId);

    // 접수를 취소하고 지운 박스
    if (!(await this.orderParcelRepositoryService.exists(parcelId))) {
      return;
    }

    const {
      orders: [order],
      parcels: [parcel],
    } = await this.parcelProgressService.lock([parcelId]);
    const row =
      await this.logisticsRepositoryService.findById(logisticsOrderId);

    if (
      await this.orderParcelRepositoryService.hasLogisticsEvent(
        row.id,
        signal.code,
        signal.occurredAt,
      )
    ) {
      return;
    }

    const isCurrent =
      row.status === LogisticsOrderStatus.CREATED &&
      !(row.lastStatusAt && signal.occurredAt < row.lastStatusAt);
    const status = isCurrent ? this.resolveStatus(row, parcel, signal) : null;

    await this.saveEvent(row, parcel, signal, status);

    if (!isCurrent) {
      return;
    }

    await this.saveLastStatus(row, signal);

    if (isVoidedByCode(row.channel, signal.code)) {
      await this.voidRegistration(row, parcel, signal);
    }

    if (status) {
      await this.updateParcel(parcel, status, signal.occurredAt);
      await this.parcelProgressService.refreshOrderStage(null, order);
    }
  }

  /** 박스를 이 상태로 바꾼다. 바꾸지 않을 알림이면 null */
  private resolveStatus(
    { channel }: LogisticsOrderEntity,
    parcel: OrderParcelEntity,
    { code }: LogisticsSignal,
  ): ParcelStatus | null {
    const status = getParcelStatusByCode(channel, code);

    if (isVoidedByCode(channel, code) && isHandedOver(parcel.deliveryStage)) {
      // 넘겼다고 기록한 박스인데 접수가 무효라고 한다
      return ParcelStatus.DELIVERY_EXCEPTION;
    }

    // 한국에서 오는 중인 박스를 '준비 중'으로 되돌리지 않는다
    if (
      status === ParcelStatus.PREPARING &&
      !BEFORE_REGISTERED.includes(parcel.status)
    ) {
      return null;
    }

    return status;
  }

  private async saveEvent(
    row: LogisticsOrderEntity,
    parcel: OrderParcelEntity,
    signal: LogisticsSignal,
    status: ParcelStatus | null,
  ) {
    await this.orderParcelRepositoryService.saveEvents([
      {
        parcelId: parcel.id,
        // 반영하지 않은 알림도 무슨 뜻이었는지 남긴다
        status:
          status ??
          getParcelStatusByCode(row.channel, signal.code) ??
          parcel.status,
        occurredAt: signal.occurredAt,
        adminId: null,
        message: [signal.message, signal.isFromQuery && '(조회)']
          .filter(Boolean)
          .join(' '),
        logisticsOrderId: row.id,
        logisticsCode: signal.code,
        isApplied: !!status,
      },
    ]);
  }

  private async saveLastStatus(
    row: LogisticsOrderEntity,
    signal: LogisticsSignal,
  ) {
    const isDelivered =
      getParcelStatusByCode(row.channel, signal.code) ===
      ParcelStatus.DELIVERED;

    await this.logisticsRepositoryService.update(row.id, {
      lastStatusCode: signal.code,
      lastStatusMessage: signal.message,
      // 조회한 시각을 기준으로 삼으면 그 직전에 일어난 일의 알림이 늦게 왔을 때 버려진다.
      // 수령은 마지막 단계라 예외 — 늦게 온 '매장 도착' 이 수령을 되돌리지 않게 한다
      ...((!signal.isFromQuery || isDelivered) && {
        lastStatusAt: signal.occurredAt,
      }),
    });
  }

  /** 기한 만료·접수 오류·취소. 운송장을 지워 다시 접수할 수 있게 한다 */
  private async voidRegistration(
    row: LogisticsOrderEntity,
    parcel: OrderParcelEntity,
    { code, message }: LogisticsSignal,
  ) {
    const failureMessage = [code, message].filter(Boolean).join(' ');

    await this.logisticsRepositoryService.update(row.id, {
      status:
        code === CANCELED_CODE
          ? LogisticsOrderStatus.CANCELED
          : LogisticsOrderStatus.FAILED,
      failureMessage,
    });
    await this.orderParcelRepositoryService.update(parcel.id, {
      carrier: null,
      trackingNo: null,
    });
    await this.orderRepositoryService.saveEvents([
      {
        orderId: parcel.orderId,
        type: OrderEventType.PARCEL_REGISTRATION_CANCELED,
        adminId: null,
        userId: null,
        message: `#${parcel.id} ${row.channel} ${row.merchantTradeNo} / ${parcel.trackingNo ?? '-'} · ${failureMessage}`,
      },
    ]);
  }

  private async updateParcel(
    parcel: OrderParcelEntity,
    status: ParcelStatus,
    occurredAt: Date,
  ) {
    const isDelivered = status === ParcelStatus.DELIVERED;

    // 관리자가 먼저 수령 완료로 바꾸며 적은 수령일은 그대로 둔다
    if (status === parcel.status && (!isDelivered || parcel.deliveredAt)) {
      return;
    }

    // 운송사가 수령 뒤에 다른 상태를 알리면 수령한 것이 아니다 (2067 → 2053)
    const current =
      parcel.deliveryStage === DeliveryStage.DELIVERED
        ? DeliveryStage.LOCAL_DELIVERY
        : parcel.deliveryStage;

    await this.orderParcelRepositoryService.update(parcel.id, {
      status,
      deliveryStage: getParcelStage(status, current),
      handedOverAt:
        parcel.handedOverAt ??
        (status === ParcelStatus.SHIPPED ? occurredAt : null),
      deliveredAt: isDelivered ? occurredAt : null,
    });
  }
}
