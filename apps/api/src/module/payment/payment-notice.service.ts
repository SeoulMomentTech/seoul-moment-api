import { Configuration } from '@app/config/configuration';
import { ExternalGoogleMailService } from '@app/external/google/google-mail.service';
import { ExternalLineMessageService } from '@app/external/line/line-message.service';
import { PaymentEntity } from '@app/repository/entity/payment.entity';
import { UserSnsProvider } from '@app/repository/enum/user-sns.enum';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { UserSnsRepositoryService } from '@app/repository/service/user-sns.repository.service';
import { UserRepositoryService } from '@app/repository/service/user.repository.service';
import { Injectable, Logger } from '@nestjs/common';

import {
  buildPaidLineText,
  buildPaidMail,
  buildPaidMailSubject,
} from './payment-notice.message';

const SENDER = 'SEOUL MOMENT';

/**
 * 결제 완료 알림 — 주문 내역 메일과, LINE 으로 가입한 회원이면 LINE 공식계정 메시지.
 * PG(LINE Pay·ECPay)가 보내는 결제 알림과는 별개다.
 *
 * shortcut: 실패한 알림은 다시 보내지 않고 로그만 남긴다 — 결제는 이미 끝났고 고객은
 * 주문 상세에서 볼 수 있다. 누락이 문제가 되면 발송 이력 테이블과 재시도를 붙인다.
 */
@Injectable()
export class PaymentNoticeService {
  private readonly logger = new Logger(PaymentNoticeService.name);

  constructor(
    private readonly orderRepositoryService: OrderRepositoryService,
    private readonly userRepositoryService: UserRepositoryService,
    private readonly userSnsRepositoryService: UserSnsRepositoryService,
    private readonly mailService: ExternalGoogleMailService,
    private readonly lineMessageService: ExternalLineMessageService,
  ) {}

  /**
   * 던지지 않는다 — 알림이 실패해도 결제 확정은 그대로여야 한다.
   * payment 는 방금 확정된 시도다 (한 주문에 PAID 시도가 둘일 수 있어 다시 조회하지 않는다)
   */
  async notifyPaid(orderId: number, payment: PaymentEntity): Promise<void> {
    try {
      const found = await this.orderRepositoryService.findById(orderId);
      const order =
        found &&
        (await this.orderRepositoryService.findDetailByIdAndUserId(
          orderId,
          found.userId,
        ));

      if (!order) {
        return;
      }

      const [user, sns] = await Promise.all([
        this.userRepositoryService.findUserById(order.userId),
        this.userSnsRepositoryService.findByUserId(order.userId),
      ]);
      const storefront = Configuration.getConfig().STOREFRONT_BASE_URL;

      // 한쪽이 실패해도 다른 쪽은 보낸다
      await Promise.all([
        user?.email
          ? this.mailService
              .sendMail(
                user.email,
                SENDER,
                buildPaidMailSubject(order.orderNumber),
                buildPaidMail(order, payment, storefront),
                [],
                null,
              )
              .catch((error) => this.warn('mail', orderId, error))
          : null,
        sns?.provider === UserSnsProvider.LINE
          ? this.lineMessageService
              .pushText(
                sns.providerUserId,
                buildPaidLineText(order, payment, storefront),
              )
              .catch((error) => this.warn('line', orderId, error))
          : null,
      ]);
    } catch (error) {
      this.warn('load', orderId, error);
    }
  }

  private warn(step: string, orderId: number, error: unknown) {
    this.logger.error(
      `paid notice failed (${step}): orderId=${orderId} ${error}`,
    );
  }
}
