import { ExternalEcpayModule } from '@app/external/ecpay/ecpay.module';
import { RepositoryModule } from '@app/repository/repository.module';
import { Module } from '@nestjs/common';
import { AdminRoleGuard } from 'apps/api/src/guard/admin-role.guard';

import { AdminCvsStoreService } from './admin.cvs-store.service';
import { AdminLogisticsController } from './admin.logistics.controller';
import { AdminLogisticsService } from './admin.logistics.service';
import { AdminParcelRegistrationService } from './admin.parcel-registration.service';
import { LogisticsModule } from '../../logistics/logistics.module';

/** 관리자 배송 접수 (ECPay): 채널·발송인 설정, 접수, 운송장 출력, 취소, 매장 재지정 */
@Module({
  imports: [RepositoryModule, ExternalEcpayModule, LogisticsModule],
  controllers: [AdminLogisticsController],
  providers: [
    AdminLogisticsService,
    AdminParcelRegistrationService,
    AdminCvsStoreService,
    AdminRoleGuard,
  ],
})
export class AdminLogisticsModule {}
