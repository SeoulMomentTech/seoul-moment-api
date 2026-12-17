import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { CommonEntity } from './common.entity';
import { OrderParcelEntity } from './order-parcel.entity';

/** 박스에 담은 주문상품과 수량. 한 상품을 여러 박스에 나눠 담을 수 있다 */
@Entity('order_parcel_item')
@Index(['orderItemId'])
export class OrderParcelItemEntity extends CommonEntity {
  @PrimaryColumn({ name: 'parcel_id', type: 'int' })
  parcelId: number;

  @PrimaryColumn({ name: 'order_item_id', type: 'int' })
  orderItemId: number;

  @Column('int', { nullable: false, comment: '이 박스에 담은 수량' })
  quantity: number;

  @ManyToOne(() => OrderParcelEntity, (parcel) => parcel.items, {
    onDelete: 'CASCADE',
    createForeignKeyConstraints: process.env.NODE_ENV !== 'test',
  })
  @JoinColumn({ name: 'parcel_id' })
  parcel: OrderParcelEntity;
}
