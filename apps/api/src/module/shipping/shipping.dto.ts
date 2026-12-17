import { ShippingPolicyEntity } from '@app/repository/entity/shipping-policy.entity';
import { LanguageCode } from '@app/repository/enum/language.enum';
import { CvsChain, ShippingType } from '@app/repository/enum/order.enum';
import { ShipFrom } from '@app/repository/enum/product.enum';
import { getDispatchLabel } from '@app/repository/helper/order-status.helper';
import { ApiProperty } from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';

import {
  CVS_BOX_FEE,
  KOREA_BASE_FEE,
  ShippingUnavailableReason,
} from './shipping-quote';

/** 상품의 배송 구분과 예상 출고일. 자체 창고인지 파트너인지는 고객에게 알리지 않는다 */
export class GetDispatchInfoResponse {
  @ApiProperty({
    description: '해외배송(한국 출고) 여부. false 면 대만배송',
    example: true,
  })
  isOverseas: boolean;

  @ApiProperty({
    description: '예상 출고 최소일 (달력일). 입력 전이면 null',
    example: 7,
    nullable: true,
  })
  minDays: number | null;

  @ApiProperty({
    description: '예상 출고 최대일 (달력일). 입력 전이면 null',
    example: 14,
    nullable: true,
  })
  maxDays: number | null;

  @ApiProperty({
    description: '화면에 그대로 보여 줄 문구 (Accept-language 기준)',
    example: '해외배송 · 7~14일 내 출고 예정',
  })
  label: string;

  /** 출고처를 아직 안 넣은 상품(과 그 전의 주문)은 null — 추측해서 보여주지 않는다 */
  static from(
    source:
      | {
          shipFrom?: ShipFrom | null;
          dispatchMinDays?: number | null;
          dispatchMaxDays?: number | null;
        }
      | null
      | undefined,
    language?: LanguageCode,
  ): GetDispatchInfoResponse | null {
    if (!source?.shipFrom) {
      return null;
    }

    const minDays = source.dispatchMinDays ?? null;
    const maxDays = source.dispatchMaxDays ?? null;

    return plainToInstance(this, {
      isOverseas: source.shipFrom === ShipFrom.KOREA,
      minDays,
      maxDays,
      label: getDispatchLabel(source.shipFrom, minDays, maxDays, language),
    });
  }
}

/** 배송비를 두 줄로 나눈 값. 장바구니·주문서 응답이 상속한다 */
export class ShippingFeeBreakdownResponse {
  @ApiProperty({
    description:
      '한국배송비 NT$ (한국 → 대만). 한국 출고 상품이 없거나 새 요금이 꺼져 있으면 0',
    example: 990,
  })
  koreaShippingFee: number;

  @ApiProperty({
    description:
      '대만 국내 배송비 NT$. koreaShippingFee 와 더하면 전체 배송비다',
    example: 70,
  })
  domesticShippingFee: number;

  @ApiProperty({
    description:
      '고른 방법으로 보낼 수 없는 이유. 보낼 수 있으면 null. 값이 있으면 배송비가 확정되지 않아 주문할 수 없다',
    enum: ShippingUnavailableReason,
    nullable: true,
    example: null,
  })
  shippingUnavailableReason: ShippingUnavailableReason | null;

  @ApiProperty({
    description:
      '위 이유를 만든 상품 (productItemId). 따로 주문하거나 빼라고 안내할 때 쓴다. 상품 탓이 아니면 빈 배열',
    example: [],
    type: [Number],
  })
  shippingUnavailableProductItemIds: number[];
}

/** 수령 방법 하나의 박스 수와 배송비 */
export class GetShippingOptionResponse {
  @ApiProperty({ enum: ShippingType, example: ShippingType.CVS })
  shippingType: ShippingType;

  @ApiProperty({
    description: '편의점 체인. 주소배송이면 null',
    enum: CvsChain,
    nullable: true,
    example: CvsChain.UNIMART,
  })
  cvsChain: CvsChain | null;

  @ApiProperty({ description: '이 방법을 고를 수 있는지', example: true })
  isAvailable: boolean;

  @ApiProperty({
    description:
      '고를 수 없는 이유. MISSING_PRODUCT_INFO 상품 정보 미입력 / OVER_SIZE·OVER_WEIGHT·OVER_AMOUNT 상품 1개가 크기·무게·박스당 NT$20,000 초과 / UNSUPPORTED_STORE 보내지 않는 편의점 / PRODUCT_RESTRICTED 이 방법으로 보낼 수 없는 상품이 있음',
    enum: ShippingUnavailableReason,
    nullable: true,
    example: null,
  })
  unavailableReason: ShippingUnavailableReason | null;

  @ApiProperty({ description: '박스 수. 고를 수 없으면 0', example: 2 })
  boxCount: number;

  @ApiProperty({
    description: '대만 국내 배송비 NT$ (박스 합계). 고를 수 없으면 0',
    example: 140,
  })
  fee: number;

  @ApiProperty({
    description: '이 방법을 막은 상품 (productItemId). 없으면 빈 배열',
    example: [],
    type: [Number],
  })
  blockedProductItemIds: number[];
}

export class GetShippingPolicyResponse {
  @ApiProperty({
    description:
      '본섬 배송비. 새 요금이면 우체국 5kg 이하 본섬 타지역 요금이다',
    example: 60,
  })
  baseFee: number;

  @ApiProperty({
    description:
      '외섬 정상 배송비. 프로모션 중이면 실제로는 baseFee 가 적용된다',
    example: 100,
  })
  remoteIslandFee: number;

  @ApiProperty({
    description: '외섬 프로모션 여부. true 면 외섬에도 baseFee 가 적용된다',
    example: true,
  })
  remoteIslandPromotion: boolean;

  @ApiProperty({
    description:
      '무료배송 임계금액. 본섬·외섬 구분 없이 적용된다. 0 이면 무료배송이 없다 (안내를 숨긴다)',
    example: 1150,
  })
  freeShippingThreshold: number;

  @ApiProperty({
    description: '박스 단위 새 요금을 쓰는지',
    example: true,
  })
  isBoxFeeEnabled: boolean;

  @ApiProperty({ description: '편의점 박스당 요금 (새 요금)', example: 70 })
  cvsBoxFee: number;

  @ApiProperty({
    description: '한국배송비 기본요금, 5kg 까지 (새 요금)',
    example: 990,
  })
  koreaBaseFee: number;

  static from(entity: ShippingPolicyEntity) {
    const isBox = entity.boxFeeEnabled;

    return plainToInstance(this, {
      baseFee: isBox ? entity.getPostFees()[0].mainIsland : entity.baseFee,
      remoteIslandFee: entity.getRemoteIslandGuideFee(),
      remoteIslandPromotion: !isBox && entity.remoteIslandPromotion,
      freeShippingThreshold: entity.getActiveFreeThreshold(),
      isBoxFeeEnabled: isBox,
      cvsBoxFee: CVS_BOX_FEE,
      koreaBaseFee: KOREA_BASE_FEE,
    });
  }
}
