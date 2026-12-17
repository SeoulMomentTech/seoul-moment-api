import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

import { CommonEntity } from './common.entity';
import { LogisticsChannel, LogisticsOrderStatus } from '../enum/logistics.enum';

/**
 * 박스 하나를 ECPay 에 접수한 기록. 기한이 지나거나 취소하고 다시 접수하면 행이 늘어난다.
 * 살아 있는 접수는 박스당 하나다 (아래 부분 UNIQUE).
 */
@Entity('logistics_order')
@Index(['parcelId'])
@Index('uq_logistics_order_active_parcel', ['parcelId'], {
  unique: true,
  where: `"status" IN ('REQUESTED', 'CREATED')`,
})
export class LogisticsOrderEntity extends CommonEntity {
  @PrimaryGeneratedColumn('increment')
  id: number;

  @Column('int', { name: 'parcel_id', nullable: false, comment: '박스 ID' })
  parcelId: number;

  @Column('varchar', {
    length: 20,
    nullable: false,
    comment: 'ECPay LogisticsSubType',
  })
  channel: LogisticsChannel;

  @Column('varchar', {
    length: 20,
    nullable: false,
    default: LogisticsOrderStatus.REQUESTED,
    comment: '접수 상태 (LogisticsOrderStatus)',
  })
  status: LogisticsOrderStatus;

  @Column('varchar', {
    name: 'merchant_id',
    length: 10,
    nullable: false,
    comment: '접수에 쓴 ECPay 상점',
  })
  merchantId: string;

  @Column('varchar', {
    name: 'merchant_trade_no',
    length: 20,
    nullable: false,
    unique: true,
    comment: '우리가 만든 물류 거래번호. 응답을 못 받으면 이 번호로 조회한다',
  })
  merchantTradeNo: string;

  @Column('varchar', {
    name: 'logistics_id',
    length: 20,
    nullable: true,
    comment: 'ECPay 물류 거래번호 (AllPayLogisticsID)',
  })
  logisticsId: string | null;

  @Column('varchar', {
    name: 'cvs_payment_no',
    length: 15,
    nullable: true,
    comment: '편의점 C2C 寄貨編號 (출력·매장 변경·취소에 쓴다)',
  })
  cvsPaymentNo: string | null;

  @Column('varchar', {
    name: 'cvs_validation_no',
    length: 10,
    nullable: true,
    comment: '7-ELEVEN C2C 驗證碼',
  })
  cvsValidationNo: string | null;

  @Column('int', {
    name: 'goods_amount',
    nullable: false,
    comment: '접수한 상품 금액 NT$ (분실 보상 기준)',
  })
  goodsAmount: number;

  @Column('varchar', {
    name: 'receiver_store_id',
    length: 10,
    nullable: true,
    comment: '접수한 수령 매장',
  })
  receiverStoreId: string | null;

  @Column('jsonb', {
    nullable: false,
    comment: '접수 시점 발송인. 설정을 바꿔도 그대로다',
  })
  sender: {
    name: string;
    cellphone: string;
    companyName: string | null;
    zipCode: string | null;
    address: string | null;
  };

  @Column('varchar', {
    name: 'failure_message',
    length: 255,
    nullable: true,
    comment: 'ECPay 가 거절한 이유',
  })
  failureMessage: string | null;

  @Column('int', {
    name: 'admin_id',
    nullable: true,
    comment: '접수한 관리자 ID',
  })
  adminId: number | null;

  @Column('timestamptz', {
    name: 'requested_at',
    nullable: false,
    comment: 'ECPay 로 보낸 시각',
  })
  requestedAt: Date;

  @Column('varchar', {
    name: 'last_status_code',
    length: 10,
    nullable: true,
    comment: 'ECPay 가 마지막으로 알린 상태 코드',
  })
  lastStatusCode: string | null;

  @Column('varchar', {
    name: 'last_status_message',
    length: 200,
    nullable: true,
    comment: 'ECPay 상태 원문. 조회로 알았으면 NULL',
  })
  lastStatusMessage: string | null;

  @Column('timestamptz', {
    name: 'last_status_at',
    nullable: true,
    comment: '마지막 상태가 일어난 시각. 이보다 이른 알림은 이력에만 남긴다',
  })
  lastStatusAt: Date | null;

  @Column('timestamptz', {
    name: 'checked_at',
    nullable: true,
    comment: '배치가 ECPay 에 마지막으로 조회한 시각',
  })
  checkedAt: Date | null;
}
