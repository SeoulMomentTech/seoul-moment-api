import { Configuration } from '@app/config/configuration';
import { SupportEnv } from '@app/config/enum/config.enum';
import { INestApplication } from '@nestjs/common';
import { Application } from 'express';
import type { IncomingMessage } from 'http';
import morgan from 'morgan';
import morganBody from 'morgan-body';

import { LoggerService } from './logger.service';

enum HttpDataType {
  REQUEST_BODY = 'Request Body',
  REQUEST = 'Request',
  RESPONSE_BODY = 'Response Body',
  RESPONSE = 'Response',
  HTTP = 'http',
}

function isSkipUrl(req: IncomingMessage): boolean {
  if (req.url === '/metrics' || req.url === '/favicon.ico') {
    return true;
  }

  // AI 상담은 유저가 주문번호·전화번호·주소를 자유 텍스트로 입력하므로
  // body 를 로그에 남기지 않는다. 필요한 지표는 서비스에서 구조화 로그로 남긴다.
  if (req.url?.startsWith('/ai-consult')) {
    return true;
  }

  // ECPay 배송 알림은 받는 분 이름·전화·주소를 담고 있다
  return !!req.url?.startsWith('/logistics/status');
}

function convertBodyMessage(message: string) {
  const cleanedMessage = message
    .replace('\n', '')
    .replace(`${HttpDataType.REQUEST_BODY}:`, '')
    .replace(`${HttpDataType.RESPONSE_BODY}:`, '')
    .trim();

  // ANSI 색상 코드 제거
  const ansiRegex = /\u001b\[[0-9;]*m/g;
  const cleanMessage = cleanedMessage.replace(ansiRegex, '');

  try {
    return JSON.parse(cleanMessage);
  } catch {
    // JSON이 아닌 경우 원본 문자열 반환
    return cleanMessage;
  }
}

/* eslint-disable max-lines-per-function */
function morganSetting(app: INestApplication<any>) {
  const logger = app.get(LoggerService);
  const isProd = Configuration.getConfig().NODE_ENV === SupportEnv.PROD;

  // Request line 로깅 (morgan 사용)
  app.use(
    morgan(
      ':method :url at :date[web] IP: :remote-addr User Agent: :user-agent',
      {
        stream: {
          write: (message: string) => {
            // ANSI 코드 제거 후 로깅
            const ansiRegex = /\u001b\[[0-9;]*m/g;
            const cleanMessage = message.replace(ansiRegex, '');
            logger.info(`Request: ${cleanMessage.trim()}`);
            return true;
          },
        },
        skip: isSkipUrl,
      },
    ),
  );

  // Request/Response body 로깅 (morgan-body 사용)
  //
  // 응답 본문 로깅은 morgan-body 가 res.send 를 가로채 본문 전체를 응답 객체에
  // 붙들어 두고, 1000자로 잘라내기 전에 payload 를 통째로 JSON.stringify 한다.
  // 목록 API 처럼 응답이 큰 요청이 몰리면 이 순간 할당이 힙을 밀어올려
  // prod 컨테이너가 OOM(exit 137)으로 죽었다. (2026-08-31 장애)
  // prod 에서만 끄고, dev/local/test 는 디버깅 편의를 위해 그대로 둔다.
  morganBody(app.getHttpAdapter().getInstance() as Application, {
    noColors: false, // 컬러 유지
    prettify: false,
    logReqDateTime: false, // request line은 이미 morgan으로 처리
    logReqUserAgent: false,
    logResponseBody: !isProd,
    maxBodyLength: isProd ? 500 : 1000,

    skip(_req: IncomingMessage) {
      return isSkipUrl(_req);
    },

    stream: {
      write: (message: string) => {
        let convertMessage: Record<string, any>;
        let bodyType: string;

        try {
          if (message.includes(HttpDataType.REQUEST_BODY)) {
            convertMessage = convertBodyMessage(message);
            bodyType = HttpDataType.REQUEST_BODY;

            logger.info(`${bodyType}: ${JSON.stringify(convertMessage)}`);
          } else if (message.includes(HttpDataType.RESPONSE_BODY)) {
            convertMessage = convertBodyMessage(message);
            bodyType = HttpDataType.RESPONSE_BODY;

            logger.info(`${bodyType}: ${JSON.stringify(convertMessage)}`);
          } else {
            // Response status 등의 기타 메시지
            const ansiRegex = /\u001b\[[0-9;]*m/g;
            const cleanMessage = message.replace(ansiRegex, '');
            logger.info(cleanMessage.trim());
          }
        } catch {
          logger.info(message);
        }

        return true;
      },
    },
  });
}

export default morganSetting;
/* eslint-enable max-lines-per-function */
