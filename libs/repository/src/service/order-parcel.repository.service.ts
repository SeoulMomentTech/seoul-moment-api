import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Repository } from 'typeorm';

import { OrderParcelEventEntity } from '../entity/order-parcel-event.entity';
import { OrderParcelEntity } from '../entity/order-parcel.entity';
import { OrderEntity } from '../entity/order.entity';
import { ParcelRegistrationFilter } from '../enum/logistics.enum';
import { DeliveryStage, OrderStatus } from '../enum/order.enum';
import { PROBLEM_PARCEL_STATUSES } from '../helper/parcel-status.helper';

/** order_parcel_event.message 칸 길이 */
const EVENT_MESSAGE_MAX = 500;

@Injectable()
export class OrderParcelRepositoryService {
  constructor(
    @InjectRepository(OrderParcelEntity)
    private readonly parcelRepository: Repository<OrderParcelEntity>,
    @InjectRepository(OrderParcelEventEntity)
    private readonly parcelEventRepository: Repository<OrderParcelEventEntity>,
  ) {}

  /** 상품 배정(items)도 같이 저장한다 */
  async create(
    parcel: Pick<OrderParcelEntity, 'orderId' | 'status' | 'deliveryStage'> & {
      items: { orderItemId: number; quantity: number }[];
    },
  ): Promise<OrderParcelEntity> {
    return this.parcelRepository.save(this.parcelRepository.create(parcel));
  }

  async findByIds(ids: number[]): Promise<OrderParcelEntity[]> {
    return this.parcelRepository.find({
      where: { id: In(ids) },
      relations: { items: true },
      order: { id: 'ASC' },
    });
  }

  async exists(id: number): Promise<boolean> {
    return this.parcelRepository.existsBy({ id });
  }

  async findByOrderIds(orderIds: number[]): Promise<OrderParcelEntity[]> {
    return this.parcelRepository.find({
      where: { orderId: In(orderIds) },
      relations: { items: true },
      order: { id: 'ASC', items: { orderItemId: 'ASC' } },
    });
  }

  /**
   * 관리자 배송 접수 화면 목록. 취소 접수된 주문의 접수 전 박스는 접수할 수 없어 빼 둔다.
   * 이미 접수한 박스는 주문이 취소·환불돼도 보여 준다 (접수를 취소해야 한다).
   */
  async findRegistrationPage(query: {
    filter: ParcelRegistrationFilter;
    deliveryStage?: DeliveryStage;
    keyword?: string;
    skip: number;
    take: number;
    ascending: boolean;
  }): Promise<[OrderParcelEntity[], number]> {
    const active = (statuses: string) => `EXISTS (
      SELECT 1 FROM logistics_order lo
      WHERE lo.parcel_id = p.id AND lo.delete_date IS NULL AND lo.status IN (${statuses}))`;
    const conditions: Record<ParcelRegistrationFilter, string> = {
      TO_REGISTER: `o.status = :paid AND p.delivery_stage NOT IN (:...handedOver) AND o.cancellation_requested_at IS NULL AND NOT ${active(`'CREATED'`)}`,
      REGISTERED: `p.delivery_stage NOT IN (:...handedOver) AND ${active(`'CREATED'`)}`,
      PROBLEM: 'o.status = :paid AND p.status IN (:...problems)',
    };
    const qb = this.parcelRepository
      .createQueryBuilder('p')
      .innerJoin(OrderEntity, 'o', 'o.id = p.order_id')
      .leftJoinAndSelect('p.items', 'i')
      .where(conditions[query.filter], {
        paid: OrderStatus.PAID,
        handedOver: [DeliveryStage.LOCAL_DELIVERY, DeliveryStage.DELIVERED],
        problems: PROBLEM_PARCEL_STATUSES,
      });

    if (query.deliveryStage) {
      qb.andWhere('p.delivery_stage = :stage', { stage: query.deliveryStage });
    }

    if (query.keyword) {
      qb.andWhere(
        `(o.order_number ILIKE :kw OR p.tracking_no ILIKE :kw OR EXISTS (
           SELECT 1 FROM order_shipping s
           WHERE s.order_id = o.id AND s.recipient_name ILIKE :kw))`,
        { kw: `%${query.keyword.replace(/[%_\\]/g, '\\$&')}%` },
      );
    }

    return qb
      .orderBy('p.id', query.ascending ? 'ASC' : 'DESC')
      .skip(query.skip)
      .take(query.take)
      .getManyAndCount();
  }

  async update(
    id: number,
    fields: Partial<
      Pick<
        OrderParcelEntity,
        | 'status'
        | 'deliveryStage'
        | 'handedOverAt'
        | 'deliveredAt'
        | 'carrier'
        | 'trackingNo'
        | 'isConfirmationHeld'
      >
    >,
  ) {
    return this.parcelRepository.update({ id }, fields);
  }

  /** 잘못 만든 박스도 이력은 남긴다 */
  async remove(id: number) {
    return this.parcelRepository.softDelete({ id });
  }

  async saveEvents(
    events: (Pick<
      OrderParcelEventEntity,
      'parcelId' | 'status' | 'occurredAt' | 'adminId' | 'message'
    > &
      Partial<
        Pick<
          OrderParcelEventEntity,
          'logisticsOrderId' | 'logisticsCode' | 'isApplied'
        >
      >)[],
  ) {
    return this.parcelEventRepository.insert(
      events.map((event) => ({
        ...event,
        message: event.message?.slice(0, EVENT_MESSAGE_MAX) ?? null,
      })),
    );
  }

  /** 이미 저장한 물류 알림인지. ECPay 는 1|OK 를 못 받으면 같은 알림을 다시 보낸다 */
  async hasLogisticsEvent(
    logisticsOrderId: number,
    logisticsCode: string,
    occurredAt: Date,
  ): Promise<boolean> {
    return this.parcelEventRepository.existsBy({
      logisticsOrderId,
      logisticsCode,
      occurredAt,
    });
  }

  /** 관리자가 적은 운송장은 덮지 않는다 */
  async fillTrackingNo(id: number, trackingNo: string | null) {
    if (trackingNo) {
      await this.parcelRepository.update(
        { id, trackingNo: IsNull() },
        { trackingNo },
      );
    }
  }

  async findEvents(parcelIds: number[]): Promise<OrderParcelEventEntity[]> {
    return this.parcelEventRepository.find({
      where: { parcelId: In(parcelIds) },
      order: { id: 'DESC' },
    });
  }
}
