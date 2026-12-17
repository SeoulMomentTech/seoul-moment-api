import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { OrderRequestItemEntity } from '../entity/order-request-item.entity';
import { OrderRequestEntity } from '../entity/order-request.entity';
import { OrderEntity } from '../entity/order.entity';
import {
  OrderRequestStatus,
  OrderRequestType,
} from '../enum/order-request.enum';

type NewRequest = Pick<
  OrderRequestEntity,
  | 'requestNumber'
  | 'requestKey'
  | 'orderId'
  | 'userId'
  | 'type'
  | 'kind'
  | 'requestedAt'
  | 'productRefundAmount'
  | 'koreaShippingRefundAmount'
  | 'domesticShippingRefundAmount'
> & {
  items: Pick<
    OrderRequestItemEntity,
    'orderItemId' | 'quantity' | 'reason' | 'reasonDetail' | 'isOverdue'
  >[];
};

@Injectable()
export class OrderRequestRepositoryService {
  constructor(
    @InjectRepository(OrderRequestEntity)
    private readonly requestRepository: Repository<OrderRequestEntity>,
  ) {}

  async create(request: NewRequest): Promise<OrderRequestEntity> {
    return this.requestRepository.save(this.requestRepository.create(request));
  }

  async existsByNumber(requestNumber: string): Promise<boolean> {
    return this.requestRepository.existsBy({ requestNumber });
  }

  async findById(id: number): Promise<OrderRequestEntity | null> {
    return this.requestRepository.findOne({
      where: { id },
      relations: { items: true },
    });
  }

  async findByKey(
    orderId: number,
    requestKey: string,
  ): Promise<OrderRequestEntity | null> {
    return this.requestRepository.findOne({
      where: { orderId, requestKey },
      relations: { items: true },
    });
  }

  /** 최신순 */
  async findByOrderIds(orderIds: number[]): Promise<OrderRequestEntity[]> {
    return this.requestRepository.find({
      where: { orderId: In(orderIds) },
      relations: { items: true },
      order: { id: 'DESC', items: { orderItemId: 'ASC' } },
    });
  }

  async update(
    id: number,
    fields: Partial<
      Pick<
        OrderRequestEntity,
        | 'status'
        | 'handledAt'
        | 'handledByAdminId'
        | 'adminNote'
        | 'productRefundAmount'
        | 'koreaShippingRefundAmount'
        | 'domesticShippingRefundAmount'
      >
    >,
  ) {
    return this.requestRepository.update({ id }, fields);
  }

  /** 주문 전체가 취소되면 남은 접수는 할 일이 없다 */
  async closeOpen(orderId: number, adminNote: string, now: Date) {
    return this.requestRepository.update(
      { orderId, status: OrderRequestStatus.REQUESTED },
      { status: OrderRequestStatus.CLOSED, adminNote, handledAt: now },
    );
  }

  async findPage(query: {
    type?: OrderRequestType;
    status?: OrderRequestStatus;
    keyword?: string;
    skip: number;
    take: number;
    ascending: boolean;
  }): Promise<[OrderRequestEntity[], number]> {
    const qb = this.requestRepository
      .createQueryBuilder('r')
      .innerJoin(OrderEntity, 'o', 'o.id = r.order_id')
      .leftJoinAndSelect('r.items', 'i');

    if (query.type) {
      qb.andWhere('r.type = :type', { type: query.type });
    }

    if (query.status) {
      qb.andWhere('r.status = :status', { status: query.status });
    }

    if (query.keyword) {
      qb.andWhere(
        `(r.request_number ILIKE :kw OR o.order_number ILIKE :kw OR EXISTS (
           SELECT 1 FROM order_shipping s
           WHERE s.order_id = o.id AND s.recipient_name ILIKE :kw))`,
        { kw: `%${query.keyword.replace(/[%_\\]/g, '\\$&')}%` },
      );
    }

    return qb
      .orderBy('r.id', query.ascending ? 'ASC' : 'DESC')
      .skip(query.skip)
      .take(query.take)
      .getManyAndCount();
  }
}
