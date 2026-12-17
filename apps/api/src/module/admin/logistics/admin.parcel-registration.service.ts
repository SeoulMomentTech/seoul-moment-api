import { ServiceErrorCode } from '@app/common/exception/dto/exception.dto';
import { ServiceError } from '@app/common/exception/service.error';
import { EcpayLogisticsTradeDto } from '@app/external/ecpay/ecpay-logistics.dto';
import { ExternalEcpayLogisticsService } from '@app/external/ecpay/ecpay-logistics.service';
import { LogisticsOrderEntity } from '@app/repository/entity/logistics-order.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import {
  LogisticsChannel,
  LogisticsOrderStatus,
  ParcelRegisterFailure,
} from '@app/repository/enum/logistics.enum';
import { OrderEventType } from '@app/repository/enum/order.enum';
import { getCarrierName } from '@app/repository/helper/logistics.helper';
import { isHandedOver } from '@app/repository/helper/parcel-status.helper';
import { LogisticsRepositoryService } from '@app/repository/service/logistics.repository.service';
import { OrderParcelRepositoryService } from '@app/repository/service/order-parcel.repository.service';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { Injectable, Logger } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import {
  AdminParcelPrintFormResponse,
  AdminParcelRegisterResultResponse,
  PostAdminParcelPrintRequest,
  PostAdminParcelRegisterItemRequest,
} from './admin.logistics.dto';
import {
  RegisterFailure,
  buildCreateFields,
  newTradeNo,
  toSender,
} from './admin.parcel-registration.util';
import { ParcelLogisticsService } from '../../logistics/parcel-logistics.service';
import { ParcelProgressService } from '../../logistics/parcel-progress.service';

/** 방금 보낸 접수는 아직 처리 중일 수 있어 이만큼 지나야 결과를 조회한다 */
const PENDING_MS = 3 * 60_000;
/** ECPay 가 잦은 호출을 403 으로 30분 막는다 */
const CONCURRENCY = 5;
/** 취소된 C2C 접수의 상태 코드 */
const CANCELED_CODE = '9999';

interface PreparedRegistration {
  row: LogisticsOrderEntity;
  fields: Record<string, string>;
}

/**
 * ECPay 접수. 박스마다 ① 주문을 잠그고 검사한 뒤 접수 행을 먼저 저장 → ② ECPay 호출 → ③ 결과 저장.
 * ①을 먼저 커밋해야 응답을 못 받았을 때 거래번호로 조회할 수 있고, 운송장이 두 장 생기지 않는다.
 */
@Injectable()
export class AdminParcelRegistrationService {
  private readonly logger = new Logger(AdminParcelRegistrationService.name);

  constructor(
    private readonly logisticsRepositoryService: LogisticsRepositoryService,
    private readonly orderParcelRepositoryService: OrderParcelRepositoryService,
    private readonly orderRepositoryService: OrderRepositoryService,
    private readonly parcelLogisticsService: ParcelLogisticsService,
    private readonly parcelProgressService: ParcelProgressService,
    private readonly ecpayLogisticsService: ExternalEcpayLogisticsService,
  ) {}

  async register(
    adminId: number,
    parcels: PostAdminParcelRegisterItemRequest[],
  ): Promise<AdminParcelRegisterResultResponse[]> {
    const results: AdminParcelRegisterResultResponse[] = [];

    for (let i = 0; i < parcels.length; i += CONCURRENCY) {
      results.push(
        ...(await Promise.all(
          parcels
            .slice(i, i + CONCURRENCY)
            .map((item) => this.registerOne(adminId, item)),
        )),
      );
    }

    return results;
  }

