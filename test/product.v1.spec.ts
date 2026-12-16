import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';

import { getAdminToken } from './setup/auth.helper';
import { getDataSource, truncateTables } from './setup/db.helper';
import { closeTestApp, getTestApp } from './setup/test-app';
import { EntityType } from '../libs/repository/src/enum/entity.enum';
import { LanguageCode } from '../libs/repository/src/enum/language.enum';
import { LanguageRepositoryService } from '../libs/repository/src/service/language.repository.service';

describe('V1ProductController (E2E)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let languageRepositoryService: LanguageRepositoryService;

  let productItemId: number;
  let ivoryMVariantId: number;
  let ivoryLVariantId: number;
  let ivoryId: number;
  let sizeMId: number;
  let sizeLId: number;

  beforeAll(async () => {
    // Given - 앱 싱글톤 획득 (최초 1회만 부트스트랩)
    app = await getTestApp();
    dataSource = getDataSource(app);
    languageRepositoryService = app.get(LanguageRepositoryService);

    const languages = await dataSource.query(`SELECT id FROM language LIMIT 1`);
    if (languages.length === 0) {
      await dataSource.query(
        `INSERT INTO language (code, name, english_name, is_active, sort_order)
         VALUES ('ko', '한국어', 'Korean', true, 1),
                ('en', 'English', 'English', true, 2),
                ('zh-TW', '中文', 'Taiwan', true, 3)`,
      );
    }
  }, 60_000);

  beforeEach(async () => {
    await seed();
  });

  afterEach(async () => {
    await truncateTables(dataSource, [
      'variant_option',
      'product_variant',
      'product_item',
      'product',
      'option_value',
      'option',
      'brand',
      'product_category',
      'category',
      'multilingual_text',
    ]);
  });

  afterAll(async () => {
    await closeTestApp();
  });

  async function saveText(
    entityType: EntityType,
    entityId: number,
    field: string,
    ko: string,
  ): Promise<void> {
    await languageRepositoryService.saveMultilingualTextByLanguageCode(
      entityType,
      entityId,
      field,
      LanguageCode.KOREAN,
      ko,
    );
  }

  /**
   * 상품 1건에 SKU 2개.
   *  - IVORY / M : 재고 5
   *  - IVORY / L : 재고 0 (품절)
   * BLACK 조합은 일부러 만들지 않는다 — 축별 목록만 보면 존재한다고 착각하는
   * 조합이 실제로는 없다는 것을 확인하기 위해서다.
   */
  async function seed(): Promise<void> {
    const [category] = await dataSource.query(
      `INSERT INTO category (sort_order) VALUES (1) RETURNING id`,
    );
    const [brand] = await dataSource.query(
      `INSERT INTO brand (category_id, english_name) VALUES ($1, 'ONDO') RETURNING id`,
      [category.id],
    );
    await saveText(EntityType.BRAND, brand.id, 'name', '온도');

    const [colorOption] = await dataSource.query(
      `INSERT INTO option (type, ui_type, sort_order, is_active)
       VALUES ('COLOR', 'RADIO', 1, true) RETURNING id`,
    );
    const [sizeOption] = await dataSource.query(
      `INSERT INTO option (type, ui_type, sort_order, is_active)
       VALUES ('SIZE', 'RADIO', 2, true) RETURNING id`,
    );

    const [ivory] = await dataSource.query(
      `INSERT INTO option_value (option_id, color_code, sort_order, is_active)
       VALUES ($1, '#F5F0E6', 1, true) RETURNING id`,
      [colorOption.id],
    );
    const [black] = await dataSource.query(
      `INSERT INTO option_value (option_id, color_code, sort_order, is_active)
       VALUES ($1, '#000000', 2, true) RETURNING id`,
      [colorOption.id],
    );
    const [sizeM] = await dataSource.query(
      `INSERT INTO option_value (option_id, sort_order, is_active)
       VALUES ($1, 1, true) RETURNING id`,
      [sizeOption.id],
    );
    const [sizeL] = await dataSource.query(
      `INSERT INTO option_value (option_id, sort_order, is_active)
       VALUES ($1, 2, true) RETURNING id`,
      [sizeOption.id],
    );

    await saveText(EntityType.OPTION_VALUE, ivory.id, 'value', 'IVORY');
    await saveText(EntityType.OPTION_VALUE, black.id, 'value', 'BLACK');
    await saveText(EntityType.OPTION_VALUE, sizeM.id, 'value', 'M');
    await saveText(EntityType.OPTION_VALUE, sizeL.id, 'value', 'L');

    const [product] = await dataSource.query(
      `INSERT INTO product (status, brand_id, category_id)
       VALUES ('NORMAL', $1, $2) RETURNING id`,
      [brand.id, category.id],
    );
    await saveText(
      EntityType.PRODUCT,
      product.id,
      'name',
      '코튼 트윌 오버셔츠',
    );

    const [item] = await dataSource.query(
      `INSERT INTO product_item (product_id, price, discount_price, shipping_cost, shipping_info, status)
       VALUES ($1, 1400, 1280, 3000, 3, 'NORMAL') RETURNING id`,
      [product.id],
    );

    const [variantM] = await dataSource.query(
      `INSERT INTO product_variant (product_item_id, sku, stock_quantity, status)
       VALUES ($1, 'ONDO-IVORY-M', 5, 'ACTIVE') RETURNING id`,
      [item.id],
    );
    const [variantL] = await dataSource.query(
      `INSERT INTO product_variant (product_item_id, sku, stock_quantity, status)
       VALUES ($1, 'ONDO-IVORY-L', 0, 'ACTIVE') RETURNING id`,
      [item.id],
    );

    for (const [variantId, optionValueId] of [
      [variantM.id, ivory.id],
      [variantM.id, sizeM.id],
      [variantL.id, ivory.id],
      [variantL.id, sizeL.id],
    ]) {
      await dataSource.query(
        `INSERT INTO variant_option (variant_id, option_value_id) VALUES ($1, $2)`,
        [variantId, optionValueId],
      );
    }

    productItemId = item.id;
    ivoryMVariantId = variantM.id;
    ivoryLVariantId = variantL.id;
    ivoryId = ivory.id;
    sizeMId = sizeM.id;
    sizeLId = sizeL.id;
  }

  function getV1(id: number) {
    return request(app.getHttpServer())
      .get(`/product/v1/${id}`)
      .set('Accept-language', LanguageCode.KOREAN);
  }

  // -------------------------------------------------------------------------
  it('variants 로 실제 존재하는 옵션 조합과 재고를 내려준다', async () => {
    // When
    const res = await getV1(productItemId);

    // Then
    expect(res.status).toBe(200);

    const variants = res.body.data.variants;
    expect(variants).toHaveLength(2);

    const ivoryM = variants.find((v: any) => v.id === ivoryMVariantId);
    expect(ivoryM.sku).toBe('ONDO-IVORY-M');
    expect(ivoryM.optionValueIds).toEqual([ivoryId, sizeMId]);
    expect(ivoryM.stockQuantity).toBe(5);
    expect(ivoryM.isSoldOut).toBe(false);

    const ivoryL = variants.find((v: any) => v.id === ivoryLVariantId);
    expect(ivoryL.optionValueIds).toEqual([ivoryId, sizeLId]);
    expect(ivoryL.stockQuantity).toBe(0);
    expect(ivoryL.isSoldOut).toBe(true);
  });

  it('축별 option 맵만으로는 알 수 없던 "없는 조합"이 variants 로 드러난다', async () => {
    // When
    const res = await getV1(productItemId);

    // Then - 색 2개 × 사이즈 2개 = 4 조합처럼 보이지만 실제 SKU 는 2개뿐이다
    const colorValues =
      res.body.data.option.COLOR ?? res.body.data.option.color;
    expect(colorValues.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data.variants).toHaveLength(2);
  });

  it('shippingCost 를 응답에서 제거한다', async () => {
    // When
    const res = await getV1(productItemId);

    // Then - 배송비는 배송지로 정해지므로 상품별 값을 노출하지 않는다
    expect(res.body.data.shippingCost).toBeUndefined();
    expect(res.body.data.shippingInfo).toBe(3);
  });

  // -------------------------------------------------------------------------
  describe('출고처·예상 출고일', () => {
    const patchItem = async (body: object) =>
      request(app.getHttpServer())
        .patch(`/admin/product/item/${productItemId}`)
        .set('Authorization', `Bearer ${await getAdminToken(app)}`)
        .send(body);

    it('입력 전이면 dispatch 는 null 이다', async () => {
      const res = await getV1(productItemId);

      expect(res.body.data.dispatch).toBeNull();
    });

    it('관리자가 출고 정보만 고치면 상품상세에 보이고 옵션은 그대로다', async () => {
      // When - variantList 없이 보낸다
      const patched = await patchItem({
        shipFrom: 'KOREA',
        dispatchMinDays: 7,
        dispatchMaxDays: 14,
        weightG: 850,
        packageLengthCm: 30,
        packageWidthCm: 25,
        packageHeightCm: 10,
      });
      expect(patched.status).toBe(202);

      // Then - 고객 화면
      const res = await getV1(productItemId);
      expect(res.body.data.dispatch).toEqual({
        isOverseas: true,
        minDays: 7,
        maxDays: 14,
        label: '해외배송 · 7~14일 내 출고 예정',
      });
      expect(res.body.data.price).toBe(1400);
      // SKU ID 가 그대로여야 장바구니가 끊기지 않는다
      expect(res.body.data.variants.map((v: any) => v.id).sort()).toEqual(
        [ivoryMVariantId, ivoryLVariantId].sort(),
      );

      const zh = await request(app.getHttpServer())
        .get(`/product/v1/${productItemId}`)
        .set('Accept-language', LanguageCode.TAIWAN);
      expect(zh.body.data.dispatch.label).toBe('海外配送 · 預計 7~14 天內出貨');
      // 무게·크기·출고처 원본은 고객 응답에 넣지 않는다
      expect(res.body.data.weightG).toBeUndefined();
      expect(res.body.data.shipFrom).toBeUndefined();
    });

    it('대만 창고·파트너 출고는 대만배송으로 보인다', async () => {
      for (const shipFrom of ['TAIWAN_WAREHOUSE', 'TAIWAN_PARTNER']) {
        expect((await patchItem({ shipFrom })).status).toBe(202);

        const res = await getV1(productItemId);
        expect(res.body.data.dispatch).toEqual({
          isOverseas: false,
          minDays: null,
          maxDays: null,
          label: '대만배송',
        });
      }
    });

    it('최소일만 넣거나, 최소일이 더 크거나, 크기를 일부만 넣으면 400이다', async () => {
      expect((await patchItem({ dispatchMinDays: 7 })).status).toBe(400);
      expect(
        (await patchItem({ dispatchMinDays: 14, dispatchMaxDays: 7 })).status,
      ).toBe(400);
      expect((await patchItem({ packageLengthCm: 30 })).status).toBe(400);
      expect((await patchItem({ weightG: 0 })).status).toBe(400);

      // 저장된 값과 합쳐서 본다 — 7~14 에서 최소일만 20 으로 올리면 거절
      expect(
        (await patchItem({ dispatchMinDays: 7, dispatchMaxDays: 14 })).status,
      ).toBe(202);
      expect((await patchItem({ dispatchMinDays: 20 })).status).toBe(400);
      expect((await patchItem({ dispatchMinDays: 10 })).status).toBe(202);
    });

    it('상품 아이템을 만들 때 출고 정보를 함께 저장한다', async () => {
      const [{ product_id: productId }] = await dataSource.query(
        `SELECT product_id FROM product_item WHERE id = $1`,
        [productItemId],
      );
      const post = async (extra: object) =>
        request(app.getHttpServer())
          .post('/admin/product/item')
          .set('Authorization', `Bearer ${await getAdminToken(app)}`)
          .send({
            productId,
            mainImageUrl: '/a.png',
            price: 1000,
            shippingCost: 0,
            shippingInfo: 0,
            variantList: [],
            ...extra,
          });

      const created = await post({
        shipFrom: 'TAIWAN_WAREHOUSE',
        dispatchMinDays: 1,
        dispatchMaxDays: 3,
        weightG: 500,
      });
      expect(created.status).toBe(201);
      expect((await post({ dispatchMaxDays: 3 })).status).toBe(400);

      const rows = await dataSource.query(
        `SELECT ship_from, dispatch_min_days, dispatch_max_days, weight_g
           FROM product_item WHERE id <> $1`,
        [productItemId],
      );
      expect(rows).toEqual([
        {
          ship_from: 'TAIWAN_WAREHOUSE',
          dispatch_min_days: 1,
          dispatch_max_days: 3,
          weight_g: 500,
        },
      ]);
    });

    it('관리자 상세에서 입력한 값을 다시 읽고, null 로 비울 수 있다', async () => {
      await patchItem({ shipFrom: 'KOREA', weightG: 850 });
      const read = async () =>
        (
          await request(app.getHttpServer())
            .get(`/admin/product/item/${productItemId}`)
            .set('Authorization', `Bearer ${await getAdminToken(app)}`)
        ).body.data;

      expect(await read()).toMatchObject({ shipFrom: 'KOREA', weightG: 850 });

      // 목록에서도 어느 상품이 미입력인지 보인다
      const list = await request(app.getHttpServer())
        .get('/admin/product/item')
        .set('Authorization', `Bearer ${await getAdminToken(app)}`);
      expect(list.body.data.list[0]).toMatchObject({
        productName: '코튼 트윌 오버셔츠',
        shipFrom: 'KOREA',
        weightG: 850,
        dispatchMinDays: null,
      });

      await patchItem({ weightG: null });
      expect(await read()).toMatchObject({ shipFrom: 'KOREA', weightG: null });
    });
  });

  it('기존 v0 응답은 그대로 유지된다 (shippingCost 포함, variants 없음)', async () => {
    // When
    const res = await request(app.getHttpServer())
      .get(`/product/${productItemId}`)
      .set('Accept-language', LanguageCode.KOREAN);

    // Then - 구버전 계약을 깨지 않는다
    expect(res.status).toBe(200);
    expect(res.body.data.shippingCost).toBe(3000);
    expect(res.body.data.variants).toBeUndefined();
  });

  it('가격·이름 등 나머지 필드는 v0 와 같다', async () => {
    // When
    const [v1Res, v0Res] = await Promise.all([
      getV1(productItemId),
      request(app.getHttpServer())
        .get(`/product/${productItemId}`)
        .set('Accept-language', LanguageCode.KOREAN),
    ]);

    // Then
    expect(v1Res.body.data.id).toBe(v0Res.body.data.id);
    expect(v1Res.body.data.name).toBe('코튼 트윌 오버셔츠');
    expect(v1Res.body.data.price).toBe(1400);
    expect(v1Res.body.data.discountPrice).toBe(1280);
    expect(v1Res.body.data.brand.name).toBe('온도');
  });

  it('숫자가 아닌 id 는 404를 반환한다', async () => {
    // When - 라우트가 :id(\\d+) 로 제한되어 있어야 한다
    const res = await request(app.getHttpServer())
      .get('/product/v1/abc')
      .set('Accept-language', LanguageCode.KOREAN);

    // Then
    expect(res.status).toBe(404);
  });
});
