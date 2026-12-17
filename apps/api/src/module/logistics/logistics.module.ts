import { CacheModule } from '@app/cache/cache.module';
import { ExternalEcpayModule } from '@app/external/ecpay/ecpay.module';
import { RepositoryModule } from '@app/repository/repository.module';
import { Module } from '@nestjs/common';

import { CvsStoreService } from './cvs-store.service';
import { LogisticsBatchService } from './logistics-batch.service';
import { LogisticsSettlementService } from './logistics-settlement.service';
import { LogisticsStatusService } from './logistics-status.service';
import { LogisticsCallbackController } from './logistics.callback.controller';
import { LogisticsController } from './logistics.controller';
import { ParcelLogisticsService } from './parcel-logistics.service';
import { ParcelProgressService } from './parcel-progress.service';
import { PurchaseConfirmService } from './purchase-confirm.service';

/**
 * 물류 (ECPay). 편의점 매장 선택과, 관리자 화면·상태 알림이 같이 쓰는 박스 규칙.
 * 접수·출력은 admin/logistics 에 있다.
 */
@Module({
  imports: [CacheModule, RepositoryModule, ExternalEcpayModule],
  controllers: [LogisticsController, LogisticsCallbackController],
  providers: [
    CvsStoreService,
    ParcelProgressService,
    ParcelLogisticsService,
    LogisticsSettlementService,
    LogisticsStatusService,
    LogisticsBatchService,
    PurchaseConfirmService,
  ],
  exports: [
    CvsStoreService,
    ParcelProgressService,
    ParcelLogisticsService,
    LogisticsSettlementService,
    LogisticsBatchService,
    PurchaseConfirmService,
  ],
})
export class LogisticsModule {}
