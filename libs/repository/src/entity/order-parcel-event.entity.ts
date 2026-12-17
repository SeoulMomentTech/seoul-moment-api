import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

import { CommonEntity } from './common.entity';
import { ParcelStatus } from '../enum/order.enum';

/** 박스 상태 이력 (append-only). admin_id 가 없으면 시스템이 남긴 기록이다 */
@Entity('order_parcel_event')
@Index(['parcelId'])
@Index(
  'uq_order_parcel_event_logistics',
  ['logisticsOrderId', 'logisticsCode', 'occurredAt'],
  { unique: true, where: 'logistics_order_id IS NOT NULL' },
)
export class OrderParcelEventEntity extends CommonEntity {
  @PrimaryGeneratedColumn('increment')
  id: number;

  @Column('int', { name: 'parcel_id', nullable: false, comment: '박스 ID' })
  parcelId: number;

  @Column('varchar', { length: 40, nullable: false, comment: '바뀐 상태' })
  status: ParcelStatus;

  @Column('timestamp with time zone', {
    name: 'occurred_at',
    nullable: false,
    comment: '실제로 일어난 시각. 모르면 기록한 시각',
  })
  occurredAt: Date;

  @Column('int', {
    name: 'admin_id',
    nullable: true,
    comment: '처리한 관리자 ID',
  })
  adminId: number | null;

  @Column('varchar', {
    length: 500,
    nullable: true,
    comment: '무엇이 어떻게 바뀌었는지',
  })
  message: string | null;

  @Column('int', {
    name: 'logistics_order_id',
    nullable: true,
    comment: 'ECPay 알림이면 그 접수 ID',
  })
  logisticsOrderId: number | null;

  @Column('varchar', {
    name: 'logistics_code',
    length: 10,
    nullable: true,
    comment: 'ECPay 물류 상태 코드 원본',
  })
  logisticsCode: string | null;

  @Column('boolean', {
    name: 'is_applied',
    nullable: false,
    default: true,
    comment: '박스 상태에 반영했는지. 늦게 온 과거 알림·모르는 코드는 false',
  })
  isApplied: boolean;
}
