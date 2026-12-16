import {
  PostFeeRow,
  ShippingPolicyEntity,
} from '@app/repository/entity/shipping-policy.entity';
import { ShippingRemoteAreaEntity } from '@app/repository/entity/shipping-remote-area.entity';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { plainToInstance, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class AdminPostFeeRow implements PostFeeRow {
  @ApiProperty({
    description: '박스 실중량 상한 kg (이하). 5 · 10 · 15 · 20 고정',
    example: 5,
  })
  @IsInt()
  maxWeightKg: number;

  @ApiProperty({ description: '동일 권역 NT$', example: 70 })
  @IsInt()
  @Min(0)
  sameZone: number;

  @ApiProperty({ description: '본섬 타지역 NT$', example: 80 })
  @IsInt()
  @Min(0)
  mainIsland: number;

  @ApiProperty({ description: '본섬 ↔ 외섬 NT$', example: 100 })
  @IsInt()
  @Min(0)
  remoteIsland: number;
}

export class GetAdminShippingPolicyResponse {
  @ApiProperty({ description: '본섬 배송비', example: 60 })
  baseFee: number;

  @ApiProperty({ description: '외섬 정상 배송비', example: 100 })
  remoteIslandFee: number;

  @ApiProperty({
    description: '외섬 프로모션 여부. true 면 외섬에도 baseFee 를 적용한다',
    example: true,
  })
  remoteIslandPromotion: boolean;

  @ApiProperty({ description: '무료배송 임계금액', example: 1150 })
  freeShippingThreshold: number;

  @ApiProperty({
    description:
      '국제배송비 지원 할인 ON/OFF. NT$4,000 이상 120/250/450/700 (구간별 하나)',
    example: false,
  })
  internationalDiscountEnabled: boolean;

  @ApiProperty({
    description:
      '박스 단위 새 요금(한국배송비 + 편의점·우체국) 사용 여부. 켜면 baseFee · remoteIslandFee · remoteIslandPromotion 은 쓰지 않는다',
    example: false,
  })
  boxFeeEnabled: boolean;

  @ApiProperty({
    description:
      '새 요금에서 무료배송 사용 여부. 켜면 freeShippingThreshold 이상일 때 대만 국내 배송비만 0 이 된다 (한국배송비는 그대로)',
    example: false,
  })
  freeShippingEnabled: boolean;

  @ApiProperty({
    description: '우체국 구간 요금 (박스당). 무게 오름차순 4줄',
    type: [AdminPostFeeRow],
  })
  postFees: AdminPostFeeRow[];

  static from(entity: ShippingPolicyEntity) {
    return plainToInstance(this, {
      baseFee: entity.baseFee,
      remoteIslandFee: entity.remoteIslandFee,
      remoteIslandPromotion: entity.remoteIslandPromotion,
      freeShippingThreshold: entity.freeShippingThreshold,
      internationalDiscountEnabled: entity.internationalDiscountEnabled,
      boxFeeEnabled: entity.boxFeeEnabled,
      freeShippingEnabled: entity.freeShippingEnabled,
      postFees: entity.getPostFees(),
    });
  }
}

export class PatchAdminShippingPolicyRequest {
  @ApiPropertyOptional({ description: '본섬 배송비', example: 60 })
  @IsInt()
  @Min(0)
  @IsOptional()
  baseFee?: number;

  @ApiPropertyOptional({
    description: '외섬 정상 배송비. 프로모션가로 덮어쓰지 말 것',
    example: 100,
  })
  @IsInt()
  @Min(0)
  @IsOptional()
  remoteIslandFee?: number;

  @ApiPropertyOptional({
    description: '외섬 프로모션 종료는 이 값을 false 로 바꾸면 된다',
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  remoteIslandPromotion?: boolean;

  @ApiPropertyOptional({
    description: '무료배송 임계금액. 기존 주문 금액에는 영향을 주지 않는다',
    example: 1150,
  })
  @IsInt()
  @Min(0)
  @IsOptional()
  freeShippingThreshold?: number;

  @ApiPropertyOptional({
    description:
      '국제배송비 지원 할인 켜기/끄기. 무료배송 임계금액(4000)은 freeShippingThreshold 로 따로 맞춘다. 기존 주문에는 영향 없다',
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  internationalDiscountEnabled?: boolean;

  @ApiPropertyOptional({
    description:
      '박스 단위 새 요금 켜기/끄기. 켜는 즉시 기존 무료배송도 멈춘다. 출고처·무게·포장 크기가 빈 상품은 주문할 수 없게 되므로 다 넣은 뒤 켠다. 기존 주문에는 영향 없다',
    example: true,
  })
  @IsBoolean()
  @IsOptional()
  boxFeeEnabled?: boolean;

  @ApiPropertyOptional({
    description: '새 요금에서 무료배송 켜기/끄기 (대만 국내 배송비만 0)',
    example: false,
  })
  @IsBoolean()
  @IsOptional()
  freeShippingEnabled?: boolean;

  @ApiPropertyOptional({
    description:
      '우체국 구간 요금 전체. 5 · 10 · 15 · 20kg 순서로 4줄을 모두 보낸다',
    type: [AdminPostFeeRow],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => AdminPostFeeRow)
  @IsOptional()
  postFees?: AdminPostFeeRow[];
}

export class GetAdminShippingRemoteAreaResponse {
  @ApiProperty({ description: '외섬 지역 규칙 ID', example: 1 })
  id: number;

  @ApiProperty({ description: '縣市', example: '澎湖縣' })
  city: string;

  @ApiPropertyOptional({
    description: '區/鄉. null 이면 해당 縣 전체가 외섬이다',
    example: null,
  })
  district?: string;

  @ApiProperty({ description: '판정에 사용할지 여부', example: true })
  isActive: boolean;

  static from(entity: ShippingRemoteAreaEntity) {
    return plainToInstance(this, {
      id: entity.id,
      city: entity.city,
      district: entity.district,
      isActive: entity.isActive,
    });
  }
}

export class PostAdminShippingRemoteAreaRequest {
  @ApiProperty({ description: '縣市', example: '澎湖縣' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  city: string;

  @ApiPropertyOptional({
    description:
      '區/鄉. 생략하면 해당 縣 전체가 외섬이 된다. 綠島鄉·蘭嶼鄉 처럼 縣 일부만 외섬일 때 지정한다',
    example: '綠島鄉',
  })
  @IsString()
  @IsOptional()
  @MaxLength(255)
  district?: string;

  @ApiPropertyOptional({ description: '판정 사용 여부', example: true })
  @IsBoolean()
  @IsOptional()
  isActive?: boolean;
}
