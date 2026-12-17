import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';

import { CommonEntity } from './common.entity';
import { OrderRequestEntity } from './order-request.entity';
import { OrderRequestReason } from '../enum/order-request.enum';

/** 접수한 상품과 수량. 같은 상품은 수량과 관계없이 사유가 하나다 */
@Entity('order_request_item')
@Index(['orderItemId'])
export class OrderRequestItemEntity extends CommonEntity {
  @PrimaryColumn({ name: 'request_id', type: 'int' })
  requestId: number;

  @PrimaryColumn({ name: 'order_item_id', type: 'int' })
  orderItemId: number;

  @Column('int', { nullable: false, comment: '접수 수량' })
  quantity: number;

  @Column('varchar', {
    length: 30,
    nullable: true,
    comment: '사유 (OrderRequestReason). 고르지 않아도 접수된다',
  })
  reason: OrderRequestReason | null;

  @Column('varchar', {
    name: 'reason_detail',
    length: 500,
    nullable: true,
    comment: '사유가 기타일 때만 남기는 상세 내용',
  })
  reasonDetail: string | null;

  @Column('boolean', {
    name: 'is_overdue',
    nullable: false,
    default: false,
    comment: '반품 기한(수령 다음 날부터 7일)이 지난 뒤 접수한 상품인지',
  })
  isOverdue: boolean;

  @ManyToOne(() => OrderRequestEntity, (request) => request.items, {
    onDelete: 'CASCADE',
    createForeignKeyConstraints: process.env.NODE_ENV !== 'test',
  })
  @JoinColumn({ name: 'request_id' })
  request: OrderRequestEntity;
}
