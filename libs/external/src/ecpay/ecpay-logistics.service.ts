import { Configuration } from '@app/config/configuration';
import { HttpService } from '@nestjs/axios';
import { Injectable, Logger } from '@nestjs/common';
import { lastValueFrom } from 'rxjs';

import {
  EcpayLogisticsForm,
  EcpayLogisticsOutcome,
  EcpayLogisticsTradeDto,
} from './ecpay-logistics.dto';
import { generateCheckMacValue, verifyCheckMacValue } from './ecpay.check-mac';

const TIMEOUT_MS = 20_000;

interface LogisticsAccount {
  merchantId: string;
  hashKey: string;
  hashIV: string;
}

/**
 * 편의점 C2C 는 C2C 상점, 편의점 B2C 와 우체국은 B2C 상점. B2C 키가 없으면 한 상점을 같이 쓴다.
 * merchantId 를 주면 그 상점 — B2C 키를 나중에 넣어도 앞서 접수한 건을 계속 조회하고 알림을 받는다
 */
function getAccount(subType: string, merchantId?: string): LogisticsAccount {
  const config = Configuration.getConfig();
  const main = {
    merchantId: config.ECPAY_LOGISTICS_MERCHANT_ID,
    hashKey: config.ECPAY_LOGISTICS_HASH_KEY,
    hashIV: config.ECPAY_LOGISTICS_HASH_IV,
  };

  if (!config.ECPAY_LOGISTICS_B2C_MERCHANT_ID) {
    return main;
  }

  const b2c = {
    merchantId: config.ECPAY_LOGISTICS_B2C_MERCHANT_ID,
    hashKey: config.ECPAY_LOGISTICS_B2C_HASH_KEY,
    hashIV: config.ECPAY_LOGISTICS_B2C_HASH_IV,
  };

  return (
    [main, b2c].find((account) => account.merchantId === merchantId) ??
    (subType.endsWith('C2C') ? main : b2c)
  );
}

/** ECPay 물류 (綠界 物流整合 API). CheckMacValue 는 결제와 달리 MD5 다 */
@Injectable()
export class ExternalEcpayLogisticsService {
  private readonly logger = new Logger(ExternalEcpayLogisticsService.name);

  constructor(private readonly httpService: HttpService) {}

  getMerchantId(subType: string): string {
    return getAccount(subType).merchantId;
  }

  /** 접수 (developers.ecpay.com.tw/8809 편의점 · 7414 우체국) */
  async create(
    subType: string,
    fields: Record<string, string>,
  ): Promise<EcpayLogisticsOutcome> {
    const body = await this.post('/Express/Create', subType, fields);

    // '1|key=value&…' 성공, '0|사유' 거절
    return this.toOutcome(subType, body, body.startsWith('1|') ? 2 : -1);
  }

  /**
   * 접수 조회 (7418). 성공하면 접두사 없이 key=value 만 온다. 거래번호를 모르면 거절로 온다.
   * 자주 부르면 403 과 함께 30분 막힌다.
   */
  async query(
    subType: string,
    merchantTradeNo: string,
    merchantId: string,
  ): Promise<EcpayLogisticsOutcome> {
    // 접수한 상점의 키가 없으면 다른 상점에서 찾게 돼 없는 거래라고 나온다
    if (getAccount(subType, merchantId).merchantId !== merchantId) {
      return { kind: 'unknown', message: 'merchant changed' };
    }

    const body = await this.post(
      '/Helper/QueryLogisticsTradeInfo/V5',
      subType,
      {
        MerchantID: merchantId,
        MerchantTradeNo: merchantTradeNo,
        TimeStamp: String(Math.floor(Date.now() / 1000)),
      },
    );

    return this.toOutcome(
      subType,
      body,
      body.includes('AllPayLogisticsID=') ? 0 : -1,
    );
  }

  /** 7-ELEVEN C2C 접수 취소 (7412). 접수한 상점(MerchantID)으로 보낸다. 다른 채널은 취소 API 가 없다 */
  async cancel(
    subType: string,
    fields: Record<string, string>,
  ): Promise<EcpayLogisticsOutcome> {
    return this.command('/Express/CancelC2COrder', subType, fields);
  }

