import { OrderEventType } from '@app/repository/enum/order.enum';
import { getConfirmCutoff } from '@app/repository/helper/order-quantity.helper';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { Injectable, Logger } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

/** 수령 다음 날부터 7일이 지난 상품을 자동으로 구매확정한다. 고객이 누르는 버튼은 없다 */
@Injectable()
export class PurchaseConfirmService {
  private readonly logger = new Logger(PurchaseConfirmService.name);

  constructor(
    private readonly orderRepositoryService: OrderRepositoryService,
  ) {}

  async confirmDue(now: Date = new Date()): Promise<void> {
    const orderIds = await this.orderRepositoryService.findOrderIdsToConfirm(
      getConfirmCutoff(now),
    );

    for (const orderId of orderIds) {
      await this.confirm(orderId, now).catch((error) =>
        this.logger.error(`confirm failed: orderId=${orderId} ${error}`),
      );
    }
  }

  /** 주문을 잠그고 다시 계산한다 — 그사이 반품을 접수했으면 그 수량은 확정하지 않는다 */
  @Transactional()
  private async confirm(orderId: number, now: Date) {
    await this.orderRepositoryService.findByIdForUpdate(orderId);

    const confirmed = await this.orderRepositoryService.confirmItems(
      orderId,
      getConfirmCutoff(now),
      now,
    );

    if (confirmed.length > 0) {
      await this.orderRepositoryService.saveEvents([
        {
          orderId,
          type: OrderEventType.PURCHASE_CONFIRMED,
          adminId: null,
          userId: null,
          message: confirmed
            .map((x) => `${x.orderItemId}×${x.quantity}`)
            .join(', '),
        },
      ]);
    }
  }
}
