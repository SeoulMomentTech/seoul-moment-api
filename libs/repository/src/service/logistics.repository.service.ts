import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { LogisticsOrderEntity } from '../entity/logistics-order.entity';
import { LogisticsSettingEntity } from '../entity/logistics-setting.entity';
import { LogisticsOrderStatus } from '../enum/logistics.enum';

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
