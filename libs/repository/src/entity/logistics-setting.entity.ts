import { Configuration } from '@app/config/configuration';
import { Column, Entity, PrimaryColumn } from 'typeorm';

import { CommonEntity } from './common.entity';
import { LogisticsChannel } from '../enum/logistics.enum';

/** 배송 접수 설정 (단일 행, id = 1). 상점 키는 여기가 아니라 환경 변수에 둔다 */
@Entity('logistics_setting')
export class LogisticsSettingEntity extends CommonEntity {
  @PrimaryColumn('int')
  id: number;

  @Column('jsonb', {
    name: 'enabled_channels',
    nullable: true,
    comment:
      '접수에 쓰는 채널 (LogisticsChannel[]). NULL 이면 ECPAY_LOGISTICS_TYPE 의 편의점 두 곳',
  })
  enabledChannels: LogisticsChannel[] | null;

  @Column('jsonb', {
    name: 'compensation_limits',
    nullable: true,
    comment: '채널별 분실 보상 한도 NT$. 없는 채널은 경고하지 않는다',
  })
  compensationLimits: Partial<Record<LogisticsChannel, number>> | null;

  @Column('varchar', {
    name: 'sender_name',
    length: 10,
    nullable: true,
    comment:
      '발송인 실명. C2C 반송품을 신분증으로 찾아야 해서 회사명은 안 된다',
  })
  senderName: string | null;

  @Column('varchar', {
    name: 'sender_cellphone',
    length: 10,
    nullable: true,
    comment: '발송인 휴대폰 (09 + 8자리)',
  })
  senderCellphone: string | null;

  @Column('varchar', {
    name: 'sender_company_name',
    length: 50,
    nullable: true,
    comment: '회사명 (관리용. ECPay 로 보내지 않는다)',
  })
  senderCompanyName: string | null;

  @Column('varchar', {
    name: 'sender_zip_code',
    length: 6,
    nullable: true,
    comment: '발송지 우편번호 (우체국 접수용)',
  })
  senderZipCode: string | null;

  @Column('varchar', {
    name: 'sender_address',
    length: 60,
    nullable: true,
    comment: '발송지 주소 (우체국 접수용)',
  })
  senderAddress: string | null;

  getEnabledChannels(): LogisticsChannel[] {
    return (
      this.enabledChannels ??
      (Configuration.getConfig().ECPAY_LOGISTICS_TYPE === 'B2C'
        ? [LogisticsChannel.UNIMART, LogisticsChannel.FAMI]
        : [LogisticsChannel.UNIMARTC2C, LogisticsChannel.FAMIC2C])
    );
  }

  getCompensationLimit(channel: LogisticsChannel): number | null {
    return this.compensationLimits?.[channel] ?? null;
  }
}
