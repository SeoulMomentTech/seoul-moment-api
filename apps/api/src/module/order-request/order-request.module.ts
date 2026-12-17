import { RepositoryModule } from '@app/repository/repository.module';
import { Module } from '@nestjs/common';

import { OrderRequestService } from './order-request.service';
import { LogisticsModule } from '../logistics/logistics.module';
import { PaymentModule } from '../payment/payment.module';
import { RefundModule } from '../refund/refund.module';

/** 상품 단위 취소(CN)·반품(RF) 접수. 고객 주문 화면과 관리자 처리가 같이 쓴다 */
@Module({
  imports: [RepositoryModule, RefundModule, LogisticsModule, PaymentModule],
  providers: [OrderRequestService],
  exports: [OrderRequestService],
})
export class OrderRequestModule {}