  /** 수령 매장 변경. C2C(8907)와 B2C(7410)의 API 가 다르다 */
  async updateStore(
    subType: string,
    storeId: string,
    fields: Record<string, string>,
  ): Promise<EcpayLogisticsOutcome> {
    return subType.endsWith('C2C')
      ? this.command('/Express/UpdateStoreInfo', subType, {
          ...fields,
          StoreType: '01',
          ReceiverStoreID: storeId,
        })
      : this.command('/Helper/UpdateShipmentInfo', subType, {
          MerchantID: fields.MerchantID,
          AllPayLogisticsID: fields.AllPayLogisticsID,
          ReceiverStoreID: storeId,
        });
  }

  /** 운송장 출력 form (7406 · 8848 · 8875). 관리자 브라우저가 새 창으로 보낸다 */
  buildForm(
    path: string,
    subType: string,
    fields: Record<string, string>,
  ): EcpayLogisticsForm {
    return {
      action: `${Configuration.getConfig().ECPAY_LOGISTICS_URL}${path}`,
      fields: this.sign(subType, fields),
    };
  }

  verify(subType: string, params: Record<string, string>): boolean {
    const { merchantId, hashKey, hashIV } = getAccount(
      subType,
      params.MerchantID,
    );

    return (
      !!hashKey &&
      params.MerchantID === merchantId &&
      verifyCheckMacValue(params, hashKey, hashIV, 'md5')
    );
  }

  /** '1|OK' 만 성공이다 */
  private async command(
    path: string,
    subType: string,
    fields: Record<string, string>,
  ): Promise<EcpayLogisticsOutcome> {
    const body = await this.post(path, subType, fields);

    return body.trim() === '1|OK'
      ? { kind: 'ok', trade: EcpayLogisticsTradeDto.from({}) }
      : this.toOutcome(subType, body, -1);
  }

  /** payloadAt 은 key=value 가 시작하는 위치. 성공 응답이 아니면 -1 */
  private toOutcome(
    subType: string,
    body: string,
    payloadAt: number,
  ): EcpayLogisticsOutcome {
    if (payloadAt < 0) {
      return body.startsWith('0|')
        ? { kind: 'rejected', message: body.slice(2).trim().slice(0, 255) }
        : { kind: 'unknown', message: body.slice(0, 200) };
    }

    const fields = Object.fromEntries(
      new URLSearchParams(body.slice(payloadAt)),
    );
    const trade = EcpayLogisticsTradeDto.from(fields);

    return trade.logisticsId && this.verify(subType, fields)
      ? { kind: 'ok', trade }
      : { kind: 'unknown', message: 'CheckMacValue mismatch' };
  }

  private sign(
    subType: string,
    fields: Record<string, string>,
  ): Record<string, string> {
    const { merchantId, hashKey, hashIV } = getAccount(
      subType,
      fields.MerchantID,
    );
    const params = { MerchantID: merchantId, ...fields };

    return {
      ...params,
      CheckMacValue: generateCheckMacValue(params, hashKey, hashIV, 'md5'),
    };
  }

  /** 응답 원문을 돌려준다. 못 받았으면 빈 문자열이 아니라 사유를 돌려줘 unknown 이 되게 한다 */
  private async post(
    path: string,
    subType: string,
    fields: Record<string, string>,
  ): Promise<string> {
    try {
      const { status, data } = await lastValueFrom(
        this.httpService.post<string>(
          `${Configuration.getConfig().ECPAY_LOGISTICS_URL}${path}`,
          new URLSearchParams(this.sign(subType, fields)).toString(),
          {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            responseType: 'text',
            transformResponse: [(raw: string) => raw],
            // 없는 거래를 조회하면 500 에 '0|사유' 를 담아 준다
            validateStatus: () => true,
            timeout: TIMEOUT_MS,
          },
        ),
      );
      const body = String(data ?? '');

      return /^[01]\|/.test(body) || status === 200
        ? body
        : `HTTP ${status}${status === 403 ? ' (ECPay 호출 제한 — 30분 뒤 다시)' : ''}`;
    } catch (error) {
      this.logger.error(`ECPay logistics ${path} failed: ${error}`);

      return `network error: ${error}`;
    }
  }
}
