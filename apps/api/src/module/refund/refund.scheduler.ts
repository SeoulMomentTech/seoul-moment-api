import { RedisKey } from '@app/cache/cache.dto';
import { CacheService } from '@app/cache/cache.service';
import { Configuration } from '@app/config/configuration';
import { SupportEnv } from '@app/config/enum/config.enum';
import { Injectable } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';

import { RefundService } from './refund.service';

/** 다음 차례(5분) 전에 풀린다. 환불마다 따로 잠그므로 겹쳐 돌아도 두 번 보내지 않는다 */
const LOCK_SECONDS = 240;

/** 승인했지만 PG 에 보내지 못한 환불을 5분마다 다시 보낸다. 테스트 환경에서는 돌리지 않는다 */
@Injectable()
export class RefundScheduler {
  constructor(
    private readonly refundService: RefundService,
    private readonly cacheService: CacheService,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async run() {
    if (Configuration.getConfig().NODE_ENV === SupportEnv.TEST) {
      return;
    }

    const locked = await this.cacheService
      .setIfAbsent(RedisKey.REFUND_RESEND_LOCK, '1', LOCK_SECONDS)
      .catch(() => false);

    if (locked) {
      await this.refundService.resendUnsent();
    }
  }
}
