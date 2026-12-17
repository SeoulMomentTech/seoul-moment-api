import {
  Column,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { CommonEntity } from './common.entity';
import { OrderRequestItemEntity } from './order-request-item.entity';
import {
  OrderRequestKind,
  OrderRequestStatus,
  OrderRequestType,
} from '../enum/order-request.enum';

/** 고객의 상품 단위 취소(CN)·반품(RF) 접수. 실제 환불은 refund 에 따로 남는다 */
@Entity('order_request')
@Index('uq_order_request_key', ['orderId', 'requestKey'], { unique: true })
@Index(['status'])
export class OrderRequestEntity extends CommonEntity {
  @PrimaryGeneratedColumn('increment')
  id: number;

  @Column('varchar', {
    name: 'request_number',
    length: 20,
    nullable: false,
    unique: true,
    comment: '접수번호 (CN26121748203957, RF…)',
  })
  requestNumber: string;

  @Column('varchar', {
    name: 'request_key',
    length: 36,
    nullable: false,
    comment: '화면이 만든 UUID. 같은 신청이 두 번 와도 한 건만 남긴다',
  })
  requestKey: string;

  @Column('int', { name: 'order_id', nullable: false, comment: '주문 ID' })
  orderId: number;

  @Column('int', {
    name: 'user_id',
    nullable: false,
    comment: '접수한 고객 ID',
  })
  userId: number;

  @Column('varchar', {
    length: 20,
    nullable: false,
    comment: 'CANCEL / RETURN',
  })
  type: OrderRequestType;

  @Column('varchar', {
    length: 30,
    nullable: false,
    comment: '처리 방법 (OrderRequestKind)',
  })
  kind: OrderRequestKind;

  @Column('varchar', {
    length: 20,
    nullable: false,
    default: OrderRequestStatus.REQUESTED,
    comment: 'REQUESTED / APPROVED / CLOSED',
  })
  status: OrderRequestStatus;

  @Column('int', {
    name: 'product_refund_amount',
    nullable: false,
    default: 0,
    comment: '돌려줄 상품금액. 승인 전에는 접수 때 안내한 예상액',
  })
  productRefundAmount: number;

  @Column('int', {
    name: 'korea_shipping_refund_amount',
    nullable: false,
    default: 0,
    comment: '돌려줄 한국배송비',
  })
  koreaShippingRefundAmount: number;

  @Column('int', {
    name: 'domestic_shipping_refund_amount',
    nullable: false,
    default: 0,
    comment: '돌려줄 대만 국내 배송비',
  })
  domesticShippingRefundAmount: number;

  @Column('timestamptz', {
    name: 'requested_at',
    nullable: false,
    comment: '접수 시각. 기한 안의 접수는 검토가 늦어져도 유지된다',
  })
  requestedAt: Date;

  @Column('timestamptz', {
    name: 'handled_at',
    nullable: true,
    comment: '승인·종료 시각',
  })
  handledAt: Date | null;

  @Column('int', {
    name: 'handled_by_admin_id',
    nullable: true,
    comment: '처리한 관리자 ID. 즉시 취소면 NULL',
  })
  handledByAdminId: number | null;

  @Column('varchar', {
    name: 'admin_note',
    length: 500,
    nullable: true,
    comment: '관리자 메모. 고객에게 보이지 않는다',
  })
  adminNote: string | null;

  @OneToMany(() => OrderRequestItemEntity, (item) => item.request, {
    cascade: ['insert'],
  })
  items: OrderRequestItemEntity[];

  getRefundAmount(): number {
    return (
      this.productRefundAmount +
      this.koreaShippingRefundAmount +
      this.domesticShippingRefundAmount
    );
  }
}
