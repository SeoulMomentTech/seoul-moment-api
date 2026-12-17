import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

import { ExternalEcpayInvoiceService } from './ecpay-invoice.service';
import { ExternalEcpayLogisticsService } from './ecpay-logistics.service';
import { ExternalEcpayService } from './ecpay.service';

@Module({
  imports: [HttpModule.register({ timeout: 10_000 })],
  providers: [
    ExternalEcpayService,
    ExternalEcpayInvoiceService,
    ExternalEcpayLogisticsService,
  ],
  exports: [
    ExternalEcpayService,
    ExternalEcpayInvoiceService,
    ExternalEcpayLogisticsService,
  ],
})
export class ExternalEcpayModule {}