  private async registerOne(
    adminId: number,
    { parcelId, channel }: PostAdminParcelRegisterItemRequest,
  ): Promise<AdminParcelRegisterResultResponse> {
    const result = { parcelId, trackingNo: null, failure: null, message: null };

    try {
      const trackingNo = (await this.resolvePending(parcelId))
        ? await this.findTrackingNo(parcelId)
        : await this.send(await this.prepare(adminId, parcelId, channel));

      return { ...result, isSuccess: true, trackingNo };
    } catch (error) {
      if (error instanceof RegisterFailure) {
        return {
          ...result,
          isSuccess: false,
          failure: error.failure,
          message: error.detail,
        };
      }

      // 접수 행을 남긴 뒤에 깨졌을 수 있다. 다시 접수하면 조회부터 한다
      this.logger.error(`Parcel ${parcelId} registration failed: ${error}`);

      return {
        ...result,
        isSuccess: false,
        failure: ParcelRegisterFailure.RESULT_UNKNOWN,
      };
    }
  }

  /**
   * 결과를 모르는 접수를 ECPay 에 조회해 정리한다. 접수돼 있었으면 그 접수를 살리고 true,
   * 없으면 실패로 닫아 새로 접수할 수 있게 한다.
   */
  private async resolvePending(parcelId: number): Promise<boolean> {
    const [active] =
      await this.logisticsRepositoryService.findActiveByParcelIds([parcelId]);

    if (active?.status !== LogisticsOrderStatus.REQUESTED) {
      return false;
    }

    if (Date.now() - active.requestedAt.getTime() < PENDING_MS) {
      throw new RegisterFailure(ParcelRegisterFailure.RESULT_UNKNOWN);
    }

    const outcome = await this.ecpayLogisticsService.query(
      active.channel,
      active.merchantTradeNo,
    );

    if (outcome.kind === 'unknown') {
      throw new RegisterFailure(
        ParcelRegisterFailure.RESULT_UNKNOWN,
        outcome.message,
      );
    }

    if (outcome.kind === 'rejected') {
      await this.saveFailed(active, outcome.message);

      return false;
    }

    await this.complete(active, outcome.trade);

    return true;
  }

  private async findTrackingNo(parcelId: number): Promise<string | null> {
    const [parcel] = await this.orderParcelRepositoryService.findByIds([
      parcelId,
    ]);

    return parcel?.trackingNo ?? null;
  }

  @Transactional()
  async prepare(
    adminId: number,
    parcelId: number,
    channel: LogisticsChannel,
  ): Promise<PreparedRegistration> {
    const order = await this.lockRegistrable(parcelId);
    const [parcel] = await this.orderParcelRepositoryService.findByIds([
      parcelId,
    ]);
    const [info] = await this.parcelLogisticsService.describe(
      [order],
      [parcel],
    );
    const option = info.channels.find((x) => x.channel === channel);

    if (!option?.isAvailable) {
      throw new RegisterFailure(
        option?.unavailableReason ?? ParcelRegisterFailure.CHANNEL_MISMATCH,
      );
    }

    const draft = {
      parcelId,
      channel,
      status: LogisticsOrderStatus.REQUESTED,
      merchantId: this.ecpayLogisticsService.getMerchantId(channel),
      merchantTradeNo: newTradeNo(parcelId),
      goodsAmount: info.goodsAmount,
      receiverStoreId: order.shipping.cvsStoreId ?? null,
      sender: toSender(
        channel,
        await this.logisticsRepositoryService.getSetting(),
      ),
      adminId,
      requestedAt: new Date(),
    };
    const fields = buildCreateFields(draft, order, parcel, info.weightG);

    return { row: await this.logisticsRepositoryService.create(draft), fields };
  }

  /** 박스의 주문을 잠그고, 접수해도 되는 박스인지 본다 */
  private async lockRegistrable(parcelId: number): Promise<OrderEntity> {
    const [found] = await this.orderParcelRepositoryService.findByIds([
      parcelId,
    ]);

    if (!found) {
      throw new RegisterFailure(ParcelRegisterFailure.NO_PARCEL);
    }

    const {
      orders: [order],
      parcels: [parcel],
    } = await this.parcelProgressService.lock([parcelId]);

    if (isHandedOver(parcel.deliveryStage)) {
      throw new RegisterFailure(ParcelRegisterFailure.HANDED_OVER);
    }

    if (await this.parcelProgressService.isClosing(order)) {
      throw new RegisterFailure(ParcelRegisterFailure.ORDER_CLOSED);
    }

    const active = await this.logisticsRepositoryService.findActiveByParcelIds([
      parcelId,
    ]);

    if (active.length > 0) {
      throw new RegisterFailure(ParcelRegisterFailure.ALREADY_REGISTERED);
    }

    const [detail] = await this.orderRepositoryService.findWithItemsByIds([
      order.id,
    ]);

    return detail;
  }

