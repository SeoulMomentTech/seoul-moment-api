import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { OrderParcelEventEntity } from '../entity/order-parcel-event.entity';
import { OrderParcelEntity } from '../entity/order-parcel.entity';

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

  async findByOrderIds(orderIds: number[]): Promise<OrderParcelEntity[]> {
    return this.parcelRepository.find({
      where: { orderId: In(orderIds) },
      relations: { items: true },
      order: { id: 'ASC', items: { orderItemId: 'ASC' } },
    });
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
    events: Pick<
      OrderParcelEventEntity,
      'parcelId' | 'status' | 'occurredAt' | 'adminId' | 'message'
    >[],
  ) {
    return this.parcelEventRepository.insert(
      events.map((event) => ({
        ...event,
        message: event.message?.slice(0, EVENT_MESSAGE_MAX) ?? null,
      })),
    );
  }

  async findEvents(parcelIds: number[]): Promise<OrderParcelEventEntity[]> {
    return this.parcelEventRepository.find({
      where: { parcelId: In(parcelIds) },
      order: { id: 'DESC' },
    });
  }
}
