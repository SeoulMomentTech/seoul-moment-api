import {
  EcpayLogisticsOutcome,
  EcpayLogisticsTradeDto,
} from '@app/external/ecpay/ecpay-logistics.dto';
import { ExternalEcpayLogisticsService } from '@app/external/ecpay/ecpay-logistics.service';
import { LogisticsOrderEntity } from '@app/repository/entity/logistics-order.entity';
import { LogisticsOrderStatus } from '@app/repository/enum/logistics.enum';
import { OrderEventType, ParcelStatus } from '@app/repository/enum/order.enum';
import { isVoidedByCode } from '@app/repository/helper/logistics-status.helper';
import { getCarrierName } from '@app/repository/helper/logistics.helper';
import { LogisticsRepositoryService } from '@app/repository/service/logistics.repository.service';
import { OrderParcelRepositoryService } from '@app/repository/service/order-parcel.repository.service';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { ParcelProgressService } from './parcel-progress.service';

/** ECPay 가 없는 거래를 조회했을 때의 사유. 다른 거절은 접수가 없다는 뜻이 아니다 */
const NOT_FOUND = '找不到';

/** ECPay 접수의 결과를 우리 기록에 옮긴다. 관리자 접수·상태 알림·배치가 같이 쓴다 */
@Injectable()
export class LogisticsSettlementService {
  constructor(
    private readonly logisticsRepositoryService: LogisticsRepositoryService,
    private readonly orderParcelRepositoryService: OrderParcelRepositoryService,
    private readonly orderRepositoryService: OrderRepositoryService,
    private readonly parcelProgressService: ParcelProgressService,
    private readonly ecpayLogisticsService: ExternalEcpayLogisticsService,
  ) {}

  /**
   * 결과를 모르는 접수를 ECPay 에 조회해 정리한다. 접수돼 있었으면 살리고(ok),
   * 없으면 실패로 닫아 새로 접수할 수 있게 한다(rejected). unknown 이면 그대로 둔다.
   */
  async resolve(row: LogisticsOrderEntity): Promise<EcpayLogisticsOutcome> {
    // 접수한 뒤 상점 키를 바꿨으면 다른 상점에서 찾는 것이라 없다고 나온다
    if (
      row.merchantId !== this.ecpayLogisticsService.getMerchantId(row.channel)
    ) {
      return { kind: 'unknown', message: 'merchant changed' };
    }

    const outcome = await this.ecpayLogisticsService.query(
      row.channel,
      row.merchantTradeNo,
    );

    if (outcome.kind === 'ok') {
      return this.settle(row, outcome.trade);
    }

    if (outcome.kind === 'rejected') {
      if (!outcome.message.includes(NOT_FOUND)) {
        return { kind: 'unknown', message: outcome.message };
      }

      await this.saveFailed(row, outcome.message);
    }

    return outcome;
  }

  /** ECPay 에 거래는 있어도 접수 실패(4444)·기한 만료면 쓸 수 없는 접수다 */
  async settle(
    row: LogisticsOrderEntity,
    trade: EcpayLogisticsTradeDto,
  ): Promise<EcpayLogisticsOutcome> {
    if (isVoidedByCode(row.channel, trade.statusCode)) {
      const message = `ECPay status ${trade.statusCode}`;

      await this.saveFailed(row, message);

      return { kind: 'rejected', message };
    }

    const trackingNo =
      trade.getTrackingNo() ?? (await this.findTrackingNo(row));

    await this.saveCreated(row, trade, trackingNo);

    return { kind: 'ok', trade };
  }

  async saveFailed(
    row: LogisticsOrderEntity,
    failureMessage: string,
  ): Promise<void> {
    await this.logisticsRepositoryService.updateFrom(
      row.id,
      LogisticsOrderStatus.REQUESTED,
      { status: LogisticsOrderStatus.FAILED, failureMessage },
    );
  }

  /** 편의점 B2C 의 배송번호는 접수 응답에 없고 조회로만 온다. 못 받으면 배치가 채운다 */
  private async findTrackingNo({
    channel,
    merchantTradeNo,
  }: LogisticsOrderEntity): Promise<string | null> {
    const outcome = await this.ecpayLogisticsService.query(
      channel,
      merchantTradeNo,
    );

    return outcome.kind === 'ok' ? outcome.trade.getTrackingNo() : null;
  }

  @Transactional()
  async saveCreated(
    { id, parcelId, channel, adminId, merchantTradeNo }: LogisticsOrderEntity,
    trade: EcpayLogisticsTradeDto,
    trackingNo: string | null,
  ): Promise<void> {
    const {
      parcels: [parcel],
    } = await this.parcelProgressService.lock([parcelId]);
    const isSaved = await this.logisticsRepositoryService.updateFrom(
      id,
      LogisticsOrderStatus.REQUESTED,
      {
        status: LogisticsOrderStatus.CREATED,
        logisticsId: trade.logisticsId,
        cvsPaymentNo: trade.cvsPaymentNo,
        cvsValidationNo: trade.cvsValidationNo,
      },
    );

    if (!isSaved) {
      return;
    }

    await this.orderParcelRepositoryService.update(parcelId, {
      carrier: getCarrierName(channel),
      trackingNo,
      // 지난 접수의 오류는 새로 접수했으니 푼다
      ...(parcel.status === ParcelStatus.LOGISTICS_CREATE_FAILED && {
        status: ParcelStatus.PREPARING,
      }),
    });
    await this.orderRepositoryService.saveEvents([
      {
        orderId: parcel.orderId,
        type: OrderEventType.PARCEL_REGISTERED,
        adminId,
        userId: null,
        message: `#${parcelId} ${channel} ${merchantTradeNo} / ${trackingNo ?? '-'}`,
      },
    ]);
  }
}
