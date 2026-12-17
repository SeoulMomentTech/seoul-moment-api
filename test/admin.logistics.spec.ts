import { LogisticsOrderEntity } from '@app/repository/entity/logistics-order.entity';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { AdminApi, SENDER, createAdminApi } from './setup/admin-order.helper';
import { clearTokenCache, getAdminToken } from './setup/auth.helper';
import { getDataSource, truncateTables } from './setup/db.helper';
import {
  createdReply,
  mockEcpayLogistics,
  queryReply,
} from './setup/ecpay-logistics.mock';
import {
  CVS_SHIPPING,
  HOME_SHIPPING,
  ORDER_TABLES,
  SeedOrder,
} from './setup/order.helper';
import { closeTestApp, getTestApp } from './setup/test-app';
import { CvsStoreService } from '../apps/api/src/module/logistics/cvs-store.service';

const BASE = '/admin/logistics';
const QUERY = '/Helper/QueryLogisticsTradeInfo/V5';

describe('관리자 배송 접수 (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let send: AdminApi['send'];
  let setting: AdminApi['setting'];
  let parcelOf: AdminApi['parcelOf'];
  let register: AdminApi['register'];
  let setStatus: AdminApi['setStatus'];
  let detail: AdminApi['detail'];

  beforeAll(async () => {
    app = await getTestApp();
    dataSource = getDataSource(app);
    clearTokenCache();
    ({ send, setting, parcelOf, register, setStatus, detail } = createAdminApi(
      app,
      await getAdminToken(app),
    ));
  }, 60_000);

  afterEach(async () => {
    jest.restoreAllMocks();
    await truncateTables(dataSource, ORDER_TABLES);
  });

  afterAll(async () => {
    await closeTestApp();
  });

  function rows(parcelId: number) {
    return dataSource
      .getRepository(LogisticsOrderEntity)
      .find({ where: { parcelId }, order: { id: 'ASC' } });
  }

  describe('설정', () => {
    it('처음엔 C2C 편의점만 켜져 있고, 보낸 필드만 바뀐다', async () => {
      // Given
      const before = await send('get', `${BASE}/setting`).expect(200);

      expect(before.body.data).toMatchObject({
        enabledChannels: ['UNIMARTC2C', 'FAMIC2C'],
        senderName: null,
      });

      // When
      await setting(SENDER);
      await setting({ enabledChannels: ['FAMIC2C', 'POST'] });

      // Then
      const after = await send('get', `${BASE}/setting`).expect(200);

      expect(after.body.data).toMatchObject({
        ...SENDER,
        enabledChannels: ['FAMIC2C', 'POST'],
      });
    });

    it.each([
      { senderName: '서울모먼트 주식회사' },
      { senderName: '王小明1' },
      { senderCellphone: '02-1234567' },
      { enabledChannels: ['HILIFE'] },
      { compensationLimits: { HILIFE: 100 } },
      {},
    ])('형식이 틀리면 400 (%j)', async (body) => {
      await send('patch', `${BASE}/setting`, body).expect(400);
    });

    it('관리자 토큰이 없으면 401', async () => {
      await request(app.getHttpServer()).get(`${BASE}/setting`).expect(401);
    });
  });

  describe('접수', () => {
    it('접수하면 운송사·운송장이 박스에 저장되고 상태는 그대로다', async () => {
      // Given
      await setting(SENDER);
      const calls = mockEcpayLogistics(app, {
        '/Express/Create': createdReply,
      });
      const { orderId, parcelId } = await parcelOf();

      // When
      const result = await register(parcelId);

      // Then
      expect(result).toMatchObject({ isSuccess: true, failure: null });
      expect(result.trackingNo).toMatch(/^C\d+1234$/);
      expect(calls[0].sent).toMatchObject({
        MerchantID: '2000933',
        LogisticsType: 'CVS',
        LogisticsSubType: 'UNIMARTC2C',
        GoodsAmount: '1000',
        // 한글·괄호는 ECPay 가 거절해서 뺀다
        GoodsName: '純棉襯衫 M',
        SenderName: '王小明',
        ReceiverName: '李佳蓉',
        ReceiverStoreID: '131386',
      });
      expect(calls[0].sent.ServerReplyURL).toMatch(/\/logistics\/status$/);

      const data = await detail(orderId);

      expect(data.order.parcels[0]).toMatchObject({
        status: 'PREPARING',
        carrier: '7-ELEVEN',
        trackingNo: result.trackingNo,
      });
      expect(data.delivery.parcelLogistics[0].registration).toMatchObject({
        status: 'CREATED',
        senderName: '王小明',
      });

      // 발송인을 바꿔도 접수한 기록은 그대로
      await setting({ senderName: '陳大文' });
      expect((await rows(parcelId))[0].sender.name).toBe('王小明');
    });

    it('같은 박스를 동시에 두 번 접수해도 ECPay 에는 한 번만 간다', async () => {
      // Given
      await setting(SENDER);
      const calls = mockEcpayLogistics(app, {
        '/Express/Create': createdReply,
      });
      const { parcelId } = await parcelOf();

      // When
      const results = await Promise.all([
        register(parcelId),
        register(parcelId),
      ]);

      // Then
      expect(calls).toHaveLength(1);
      expect(results.filter((x) => x.isSuccess)).toHaveLength(1);
      expect((await register(parcelId)).failure).toBe('ALREADY_REGISTERED');
    });

    it('여러 박스 중 실패한 것만 실패로 온다', async () => {
      // Given
      await setting({ ...SENDER, enabledChannels: ['UNIMARTC2C', 'POST'] });
      mockEcpayLogistics(app, {
        '/Express/Create': (sent) =>
          sent.LogisticsSubType === 'POST'
            ? createdReply(sent)
            : '0|收件人姓名錯誤',
      });
      const cvs = await parcelOf();
      const home = await parcelOf({ shipping: HOME_SHIPPING });

      // When
      const res = await send('post', `${BASE}/parcel/register`, {
        parcels: [
          { parcelId: cvs.parcelId, channel: 'UNIMARTC2C' },
          { parcelId: home.parcelId, channel: 'POST' },
          { parcelId: 999_999, channel: 'POST' },
        ],
      }).expect(200);

      // Then
      expect(res.body.data.list).toEqual([
        expect.objectContaining({
          failure: 'REJECTED',
          message: '收件人姓名錯誤',
        }),
        expect.objectContaining({
          isSuccess: true,
          trackingNo: expect.stringMatching(/^P\d+$/),
        }),
        expect.objectContaining({ failure: 'NO_PARCEL' }),
      ]);

      // 거절은 관리자만 본다. 고쳐서 다시 접수할 수 있다
      const data = await detail(cvs.orderId);

      expect(data.order.parcels[0].status).toBe('PREPARING');
      expect(data.delivery.parcelLogistics[0].registration).toMatchObject({
        status: 'FAILED',
        failureMessage: '收件人姓名錯誤',
      });
    });

    it('우체국은 무게·주소를 함께 보낸다', async () => {
      // Given
      await setting({ ...SENDER, enabledChannels: ['POST'] });
      const calls = mockEcpayLogistics(app, {
        '/Express/Create': createdReply,
      });
      const { parcelId } = await parcelOf({
        shipping: HOME_SHIPPING,
        lines: [{ quantity: 2 }],
      });

      // When
      await register(parcelId, 'POST');

      // Then
      expect(calls[0].sent).toMatchObject({
        MerchantID: '2000132',
        LogisticsType: 'HOME',
        GoodsWeight: '1.2',
        GoodsAmount: '2000',
        ReceiverCellPhone: '0912345678',
        ReceiverZipCode: '110',
        ReceiverAddress: '臺北市信義區松高路11號5樓',
        SenderZipCode: '106',
      });
    });

    it('응답을 못 받으면 확인 전으로 두고, 다시 접수할 때 조회부터 한다', async () => {
      // Given - 타임아웃
      await setting(SENDER);
      mockEcpayLogistics(app, {
        '/Express/Create': () => new Error('timeout'),
      });
      const { orderId, parcelId } = await parcelOf();

      expect((await register(parcelId)).failure).toBe('RESULT_UNKNOWN');

      // 바로 다시 누르면 ECPay 를 부르지 않는다
      const early = mockEcpayLogistics(app, {});

      expect((await register(parcelId)).failure).toBe('RESULT_UNKNOWN');
      expect(early).toHaveLength(0);

      // When - 3분 뒤. ECPay 에는 접수돼 있었다
      await dataSource.query(
        `UPDATE logistics_order SET requested_at = NOW() - interval '4 minutes'`,
      );
      const calls = mockEcpayLogistics(app, {
        [QUERY]: (sent) =>
          queryReply(sent, { CVSPaymentNo: 'C0001', CVSValidationNo: '9999' }),
      });

      // Then - 새로 접수하지 않고 그 접수를 살린다
      expect(await register(parcelId)).toMatchObject({
        isSuccess: true,
        trackingNo: 'C00019999',
      });
      expect(calls.map((x) => x.path)).not.toContain('/Express/Create');
      expect((await detail(orderId)).order.parcels[0].trackingNo).toBe(
        'C00019999',
      );
    });

    it('조회해서 없던 접수면 새 거래번호로 다시 접수한다', async () => {
      // Given
      await setting(SENDER);
      mockEcpayLogistics(app, {
        '/Express/Create': () => new Error('timeout'),
      });
      const { parcelId } = await parcelOf();

      await register(parcelId);
      await dataSource.query(
        `UPDATE logistics_order SET requested_at = NOW() - interval '4 minutes'`,
      );

      // When
      mockEcpayLogistics(app, {
        [QUERY]: () => ({ status: 500, data: '0|找不到訂單' }),
        '/Express/Create': createdReply,
      });
      const result = await register(parcelId);

      // Then
      const saved = await rows(parcelId);

      expect(result.isSuccess).toBe(true);
      expect(saved.map((x) => x.status)).toEqual(['FAILED', 'CREATED']);
      expect(saved[0].merchantTradeNo).not.toBe(saved[1].merchantTradeNo);
    });

    it.each([
      ['0|系統忙碌中', 'RESULT_UNKNOWN', ['REQUESTED']],
      ['4444', null, ['FAILED', 'CREATED']],
    ])(
      '조회가 %s 이면 접수된 것도, 없는 것도 아니다',
      async (reply, failure, statuses) => {
        // Given
        await setting(SENDER);
        mockEcpayLogistics(app, {
          '/Express/Create': () => new Error('timeout'),
        });
        const { parcelId } = await parcelOf();

        await register(parcelId);
        await dataSource.query(
          `UPDATE logistics_order SET requested_at = NOW() - interval '4 minutes'`,
        );

        // When
        mockEcpayLogistics(app, {
          [QUERY]: (sent) =>
            reply === '4444'
              ? queryReply(sent, { LogisticsStatus: reply })
              : reply,
          '/Express/Create': createdReply,
        });

        // Then - 접수 실패(4444)만 새로 접수한다
        expect((await register(parcelId)).failure).toBe(failure);
        expect((await rows(parcelId)).map((x) => x.status)).toEqual(statuses);
      },
    );

    it('서명이 틀린 응답은 성공으로 보지 않는다', async () => {
      // Given
      await setting(SENDER);
      mockEcpayLogistics(app, {
        '/Express/Create': (sent) =>
          createdReply(sent).replace('RtnCode=300', 'RtnCode=301'),
      });
      const { parcelId } = await parcelOf();

      // Then
      expect((await register(parcelId)).failure).toBe('RESULT_UNKNOWN');
    });

    it('편의점 B2C 는 조회로 배송번호를 받는다', async () => {
      // Given
      await setting({ ...SENDER, enabledChannels: ['UNIMART'] });
      mockEcpayLogistics(app, {
        '/Express/Create': createdReply,
        [QUERY]: (sent) => queryReply(sent),
      });
      const { parcelId } = await parcelOf();

      // Then
      expect(await register(parcelId, 'UNIMART')).toMatchObject({
        isSuccess: true,
        trackingNo: '82421053992',
      });
    });

    it('발송인이 비었으면 접수하지 않는다', async () => {
      // Given
      const calls = mockEcpayLogistics(app, {});
      const { parcelId } = await parcelOf();

      // Then
      expect(await register(parcelId)).toMatchObject({
        failure: 'SENDER_REQUIRED',
        message: 'senderName, senderCellphone',
      });
      expect(calls).toHaveLength(0);
      expect(await rows(parcelId)).toHaveLength(0);
    });

    const home = (over: object = {}) => ({ ...HOME_SHIPPING, ...over });
    const blockedCases: [string, string, SeedOrder][] = [
      ['CHANNEL_MISMATCH', 'FAMIC2C', {}],
      ['CHANNEL_DISABLED', 'UNIMART', {}],
      ['INVALID_AMOUNT', 'UNIMARTC2C', { lines: [{ price: 20_001 }] }],
      [
        'PRODUCT_RESTRICTED',
        'UNIMARTC2C',
        {
          lines: [
            {},
            { product: { blockedChannels: ['UNIMARTC2C'] as never } },
          ],
        },
      ],
      [
        'REMOTE_ISLAND',
        'POST',
        { shipping: home(), order: { isRemoteIsland: true } },
      ],
      [
        'MISSING_WEIGHT',
        'POST',
        { shipping: home(), lines: [{ item: { weightG: null } }] },
      ],
      [
        'OVER_WEIGHT',
        'POST',
        { shipping: home(), lines: [{ item: { weightG: 20_001 } }] },
      ],
      [
        'INVALID_RECIPIENT',
        'POST',
        { shipping: home({ recipientName: '홍길동' }) },
      ],
      ['INVALID_RECIPIENT', 'POST', { shipping: home({ postalCode: null }) }],
    ];

    it.each(blockedCases)('%s — %s', async (failure, channel, options) => {
      // Given
      await setting({
        ...SENDER,
        enabledChannels: ['UNIMARTC2C', 'FAMIC2C', 'POST'],
      });
      const calls = mockEcpayLogistics(app, {});
      const { parcelId } = await parcelOf(options);

      // Then
      expect((await register(parcelId, channel)).failure).toBe(failure);
      expect(calls).toHaveLength(0);
    });

    it('넘긴 박스·취소 접수된 주문은 접수하지 않는다', async () => {
      // Given
      await setting(SENDER);
      mockEcpayLogistics(app, {});
      const shipped = await parcelOf();
      const closing = await parcelOf();

      await setStatus(shipped.parcelId, 'SHIPPED');
      await dataSource.query(
        `UPDATE "order" SET cancellation_requested_at = NOW() WHERE id = $1`,
        [closing.orderId],
      );

      // Then
      expect((await register(shipped.parcelId)).failure).toBe('HANDED_OVER');
      expect((await register(closing.parcelId)).failure).toBe('ORDER_CLOSED');
    });

    it('21개는 400', async () => {
      await send('post', `${BASE}/parcel/register`, {
        parcels: Array.from({ length: 21 }, (_, i) => ({
          parcelId: i + 1,
          channel: 'POST',
        })),
      }).expect(400);
    });
  });

  it('PG 가 만든 거래번호로도 주문을 찾고, 결제 이력에 내려준다', async () => {
    // Given
    const { orderId } = await parcelOf();

    await parcelOf();

    const [payment] = (await detail(orderId)).payments;

    // When
    const res = await send(
      'get',
      `/admin/order?search=${payment.pgTransactionId}`,
    ).expect(200);

    // Then
    expect(payment.pgTransactionId).toMatch(/^\d{16}$/);
    expect(res.body.data.list).toEqual([expect.objectContaining({ orderId })]);
  });

  it('보상 한도를 넘으면 경고만 하고 접수는 된다', async () => {
    // Given
    await setting({ ...SENDER, compensationLimits: { UNIMARTC2C: 4000 } });
    mockEcpayLogistics(app, { '/Express/Create': createdReply });
    const { orderId, parcelId } = await parcelOf({ lines: [{ price: 4500 }] });

    // Then
    const [info] = (await detail(orderId)).delivery.parcelLogistics;

    expect(info).toMatchObject({ goodsAmount: 4500, weightG: 600 });
    expect(info.channels).toEqual([
      {
        channel: 'UNIMARTC2C',
        isAvailable: true,
        unavailableReason: null,
        compensationLimit: 4000,
        exceededAmount: 500,
      },
      {
        channel: 'UNIMART',
        isAvailable: false,
        unavailableReason: 'CHANNEL_DISABLED',
        compensationLimit: null,
        exceededAmount: 0,
      },
    ]);
    expect((await register(parcelId)).isSuccess).toBe(true);
  });

  describe('목록 · 출력 · 취소', () => {
    async function list(filter: string, search = '') {
      const res = await send(
        'get',
        `${BASE}/parcel?filter=${filter}&search=${encodeURIComponent(search)}`,
      ).expect(200);

      return res.body.data;
    }

    it('접수 전 → 접수됨 탭으로 옮겨 가고, 채널별로 출력 form 이 나온다', async () => {
      // Given
      await setting(SENDER);
      mockEcpayLogistics(app, { '/Express/Create': createdReply });
      const seven = await parcelOf();
      const family = await parcelOf({
        shipping: {
          ...CVS_SHIPPING,
          recipientName: '陳大文',
          cvsLogisticsSubType: 'FAMIC2C',
          cvsStoreId: '006598',
          cvsStoreName: '全家假日店',
        },
      });

      expect((await list('TO_REGISTER')).total).toBe(2);
      expect((await list('TO_REGISTER', '陳大')).list).toEqual([
        expect.objectContaining({
          parcelId: family.parcelId,
          destination: '全家假日店 (006598)',
        }),
      ]);

      // 접수 전 출력은 409
      await send('post', `${BASE}/parcel/print`, {
        parcelIds: [seven.parcelId],
      }).expect(409);

      // When
      const { trackingNo } = await register(seven.parcelId);

      await register(family.parcelId, 'FAMIC2C');

      // Then
      expect((await list('TO_REGISTER')).total).toBe(0);
      expect((await list('REGISTERED', trackingNo)).list).toHaveLength(1);

      const print = await send('post', `${BASE}/parcel/print`, {
        parcelIds: [family.parcelId, seven.parcelId],
        printMode: 2,
      }).expect(200);

      expect(print.body.data.list).toEqual([
        expect.objectContaining({
          channel: 'UNIMARTC2C',
          parcelIds: [seven.parcelId],
          action: expect.stringMatching(/\/Express\/PrintUniMartC2COrderInfo$/),
          fields: expect.objectContaining({
            CVSValidationNo: '1234',
            PrintMode: '2',
            CheckMacValue: expect.stringMatching(/^[0-9A-F]{32}$/),
          }),
        }),
        expect.objectContaining({ channel: 'FAMIC2C' }),
      ]);

      // 문제 상태가 되면 문제 탭에 뜬다
      await setStatus(seven.parcelId, 'SHIPPED');
      await setStatus(seven.parcelId, 'PICKUP_EXPIRED');
      expect((await list('PROBLEM')).list).toHaveLength(1);
    });

    it('취소 접수된 주문의 운송장은 출력할 수 없고, 발송 금지로 목록에 남는다', async () => {
      // Given
      await setting(SENDER);
      mockEcpayLogistics(app, { '/Express/Create': createdReply });
      const { orderId, parcelId } = await parcelOf();

      await register(parcelId);
      await dataSource.query(
        `UPDATE "order" SET status = 'CANCELED' WHERE id = $1`,
        [orderId],
      );

      // When
      const print = await send('post', `${BASE}/parcel/print`, {
        parcelIds: [parcelId],
      }).expect(409);

      // Then
      expect(print.body.data).toEqual({ parcelIds: [parcelId] });
      expect((await list('REGISTERED')).list).toEqual([
        expect.objectContaining({ parcelId, isShippingBlocked: true }),
      ]);
      expect((await list('TO_REGISTER')).total).toBe(0);
    });

    it('취소하면 운송장이 지워지고 다시 접수할 수 있다', async () => {
      // Given
      await setting(SENDER);
      const calls = mockEcpayLogistics(app, {
        '/Express/Create': createdReply,
        '/Express/CancelC2COrder': () => '1|OK',
      });
      const { orderId, parcelId } = await parcelOf();

      await register(parcelId);

      // 접수된 채로는 박스를 지울 수 없다
      await send('delete', `/admin/order/parcel/${parcelId}`).expect(409);

      // When
      const path = `${BASE}/parcel/${parcelId}/registration`;

      await send('delete', path).expect(204);

      // Then
      expect(calls[1].sent).toMatchObject({ CVSValidationNo: '1234' });
      expect((await detail(orderId)).order.parcels[0]).toMatchObject({
        carrier: null,
        trackingNo: null,
      });
      await send('delete', path).expect(404);
      expect((await register(parcelId)).isSuccess).toBe(true);
    });

    it('ECPay 가 취소를 거절하면 접수를 남긴다. 이미 취소된 것이면 취소로 맞춘다', async () => {
      // Given
      await setting(SENDER);
      let statusCode = '2030';

      mockEcpayLogistics(app, {
        '/Express/Create': createdReply,
        '/Express/CancelC2COrder': () => '0|取消訂單失敗',
        [QUERY]: (sent) => queryReply(sent, { LogisticsStatus: statusCode }),
      });
      const { parcelId } = await parcelOf();
      const path = `${BASE}/parcel/${parcelId}/registration`;

      await register(parcelId);

      // When / Then
      await send('delete', path).expect(409);
      expect((await rows(parcelId))[0].status).toBe('CREATED');

      statusCode = '9999';
      await send('delete', path).expect(204);
      expect((await rows(parcelId))[0].status).toBe('CANCELED');
    });

    it('운송사에 넘긴 박스의 접수는 취소할 수 없다', async () => {
      // Given
      await setting(SENDER);
      mockEcpayLogistics(app, { '/Express/Create': createdReply });
      const { parcelId } = await parcelOf();

      await register(parcelId);
      await setStatus(parcelId, 'SHIPPED');

      // Then
      await send('delete', `${BASE}/parcel/${parcelId}/registration`).expect(
        409,
      );
    });
  });

  describe('매장 재지정', () => {
    function store(chain = 'UNIMART', storeId = '991182') {
      jest.spyOn(app.get(CvsStoreService), 'getStore').mockResolvedValue({
        storeToken: 't',
        chain: chain as never,
        logisticsSubType: `${chain}C2C`,
        storeId,
        storeName: '新門市',
        storeAddress: '台北市',
        storeTelephone: null,
        isOutsideIsland: false,
      });
    }

    const change = (orderId: number) =>
      send('post', `${BASE}/order/${orderId}/store`, { cvsStoreToken: 't' });

    it('접수한 박스는 ECPay 에도 바꾸고 재선택 상태를 푼다', async () => {
      // Given
      await setting(SENDER);
      const calls = mockEcpayLogistics(app, {
        '/Express/Create': createdReply,
        '/Express/UpdateStoreInfo': () => '1|OK',
      });
      const { orderId, parcelId } = await parcelOf();

      await register(parcelId);
      await setStatus(parcelId, 'SHIPPED');
      await setStatus(parcelId, 'STORE_RESELECTION');

      // When
      store();
      const res = await change(orderId).expect(200);

      // Then
      expect(res.body.data.list).toEqual([
        expect.objectContaining({ parcelId, isSuccess: true }),
      ]);
      expect(calls[1].sent).toMatchObject({
        StoreType: '01',
        ReceiverStoreID: '991182',
      });

      const data = await detail(orderId);

      expect(data.order.parcels[0].status).toBe('IN_TRANSIT');
      expect(
        data.delivery.parcelLogistics[0].registration.receiverStoreId,
      ).toBe('991182');
      expect(
        await dataSource.query(
          `SELECT cvs_store_id FROM order_shipping WHERE order_id = $1`,
          [orderId],
        ),
      ).toEqual([{ cvs_store_id: '991182' }]);
    });

    it('ECPay 가 거절한 박스는 옛 매장으로 남고 실패로 온다', async () => {
      // Given
      await setting(SENDER);
      mockEcpayLogistics(app, {
        '/Express/Create': createdReply,
        '/Express/UpdateStoreInfo': () => '0|資料處理中，無法異動',
      });
      const { orderId, parcelId } = await parcelOf();

      await register(parcelId);

      // When
      store();
      const res = await change(orderId).expect(200);

      // Then
      expect(res.body.data.list[0]).toMatchObject({
        isSuccess: false,
        failure: 'REJECTED',
        message: '資料處理中，無法異動',
      });
      expect((await rows(parcelId))[0].receiverStoreId).toBe('131386');
    });

    it('다른 편의점 브랜드는 409', async () => {
      const { orderId } = await parcelOf();

      store('FAMI', '006598');
      await change(orderId).expect(409);
    });
  });
});
