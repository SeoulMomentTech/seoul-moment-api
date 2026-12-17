import { ParcelStatus } from '@app/repository/enum/order.enum';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsISO8601,
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export class PostAdminOrderParcelItemRequest {
  @ApiProperty({ description: '주문상품 ID', example: 1 })
  @IsInt()
  @IsPositive()
  orderItemId: number;

  @ApiProperty({
    description:
      '이 박스에 담을 수량. 다른 박스에 담은 수량까지 더해 주문 수량을 넘을 수 없다',
    example: 1,
  })
  @IsInt()
  @IsPositive()
  quantity: number;
}

export class PostAdminOrderParcelRequest {
  @ApiProperty({
    description: '담을 상품 (1~50개). 같은 orderItemId 를 두 번 보내면 400',
    type: [PostAdminOrderParcelItemRequest],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(50)
  @ArrayUnique((item?: PostAdminOrderParcelItemRequest) => item?.orderItemId)
  @ValidateNested({ each: true })
  @Type(() => PostAdminOrderParcelItemRequest)
  items: PostAdminOrderParcelItemRequest[];
}

export class PostAdminOrderParcelResponse {
  @ApiProperty({ description: '만든 박스 ID', example: 12 })
  parcelId: number;
}

export class PostAdminOrderParcelStatusRequest {
  @ApiProperty({
    description:
      '상태를 바꿀 박스 ID (1~100개). 하나라도 바꿀 수 없으면 전부 바뀌지 않는다',
    example: [12, 13],
    type: [Number],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  @IsPositive({ each: true })
  parcelIds: number[];

  @ApiProperty({
    description:
      '바꿀 상태. SHIPPED(배송 시작)가 운송사 인계다 — 물건을 실제로 넘길 때 누른다. 앞·뒤 어느 쪽으로든 바꿀 수 있고 이력에 남는다',
    enum: ParcelStatus,
  })
  @IsEnum(ParcelStatus)
  status: ParcelStatus;

  @ApiPropertyOptional({
    description:
      'DELIVERED 일 때 실제 수령 시각 (ISO 8601, 시간대 Z 또는 +08:00 필수). 모르면 생략한다 — 지금 시각으로 채우지 않고 자동 구매확정도 하지 않는다. 나중에 같은 상태로 다시 보내 채울 수 있다. 미래 시각·다른 상태와 함께 보내면 400',
    example: '2026-12-17T06:30:00Z',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/T.*(Z|[+-]\d{2}:\d{2})$/, {
    message: 'deliveredAt must include a time and a timezone (Z or +08:00)',
  })
  deliveredAt?: string;

  @ApiPropertyOptional({
    description: '박스 이력에 남길 메모',
    example: '창구 접수',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class PatchAdminOrderParcelRequest {
  @ApiPropertyOptional({
    description: '대만 국내운송사. 빈 문자열·null 이면 지운다',
    example: '7-ELEVEN',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  carrier?: string | null;

  @ApiPropertyOptional({
    description: '대만 국내운송장 번호. 빈 문자열·null 이면 지운다',
    example: 'D1234567890',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  trackingNo?: string | null;

  @ApiPropertyOptional({
    description:
      '자동 구매확정 보류. 분쟁·조사 중인 박스를 true 로 두면 7일이 지나도 확정하지 않는다',
    example: true,
  })
  @IsOptional()
  @IsBoolean()
  isConfirmationHeld?: boolean;
}

export class GetAdminOrderParcelEventResponse {
  @ApiProperty({ example: 31 })
  eventId: number;

  @ApiProperty({
    description: '박스 ID (order.parcels[].parcelId)',
    example: 12,
  })
  parcelId: number;

  @ApiProperty({ enum: ParcelStatus })
  status: ParcelStatus;

  @ApiProperty({ example: '픽업 대기 중' })
  statusLabel: string;

  @ApiProperty({
    description: '실제로 일어난 시각. 모르면 기록한 시각',
  })
  occurredAt: Date;

  @ApiPropertyOptional({ description: '처리한 관리자 ID', nullable: true })
  adminId: number | null;

  @ApiPropertyOptional({
    description: '무엇이 어떻게 바뀌었는지와 메모',
    nullable: true,
    example: 'PREPARING → SHIPPED · 창구 접수',
  })
  message: string | null;

  @ApiPropertyOptional({
    description:
      'ECPay 상태 코드 원본. 있으면 물류사가 알린 이력이고 message 는 중국어 원문이다',
    nullable: true,
    example: '2073',
  })
  logisticsCode: string | null;

  @ApiProperty({
    description:
      '박스 상태에 반영했는지. false 면 늦게 온 과거 알림이거나 상태표에 없는 코드라 기록만 한 것이다',
  })
  isApplied: boolean;
}
