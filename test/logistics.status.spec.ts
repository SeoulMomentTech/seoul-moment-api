import { RedisKey } from '@app/cache/cache.dto';
import { CacheService } from '@app/cache/cache.service';
import { LogisticsOrderEntity } from '@app/repository/entity/logistics-order.entity';
import { LogisticsChannel } from '@app/repository/enum/logistics.enum';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { BaseEntity, DataSource } from 'typeorm';

import { AdminApi, SENDER, createAdminApi } from './setup/admin-order.helper';
import { clearTokenCache, getAdminToken } from './setup/auth.helper';
import { getDataSource, truncateTables } from './setup/db.helper';
import {
  createdReply,
  mockEcpayLogistics,
  queryReply,
  signLogistics,
} from './setup/ecpay-logistics.mock';
import {
  CVS_SHIPPING,
  HOME_SHIPPING,
  ORDER_TABLES,
  SeedOrder,
} from './setup/order.helper';
import { closeTestApp, getTestApp } from './setup/test-app';
import { LogisticsBatchService } from '../apps/api/src/module/logistics/logistics-batch.service';

const FAMI_SHIPPING = { ...CVS_SHIPPING, cvsLogisticsSubType: 'FAMIC2C' };
const HOUR = 3_600_000;

describe('ECPay 배송 상태 알림 (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let admin: AdminApi;

  beforeAll(async () => {
    app = await getTestApp();
    dataSource = getDataSource(app);
    clearTokenCache();
    admin = createAdminApi(app, await getAdminToken(app));
  }, 60_000);

  beforeEach(async () => {
    await admin.setting({
      ...SENDER,
      enabledChannels: ['UNIMARTC2C', 'UNIMART', 'FAMIC2C', 'POST'],
    });
    mockEcpayLogistics(app, { '/Express/Create': createdReply });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await app.get(CacheService).del(RedisKey.LOGISTICS_QUERY_BLOCK);
    await truncateTables(dataSource, ORDER_TABLES);
  });

  afterAll(async () => {
    await closeTestApp();
  });

  async function registered(channel = 'UNIMARTC2C', options: SeedOrder = {}) {
    const ids = await admin.parcelOf(options);

    await admin.register(ids.parcelId, channel);

    return { ...ids, row: await rowOf(ids.parcelId) };
  }

  async function rowOf(parcelId: number): Promise<LogisticsOrderEntity> {
    const [row] = await dataSource
      .getRepository(LogisticsOrderEntity)
      .find({ where: { parcelId }, order: { id: 'DESC' } });

    return row;
  }

  /** 대만 시각 '2026/12/17 HH:mm:ss' 로 알림을 보낸다 */
  function notify(
    row: Omit<LogisticsOrderEntity, keyof BaseEntity>,
    code: string,
    time: string,
    tamper: Record<string, string> = {},
  ) {
    const body = signLogistics({
      MerchantID: row.merchantId,
      MerchantTradeNo: row.merchantTradeNo,
      RtnCode: code,
      RtnMsg: `狀態${code}`,
      AllPayLogisticsID: row.logisticsId ?? '5550001',
      LogisticsType: row.channel === LogisticsChannel.POST ? 'HOME' : 'CVS',
      LogisticsSubType: row.channel,
      GoodsAmount: String(row.goodsAmount),
      UpdateStatusDate: `2026/12/1${time}`,
      ReceiverName: '李佳蓉',
      ReceiverCellPhone: '0912345678',
      CVSPaymentNo: 'C5550001',
      CVSValidationNo: '7777',
      BookingNote: '',
    });

    return request(app.getHttpServer())
      .post('/logistics/status')
      .type('form')
      .send({ ...body, ...tamper });
  }

  async function parcelOf(orderId: number) {
    const data = await admin.detail(orderId);

    return {
      stage: data.order.deliveryStage,
      parcel: data.order.parcels[0],
      events: data.delivery.parcelEvents,
      registration: data.delivery.parcelLogistics[0].registration,
    };
  }

  it('2073 → 2067 → 늦게 온 2073: 수령 완료를 유지하고 과거 알림은 이력에만 남긴다', async () => {
    // Given
    const { orderId, row } = await registered();

    // When
    const ack = await notify(row, '2073', '5 10:00:00').expect(200);

    expect(ack.text).toBe('1|OK');
    expect(ack.headers['content-type']).toMatch(/^text\/plain/);
    expect((await parcelOf(orderId)).parcel.status).toBe('READY_FOR_PICKUP');

    await notify(row, '2067', '5 18:30:00').expect(200, '1|OK');
    await notify(row, '2073', '5 11:00:00').expect(200, '1|OK');

    // Then - 수령 시각은 ECPay 가 알려 준 대만 시각이다
    const { parcel, stage, events, registration } = await parcelOf(orderId);

    expect(stage).toBe('DELIVERED');
    expect(parcel).toMatchObject({
      status: 'DELIVERED',
      deliveredAt: '2026-12-15T10:30:00.000Z',
    });
    expect(events[0]).toMatchObject({
      status: 'READY_FOR_PICKUP',
      logisticsCode: '2073',
      isApplied: false,
      adminId: null,
      message: '狀態2073',
    });
    expect(registration).toMatchObject({
      lastStatusCode: '2067',
      lastStatusMessage: '狀態2067',
      lastStatusAt: '2026-12-15T10:30:00.000Z',
    });
  });

  it('2067 → 2053: 매장이 잘못 찍은 수령을 되돌리고 수령일을 지운다', async () => {
    // Given
    const { orderId, row } = await registered();

    await notify(row, '2067', '5 18:30:00');

    // When
    await notify(row, '2053', '5 19:00:00').expect(200, '1|OK');

    // Then
    const { parcel, stage } = await parcelOf(orderId);

    expect(stage).toBe('LOCAL_DELIVERY');
    expect(parcel).toMatchObject({
      status: 'DELIVERY_EXCEPTION',
      deliveredAt: null,
    });
  });

  it.each([
    ['FAMIC2C', FAMI_SHIPPING, ['3018', '3020'], 'PICKUP_EXPIRED'],
    ['POST', HOME_SHIPPING, ['3301', '3313', '3312', '3308'], 'DELIVERED'],
    ['UNIMART', CVS_SHIPPING, ['2030', '2037'], 'STORE_RESELECTION'],
  ])(
    '%s 의 코드를 순서대로 반영한다',
    async (channel, shipping, codes, last) => {
      // Given
      const { orderId, row } = await registered(channel, { shipping });

      // When
      for (const [i, code] of codes.entries()) {
        await notify(row, code, `5 1${i}:00:00`).expect(200, '1|OK');
      }

      // Then
      const { parcel, events } = await parcelOf(orderId);

      expect(parcel.status).toBe(last);
      expect(events.filter((x) => x.isApplied && x.logisticsCode)).toHaveLength(
        codes.length,
      );
    },
  );

  it('받은 뒤 관리자가 적은 파손은 늦은 알림이 지우지 않고, 모르던 수령일만 채운다', async () => {
    // Given
    const { orderId, parcelId, row } = await registered();

    await admin.setStatus(parcelId, 'DELIVERED');
    await admin.setStatus(parcelId, 'PACKAGE_DAMAGED');

    // When - 매장 도착과 수령 알림이 뒤늦게 온다
    await notify(row, '2073', '5 10:00:00').expect(200);
    await notify(row, '2067', '5 18:30:00').expect(200);

    // Then
    const { stage, parcel } = await parcelOf(orderId);

    expect(stage).toBe('DELIVERED');
    expect(parcel).toMatchObject({
      status: 'PACKAGE_DAMAGED',
      deliveredAt: '2026-12-15T10:30:00.000Z',
    });
  });

  it('관리자가 먼저 배송 이상으로 바꾼 박스도 매장의 수령 취소(2053)를 받으면 수령일을 지운다', async () => {
    const { orderId, parcelId, row } = await registered();

    await notify(row, '2067', '5 18:30:00').expect(200);
    await admin.setStatus(parcelId, 'DELIVERY_EXCEPTION');
    expect((await parcelOf(orderId)).stage).toBe('DELIVERED');

    await notify(row, '2053', '5 19:00:00').expect(200);

    const { stage, parcel } = await parcelOf(orderId);

    expect(stage).toBe('LOCAL_DELIVERY');
    expect(parcel).toMatchObject({
      status: 'DELIVERY_EXCEPTION',
      deliveredAt: null,
    });
  });

  it('박스 2개 중 하나만 수령하면 주문은 배송 중이다', async () => {
    // Given
    const { orderId, row } = await registered('UNIMARTC2C', {
      lines: [{ quantity: 2 }],
    });

    await dataSource.query(`UPDATE order_parcel_item SET quantity = 1`);

    const [{ id: orderItemId }] = await dataSource.query(
      `SELECT id FROM order_item WHERE order_id = $1`,
      [orderId],
    );
    const second = await admin.addParcel(orderId, [
      { orderItemId, quantity: 1 },
    ]);

    await admin.register(second);

    // When
    await notify(row, '2067', '5 10:00:00');
    await notify(await rowOf(second), '2073', '5 10:00:00');

    // Then
    const { order } = await admin.detail(orderId);

    expect(order.deliveryStage).toBe('LOCAL_DELIVERY');
    expect(order.parcels.map((x) => x.status)).toEqual([
      'DELIVERED',
      'READY_FOR_PICKUP',
    ]);
  });

  it('상태표에 없는 코드는 원본만 남기고 화면은 그대로다', async () => {
    // Given
    const { orderId, row } = await registered();

    await notify(row, '2073', '5 10:00:00');

    // When
    await notify(row, '2105', '5 11:00:00').expect(200, '1|OK');

    // Then
    const { parcel, events, registration } = await parcelOf(orderId);

    expect(parcel.status).toBe('READY_FOR_PICKUP');
    expect(events[0]).toMatchObject({
      logisticsCode: '2105',
      isApplied: false,
    });
    expect(registration.lastStatusCode).toBe('2105');
  });

  it('서명·물류 ID·거래번호가 다르면 1|OK 를 주지 않고 저장도 하지 않는다', async () => {
    // Given
    const { orderId, row } = await registered();
    const before = (await parcelOf(orderId)).events.length;

    // When
    const replies = [
      await notify(row, '2073', '5 10:00:00', { RtnCode: '2067' }),
      await notify({ ...row, logisticsId: '999' }, '2067', '5 10:00:00'),
      await notify({ ...row, merchantTradeNo: 'L0X0' }, '2067', '5 10:00:00'),
      await request(app.getHttpServer()).post('/logistics/status').send(),
      await request(app.getHttpServer())
        .post('/logistics/status')
        .send({ MerchantTradeNo: { $ne: 1 } }),
    ];

    // Then
    for (const reply of replies) {
      expect(reply.status).toBe(200);
      expect(reply.text).toMatch(/^0\|/);
    }

    expect((await parcelOf(orderId)).events).toHaveLength(before);
  });

  it('같은 알림이 동시에 여러 번 와도 한 번만 저장한다', async () => {
    // Given
    const { orderId, row } = await registered();

    // When
    const replies = await Promise.all(
      Array.from({ length: 4 }, () => notify(row, '2073', '5 10:00:00')),
    );

    // Then
    expect(replies.map((x) => x.text)).toEqual(Array(4).fill('1|OK'));
    expect(
      (await parcelOf(orderId)).events.filter((x) => x.logisticsCode),
    ).toHaveLength(1);
  });

  it('한국에서 오는 중인 박스를 접수 알림(300)이 준비 중으로 되돌리지 않는다', async () => {
    // Given
    const { orderId, parcelId, row } = await registered();

    await admin.setStatus(parcelId, 'INTERNATIONAL_TRANSIT');

    // When
    await notify(row, '300', '5 10:00:00').expect(200, '1|OK');

    // Then
    expect((await parcelOf(orderId)).parcel.status).toBe(
      'INTERNATIONAL_TRANSIT',
    );
  });

  it.each([
    ['7013', 'PREPARING', 'FAILED'],
    ['4444', 'LOGISTICS_CREATE_FAILED', 'FAILED'],
    ['9999', 'PREPARING', 'CANCELED'],
  ])(
    '%s 은 접수가 무효다 — 운송장을 지우고 다시 접수할 수 있다',
    async (code, status, registrationStatus) => {
      // Given
      const { orderId, parcelId, row } = await registered();

      // When
      await notify(row, code, '5 10:00:00').expect(200, '1|OK');

      // Then
      const { parcel, registration } = await parcelOf(orderId);

      expect(parcel).toMatchObject({ status, trackingNo: null, carrier: null });
      expect(registration).toMatchObject({
        status: registrationStatus,
        failureMessage: `${code} 狀態${code}`,
      });

      expect((await admin.register(parcelId)).isSuccess).toBe(true);
      expect((await parcelOf(orderId)).parcel.status).toBe('PREPARING');

      // 옛 접수의 알림은 새 접수에 영향을 주지 않는다
      await notify(row, '2067', '6 10:00:00').expect(200, '1|OK');
      expect((await parcelOf(orderId)).parcel.status).toBe('PREPARING');
    },
  );

  it('넘겼다고 기록한 박스의 접수가 무효가 되면 배송 이상으로 바꾼다', async () => {
    // Given
    const { orderId, parcelId, row } = await registered();

    await admin.setStatus(parcelId, 'SHIPPED');

    // When
    await notify(row, '7013', '5 10:00:00');

    // Then
    expect((await parcelOf(orderId)).parcel.status).toBe('DELIVERY_EXCEPTION');
  });

  it('무효가 된 접수라도 물건이 실제로 움직이면 되살려 끝까지 따라간다', async () => {
    // Given
    const { orderId, row } = await registered();
    const { trackingNo } = (await parcelOf(orderId)).parcel;

    await notify(row, '7013', '5 10:00:00');

    // When - 무효 알림보다 이른 시각으로 온다
    await notify(row, '2068', '5 09:00:00').expect(200, '1|OK');

    // Then
    const { parcel, registration } = await parcelOf(orderId);

    expect(parcel).toMatchObject({ status: 'SHIPPED', trackingNo });
    expect(registration).toMatchObject({
      status: 'CREATED',
      failureMessage: null,
    });

    await notify(row, '2067', '6 10:00:00').expect(200, '1|OK');
    expect((await parcelOf(orderId)).parcel.status).toBe('DELIVERED');
  });

  it('다른 택배로 보낸 박스는 옛 접수가 무효가 돼도 운송장과 상태를 지킨다', async () => {
    // Given
    const { orderId, parcelId, row } = await registered();
    const own = { carrier: '黑貓宅急便', trackingNo: 'T-1' };

    await admin.send('patch', `/admin/order/parcel/${parcelId}`, own);
    await admin.setStatus(parcelId, 'SHIPPED');

    // When
    await notify(row, '7013', '5 10:00:00').expect(200, '1|OK');

    // Then
    const { parcel, registration } = await parcelOf(orderId);

    expect(parcel).toMatchObject({ ...own, status: 'SHIPPED' });
    expect(registration.status).toBe('FAILED');
  });

  it('접수 응답을 못 받았어도 알림이 오면 접수를 살린다', async () => {
    // Given
    mockEcpayLogistics(app, { '/Express/Create': () => new Error('timeout') });
    const { orderId, row } = await registered();

    expect(row.status).toBe('REQUESTED');

    // When
    await notify(row, '300', '5 10:00:00').expect(200, '1|OK');

    // Then
    const { parcel, registration } = await parcelOf(orderId);

    expect(registration).toMatchObject({
      status: 'CREATED',
      logisticsId: '5550001',
    });
    expect(parcel.trackingNo).toBe('C55500017777');
  });

  describe('배치 조회', () => {
    const QUERY = '/Helper/QueryLogisticsTradeInfo/V5';
    const run = (hoursLater = 9) =>
      app
        .get(LogisticsBatchService)
        .reconcile(new Date(Date.now() + hoursLater * HOUR));

    it('8시간 동안 소식이 없는 접수를 조회해 맞추고, 늦게 온 과거 알림에 되돌아가지 않는다', async () => {
      // Given
      const { orderId, row } = await registered();
      const calls = mockEcpayLogistics(app, {
        [QUERY]: (sent) => queryReply(sent, { LogisticsStatus: '2067' }),
      });

      await run(7);
      expect(calls).toHaveLength(0);

      // When
      await run();

      // Then
      const { parcel, events } = await parcelOf(orderId);

      expect(calls).toHaveLength(1);
      expect(parcel.status).toBe('DELIVERED');
      expect(parcel.deliveredAt).not.toBeNull();
      expect(events[0]).toMatchObject({
        logisticsCode: '2067',
        message: '(조회)',
      });

      await notify(row, '2073', '5 10:00:00').expect(200, '1|OK');
      expect((await parcelOf(orderId)).parcel.status).toBe('DELIVERED');

      // 수령 완료는 자동 구매확정 전까지 하루에 한 번만 다시 본다
      await run(20);
      expect(calls).toHaveLength(1);
      await run(48);
      expect(calls).toHaveLength(2);
      await run(24 * 9);
      expect(calls).toHaveLength(2);
    });

    it('조회로 안 수령일은 뒤늦게 온 알림의 실제 시각으로 고치고, 수령 취소(2053)도 받는다', async () => {
      // Given - 알림 시각이 조회 시각보다 이르다
      const { orderId, row } = await registered();

      await notify(row, '2073', '5 10:00:00');
      mockEcpayLogistics(app, {
        [QUERY]: (sent) => queryReply(sent, { LogisticsStatus: '2067' }),
      });
      await run(24);
      expect((await parcelOf(orderId)).parcel.status).toBe('DELIVERED');

      // When
      await notify(row, '2067', '5 18:30:00').expect(200, '1|OK');

      // Then
      expect((await parcelOf(orderId)).parcel.deliveredAt).toBe(
        '2026-12-15T10:30:00.000Z',
      );

      await notify(row, '2053', '5 19:00:00').expect(200, '1|OK');
      expect((await parcelOf(orderId)).parcel).toMatchObject({
        status: 'DELIVERY_EXCEPTION',
        deliveredAt: null,
      });
    });

    it('결과를 모르는 접수를 정리하고, 편의점 B2C 의 배송번호를 채운다', async () => {
      // Given
      mockEcpayLogistics(app, {
        '/Express/Create': (sent) =>
          sent.LogisticsSubType === 'UNIMART'
            ? createdReply(sent)
            : new Error('timeout'),
      });
      const b2c = await registered('UNIMART');
      const lost = await registered();

      expect((await parcelOf(b2c.orderId)).parcel.trackingNo).toBeNull();

      // When
      mockEcpayLogistics(app, {
        [QUERY]: (sent) =>
          sent.MerchantID === '2000132'
            ? queryReply(sent)
            : { status: 500, data: '0|找不到訂單' },
      });
      await run(1);

      // Then
      expect((await parcelOf(b2c.orderId)).parcel.trackingNo).toBe(
        '82421053992',
      );
      expect((await rowOf(lost.parcelId)).status).toBe('FAILED');
    });

    it('403 을 받으면 멈추고 30분 동안 부르지 않는다', async () => {
      // Given
      await registered();
      await registered();
      const calls = mockEcpayLogistics(app, {
        [QUERY]: () => ({ status: 403, data: 'Forbidden' }),
      });

      // When
      await run();
      await run(18);

      // Then
      expect(calls).toHaveLength(1);
    });
  });
});
