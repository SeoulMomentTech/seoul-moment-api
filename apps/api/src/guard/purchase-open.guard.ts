import { ServiceErrorCode } from '@app/common/exception/dto/exception.dto';
import { ServiceError } from '@app/common/exception/service.error';
import { Configuration } from '@app/config/configuration';
import { LanguageCode } from '@app/repository/enum/language.enum';
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';

const NOT_OPEN_MESSAGE = new Map<string, string>([
  [LanguageCode.ENGLISH, 'This service is coming soon'],
  [LanguageCode.TAIWAN, '服務準備中'],
]);

/**
 * 결제 오픈 전 — PURCHASE_ALLOWED_EMAILS 의 회원만 구매 흐름을 통과한다. 목록이 비면 모두 통과.
 * 회원 가드(UserOneTimeTokenGuard) 뒤에 둔다 (req.user 가 있어야 한다)
 */
@Injectable()
export class PurchaseOpenGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const allowed = Configuration.getConfig().PURCHASE_ALLOWED_EMAILS;
    const request = context.switchToHttp().getRequest();

    // 저장된 값과 정확히 같아야 한다 — 가입이 대소문자를 구분해서, 소문자로 바꿔 비교하면
    // 대문자만 다른 이메일로 새로 가입한 회원이 통과한다
    if (allowed.length === 0 || allowed.includes(request.user?.email))
      return true;

    throw new ServiceError(
      NOT_OPEN_MESSAGE.get(request.headers['accept-language']) ??
        '서비스 준비중입니다',
      ServiceErrorCode.FORBIDDEN,
    );
  }
}
