import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { LogisticsOrderEntity } from '../entity/logistics-order.entity';
import { LogisticsSettingEntity } from '../entity/logistics-setting.entity';
import { OrderParcelEntity } from '../entity/order-parcel.entity';
import { LogisticsChannel, LogisticsOrderStatus } from '../enum/logistics.enum';
import { ParcelStatus } from '../enum/order.enum';

const SETTING_ID = 1;

/** 새로 접수하면 안 되는 접수 */
const ACTIVE = [LogisticsOrderStatus.REQUESTED, LogisticsOrderStatus.CREATED];

@Injectable()
export class LogisticsRepositoryService {
  constructor(
    @InjectRepository(LogisticsSettingEntity)
    private readonly settingRepository: Repository<LogisticsSettingEntity>,
    @InjectRepository(LogisticsOrderEntity)
    private readonly logisticsOrderRepository: Repository<LogisticsOrderEntity>,
  ) {}

  /** 저장한 적이 없으면 기본값. 조회가 행을 만들지는 않는다 */
  async getSetting(): Promise<LogisticsSettingEntity> {
    return (
      (await this.settingRepository.findOneBy({ id: SETTING_ID })) ??
      this.settingRepository.create({ id: SETTING_ID })
    );
  }

  async updateSetting(
    fields: Partial<Omit<LogisticsSettingEntity, 'id'>>,
  ): Promise<void> {
    await this.settingRepository.save(
      this.settingRepository.create({ ...fields, id: SETTING_ID }),
    );
  }

  async create(
    fields: Omit<
      Partial<LogisticsOrderEntity>,
      'id' | 'createDate' | 'updateDate'
    >,
  ): Promise<LogisticsOrderEntity> {
    return this.logisticsOrderRepository.save(
      this.logisticsOrderRepository.create(fields),
    );
  }

  async findById(id: number): Promise<LogisticsOrderEntity | null> {
    return this.logisticsOrderRepository.findOneBy({ id });
  }

  async findByMerchantTradeNo(
    merchantTradeNo: string,
  ): Promise<LogisticsOrderEntity | null> {
    return this.logisticsOrderRepository.findOneBy({ merchantTradeNo });
  }

  async update(
    id: number,
    fields: Partial<Omit<LogisticsOrderEntity, 'id'>>,
  ): Promise<void> {
    await this.logisticsOrderRepository.update({ id }, fields);
  }

  /**
   * ECPay 에 물어볼 접수. 결과를 모르는 접수는 1시간마다, 배송 중인 박스는 8시간 동안 소식이 없으면,
   * 편의점 B2C 인데 배송번호를 아직 못 받았으면 30분마다 본다. 수령 완료는 자동 구매확정 전까지 하루에 한 번
   * 다시 본다 — 매장이 잘못 찍은 수령(2053)을 놓치면 고칠 길이 없다. 끝난 박스와 60일 지난 접수는 보지 않는다.
   */
  async findToCheck(now: Date, take: number): Promise<LogisticsOrderEntity[]> {
    return this.logisticsOrderRepository
      .createQueryBuilder('lo')
      .innerJoin(OrderParcelEntity, 'p', 'p.id = lo.parcel_id')
      .where(`lo.requested_at > :now::timestamptz - INTERVAL '60 days'`)
      .andWhere(
        `((lo.status = :requested
            AND lo.requested_at < :now::timestamptz - INTERVAL '3 minutes'
            AND (lo.checked_at IS NULL OR lo.checked_at < :now::timestamptz - INTERVAL '1 hour'))
          OR (lo.status = :created AND p.status NOT IN (:...finished)
            AND GREATEST(lo.checked_at, lo.last_status_at, lo.requested_at)
                < :now::timestamptz - INTERVAL '8 hours')
          OR (lo.status = :created AND p.status = :delivered
            AND p.delivered_at > :now::timestamptz - INTERVAL '8 days'
            AND GREATEST(lo.checked_at, lo.last_status_at, lo.requested_at)
                < :now::timestamptz - INTERVAL '24 hours')
          OR (lo.status = :created AND p.tracking_no IS NULL
            AND lo.channel IN (:...b2c)
            AND lo.requested_at > :now::timestamptz - INTERVAL '3 days'
            AND GREATEST(lo.checked_at, lo.requested_at)
                < :now::timestamptz - INTERVAL '30 minutes'))`,
        {
          requested: LogisticsOrderStatus.REQUESTED,
          created: LogisticsOrderStatus.CREATED,
          delivered: ParcelStatus.DELIVERED,
          finished: [
            ParcelStatus.DELIVERED,
            ParcelStatus.RETURN_COMPLETED,
            ParcelStatus.PACKAGE_LOST,
          ],
          b2c: [LogisticsChannel.UNIMART, LogisticsChannel.FAMI],
        },
      )
      .setParameter('now', now.toISOString())
      .orderBy('lo.checked_at', 'ASC', 'NULLS FIRST')
      .addOrderBy('lo.id', 'ASC')
      .limit(take)
      .getMany();
  }

  async findActiveByParcelIds(
    parcelIds: number[],
  ): Promise<LogisticsOrderEntity[]> {
    return this.logisticsOrderRepository.findBy({
      parcelId: In(parcelIds),
      status: In(ACTIVE),
    });
  }

  /** 박스마다 마지막 접수만 */
  async findLatestByParcelIds(
    parcelIds: number[],
  ): Promise<LogisticsOrderEntity[]> {
    const rows = await this.logisticsOrderRepository.find({
      where: { parcelId: In(parcelIds) },
      order: { id: 'DESC' },
    });

    return parcelIds
      .map((parcelId) => rows.find((row) => row.parcelId === parcelId))
      .filter((row) => !!row);
  }

  /** 지금 상태가 from 일 때만 고친다. 고쳤으면 true */
  async updateFrom(
    id: number,
    from: LogisticsOrderStatus,
    fields: Partial<
      Pick<
        LogisticsOrderEntity,
        | 'status'
        | 'logisticsId'
        | 'cvsPaymentNo'
        | 'cvsValidationNo'
        | 'failureMessage'
        | 'receiverStoreId'
      >
    >,
  ): Promise<boolean> {
    const result = await this.logisticsOrderRepository.update(
      { id, status: from },
      fields,
    );

    return (result.affected ?? 0) === 1;
  }
}