  private async send({
    row,
    fields,
  }: PreparedRegistration): Promise<string | null> {
    const outcome = await this.ecpayLogisticsService.create(
      row.channel,
      fields,
    );

    if (outcome.kind === 'ok') {
      return this.complete(row, outcome.trade);
    }

    if (outcome.kind === 'rejected') {
      await this.saveFailed(row, outcome.message);
    }

    throw new RegisterFailure(
      outcome.kind === 'rejected'
        ? ParcelRegisterFailure.REJECTED
        : ParcelRegisterFailure.RESULT_UNKNOWN,
      outcome.message,
    );
  }

  private async saveFailed(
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
  private async complete(
    row: LogisticsOrderEntity,
    trade: EcpayLogisticsTradeDto,
  ): Promise<string | null> {
    let trackingNo = trade.getTrackingNo();

    if (!trackingNo) {
      const outcome = await this.ecpayLogisticsService.query(
        row.channel,
        row.merchantTradeNo,
      );

      trackingNo = outcome.kind === 'ok' ? outcome.trade.getTrackingNo() : null;
    }

    await this.saveCreated(row, trade, trackingNo);

    return trackingNo;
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
    });
    await this.saveEvent(
      adminId,
      parcel.orderId,
      OrderEventType.PARCEL_REGISTERED,
      `#${parcelId} ${channel} ${merchantTradeNo} / ${trackingNo ?? '-'}`,
    );
  }

  /** 접수된 박스를 채널별로 묶어 출력 form 을 만든다 (편의점마다 양식이 달라 섞을 수 없다) */
  async print({
    parcelIds,
    printMode = 1,
  }: PostAdminParcelPrintRequest): Promise<AdminParcelPrintFormResponse[]> {
    const created = (
      await this.logisticsRepositoryService.findActiveByParcelIds(parcelIds)
    ).filter((x) => x.status === LogisticsOrderStatus.CREATED);
    const missing = parcelIds.filter(
      (id) => !created.some((x) => x.parcelId === id),
    );

    if (missing.length > 0) {
      throw new ServiceError(
        `Parcels are not registered: ${missing.join(', ')}`,
        ServiceErrorCode.CONFLICT,
        { parcelIds: missing },
      );
    }

    return Object.values(LogisticsChannel).flatMap((channel) => {
      const rows = parcelIds
        .map((id) => created.find((x) => x.parcelId === id))
        .filter((x) => x.channel === channel);

      return rows.length > 0
        ? {
            channel,
            parcelIds: rows.map((x) => x.parcelId),
            ...this.buildPrintForm(channel, rows, printMode),
          }
        : [];
    });
  }

  private buildPrintForm(
    channel: LogisticsChannel,
    rows: LogisticsOrderEntity[],
    printMode: number,
  ) {
    const join = (key: 'logisticsId' | 'cvsPaymentNo' | 'cvsValidationNo') =>
      rows.map((row) => row[key]).join(',');
    const ids = { AllPayLogisticsID: join('logisticsId') };
    const mode = { PrintMode: String(printMode) };

    switch (channel) {
      case LogisticsChannel.UNIMARTC2C:
        return this.ecpayLogisticsService.buildForm(
          '/Express/PrintUniMartC2COrderInfo',
          channel,
          {
            ...ids,
            CVSPaymentNo: join('cvsPaymentNo'),
            CVSValidationNo: join('cvsValidationNo'),
            ...mode,
          },
        );
      case LogisticsChannel.FAMIC2C:
        return this.ecpayLogisticsService.buildForm(
          '/Express/PrintFAMIC2COrderInfo',
          channel,
          { ...ids, CVSPaymentNo: join('cvsPaymentNo') },
        );
      default:
        return this.ecpayLogisticsService.buildForm(
          '/helper/printTradeDocument',
          channel,
          { ...ids, ...mode },
        );
    }
  }

  /**
   * 접수 취소. 운송사에 넘기기 전만 된다. ECPay 취소 API 는 7-ELEVEN C2C 에만 있고
   * 나머지는 물건을 맡기지 않으면 기한이 지나 무효가 되므로 우리 기록만 닫는다.
   */
  async cancel(adminId: number, parcelId: number): Promise<void> {
    await this.settlePending(parcelId);

    const active = await this.findCancelable(parcelId);

    if (active.channel === LogisticsChannel.UNIMARTC2C) {
      await this.cancelAtEcpay(active);
    }

    await this.saveCanceled(adminId, active);
  }

  private async settlePending(parcelId: number): Promise<void> {
    try {
      await this.resolvePending(parcelId);
    } catch (error) {
      if (!(error instanceof RegisterFailure)) {
        throw error;
      }

      throw new ServiceError(
        `Registration result of parcel ${parcelId} is not known yet. Try again in 3 minutes`,
        ServiceErrorCode.CONFLICT,
      );
    }
  }

  private async findCancelable(
    parcelId: number,
  ): Promise<LogisticsOrderEntity> {
    const [[parcel], [active]] = await Promise.all([
      this.orderParcelRepositoryService.findByIds([parcelId]),
      this.logisticsRepositoryService.findActiveByParcelIds([parcelId]),
    ]);

    if (!parcel || !active) {
      throw new ServiceError(
        `No registration for parcel ID: ${parcelId}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );
    }

    if (isHandedOver(parcel.deliveryStage)) {
      throw new ServiceError(
        `Parcel ${parcelId} was already handed over to the carrier`,
        ServiceErrorCode.CONFLICT,
      );
    }

    return active;
  }

  private async cancelAtEcpay(active: LogisticsOrderEntity): Promise<void> {
    const outcome = await this.ecpayLogisticsService.cancel(active.channel, {
      AllPayLogisticsID: active.logisticsId,
      CVSPaymentNo: active.cvsPaymentNo,
      CVSValidationNo: active.cvsValidationNo,
    });

    if (outcome.kind === 'ok') {
      return;
    }

    // 지난번 취소의 응답만 못 받았을 수 있다
    const state = await this.ecpayLogisticsService.query(
      active.channel,
      active.merchantTradeNo,
    );

    if (state.kind !== 'ok' || state.trade.statusCode !== CANCELED_CODE) {
      throw new ServiceError(
        `ECPay did not cancel parcel ${active.parcelId}: ${outcome.message}`,
        ServiceErrorCode.CONFLICT,
      );
    }
  }

  @Transactional()
  async saveCanceled(
    adminId: number,
    { id, parcelId, channel, merchantTradeNo }: LogisticsOrderEntity,
  ): Promise<void> {
    const {
      parcels: [parcel],
    } = await this.parcelProgressService.lock([parcelId]);
    const isSaved = await this.logisticsRepositoryService.updateFrom(
      id,
      LogisticsOrderStatus.CREATED,
      { status: LogisticsOrderStatus.CANCELED },
    );

    if (!isSaved) {
      return;
    }

    await this.orderParcelRepositoryService.update(parcelId, {
      carrier: null,
      trackingNo: null,
    });
    await this.saveEvent(
      adminId,
      parcel.orderId,
      OrderEventType.PARCEL_REGISTRATION_CANCELED,
      `#${parcelId} ${channel} ${merchantTradeNo} / ${parcel.trackingNo ?? '-'}`,
    );
  }

  private async saveEvent(
    adminId: number | null,
    orderId: number,
    type: OrderEventType,
    message: string,
  ) {
    await this.orderRepositoryService.saveEvents([
      { orderId, type, adminId, userId: null, message },
    ]);
  }
}
