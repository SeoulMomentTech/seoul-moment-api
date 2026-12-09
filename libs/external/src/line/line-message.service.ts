import { Configuration } from '@app/config/configuration';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { lastValueFrom } from 'rxjs';

const PUSH_URL = 'https://api.line.me/v2/bot/message/push';

/**
 * LINE 공식계정(Messaging API) 발송.
 *
 * 공용 HttpRequestService 는 요청 헤더를 로그에 남겨서 쓰지 않는다 — 채널 액세스 토큰이 찍힌다.
 * 받는 사람은 LINE 로그인과 같은 프로바이더의 userId 여야 하고, 공식계정을 친구로 추가한
 * 사람만 받는다 (아니면 LINE 이 400 으로 거절한다).
 */
@Injectable()
export class ExternalLineMessageService {
  constructor(private readonly httpService: HttpService) {}

  /** 보냈으면 true. 토큰(LINE_MESSAGING_ACCESS_TOKEN)이 비어 있으면 보내지 않고 false */
  async pushText(to: string, text: string): Promise<boolean> {
    const token = Configuration.getConfig().LINE_MESSAGING_ACCESS_TOKEN;

    if (!token) {
      return false;
    }

    try {
      await lastValueFrom(
        this.httpService.post(
          PUSH_URL,
          { to, messages: [{ type: 'text', text }] },
          { headers: { Authorization: `Bearer ${token}` } },
        ),
      );
    } catch (error) {
      // axios 오류 객체에는 Authorization 헤더가 들어 있다 — 상태와 LINE 메시지만 꺼내 던진다
      throw new Error(
        `LINE push failed: ${error?.response?.status ?? ''} ${
          error?.response?.data?.message ?? error?.message ?? ''
        }`.trim(),
      );
    }

    return true;
  }
}
