import { RedisKey } from '@app/cache/cache.dto';
import { CacheService } from '@app/cache/cache.service';
import { EcpayLogisticsOutcome } from '@app/external/ecpay/ecpay-logistics.dto';
import { ExternalEcpayLogisticsService } from '@app/external/ecpay/ecpay-logistics.service';
import { LogisticsOrderEntity } from '@app/repository/entity/logistics-order.entity';
import { LogisticsOrderStatus } from '@app/repository/enum/logistics.enum';
import { LogisticsRepositoryService } from '@app/repository/service/logistics.repository.service';
import { Injectable, Logger } from '@nestjs/common';

import { LogisticsSettlementService } from './logistics-settlement.service';
import { LogisticsStatusService } from './logistics-status.service';

/** 5분 배치 한 번에 조회할 접수 수 */
const BATCH_SIZE = 20;
const QUERY_INTERVAL_MS = 1_000;
/** ECPay 가 잦은 조회를 403 으로 30분 막는다. 그동안 부르지 않는다 */
const BLOCK_SECONDS = 35 * 60;
/** 이만큼 잇따라 답이 없으면 이번에는 그만 묻는다. 뒤이어 도는 결제 배치가 밀리지 않게 */
const MAX_FAILURES = 3;

/** 알림이 오지 않은 접수를 ECPay 에 물어 맞춘다 */
@Injectable()
export class LogisticsBatchService {
  private readonly logger = new Logger(LogisticsBatchService.name);

  constructor(
    private readonly logisticsRepositoryService: LogisticsRepositoryService,
    private readonly settlementService: LogisticsSettlementService,
    private readonly statusService: LogisticsStatusService,
    private readonly ecpayLogisticsService: ExternalEcpayLogisticsService,
    private readonly cacheService: CacheService,
  ) {}

  async reconcile(now: Date = new Date()): Promise<void> {
    if (await this.cacheService.find(RedisKey.LOGISTICS_QUERY_BLOCK)) {
      return;
    }

    const targets = await this.logisticsRepositoryService.findToCheck(
      now,
      BATCH_SIZE,
    );

    let failures = 0;

    for (const row of targets) {
      // 실패해도 같은 접수만 계속 묻지 않게 먼저 적는다
      await this.logisticsRepositoryService.update(row.id, { checkedAt: now });

      const outcome = await this.check(row).catch(
        (error): EcpayLogisticsOutcome => {
          this.logger.error(`Logistics check ${row.id} failed: ${error}`);

          return { kind: 'unknown', message: String(error) };
        },
      );

      if (outcome.kind === 'unknown' && outcome.message.includes('HTTP 403')) {
        await this.cacheService.set(
          RedisKey.LOGISTICS_QUERY_BLOCK,
          '1',
          BLOCK_SECONDS,
        );

        return;
      }

      failures = outcome.kind === 'unknown' ? failures + 1 : 0;

      if (failures >= MAX_FAILURES) {
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, QUERY_INTERVAL_MS));
    }
  }

  private async check(
    row: LogisticsOrderEntity,
  ): Promise<EcpayLogisticsOutcome> {
    if (row.status === LogisticsOrderStatus.REQUESTED) {
      return this.settlementService.resolve(row);
    }

    const outcome = await this.ecpayLogisticsService.query(
      row.channel,
      row.merchantTradeNo,
      row.merchantId,
    );

    if (outcome.kind !== 'ok') {
      return outcome;
    }

    const { trade } = outcome;

    await this.statusService.fillTrackingNo(row.id, trade.getTrackingNo());

    if (trade.statusCode && trade.statusCode !== row.lastStatusCode) {
      await this.statusService.apply(row.id, {
        code: trade.statusCode,
        message: null,
        occurredAt: new Date(),
        isFromQuery: true,
        logisticsId: trade.logisticsId,
      });
    }

    return outcome;
  }
}
