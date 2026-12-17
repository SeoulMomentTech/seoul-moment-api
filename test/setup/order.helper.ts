import { OrderItemEntity } from '@app/repository/entity/order-item.entity';
import { OrderShippingEntity } from '@app/repository/entity/order-shipping.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import { PaymentEntity } from '@app/repository/entity/payment.entity';
import { ProductItemEntity } from '@app/repository/entity/product-item.entity';
import { ProductVariantEntity } from '@app/repository/entity/product-variant.entity';
import {
  DeliveryStage,
  OrderStatus,
  PaymentMethod,
  ShippingType,
} from '@app/repository/enum/order.enum';
import { PaymentStatus } from '@app/repository/enum/payment.enum';
import { ShipFrom } from '@app/repository/enum/product.enum';
import { faker } from '@faker-js/faker';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';

/** 주문 관련 spec 이 공통으로 비우는 표 */
export const ORDER_TABLES = [
  'logistics_order',
  'logistics_setting',
  'refund',
  'order_request_item',
  'order_request',
  'order_event',
  'order_parcel_event',
  'order_parcel_item',
  'order_parcel',
  'payment_event',
  'payment',
  'order_invoice',
  'order_item',
  'order_shipping',
  '"order"',
  'shipping_policy',
  'product_variant',
  'product_item',
  'user_profile',
  '"user"',
];

export async function createUser(
  app: INestApplication,
): Promise<{ userId: number; token: string }> {
  const body = {
    email: faker.internet.email().toLowerCase(),
    password: faker.internet.password({ length: 12 }),
    nickname: faker.string.alpha(12),
  };

  await request(app.getHttpServer())
    .post('/user/auth/signup')
    .send(body)
    .expect(204);
  const login = await request(app.getHttpServer())
    .post('/user/auth/login')
    .send({ email: body.email, password: body.password })
    .expect(200);
  const [row] = await app
    .get(DataSource)
    .query(`SELECT id FROM "user" WHERE email = $1`, [body.email]);

  return { userId: row.id, token: login.body.data.token };
}

export const CVS_SHIPPING: Partial<OrderShippingEntity> = {
  shippingType: ShippingType.CVS,
  recipientName: '李佳蓉',
  phone: '0912345678',
  cvsLogisticsSubType: 'UNIMARTC2C',
  cvsStoreId: '131386',
  cvsStoreName: '建盛門市',
  cvsStoreAddress: '台北市中正區重慶南路一段122號',
  cvsOutside: false,
};

export const HOME_SHIPPING: Partial<OrderShippingEntity> = {
  shippingType: ShippingType.HOME,
  recipientName: '李佳蓉',
  phone: '+886912345678',
  postalCode: '110',
  city: '臺北市',
  district: '信義區',
  detailAddress: '松高路11號5樓',
};

export interface SeedLine {
  price?: number;
  quantity?: number;
  item?: Partial<OrderItemEntity>;
  product?: Partial<ProductItemEntity>;
}

export interface SeedOrder {
  userId?: number;
  lines?: SeedLine[];
  shipping?: Partial<OrderShippingEntity>;
  order?: Partial<OrderEntity>;
}

/** 결제까지 끝난 주문을 DB 에 바로 만든다. 금액은 상품 합 + 배송비 */
export async function seedPaidOrder(
  dataSource: DataSource,
  options: SeedOrder = {},
): Promise<{ order: OrderEntity; items: OrderItemEntity[] }> {
  const { manager } = dataSource;
  const lines = options.lines ?? [{}];
  const total = lines.reduce(
    (sum, x) => sum + (x.price ?? 1000) * (x.quantity ?? 1),
    0,
  );
  const order = await manager.save(
    manager.create(OrderEntity, {
      orderNumber: `SM20261217-${faker.string.alphanumeric({ length: 6, casing: 'upper' })}`,
      userId: options.userId ?? 1,
      status: OrderStatus.PAID,
      paidAt: new Date(),
      stockReserved: true,
      deliveryStage: DeliveryStage.ORDER_CONFIRMED,
      totalProductAmount: total,
      totalAmount: total + (options.order?.shippingFeeApplied ?? 0),
      paymentMethod: PaymentMethod.ECPAY,
      ...options.order,
    }),
  );

  await manager.save(
    manager.create(OrderShippingEntity, {
      orderId: order.id,
      ...(options.shipping ?? CVS_SHIPPING),
    }),
  );
  await manager.save(
    manager.create(PaymentEntity, {
      orderId: order.id,
      method: PaymentMethod.ECPAY,
      status: PaymentStatus.PAID,
      amount: order.totalAmount,
      merchantTradeNo: faker.string.alphanumeric(16),
      accessToken: faker.string.alphanumeric(20),
      pgTransactionId: faker.string.numeric(16),
      paidAt: order.paidAt,
    }),
  );

  const items: OrderItemEntity[] = [];

  for (const line of lines) {
    items.push(await seedItem(dataSource, order.id, line));
  }

  return { order, items };
}

async function seedItem(
  { manager }: DataSource,
  orderId: number,
  { price = 1000, quantity = 1, item = {}, product = {} }: SeedLine,
): Promise<OrderItemEntity> {
  const productItem = await manager.save(
    manager.create(ProductItemEntity, { productId: 1, price, ...product }),
  );
  const variant = await manager.save(
    manager.create(ProductVariantEntity, {
      productItemId: productItem.id,
      sku: faker.string.alphanumeric(12),
      stockQuantity: 10,
    }),
  );

  return manager.save(
    manager.create(OrderItemEntity, {
      orderId,
      productVariantId: variant.id,
      productItemId: productItem.id,
      brandId: 1,
      productNameSnapshot: '코튼 셔츠 純棉襯衫 (M)',
      unitPrice: price,
      unitDiscountPrice: price,
      quantity,
      totalPrice: price * quantity,
      shipFrom: ShipFrom.TAIWAN_WAREHOUSE,
      weightG: 600,
      packageLengthCm: 30,
      packageWidthCm: 20,
      packageHeightCm: 10,
      ...item,
    }),
  );
}
