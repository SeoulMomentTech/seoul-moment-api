import { DatabaseSort } from '@app/common/enum/global.enum';
import { ServiceErrorCode } from '@app/common/exception/dto/exception.dto';
import { ServiceError } from '@app/common/exception/service.error';
import { OrderRequestEntity } from '@app/repository/entity/order-request.entity';
import { RefundEntity } from '@app/repository/entity/refund.entity';
import {
  OrderRequestStatus,
  OrderRequestType,
} from '@app/repository/enum/order-request.enum';
import { OrderEventType, OrderStatus } from '@app/repository/enum/order.enum';
import { OrderRequestRepositoryService } from '@app/repository/service/order-request.repository.service';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { RefundRepositoryService } from '@app/repository/service/refund.repository.service';
import { Injectable } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import {
  GetAdminOrderRequestListRequest,
  GetAdminOrderRequestResponse,
  PostAdminOrderRequestApproveRequest,
} from './admin.order-request.dto';
import { NO_REFUND, fitRefund } from '../../order-request/cancel-refund';
import { OrderRequestService } from '../../order-request/order-request.service';
import { RefundService } from '../../refund/refund.service';

@Injectable()
export class AdminOrderRequestService {
  constructor(
    private readonly orderRequestRepositoryService: OrderRequestRepositoryService,
    private readonly orderRepositoryService: OrderRepositoryService,
    private readonly refundRepositoryService: RefundRepositoryService,
    private readonly orderRequestService: OrderRequestService,
    private readonly refundService: RefundService,
  ) {}

  async getList(
    query: GetAdminOrderRequestListRequest,
  ): Promise<[GetAdminOrderRequestResponse[], number]> {
    const [requests, total] = await this.orderRequestRepositoryService.findPage(
      {
        type: query.type,
        status: query.status,
        keyword: query.search?.trim() || undefined,
        skip: (query.page - 1) * query.count,
        take: query.count,
        ascending: query.sort === DatabaseSort.ASC,
      },
    );

    return [await this.describe(requests), total];
  }

  async approve(
    adminId: number,
    id: number,
    dto: PostAdminOrderRequestApproveRequest,
  ): Promise<GetAdminOrderRequestResponse> {
    const refund = await this.settle(adminId, id, dto);

    if (refund) {
      await this.refundService.sendPrepared(adminId, refund);
    }

    return this.describeOne(id);
  }

  async close(
    adminId: number,
    id: number,
    note: string,
  ): Promise<GetAdminOrderRequestResponse> {
    await this.closeOpen(adminId, id, note.trim());

    return this.describeOne(id);
  }

  @Transactional()
  private async settle(
    adminId: number,
    id: number,
    { refundAmount, note }: PostAdminOrderRequestApproveRequest,
  ): Promise<RefundEntity | null> {
    const { request } = await this.lockOpen(id);
    const estimated = await this.orderRequestService.estimate(request);

    return this.orderRequestService.settle(
      adminId,
      request,
      fitRefund(estimated ?? NO_REFUND, refundAmount),
      note?.trim() || null,
    );
  }

  @Transactional()
  private async closeOpen(adminId: number, id: number, note: string) {
    if (!note) {
      throw new ServiceError('note is required', ServiceErrorCode.BAD_REQUEST);
    }

    const { request, order } = await this.lockOpen(id);
    const requests = await this.orderRequestRepositoryService.findByOrderIds([
      order.id,
    ]);

    await this.orderRequestRepositoryService.update(id, {
      status: OrderRequestStatus.CLOSED,
      handledByAdminId: adminId,
      handledAt: new Date(),
      adminNote: note,
    });
    await this.orderRequestService.log(
      request,
      OrderEventType.REQUEST_CLOSED,
      { adminId, userId: null },
      note,
    );

    // 상품 접수로 주문 전체가 취소 중이었으면 이제 전체 취소가 아니다. 고객이 주문 전체를
    // 따로 취소한 것(접수 시각이 다르다)은 그대로 둔다
    const isByRequest = requests.some(
      (x) =>
        x.type === OrderRequestType.CANCEL &&
        x.requestedAt.getTime() === order.cancellationRequestedAt?.getTime(),
    );

    if (request.type === OrderRequestType.CANCEL && isByRequest) {
      await this.orderRepositoryService.withdrawCancellation(order.id);
    }
  }

  private async lockOpen(id: number) {
    const found = await this.findOrThrow(id);
    const order = await this.orderRepositoryService.findByIdForUpdate(
      found.orderId,
    );
    const request = await this.findOrThrow(id);

    if (
      request.status !== OrderRequestStatus.REQUESTED ||
      order.status !== OrderStatus.PAID
    ) {
      throw new ServiceError(
        `Request ${request.requestNumber} is already handled (status=${request.status}, order=${order.status})`,
        ServiceErrorCode.CONFLICT,
      );
    }

    return { request, order };
  }

  private async findOrThrow(id: number): Promise<OrderRequestEntity> {
    const request = await this.orderRequestRepositoryService.findById(id);

    if (!request) {
      throw new ServiceError(
        `No exist order request ID: ${id}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );
    }

    return request;
  }

  private async describeOne(id: number): Promise<GetAdminOrderRequestResponse> {
    const [response] = await this.describe([await this.findOrThrow(id)]);

    return response;
  }

  private async describe(
    requests: OrderRequestEntity[],
  ): Promise<GetAdminOrderRequestResponse[]> {
    const orders = await this.orderRepositoryService.findWithItemsByIds(
      requests.map((request) => request.orderId),
    );

    return Promise.all(
      requests.map(async (request) =>
        GetAdminOrderRequestResponse.of(
          request,
          orders.find((order) => order.id === request.orderId),
          await this.refundRepositoryService.findAllByOrderId(request.orderId),
          await this.orderRequestService.estimate(request),
        ),
      ),
    );
  }
}
