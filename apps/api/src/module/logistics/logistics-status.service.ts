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
import { getCarrierName } from '@app/repository/helper/logistics.helper';
import {
  PROBLEM_PARCEL_STATUSES,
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

/** 접수만 된 알림(300)을 반영하는 상태. 관리자가 적은 출고 지연은 지우지 않는다 */
const BEFORE_REGISTERED = [
  ParcelStatus.PREPARING,
  ParcelStatus.LOGISTICS_CREATE_FAILED,
];

/** 운송사가 알린 것이면 물건이 이미 운송사에 있다는 뜻인 상태 */
const AT_CARRIER = [
  ParcelStatus.PACKAGE_OVERSIZED,
  ParcelStatus.PACKAGE_LOST,
  ParcelStatus.PACKAGE_DAMAGED,
];

export interface LogisticsSignal {
  code: string;
  message: string | null;
  occurredAt: Date;
  /** 조회로 알아낸 상태는 언제 바뀌었는지 모른다 */
  isFromQuery: boolean;
  logisticsId: string;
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
      logisticsId: trade.logisticsId,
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
    let row = await this.logisticsRepositoryService.findById(logisticsOrderId);

    if (
      await this.orderParcelRepositoryService.hasLogisticsEvent(
        row.id,
        signal.code,
        signal.occurredAt,
      )
    ) {
      return;
    }

    const revived = await this.revive(row, parcel, signal);

    row = revived ?? row;

    const isCurrent = !!revived || this.isCurrent(row, parcel, signal);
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
      await this.updateParcel(row, parcel, status, signal);
      await this.parcelProgressService.refreshOrderStage(null, order);
    }
  }

  /** 편의점 B2C 의 배송번호는 조회로만 온다. 그사이 취소한 접수의 번호는 넣지 않는다 */
  @Transactional()
  async fillTrackingNo(logisticsOrderId: number, trackingNo: string | null) {
    const { parcelId } =
      await this.logisticsRepositoryService.findById(logisticsOrderId);

    if (
      !trackingNo ||
      !(await this.orderParcelRepositoryService.exists(parcelId))
    ) {
      return;
    }

    await this.parcelProgressService.lock([parcelId]);
    const row =
      await this.logisticsRepositoryService.findById(logisticsOrderId);

    if (row.status === LogisticsOrderStatus.CREATED) {
      await this.orderParcelRepositoryService.fillTrackingNo(
        parcelId,
        trackingNo,
      );
    }
  }

  /**
   * 무효로 닫은 접수인데 물건이 움직였다 (마감 직전에 맡겼거나 옛 운송장으로 보냈다).
   * 새 접수가 없으면 되살린다. 있으면 운송장이 두 장 나간 것이라 사람이 확인해야 한다.
   */
  private async revive(
    row: LogisticsOrderEntity,
    parcel: OrderParcelEntity,
    signal: LogisticsSignal,
  ): Promise<LogisticsOrderEntity | null> {
    const status = getParcelStatusByCode(row.channel, signal.code);
    const isClosed =
      row.status === LogisticsOrderStatus.FAILED ||
      row.status === LogisticsOrderStatus.CANCELED;

    if (
      !isClosed ||
      !status ||
      !isHandedOver(getParcelStage(status, DeliveryStage.PREPARING_ORDER))
    ) {
      return null;
    }

    const active = await this.logisticsRepositoryService.findActiveByParcelIds([
      parcel.id,
    ]);

    if (active.length > 0) {
      this.logger.error(
        `[운송장 두 장 — 확인 필요] parcelId=${parcel.id} 닫은 접수 ${row.merchantTradeNo} 가 배송 중이다 (${signal.code})`,
      );

      return null;
    }

    const logisticsId = row.logisticsId ?? signal.logisticsId;

    await this.logisticsRepositoryService.update(row.id, {
      status: LogisticsOrderStatus.CREATED,
      logisticsId,
      failureMessage: null,
    });

    if (!parcel.trackingNo) {
      await this.orderParcelRepositoryService.update(parcel.id, {
        carrier: getCarrierName(row.channel),
        trackingNo: row.cvsPaymentNo
          ? `${row.cvsPaymentNo}${row.cvsValidationNo ?? ''}`
          : null,
      });
    }

    return this.logisticsRepositoryService.findById(row.id);
  }

  /** 지금 상태로 볼 알림인지. 늦게 온 과거 알림과 닫은 접수의 알림은 아니다 */
  private isCurrent(
    row: LogisticsOrderEntity,
    parcel: OrderParcelEntity,
    { code, occurredAt }: LogisticsSignal,
  ): boolean {
    const status = getParcelStatusByCode(row.channel, code);
    // 조회로 안 수령은 언제 일어났는지 몰라 시각으로 앞뒤를 가릴 수 없다.
    // 이미 수령한 박스는 '매장 도착' 같은 정상 진행 알림으로 되돌리지 않는다
    const isBeforeDelivery =
      parcel.deliveryStage === DeliveryStage.DELIVERED &&
      !!status &&
      status !== ParcelStatus.DELIVERED &&
      !PROBLEM_PARCEL_STATUSES.includes(status);

    return (
      row.status === LogisticsOrderStatus.CREATED &&
      !(row.lastStatusAt && occurredAt < row.lastStatusAt) &&
      !isBeforeDelivery
    );
  }

  /** 박스를 이 상태로 바꾼다. 바꾸지 않을 알림이면 null */
  private resolveStatus(
    row: LogisticsOrderEntity,
    parcel: OrderParcelEntity,
    { code }: LogisticsSignal,
  ): ParcelStatus | null {
    const status = getParcelStatusByCode(row.channel, code);

    if (
      isVoidedByCode(row.channel, code) &&
      isHandedOver(parcel.deliveryStage)
    ) {
      // 넘겼다고 기록한 박스인데 접수가 무효라고 한다. 다른 운송장으로 보냈으면 상관없다
      return this.usesTrackingOf(row, parcel)
        ? ParcelStatus.DELIVERY_EXCEPTION
        : null;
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

  /** 박스의 운송장이 이 접수의 것인지. 관리자가 다른 택배로 보내며 고쳐 적었을 수 있다 */
  private usesTrackingOf(
    { channel, cvsPaymentNo }: LogisticsOrderEntity,
    { carrier, trackingNo }: OrderParcelEntity,
  ): boolean {
    return (
      carrier === getCarrierName(channel) &&
      (!trackingNo || trackingNo.startsWith(cvsPaymentNo ?? ''))
    );
  }

  private async saveLastStatus(
    row: LogisticsOrderEntity,
    signal: LogisticsSignal,
  ) {
    await this.logisticsRepositoryService.update(row.id, {
      lastStatusCode: signal.code,
      lastStatusMessage: signal.message,
      // 조회한 시각을 기준으로 삼으면 그 직전에 일어난 일의 알림이 늦게 왔을 때 버려진다
      ...(!signal.isFromQuery && { lastStatusAt: signal.occurredAt }),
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

    if (this.usesTrackingOf(row, parcel)) {
      await this.orderParcelRepositoryService.update(parcel.id, {
        carrier: null,
        trackingNo: null,
      });
    }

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

  /** 상태는 같아도 고칠 것이 있는지 */
  private async needsUpdate(
    row: LogisticsOrderEntity,
    { status, deliveryStage, deliveredAt }: OrderParcelEntity,
    { code, occurredAt }: LogisticsSignal,
  ): Promise<boolean> {
    // 관리자가 받은 박스에 먼저 적은 이상을 운송사도 알리면 수령을 취소한다
    if (status !== ParcelStatus.DELIVERED) {
      return deliveryStage === DeliveryStage.DELIVERED;
    }

    // 관리자가 적은 수령일은 그대로 두고, 조회한 시각으로 채운 것만 실제 시각으로 고친다
    return (
      !deliveredAt ||
      (deliveredAt > occurredAt &&
        (await this.orderParcelRepositoryService.hasLogisticsEvent(
          row.id,
          code,
          deliveredAt,
        )))
    );
  }

  private async updateParcel(
    row: LogisticsOrderEntity,
    parcel: OrderParcelEntity,
    status: ParcelStatus,
    signal: LogisticsSignal,
  ) {
    const { occurredAt } = signal;
    const isDelivered = status === ParcelStatus.DELIVERED;

    if (
      status === parcel.status &&
      !(await this.needsUpdate(row, parcel, signal))
    ) {
      return;
    }

    // 받은 뒤 관리자가 적은 파손·이상은 그대로 두고, 모르던 수령일만 채운다
    if (
      isDelivered &&
      parcel.deliveryStage === DeliveryStage.DELIVERED &&
      parcel.status !== ParcelStatus.DELIVERED
    ) {
      await this.orderParcelRepositoryService.update(parcel.id, {
        deliveredAt: parcel.deliveredAt ?? occurredAt,
      });

      return;
    }

    // 운송사가 수령 뒤에 다른 상태를 알리면 수령한 것이 아니다 (2067 → 2053)
    const current =
      parcel.deliveryStage === DeliveryStage.DELIVERED ||
      AT_CARRIER.includes(status)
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
