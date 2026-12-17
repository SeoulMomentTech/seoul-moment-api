import { ShippingPolicyEntity } from '@app/repository/entity/shipping-policy.entity';
import { LogisticsChannel } from '@app/repository/enum/logistics.enum';
import { CvsChain, ShippingType } from '@app/repository/enum/order.enum';
import { ShipFrom } from '@app/repository/enum/product.enum';

import {
  calculateKoreaFee,
  calculatePostFee,
  PostZone,
  quoteShipping,
  ShippingItem,
  ShippingTarget,
  ShippingUnavailableReason,
  toPostZone,
} from '../apps/api/src/module/shipping/shipping-quote';

/** 배송 정책 2026-12-15 의 검수 예시를 그대로 옮긴 것 */
describe('박스 단위 배송비', () => {
  const policy = new ShippingPolicyEntity();

  function item(over: Partial<ShippingItem> = {}): ShippingItem {
    return {
      productItemId: 1,
      quantity: 1,
      unitAmount: 1000,
      shipFrom: ShipFrom.TAIWAN_WAREHOUSE,
      weightG: 1000,
      sizeCm: [30, 20, 10],
      ...over,
    };
  }

  function quote(
    items: ShippingItem[],
    over: Partial<ShippingTarget> = {},
    isFree = false,
  ) {
    const result = quoteShipping(
      items,
      policy,
      {
        shippingType: ShippingType.HOME,
        postZone: PostZone.MAIN,
        cvsChain: null,
        isRemoteStore: false,
        ...over,
      },
      isFree,
    );
    const [post, seven, family] = result.options;

    return { ...result, post, seven, family };
  }

  it.each([
    [0, 0],
    [1000, 990],
    [5000, 990],
    [5400, 990],
    [5499, 990],
    [5500, 1160],
    [6499, 1160],
    [6500, 1330],
  ])('한국배송비: %ig → NT$%i', (weightG, fee) => {
    expect(calculateKoreaFee(weightG)).toBe(fee);
  });

  it.each([
    [5000, PostZone.SAME, 70],
    [5000, PostZone.MAIN, 80],
    [5100, PostZone.MAIN, 100],
    [5001, PostZone.REMOTE, 125],
    [10_000, PostZone.SAME, 90],
    [15_000, PostZone.MAIN, 120],
    [20_000, PostZone.REMOTE, 180],
  ])('우체국: %ig %s → NT$%i', (weightG, zone, fee) => {
    expect(calculatePostFee(policy.getPostFees(), weightG, zone)).toBe(fee);
  });

  it('타이베이·신베이·지룽은 동일 권역이고 台/臺 표기를 가리지 않는다', () => {
    expect(
      ['台北市', '臺北市', '新北市', '基隆市'].map((c) => toPostZone(c, false)),
    ).toEqual(Array(4).fill(PostZone.SAME));
    expect(toPostZone('臺中市', false)).toBe(PostZone.MAIN);
    expect(toPostZone('', false)).toBe(PostZone.MAIN);
    expect(toPostZone('澎湖縣', true)).toBe(PostZone.REMOTE);
  });

  it('한국 출고 상품 무게만 합산하고 한 번만 반올림한다', () => {
    // 2.4kg × 2 + 대만 3kg. 하나씩 반올림하면 4kg, 합산하면 4.8kg 이다
    const result = quote([
      item({ shipFrom: ShipFrom.KOREA, weightG: 2750, quantity: 2 }),
      item({ weightG: 3000 }),
    ]);

    expect(result.koreaFee).toBe(1160);
  });

  it('NT$20,000 까지 편의점 1박스, 20,001 부터 나눈다', () => {
    expect(quote([item({ unitAmount: 10_000, quantity: 2 })]).seven).toEqual(
      expect.objectContaining({ boxCount: 1, fee: 70 }),
    );

    // NT$12,000 + NT$9,000 → 2박스 140. 우체국은 한 박스 80
    const split = quote([
      item({ unitAmount: 12_000 }),
      item({ unitAmount: 9000 }),
    ]);
    expect(split.seven).toEqual(
      expect.objectContaining({ boxCount: 2, fee: 140 }),
    );
    expect(split.family.fee).toBe(140);
    expect(split.post).toEqual(
      expect.objectContaining({ boxCount: 1, fee: 80 }),
    );
  });

  it('단일 상품이 NT$20,000 을 넘으면 편의점만 막고 우체국은 된다', () => {
    const result = quote([item({ unitAmount: 20_001 })]);

    expect(result.seven).toEqual(
      expect.objectContaining({
        isAvailable: false,
        unavailableReason: ShippingUnavailableReason.OVER_AMOUNT,
        fee: 0,
      }),
    );
    expect(result.post.isAvailable).toBe(true);
  });

  it('편의점 규격은 경계값을 포함하고 체인마다 다르다', () => {
    // 45 + 30 + 30 = 105 → 둘 다 된다
    const edge = quote([item({ sizeCm: [45, 30, 30], weightG: 10_000 })]);
    expect([edge.seven.isAvailable, edge.family.isAvailable]).toEqual([
      true,
      true,
    ]);

    // 두 번째 변이 31 이면 FamilyMart 만 안 된다
    const second = quote([item({ sizeCm: [45, 31, 10] })]);
    expect(second.seven.isAvailable).toBe(true);
    expect(second.family.unavailableReason).toBe(
      ShippingUnavailableReason.OVER_SIZE,
    );

    expect(quote([item({ sizeCm: [46, 10, 10] })]).seven.isAvailable).toBe(
      false,
    );
    expect(quote([item({ weightG: 10_001 })]).seven.unavailableReason).toBe(
      ShippingUnavailableReason.OVER_WEIGHT,
    );
  });

  it('크기나 무게가 넘치면 금액과 상관없이 나눈다', () => {
    // 두께 20 × 3 = 60 > 45 → 2개 + 1개
    expect(
      quote([item({ sizeCm: [30, 25, 20], quantity: 3 })]).seven.boxCount,
    ).toBe(2);
    // 4kg × 3 = 12kg > 10kg
    expect(
      quote([item({ sizeCm: [20, 10, 5], weightG: 4000, quantity: 3 })]).seven
        .boxCount,
    ).toBe(2);
  });

  it('우체국 20kg 초과는 최고 구간을 붙이지 않고 박스를 나눠 각각 계산한다', () => {
    // 8kg × 3 → 16kg(145) + 8kg(100)
    expect(quote([item({ weightG: 8000, quantity: 3 })]).post).toEqual(
      expect.objectContaining({ boxCount: 2, fee: 245 }),
    );
    expect(quote([item({ weightG: 20_001 })]).post.unavailableReason).toBe(
      ShippingUnavailableReason.OVER_WEIGHT,
    );
    // 세 변 합 150 까지
    expect(quote([item({ sizeCm: [60, 50, 40] })]).post.isAvailable).toBe(true);
    expect(quote([item({ sizeCm: [60, 50, 41] })]).post.unavailableReason).toBe(
      ShippingUnavailableReason.OVER_SIZE,
    );
  });

  it('출고처가 다르면 한 박스에 섞지 않는다', () => {
    expect(
      quote([item(), item({ shipFrom: ShipFrom.KOREA })]).seven.boxCount,
    ).toBe(2);
  });

  it.each([{ shipFrom: null }, { weightG: null }, { sizeCm: null }])(
    '상품 정보가 비면 요금을 추측하지 않는다 (%o)',
    (missing) => {
      const result = quote([item(), item({ productItemId: 7, ...missing })]);

      expect(result.selected.unavailableReason).toBe(
        ShippingUnavailableReason.MISSING_PRODUCT_INFO,
      );
      expect(result.selected.blockedProductItemIds).toEqual([7]);
    },
  );

  it('켜진 채널을 모두 막은 상품이 있으면 그 방법만 막는다', () => {
    // Given
    const blocked = item({
      productItemId: 7,
      blockedChannels: [LogisticsChannel.UNIMARTC2C, LogisticsChannel.POST],
    });
    const both = [LogisticsChannel.UNIMARTC2C, LogisticsChannel.UNIMART];

    // When
    const onlyC2C = quote([item(), blocked], {
      shippingType: null,
      enabledChannels: [LogisticsChannel.UNIMARTC2C, LogisticsChannel.FAMIC2C],
    });

    // Then - 주소배송과 7-ELEVEN 이 막혀 FamilyMart 로 예상한다
    expect(onlyC2C.seven).toMatchObject({
      unavailableReason: ShippingUnavailableReason.PRODUCT_RESTRICTED,
      blockedProductItemIds: [7],
    });
    expect(onlyC2C.post.unavailableReason).toBe(
      ShippingUnavailableReason.PRODUCT_RESTRICTED,
    );
    expect(onlyC2C.selected).toBe(onlyC2C.family);
    // B2C 도 켜져 있으면 B2C 로 보낼 수 있다. 끈 편의점은 아예 못 고른다
    expect(quote([blocked], { enabledChannels: both }).seven.isAvailable).toBe(
      true,
    );
    expect(
      quote([item()], { enabledChannels: both }).family.unavailableReason,
    ).toBe(ShippingUnavailableReason.UNSUPPORTED_STORE);
  });

  it('외섬 매장은 7-ELEVEN 만, Hi-Life 는 받지 않는다', () => {
    const select = (cvsChain: CvsChain, isRemoteStore: boolean) =>
      quote([item()], {
        shippingType: ShippingType.CVS,
        cvsChain,
        isRemoteStore,
      }).selected;

    expect(select(CvsChain.UNIMART, true).fee).toBe(70);
    expect(select(CvsChain.FAMI, false).fee).toBe(70);
    expect(select(CvsChain.FAMI, true).unavailableReason).toBe(
      ShippingUnavailableReason.UNSUPPORTED_STORE,
    );
    expect(select(CvsChain.HILIFE, false).unavailableReason).toBe(
      ShippingUnavailableReason.UNSUPPORTED_STORE,
    );
  });

  it('무료배송을 다시 켜도 한국배송비는 남는다', () => {
    const result = quote([item({ shipFrom: ShipFrom.KOREA })], {}, true);

    expect(result.koreaFee).toBe(990);
    expect(result.selected).toEqual(
      expect.objectContaining({ boxCount: 1, fee: 0 }),
    );
  });

  it('남은 자리에 가벼운 상품을 먼저 채운다', () => {
    // 6kg × 3 은 10kg 박스에 하나씩, 남은 4kg 자리에 2kg 이 2개씩 (6개 → 3박스 그대로)
    const heavy = item({ weightG: 6000, quantity: 3, sizeCm: [30, 20, 10] });
    const light = (quantity: number) =>
      item({ weightG: 2000, quantity, sizeCm: [20, 10, 5] });

    expect(quote([light(6), heavy]).seven.boxCount).toBe(3);
    expect(quote([light(7), heavy]).seven.boxCount).toBe(4);
  });

  it('최대 주문(100줄 × 999개)도 금방 끝난다', () => {
    const started = Date.now();
    const result = quote(
      Array.from({ length: 100 }, (_, i) =>
        item({ quantity: 999, weightG: 9000 + i, sizeCm: [45, 30, 30] }),
      ),
    );

    expect(result.seven.boxCount).toBe(99_900);
    expect(Date.now() - started).toBeLessThan(500);
  });
});
