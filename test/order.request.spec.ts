import { CacheService } from '@app/cache/cache.service';
import { LinePayRefundResultDto } from '@app/external/linepay/linepay.dto';
import { ExternalLinePayService } from '@app/external/linepay/linepay.service';
import { OrderItemEntity } from '@app/repository/entity/order-item.entity';
import { PaymentEntity } from '@app/repository/entity/payment.entity';
import { ProductVariantEntity } from '@app/repository/entity/product-variant.entity';
import { PaymentMethod, PurchaseStatus } from '@app/repository/enum/order.enum';
import { ShipFrom } from '@app/repository/enum/product.enum';
import { faker } from '@faker-js/faker';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { AdminApi, SENDER, createAdminApi } from './setup/admin-order.helper';
import { clearTokenCache, getAdminToken } from './setup/auth.helper';
import { getDataSource, truncateTables } from './setup/db.helper';
import { createdReply, mockEcpayLogistics } from './setup/ecpay-logistics.mock';
import {
  ORDER_TABLES,
  SeedOrder,
  createUser,
  seedPaidOrder,
} from './setup/order.helper';
import { closeTestApp, getTestApp } from './setup/test-app';
import { PurchaseConfirmService } from '../apps/api/src/module/logistics/purchase-confirm.service';
import { RefundService } from '../apps/api/src/module/refund/refund.service';

const ADMIN_EMAIL = 'e2e-test-admin@test.com';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KOREA = { shipFrom: ShipFrom.KOREA };
/** 가이드 08번 예시: 상품 3,680 + 한국배송비 990 + 편의점 70 = 4,740 */
const GUIDE_ORDER: SeedOrder = {
  lines: [
    { price: 1000, quantity: 2, item: KOREA },
    { price: 1680, quantity: 1, item: KOREA },
  ],
  order: {
    shippingFeeApplied: 1060,
    koreaShippingFee: 990,
    shippingBoxCount: 1,
  },
};

type Line = { orderItemId: number; quantity: number } & Record<string, unknown>;

