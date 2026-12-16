import { ShippingPolicyEntity } from '@app/repository/entity/shipping-policy.entity';
import { LanguageCode } from '@app/repository/enum/language.enum';
import { ShipFrom } from '@app/repository/enum/product.enum';
import { getDispatchLabel } from '@app/repository/helper/order-status.helper';
import { ApiProperty } from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';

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

export class GetShippingPolicyResponse {
  @ApiProperty({ description: '본섬 배송비', example: 60 })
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
    description: '무료배송 임계금액. 본섬·외섬 구분 없이 적용된다',
    example: 1150,
  })
  freeShippingThreshold: number;

  static from(entity: ShippingPolicyEntity) {
    return plainToInstance(this, {
      baseFee: entity.baseFee,
      remoteIslandFee: entity.remoteIslandFee,
      remoteIslandPromotion: entity.remoteIslandPromotion,
      freeShippingThreshold: entity.freeShippingThreshold,
    });
  }
}
