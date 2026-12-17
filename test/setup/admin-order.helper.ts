import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { SeedOrder, seedPaidOrder } from './order.helper';

export const SENDER = {
  senderName: '王小明',
  senderCellphone: '0987654321',
  senderZipCode: '106',
  senderAddress: '台北市大安區忠孝東路四段1號',
};

/** 박스·접수를 다루는 관리자 API 호출 모음 */
export function createAdminApi(app: INestApplication, adminToken: string) {
  function send(
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body?: object,
  ) {
    const req = request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${adminToken}`);

    return body ? req.send(body) : req;
  }

  async function addParcel(
    orderId: number,
    items: { orderItemId: number; quantity: number }[],
  ): Promise<number> {
    const res = await send('post', `/admin/order/${orderId}/parcel`, {
      items,
    }).expect(201);

    return res.body.data.parcelId;
  }

  return {
    send,
    addParcel,

    setting: (body: object) =>
      send('patch', '/admin/logistics/setting', body).expect(204),

    /** 결제된 주문 하나와 상품을 모두 담은 박스 하나 */
    parcelOf: async (
      options: SeedOrder = {},
    ): Promise<{ orderId: number; parcelId: number }> => {
      const { order, items } = await seedPaidOrder(
        app.get(DataSource),
        options,
      );
      const parcelId = await addParcel(
        order.id,
        items.map((x) => ({ orderItemId: x.id, quantity: x.quantity })),
      );

      return { orderId: order.id, parcelId };
    },

    register: async (parcelId: number, channel = 'UNIMARTC2C') => {
      const res = await send('post', '/admin/logistics/parcel/register', {
        parcels: [{ parcelId, channel }],
      }).expect(200);

      return res.body.data.list[0];
    },

    setStatus: (parcelId: number, status: string, extra: object = {}) =>
      send('post', '/admin/order/parcel/status', {
        parcelIds: [parcelId],
        status,
        ...extra,
      }).expect(204),

    detail: async (orderId: number) => {
      const res = await send('get', `/admin/order/${orderId}`).expect(200);

      return res.body.data;
    },
  };
}

export type AdminApi = ReturnType<typeof createAdminApi>;
