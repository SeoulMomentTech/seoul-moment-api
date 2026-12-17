import {
  Column,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { CommonEntity } from './common.entity';
import { OrderParcelItemEntity } from './order-parcel-item.entity';
import { DeliveryStage, ParcelStatus } from '../enum/order.enum';

/**
 * 고객에게 가는 박스 1개 (운송장 1개). 국제배송 묶음(shipment)과 다르다.
 * 박스가 없는 주문은 order.delivery_stage 를 관리자가 직접 바꾼다.
 */
@Entity('order_parcel')
@Index(['orderId'])
export class OrderParcelEntity extends CommonEntity {
  @PrimaryGeneratedColumn('increment')
  id: number;

  @Column('int', { name: 'order_id', nullable: false, comment: '주문 ID' })
  orderId: number;

  @Column('varchar', {
    length: 40,
    nullable: false,
    default: ParcelStatus.PREPARING,
    comment: '박스 배송 상태 (ParcelStatus)',
  })
  status: ParcelStatus;

  @Column('varchar', {
    name: 'delivery_stage',
    length: 40,
    nullable: false,
    default: DeliveryStage.PREPARING_ORDER,
    comment:
      '박스의 배송 6단계. 지연·분실처럼 위치를 말하지 않는 상태는 직전 단계를 유지한다',
  })
  deliveryStage: DeliveryStage;

  @Column('varchar', {
    length: 50,
    nullable: true,
    comment: '대만 국내운송사',
  })
  carrier: string | null;

  @Column('varchar', {
    name: 'tracking_no',
    length: 100,
    nullable: true,
    comment: '대만 국내운송장 번호',
  })
  trackingNo: string | null;

  @Column('timestamp with time zone', {
    name: 'handed_over_at',
    nullable: true,
    comment:
      '운송사에 실물을 넘긴 시각. 모르면 NULL — 출고 여부는 delivery_stage 로 본다',
  })
  handedOverAt: Date | null;

  @Column('timestamp with time zone', {
    name: 'delivered_at',
    nullable: true,
    comment: '실제 수령 시각. 수령 완료인데 NULL 이면 수령일을 모르는 박스다',
  })
  deliveredAt: Date | null;

  @Column('boolean', {
    name: 'is_confirmation_held',
    nullable: false,
    default: false,
    comment: '관리자가 자동 구매확정을 보류한 박스 (분쟁·조사 중)',
  })
  isConfirmationHeld: boolean;

  @OneToMany(() => OrderParcelItemEntity, (item) => item.parcel, {
    cascade: ['insert'],
  })
  items: OrderParcelItemEntity[];
}
