import { HttpRequestModule } from '@app/http/http.module';
import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';

import { ExternalLineAuthService } from './line-auth.service';
import { ExternalLineMessageService } from './line-message.service';

@Module({
  imports: [HttpRequestModule, HttpModule.register({ timeout: 10_000 })],
  providers: [ExternalLineAuthService, ExternalLineMessageService],
  exports: [ExternalLineAuthService, ExternalLineMessageService],
})
export class ExternalLineModule {}