describe('상품 단위 취소(CN) · 반품(RF) · 자동 구매확정 (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let admin: AdminApi;
  let originalRoleId: number;
  let user: { userId: number; token: string };

  beforeAll(async () => {
    app = await getTestApp();
    dataSource = getDataSource(app);
    clearTokenCache();
    admin = createAdminApi(app, await getAdminToken(app));
    const [{ role_id }] = await dataSource.query(
      'SELECT role_id FROM admin WHERE email = $1',
      [ADMIN_EMAIL],
    );

    originalRoleId = role_id;
    await setRole(
      (
        await dataSource.query(
          `SELECT id FROM admin_role WHERE name = 'super_admin'`,
        )
      )[0].id,
    );
  }, 60_000);

  beforeEach(async () => {
    user = await createUser(app);
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await truncateTables(dataSource, ORDER_TABLES);
  });

  afterAll(async () => {
    await setRole(originalRoleId);
    await closeTestApp();
  });

  const setRole = (roleId: number) =>
    dataSource.query('UPDATE admin SET role_id = $2 WHERE email = $1', [
      ADMIN_EMAIL,
      roleId,
    ]);

  async function seed(options: SeedOrder = {}) {
    const { order, items } = await seedPaidOrder(dataSource, {
      userId: user.userId,
      ...options,
    });

    return { orderId: order.id, items, ids: items.map((item) => item.id) };
  }

  function post(orderId: number, path: string, body: object) {
    return request(app.getHttpServer())
      .post(`/user/order/${orderId}/${path}`)
      .set('Authorization', `Bearer ${user.token}`)
      .send(body);
  }

  async function preview(orderId: number, items: Line[]) {
    const res = await post(orderId, 'cancel/preview', { items }).expect(200);

    return res.body.data;
  }

  /** 화면처럼 미리보기 금액을 그대로 보내 취소를 신청한다 */
  async function cancel(orderId: number, items: Line[]) {
    const { refund } = await preview(orderId, items);
    const res = await post(orderId, 'cancel', {
      requestKey: faker.string.uuid(),
      expectedRefundAmount: refund?.totalAmount ?? null,
      items,
    }).expect(201);

    return res.body.data;
  }

  async function giveBack(orderId: number, items: Line[]) {
    const res = await post(orderId, 'return', {
      requestKey: faker.string.uuid(),
      items,
    }).expect(201);

    return res.body.data;
  }

  async function detail(orderId: number) {
    const res = await request(app.getHttpServer())
      .get(`/user/order/${orderId}`)
      .set('Authorization', `Bearer ${user.token}`)
      .expect(200);

    return res.body.data;
  }

  async function stockOf(item: OrderItemEntity): Promise<number> {
    const variant = await dataSource
      .getRepository(ProductVariantEntity)
      .findOneBy({ id: item.productVariantId });

    return variant.stockQuantity;
  }

  const approve = (requestId: number, refundAmount: number) =>
    admin.send('post', `/admin/order/request/${requestId}/approve`, {
      refundAmount,
    });

  const close = (requestId: number) =>
    admin.send('post', `/admin/order/request/${requestId}/close`, {
      note: '고객이 거둠',
    });

  /** ATM 처럼 API 환불이 없는 결제는 관리자가 완료를 입력해야 끝난다 */
  const completeRefund = (orderId: number) =>
    admin
      .send('post', `/admin/order/${orderId}/refund/complete`, {
        reference: '송금 1',
      })
      .expect(200);

  const ago = (ms: number) => new Date(Date.now() - ms);

  describe('즉시 취소', () => {
    it('S 1개만 취소하면 NT$1,000 을 돌려주고 나머지 주문과 배송비는 그대로다', async () => {
      // Given
      const { orderId, items, ids } = await seed(GUIDE_ORDER);

      // When
      const result = await cancel(orderId, [
        {
          orderItemId: ids[0],
          quantity: 1,
          reason: 'CHANGE_OF_MIND',
          reasonDetail: '기타가 아니면 버린다',
        },
      ]);

      // Then
      expect(result).toMatchObject({
        kind: 'INSTANT_CANCEL',
        status: 'APPROVED',
        refundStatus: 'REQUESTED',
        refund: {
          productAmount: 1000,
          koreaShippingFee: 0,
          domesticShippingFee: 0,
          totalAmount: 1000,
        },
        items: [{ reason: 'CHANGE_OF_MIND', reasonDetail: null }],
      });
      expect(result.requestNumber).toMatch(/^CN\d{14}$/);
      expect(await stockOf(items[0])).toBe(11);
      expect(await stockOf(items[1])).toBe(10);

      const order = await detail(orderId);

      expect(order).toMatchObject({
        status: 'PAID',
        totalAmount: 4740,
        cancellationRequestedAt: null,
        requests: [{ requestNumber: result.requestNumber }],
      });
      expect(order.items).toMatchObject([
        { quantity: 2, canceledQuantity: 1, cancelableQuantity: 1 },
        { canceledQuantity: 0, cancelableQuantity: 1 },
      ]);
    });

    it('나눠서 모두 취소하면 배송비까지 전액이 돌아가고 주문이 취소되며 재고는 한 번만 는다', async () => {
      // Given
      const { orderId, items, ids } = await seed(GUIDE_ORDER);

      await cancel(orderId, [{ orderItemId: ids[0], quantity: 1 }]);
      await completeRefund(orderId);

      // When
      const rest = [
        { orderItemId: ids[0], quantity: 1 },
        { orderItemId: ids[1], quantity: 1 },
      ];

      expect(await preview(orderId, rest)).toMatchObject({
        kind: 'INSTANT_CANCEL',
        refund: {
          productAmount: 2680,
          koreaShippingFee: 990,
          domesticShippingFee: 70,
          totalAmount: 3740,
        },
      });
      await cancel(orderId, rest);
      await completeRefund(orderId);

      // Then
      expect(await detail(orderId)).toMatchObject({
        status: 'CANCELED',
        refundedAmount: 4740,
      });
      expect(await stockOf(items[0])).toBe(12);
      expect(await stockOf(items[1])).toBe(11);
    });

    it('같은 requestKey 는 한 건만 접수하고, 동시에 눌러도 수량을 넘지 않는다', async () => {
      // Given
      const { orderId, ids, items } = await seed(GUIDE_ORDER);
      const body = (requestKey: string) => ({
        requestKey,
        expectedRefundAmount: 1680,
        items: [{ orderItemId: ids[1], quantity: 1 }],
      });
      const key = faker.string.uuid();

      // When
      const same = await Promise.all([
        post(orderId, 'cancel', body(key)),
        post(orderId, 'cancel', body(key)),
      ]);
      const other = await post(orderId, 'cancel', body(faker.string.uuid()));

      // Then
      expect(same.map((res) => res.status)).toEqual([201, 201]);
      expect(same[0].body.data.requestId).toBe(same[1].body.data.requestId);
      expect(other.status).toBe(409);
      expect((await detail(orderId)).requests).toHaveLength(1);
      expect(await stockOf(items[1])).toBe(11);
    });

    it('안내한 금액이 달라졌으면 접수하지 않고 새 미리보기를 준다', async () => {
      const { orderId, ids } = await seed(GUIDE_ORDER);

      const res = await post(orderId, 'cancel', {
        requestKey: faker.string.uuid(),
        expectedRefundAmount: 999,
        items: [{ orderItemId: ids[0], quantity: 1 }],
      }).expect(409);

      expect(JSON.stringify(res.body)).toContain('"totalAmount":1000');
      expect((await detail(orderId)).requests).toHaveLength(0);
    });

    it('무게가 줄어 한국배송비가 내려가면 차액을 돌려준다', async () => {
      // Given - 5.2kg + 1.4kg = 6.6kg → 990 + 2kg×170 = 1,330
      const { orderId, ids } = await seed({
        lines: [
          { price: 1000, item: { ...KOREA, weightG: 5200 } },
          { price: 500, item: { ...KOREA, weightG: 1400 } },
        ],
        order: {
          shippingFeeApplied: 1400,
          koreaShippingFee: 1330,
          shippingBoxCount: 1,
        },
      });

      // Then - 남는 5.2kg 은 990
      expect(
        (await preview(orderId, [{ orderItemId: ids[1], quantity: 1 }])).refund,
      ).toMatchObject({ productAmount: 500, koreaShippingFee: 340 });
    });

    it('LINE Pay 환불이 실패해도 취소는 확정이고, 다시 시도하면 한 번만 환불된다', async () => {
      // Given
      const { orderId, ids, items } = await seed(GUIDE_ORDER);

      await dataSource
        .getRepository(PaymentEntity)
        .update({ orderId }, { method: PaymentMethod.LINE_PAY });

      const refundSpy = jest
        .spyOn(app.get(ExternalLinePayService), 'refund')
        .mockResolvedValue(
          LinePayRefundResultDto.fromRefund({
            returnCode: '1150',
            returnMessage: 'Transaction record not found',
          }),
        );

      // When
      const result = await cancel(orderId, [
        { orderItemId: ids[0], quantity: 1 },
      ]);

      // Then
      expect(result).toMatchObject({
        status: 'APPROVED',
        refundStatus: 'FAILED',
      });
      expect(refundSpy).toHaveBeenCalledTimes(1);
      expect(await stockOf(items[0])).toBe(11);
      // 승인으로 만든 환불은 지우거나 금액을 바꿀 수 없다
      await admin.send('delete', `/admin/order/${orderId}/refund`).expect(409);
      await admin
        .send('post', `/admin/order/${orderId}/refund`, { amount: 5 })
        .expect(409);

      await completeRefund(orderId);
      expect(await detail(orderId)).toMatchObject({
        status: 'PAID',
        refundedAmount: 1000,
        requests: [{ refundStatus: 'COMPLETED' }],
      });
      expect(await stockOf(items[0])).toBe(11);
    });

    it('잠금에 막혀 못 보낸 환불은 배치가 다시 보낸다', async () => {
      // Given - 다른 작업이 환불 락을 쥐고 있다
      const { orderId, ids } = await seed(GUIDE_ORDER);

      await dataSource
        .getRepository(PaymentEntity)
        .update({ orderId }, { method: PaymentMethod.LINE_PAY });

      const cache = app.get(CacheService);
      const refundSpy = jest
        .spyOn(app.get(ExternalLinePayService), 'refund')
        .mockResolvedValue(
          LinePayRefundResultDto.fromRefund({
            returnCode: '0000',
            returnMessage: 'OK',
            info: { refundTransactionId: '777' },
          }),
        );

      await cache.setIfAbsent(`refund_lock:${orderId}`, 'other', 60);

      // When
      const result = await cancel(orderId, [
        { orderItemId: ids[0], quantity: 1 },
      ]);

      expect(result).toMatchObject({
        status: 'APPROVED',
        refundStatus: 'REQUESTED',
      });
      await cache.deleteIfValue(`refund_lock:${orderId}`, 'other');
      // 곧 자동으로 나갈 환불이라 밖에서 돌려줬다는 입력을 받지 않는다
      await admin
        .send('post', `/admin/order/${orderId}/refund/complete`, {
          reference: '송금 1',
        })
        .expect(409);
      await app.get(RefundService).resendUnsent();
      expect(refundSpy).not.toHaveBeenCalled();
      await app.get(RefundService).resendUnsent(ago(-6 * 60_000));
      await app.get(RefundService).resendUnsent(ago(-6 * 60_000));

      // Then
      expect(refundSpy).toHaveBeenCalledTimes(1);
      expect(await detail(orderId)).toMatchObject({
        refundedAmount: 1000,
        requests: [{ refundStatus: 'COMPLETED' }],
      });
    });

    it('요금표가 오른 뒤에 취소해도 줄어든 배송비만큼만 돌려준다', async () => {
      // Given - 지금 요금으로는 1,330 인데 주문 때는 1,230 이었다
      const { orderId, ids } = await seed({
        lines: [
          { price: 1000, item: { ...KOREA, weightG: 5200 } },
          { price: 500, item: { ...KOREA, weightG: 1400 } },
        ],
        order: {
          shippingFeeApplied: 1300,
          koreaShippingFee: 1230,
          shippingBoxCount: 1,
        },
      });

      // Then
      expect(
        (await preview(orderId, [{ orderItemId: ids[1], quantity: 1 }])).refund,
      ).toMatchObject({ koreaShippingFee: 340, domesticShippingFee: 0 });
    });
  });

  describe('관리자 확인', () => {
    it('24시간이 지나거나 발주한 한국 상품이면 접수만 하고, 승인하면 환불한다', async () => {
      // Given
      const { orderId, ids, items } = await seed({
        ...GUIDE_ORDER,
        order: {
          ...GUIDE_ORDER.order,
          paidAt: ago(25 * HOUR),
          purchaseStatus: PurchaseStatus.ORDERED,
        },
      });
      const result = await cancel(orderId, [
        {
          orderItemId: ids[0],
          quantity: 1,
          reason: 'OTHER',
          reasonDetail: ' 색이 달라요 ',
        },
      ]);

      expect(result).toMatchObject({
        kind: 'CANCEL_REVIEW',
        status: 'REQUESTED',
        refund: { totalAmount: 1000 },
        refundStatus: null,
        items: [{ reason: 'OTHER', reasonDetail: '색이 달라요' }],
      });

      // When
      const list = await admin
        .send('get', '/admin/order/request?status=REQUESTED&type=CANCEL')
        .expect(200);

      expect(list.body.data.list).toMatchObject([
        {
          requestId: result.requestId,
          orderId,
          estimatedRefund: { totalAmount: 1000 },
          items: [{ productName: '코튼 셔츠 純棉襯衫 (M)' }],
        },
      ]);

      const approved = await approve(result.requestId, 900).expect(200);

      // Then - 이미 발주한 상품은 재고로 돌아오지 않는다
      expect(approved.body.data).toMatchObject({
        status: 'APPROVED',
        refundStatus: 'REQUESTED',
        refund: { totalAmount: 900 },
      });
      expect(await stockOf(items[0])).toBe(10);
      await approve(result.requestId, 900).expect(409);
    });

    it('취소 접수가 남은 한국 상품은 발주할 수 없고, 종료하면 다시 할 수 있다', async () => {
      // Given
      const { orderId, ids } = await seed({
        ...GUIDE_ORDER,
        order: { ...GUIDE_ORDER.order, paidAt: ago(25 * HOUR) },
      });
      const { requestId } = await cancel(orderId, [
        { orderItemId: ids[0], quantity: 1 },
      ]);
      const purchase = () =>
        admin.send('post', `/admin/order/${orderId}/purchase`, {});

      // Then
      await purchase().expect(409);
      expect((await admin.detail(orderId)).timer).toMatchObject({
        canStartPurchase: false,
        openRequestCount: 1,
      });

      await close(requestId).expect(200);
      expect((await detail(orderId)).items[0].cancelableQuantity).toBe(2);
      await purchase().expect(204);
    });

    it('남은 상품을 모두 신청하면 주문 전체 취소로 막고, 접수를 종료하면 풀린다', async () => {
      // Given
      const { orderId, ids } = await seed({
        ...GUIDE_ORDER,
        order: { ...GUIDE_ORDER.order, paidAt: ago(25 * HOUR) },
      });
      const { requestId } = await cancel(orderId, [
        { orderItemId: ids[0], quantity: 2 },
        { orderItemId: ids[1], quantity: 1 },
      ]);

      expect((await detail(orderId)).cancellationRequestedAt).not.toBeNull();
      await admin
        .send('delete', `/admin/order/${orderId}/cancel-request`)
        .expect(409);

      // When
      await close(requestId).expect(200);

      // Then
      expect(await detail(orderId)).toMatchObject({
        cancellationRequestedAt: null,
        items: [{ cancelableQuantity: 2 }, { cancelableQuantity: 1 }],
      });
    });

    it('환불 없이 승인해도 모든 상품이 취소되면 주문이 취소된다', async () => {
      const { orderId, ids, items } = await seed({
        order: { paidAt: ago(25 * HOUR) },
      });
      const { requestId } = await cancel(orderId, [
        { orderItemId: ids[0], quantity: 1 },
      ]);

      await approve(requestId, 0).expect(200);

      expect((await detail(orderId)).status).toBe('CANCELED');
      expect(await stockOf(items[0])).toBe(11);

      // 덜 돌려준 돈은 취소된 뒤에도 더 환불할 수 있고, 재고는 다시 늘지 않는다
      await admin
        .send('post', `/admin/order/${orderId}/refund`, { amount: 300 })
        .expect(200);
      await completeRefund(orderId);
      expect(await detail(orderId)).toMatchObject({
        status: 'CANCELED',
        refundedAmount: 300,
      });
      expect(await stockOf(items[0])).toBe(11);
    });

    it('진행 중인 환불이 있으면 남은 금액에서 빼고 안내한다', async () => {
      const { orderId, ids } = await seed({ lines: [{}, {}] });

      await cancel(orderId, [{ orderItemId: ids[0], quantity: 1 }]);

      expect(
        (await preview(orderId, [{ orderItemId: ids[1], quantity: 1 }])).refund,
      ).toMatchObject({ totalAmount: 1000 });
    });
  });

  describe('배송과 취소', () => {
    const changeStage = (orderId: number, deliveryStage: string) =>
      admin.send('post', '/admin/order/delivery-stage', {
        orderIds: [orderId],
        deliveryStage,
      });

    it('박스를 나누지 않은 주문도 취소 접수가 남으면 운송사에 넘길 수 없다', async () => {
      const { orderId, ids } = await seed({
        lines: [{ quantity: 2 }],
        order: { paidAt: ago(25 * HOUR) },
      });
      const { requestId } = await cancel(orderId, [
        { orderItemId: ids[0], quantity: 1 },
      ]);

      await changeStage(orderId, 'ARRIVED_TAIWAN').expect(204);
      await changeStage(orderId, 'LOCAL_DELIVERY').expect(409);
      await close(requestId).expect(200);
      await changeStage(orderId, 'LOCAL_DELIVERY').expect(204);
    });

    it('넘긴 뒤에 일부만 박스로 나눠도, 담지 않은 수량은 보낸 것으로 본다', async () => {
      // Given
      const { orderId, ids } = await seed({ lines: [{ quantity: 2 }] });

      await changeStage(orderId, 'LOCAL_DELIVERY').expect(204);
      await admin.addParcel(orderId, [{ orderItemId: ids[0], quantity: 1 }]);

      // Then
      expect(
        await preview(orderId, [{ orderItemId: ids[0], quantity: 1 }]),
      ).toMatchObject({ kind: 'WITHDRAWAL', refund: null });

      // 철회 접수가 남으면 출고 전으로 되돌릴 수도 없다
      await cancel(orderId, [{ orderItemId: ids[0], quantity: 1 }]);
      await changeStage(orderId, 'ARRIVED_TAIWAN').expect(409);
    });

    it('철회 중인 박스는 출고 전으로 되돌릴 수 없고, 나머지를 받으면 배송 완료다', async () => {
      // Given - 같은 상품을 박스 2개로 나눠 모두 보냈다
      const { orderId, ids } = await seed({ lines: [{ quantity: 2 }] });
      const line = [{ orderItemId: ids[0], quantity: 1 }];
      const first = await admin.addParcel(orderId, line);
      const second = await admin.addParcel(orderId, line);

      await admin.setStatus(first, 'SHIPPED');
      await admin.setStatus(second, 'SHIPPED');
      const { requestId, kind } = await cancel(orderId, line);

      expect(kind).toBe('WITHDRAWAL');
      await admin
        .send('post', '/admin/order/parcel/status', {
          parcelIds: [second],
          status: 'PREPARING',
        })
        .expect(409);

      // When
      await approve(requestId, 500).expect(200);
      await completeRefund(orderId);
      await admin.setStatus(second, 'RETURN_IN_TRANSIT');
      await admin.setStatus(first, 'DELIVERED');

      // Then
      expect((await detail(orderId)).deliveryStage).toBe('DELIVERED');
    });

    it('취소한 상품이 든 박스는 보낼 수 없고, 다시 담으면 보낼 수 있다', async () => {
      // Given
      const { orderId, ids } = await seed({ lines: [{ quantity: 2 }] });
      const parcelId = await admin.addParcel(orderId, [
        { orderItemId: ids[0], quantity: 2 },
      ]);

      await cancel(orderId, [{ orderItemId: ids[0], quantity: 1 }]);

      // Then
      const { delivery } = await admin.detail(orderId);

      expect(delivery.parcelLogistics).toMatchObject([
        { parcelId, isShippingBlocked: true },
      ]);
      await admin
        .send('post', '/admin/order/parcel/status', {
          parcelIds: [parcelId],
          status: 'SHIPPED',
        })
        .expect(409);

      // When
      await admin.send('delete', `/admin/order/parcel/${parcelId}`).expect(204);
      await admin
        .send('post', `/admin/order/${orderId}/parcel`, {
          items: [{ orderItemId: ids[0], quantity: 2 }],
        })
        .expect(409);
      const again = await admin.addParcel(orderId, [
        { orderItemId: ids[0], quantity: 1 },
      ]);

      await admin.setStatus(again, 'SHIPPED');
    });

    it('취소 접수 중인 박스는 ECPay 접수도 막힌다', async () => {
      const { orderId, ids } = await seed({
        order: { paidAt: ago(25 * HOUR) },
        lines: [{}, {}],
      });
      const [first, second] = await Promise.all(
        ids.map((orderItemId) =>
          admin.addParcel(orderId, [{ orderItemId, quantity: 1 }]),
        ),
      );

      await admin.setting({ ...SENDER, enabledChannels: ['UNIMARTC2C'] });
      mockEcpayLogistics(app, { '/Express/Create': createdReply });
      await cancel(orderId, [{ orderItemId: ids[0], quantity: 1 }]);

      expect(await admin.register(first)).toMatchObject({
        isSuccess: false,
        failure: 'ORDER_CLOSED',
      });
      expect(await admin.register(second)).toMatchObject({ isSuccess: true });
    });

    it('운송사에 넘긴 수량까지 취소하면 철회로 접수하고 금액은 관리자가 정한다', async () => {
      // Given - 2개 중 1개만 보냈다
      const { orderId, ids, items } = await seed({ lines: [{ quantity: 2 }] });
      const parcelId = await admin.addParcel(orderId, [
        { orderItemId: ids[0], quantity: 1 },
      ]);

      await admin.setStatus(parcelId, 'SHIPPED');

      // Then - 안 보낸 1개는 바로 취소된다
      expect(
        await preview(orderId, [{ orderItemId: ids[0], quantity: 1 }]),
      ).toMatchObject({ kind: 'INSTANT_CANCEL' });

      // When
      const result = await cancel(orderId, [
        { orderItemId: ids[0], quantity: 2 },
      ]);

      expect(result).toMatchObject({ kind: 'WITHDRAWAL', refund: null });
      await approve(result.requestId, 1500).expect(200);
      await completeRefund(orderId);

      // Then - 보낸 1개는 재고로 돌아오지 않는다
      expect(await stockOf(items[0])).toBe(11);
      expect(await detail(orderId)).toMatchObject({
        status: 'CANCELED',
        refundedAmount: 1500,
      });
    });

    it('예전 전체 취소도 이미 취소한 수량의 재고와 금액을 다시 돌려주지 않는다', async () => {
      const { orderId, ids, items } = await seed({ lines: [{ quantity: 3 }] });

      await cancel(orderId, [{ orderItemId: ids[0], quantity: 1 }]);
      await completeRefund(orderId);
      await post(orderId, 'cancel-request', {}).expect(204);
      await completeRefund(orderId);

      expect(await detail(orderId)).toMatchObject({
        status: 'CANCELED',
        refundedAmount: 3000,
      });
      expect(await stockOf(items[0])).toBe(13);
    });
  });

  describe('반품과 자동 구매확정', () => {
    const confirm = (now = new Date()) =>
      app.get(PurchaseConfirmService).confirmDue(now);

    async function delivered(orderId: number, lines: Line[], receivedAt: Date) {
      const parcelId = await admin.addParcel(orderId, lines);

      await admin.setStatus(parcelId, 'DELIVERED', {
        deliveredAt: receivedAt.toISOString(),
      });

      return parcelId;
    }

    it('박스마다 수령일로 따로 세고, 반품 접수한 수량만 확정하지 않는다', async () => {
      // Given - 대만 12/1 23:30 수령, 12/3 수령
      const { orderId, ids } = await seed({
        lines: [{ quantity: 2 }, { quantity: 1 }],
        order: { paidAt: new Date('2026-11-20T00:00:00Z') },
      });

      await delivered(
        orderId,
        [{ orderItemId: ids[0], quantity: 2 }],
        new Date('2026-12-01T15:30:00Z'),
      );
      await delivered(
        orderId,
        [{ orderItemId: ids[1], quantity: 1 }],
        new Date('2026-12-03T02:00:00Z'),
      );
      const order = await detail(orderId);

      expect(
        order.parcels.map((x: { confirmsAt: string }) => x.confirmsAt),
      ).toEqual(['2026-12-08T16:00:00.000Z', '2026-12-10T16:00:00.000Z']);

      const { requestId } = await giveBack(orderId, [
        { orderItemId: ids[0], quantity: 1 },
      ]);

      // When - 마감 1초 전과 마감 직후
      await confirm(new Date('2026-12-08T15:59:59Z'));
      expect((await detail(orderId)).items[0].confirmedQuantity).toBe(0);
      await confirm(new Date('2026-12-08T16:00:00Z'));

      // Then
      expect((await detail(orderId)).items).toMatchObject([
        { confirmedQuantity: 1, requestedQuantity: 1 },
        { confirmedQuantity: 0 },
      ]);

      await close(requestId).expect(200);
      await confirm();
      expect((await detail(orderId)).items).toMatchObject([
        { confirmedQuantity: 2 },
        { confirmedQuantity: 1 },
      ]);

      const { events } = await admin.detail(orderId);
      const confirmed = events.filter(
        (x: { type: string }) => x.type === 'PURCHASE_CONFIRMED',
      );

      // 같은 수량은 다시 확정하지 않는다
      await confirm();
      expect(confirmed).toHaveLength(2);
    });

    it('수령일을 모르거나 보류·이상 상태면 확정하지 않고, 풀면 원래 수령일로 확정한다', async () => {
      // Given
      const { orderId, ids } = await seed();
      const parcelId = await admin.addParcel(orderId, [
        { orderItemId: ids[0], quantity: 1 },
      ]);
      const confirmed = async () => {
        await confirm();

        return (await detail(orderId)).items[0].confirmedQuantity;
      };

      await admin.setStatus(parcelId, 'DELIVERED');
      expect(await confirmed()).toBe(0);

      await admin.setStatus(parcelId, 'DELIVERED', {
        deliveredAt: ago(9 * DAY).toISOString(),
      });
      await admin
        .send('patch', `/admin/order/parcel/${parcelId}`, {
          isConfirmationHeld: true,
        })
        .expect(204);
      expect(await confirmed()).toBe(0);

      // When - 파손 신고로 바꿨다가 되돌려도 수령일은 그대로다
      await admin.send('patch', `/admin/order/parcel/${parcelId}`, {
        isConfirmationHeld: false,
      });
      await admin.setStatus(parcelId, 'PACKAGE_DAMAGED');
      expect(await confirmed()).toBe(0);
      await admin.setStatus(parcelId, 'DELIVERED');

      // Then
      expect(await confirmed()).toBe(1);
    });

    it('박스에 담지 않은 상품은 다른 박스의 수령일로 확정하거나 반품 기한을 세지 않는다', async () => {
      // Given - A 만 박스로 9일 전에 받았고, B 는 박스 없이 보내 주문을 배송 완료로 바꿨다
      const { orderId, ids } = await seed({
        lines: [{}, {}],
        order: { paidAt: ago(20 * DAY) },
      });

      await delivered(
        orderId,
        [{ orderItemId: ids[0], quantity: 1 }],
        ago(9 * DAY),
      );
      await admin
        .send('post', '/admin/order/delivery-stage', {
          orderIds: [orderId],
          deliveryStage: 'DELIVERED',
        })
        .expect(204);

      // When
      await confirm();

      // Then
      expect((await detail(orderId)).items).toMatchObject([
        { confirmedQuantity: 1, returnKind: 'PRODUCT_ISSUE' },
        { confirmedQuantity: 0, returnableQuantity: 1, returnKind: 'RETURN' },
      ]);
    });

    it('안 받은 수량을 취소 접수해도 받은 수량은 확정된다', async () => {
      // Given - 3개 중 1개는 받았고, 안 보낸 2개 중 1개를 취소 접수했다
      const { orderId, ids } = await seed({
        lines: [{ quantity: 3 }],
        order: { paidAt: ago(20 * DAY) },
      });

      await delivered(
        orderId,
        [{ orderItemId: ids[0], quantity: 1 }],
        ago(9 * DAY),
      );
      await cancel(orderId, [{ orderItemId: ids[0], quantity: 1 }]);

      // When
      await confirm();

      // Then
      expect((await detail(orderId)).items[0].confirmedQuantity).toBe(1);
    });

    it('기한 안 반품을 나눠 신청해도 기한이 지난 박스까지 넘어가지 않는다', async () => {
      // Given - 같은 상품 2개 중 1개는 어제, 1개는 9일 전에 받았다
      const { orderId, ids } = await seed({ lines: [{ quantity: 2 }] });
      const line = [{ orderItemId: ids[0], quantity: 1 }];

      await delivered(orderId, line, ago(DAY));
      await delivered(orderId, line, ago(9 * DAY));
      expect(await giveBack(orderId, line)).toMatchObject({ kind: 'RETURN' });

      // Then
      expect((await detail(orderId)).items[0]).toMatchObject({
        returnableQuantity: 1,
        returnKind: 'PRODUCT_ISSUE',
      });
      expect(await giveBack(orderId, line)).toMatchObject({
        kind: 'PRODUCT_ISSUE',
      });
    });

    it('기한 안에 반품한 박스의 기한이 지나도, 나중에 받은 박스는 기한 안이다', async () => {
      // Given - 9일 전에 받은 1개를 5일 전에 반품 신청했고, 어제 1개를 더 받았다
      const { orderId, ids } = await seed({ lines: [{ quantity: 2 }] });
      const line = [{ orderItemId: ids[0], quantity: 1 }];
      const first = await delivered(orderId, line, ago(DAY));
      const { requestId } = await giveBack(orderId, line);

      await dataSource.query(
        'UPDATE order_parcel SET delivered_at = $2 WHERE id = $1',
        [first, ago(9 * DAY)],
      );
      await dataSource.query(
        'UPDATE order_request SET requested_at = $2 WHERE id = $1',
        [requestId, ago(5 * DAY)],
      );
      await delivered(orderId, line, ago(DAY));

      // Then
      expect((await detail(orderId)).items[0].returnKind).toBe('RETURN');
    });

    it('기한 안에는 사유 없이 반품되고, 지나면 상품 문제만 접수된다', async () => {
      // Given
      const { orderId, ids } = await seed({ lines: [{}, {}] });

      await delivered(
        orderId,
        [{ orderItemId: ids[0], quantity: 1 }],
        ago(DAY),
      );
      await delivered(
        orderId,
        [{ orderItemId: ids[1], quantity: 1 }],
        ago(9 * DAY),
      );
      expect((await detail(orderId)).items).toMatchObject([
        { returnableQuantity: 1, returnKind: 'RETURN', cancelableQuantity: 0 },
        { returnableQuantity: 1, returnKind: 'PRODUCT_ISSUE' },
      ]);

      // Then
      expect(
        await giveBack(orderId, [{ orderItemId: ids[0], quantity: 1 }]),
      ).toMatchObject({
        kind: 'RETURN',
        status: 'REQUESTED',
        refund: null,
        requestNumber: expect.stringMatching(/^RF\d{14}$/),
      });

      const late = (reason: string) =>
        post(orderId, 'return', {
          requestKey: faker.string.uuid(),
          items: [{ orderItemId: ids[1], quantity: 1, reason }],
        });

      await late('CHANGE_OF_MIND').expect(409);
      await late('CHANGE_PAYMENT').expect(400);

      const issue = await late('DEFECTIVE').expect(201);

      expect(issue.body.data).toMatchObject({
        kind: 'PRODUCT_ISSUE',
        items: [{ isOverdue: true }],
      });
    });

    it('반품을 승인하면 정한 금액만 환불하고 재고와 주문 상태는 그대로다', async () => {
      const { orderId, ids, items } = await seed({ lines: [{ quantity: 2 }] });

      await delivered(
        orderId,
        [{ orderItemId: ids[0], quantity: 2 }],
        ago(DAY),
      );
      const { requestId } = await giveBack(orderId, [
        { orderItemId: ids[0], quantity: 1 },
      ]);

      await approve(requestId, 5000).expect(400);
      await approve(requestId, 800).expect(200);
      await completeRefund(orderId);

      expect(await detail(orderId)).toMatchObject({
        status: 'PAID',
        deliveryStage: 'DELIVERED',
        refundedAmount: 800,
        items: [{ returnedQuantity: 1, returnableQuantity: 1 }],
        requests: [{ status: 'APPROVED', refundStatus: 'COMPLETED' }],
      });
      expect(await stockOf(items[0])).toBe(10);
    });
  });

  it('남의 주문이나 없는 상품은 404, 잘못된 값은 400', async () => {
    const { orderId, ids } = await seed();
    const other = await seed({ userId: user.userId + 1000 });
    const body = (orderItemId: number, extra: object = {}) => ({
      items: [{ orderItemId, quantity: 1, ...extra }],
    });

    await post(other.orderId, 'cancel/preview', body(other.ids[0])).expect(404);
    await post(orderId, 'cancel/preview', body(other.ids[0])).expect(404);
    await post(orderId, 'cancel/preview', body(ids[0], { quantity: 0 })).expect(
      400,
    );
    await post(
      orderId,
      'cancel/preview',
      body(ids[0], { reason: 'DEFECTIVE' }),
    ).expect(400);
    await post(orderId, 'cancel/preview', body(ids[0], { quantity: 2 })).expect(
      409,
    );
    await post(orderId, 'return', {
      requestKey: faker.string.uuid(),
      ...body(ids[0]),
    }).expect(409);
  });
});
