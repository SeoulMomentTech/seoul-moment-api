import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Logger,
  Post,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';

import { LogisticsStatusService } from './logistics-status.service';

/** ECPay 가 부르는 주소 (프론트용 아님). 본문을 DTO 로 받지 않는 이유는 EcpayCallbackController 와 같다 */
@ApiExcludeController()
@Controller('logistics')
export class LogisticsCallbackController {
  private readonly logger = new Logger(LogisticsCallbackController.name);

  constructor(
    private readonly logisticsStatusService: LogisticsStatusService,
  ) {}

  /** ServerReplyURL — 배송 상태 알림 (서버→서버) */
  @Post('status')
  @HttpCode(HttpStatus.OK)
  @Header('Content-Type', 'text/plain; charset=utf-8')
  async handleStatus(@Body() body: Record<string, string>): Promise<string> {
    try {
      return await this.logisticsStatusService.handleNotify(body);
    } catch (error) {
      this.logger.error(`ECPay logistics notify failed: ${error}`);

      return '0|Error';
    }
  }
}
