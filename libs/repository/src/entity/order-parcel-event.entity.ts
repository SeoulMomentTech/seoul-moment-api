import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

import { CommonEntity } from './common.entity';
import { ParcelStatus } from '../enum/order.enum';

/** 박스 상태 이력 (append-only). admin_id 가 없으면 시스템이 남긴 기록이다 */
@Entity('order_parcel_event')
@Index(['parcelId'])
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
}
