import { LogisticsSettingEntity } from '@app/repository/entity/logistics-setting.entity';
import { OrderParcelEntity } from '@app/repository/entity/order-parcel.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import { LanguageCode } from '@app/repository/enum/language.enum';
import {
  LogisticsChannel,
  ParcelRegisterFailure,
  ParcelRegistrationFilter,
} from '@app/repository/enum/logistics.enum';
import {
  DeliveryStage,
  ParcelStatus,
  ShippingType,
} from '@app/repository/enum/order.enum';
import { getParcelStatusLabel } from '@app/repository/helper/parcel-status.helper';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, plainToInstance } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  Length,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { ParcelLogisticsResponse } from '../../logistics/logistics.dto';
import {
  CVS_PHONE_PATTERN,
  CVS_RECIPIENT_NAME_PATTERN,
} from '../../user/order/user.order.dto';
import { ListFilterDto } from '../admin.dto';

/** 채널별 분실 보상 한도 (NT$). null 은 한도 없음 — 경고하지 않는다 */
export class LogisticsCompensationLimits {
  @ApiPropertyOptional({ example: 4000, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  UNIMARTC2C?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  UNIMART?: number | null;

  @ApiPropertyOptional({ example: 5000, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  FAMIC2C?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  FAMI?: number | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  POST?: number | null;
}

export class PatchAdminLogisticsSettingRequest {
  @ApiPropertyOptional({
    description:
      'ECPay 계약이 끝난 채널만 켠다. 편의점 브랜드의 채널을 모두 끄면 고객이 그 편의점을 고를 수 없다. ' +
      'POST 는 관리자 자동 접수만 켜고 끈다 (고객의 주소배송 선택과 무관)',
    enum: LogisticsChannel,
    isArray: true,
    example: [LogisticsChannel.UNIMARTC2C, LogisticsChannel.FAMIC2C],
  })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsEnum(LogisticsChannel, { each: true })
  enabledChannels?: LogisticsChannel[];

  @ApiPropertyOptional({
    description:
      '채널별 분실 보상 한도 (NT$). 통째로 바뀐다 — 안 보낸 채널은 한도가 없어진다',
    type: LogisticsCompensationLimits,
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => LogisticsCompensationLimits)
  compensationLimits?: LogisticsCompensationLimits;

  @ApiPropertyOptional({
    description:
      '발송인 실명. 중문 2–5자 또는 영문 4–10자. 편의점 반송품을 신분증으로 찾아야 해서 회사명은 쓸 수 없다',
    example: '王小明',
  })
  @IsOptional()
  @IsString()
  @Matches(CVS_RECIPIENT_NAME_PATTERN, {
    message:
      'senderName must be 2–5 Chinese characters or 4–10 English letters',
  })
  senderName?: string;

  @ApiPropertyOptional({
    description: '발송인 휴대폰 (09 + 8자리)',
    example: '0912345678',
  })
  @IsOptional()
  @IsString()
  @Matches(CVS_PHONE_PATTERN, {
    message: 'senderCellphone must be 09 + 8 digits',
  })
  senderCellphone?: string;

  @ApiPropertyOptional({
    description: '회사명 (관리용. ECPay 로 보내지 않는다)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  senderCompanyName?: string;

  @ApiPropertyOptional({
    description: '발송지 우편번호 (우체국 접수에 필요)',
    example: '106',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\d{3,6}$/, { message: 'senderZipCode must be 3–6 digits' })
  senderZipCode?: string;

  @ApiPropertyOptional({
    description: '발송지 주소 7–60자 (우체국 접수에 필요)',
    example: '台北市大安區忠孝東路四段1號',
  })
  @IsOptional()
  @IsString()
  @Length(7, 60)
  senderAddress?: string;
}

export class GetAdminLogisticsSettingResponse {
  @ApiProperty({ enum: LogisticsChannel, isArray: true })
  enabledChannels: LogisticsChannel[];

  @ApiProperty({ type: LogisticsCompensationLimits })
  compensationLimits: LogisticsCompensationLimits;

  @ApiPropertyOptional({ nullable: true })
  senderName: string | null;

  @ApiPropertyOptional({ nullable: true })
  senderCellphone: string | null;

  @ApiPropertyOptional({ nullable: true })
  senderCompanyName: string | null;

  @ApiPropertyOptional({ nullable: true })
  senderZipCode: string | null;

  @ApiPropertyOptional({ nullable: true })
  senderAddress: string | null;

  static from(entity: LogisticsSettingEntity) {
    return plainToInstance(this, {
      enabledChannels: entity.getEnabledChannels(),
      compensationLimits: entity.compensationLimits ?? {},
      senderName: entity.senderName ?? null,
      senderCellphone: entity.senderCellphone ?? null,
      senderCompanyName: entity.senderCompanyName ?? null,
      senderZipCode: entity.senderZipCode ?? null,
      senderAddress: entity.senderAddress ?? null,
    });
  }
}

export class GetAdminLogisticsParcelListRequest extends ListFilterDto {
  @ApiProperty({
    description:
      'TO_REGISTER 접수할 박스 / REGISTERED 접수했고 아직 안 넘긴 박스 (출력 대상) / PROBLEM 반송·분실·매장 재선택처럼 손봐야 하는 박스',
    enum: ParcelRegistrationFilter,
    example: ParcelRegistrationFilter.TO_REGISTER,
  })
  @IsEnum(ParcelRegistrationFilter)
  filter: ParcelRegistrationFilter;

  @ApiPropertyOptional({
    description:
      '박스의 배송 단계. 대만에 도착한 것만 접수하려면 ARRIVED_TAIWAN',
    enum: DeliveryStage,
  })
  @IsOptional()
  @IsEnum(DeliveryStage)
  deliveryStage?: DeliveryStage;
}

export class GetAdminLogisticsParcelItemResponse {
  @ApiProperty({ example: 1 })
  orderItemId: number;

  @ApiPropertyOptional({ nullable: true, example: '코튼 트윌 오버셔츠' })
  productName: string | null;

  @ApiPropertyOptional({ nullable: true, example: 'IVORY / M' })
  optionText: string | null;

  @ApiProperty({ example: 1 })
  quantity: number;
}

export class GetAdminLogisticsParcelResponse extends ParcelLogisticsResponse {
  @ApiProperty({ example: 1 })
  orderId: number;

  @ApiProperty({ example: 'SM20261217-7K3QX9' })
  orderNumber: string;

  @ApiProperty({
    description:
      '발송 금지. 주문이 취소·환불됐거나 진행 중이라 접수·출력·배송 시작이 409 로 막힌다. 접수했으면 접수를 취소한다',
  })
  isShippingBlocked: boolean;

  @ApiProperty({ enum: ParcelStatus })
  status: ParcelStatus;

  @ApiProperty({ example: '대만 창고 입고' })
  statusLabel: string;

  @ApiPropertyOptional({ nullable: true })
  carrier: string | null;

  @ApiPropertyOptional({ nullable: true })
  trackingNo: string | null;

  @ApiProperty({ enum: ShippingType })
  shippingType: ShippingType;

  @ApiProperty({ example: '李佳蓉' })
  recipientName: string;

  @ApiProperty({
    description: '편의점이면 매장명과 번호, 주소배송이면 주소',
    example: '建盛門市 (131386)',
  })
  destination: string;

  @ApiProperty({ type: [GetAdminLogisticsParcelItemResponse] })
  items: GetAdminLogisticsParcelItemResponse[];

  static fromParcel(
    parcel: OrderParcelEntity,
    order: OrderEntity,
    logistics: ParcelLogisticsResponse & { isShippingBlocked: boolean },
    language?: LanguageCode,
  ): GetAdminLogisticsParcelResponse {
    const { shipping } = order;

    return plainToInstance(this, {
      ...logistics,
      orderId: order.id,
      orderNumber: order.orderNumber,
      status: parcel.status,
      statusLabel: getParcelStatusLabel(
        parcel.status,
        shipping.shippingType,
        language,
      ),
      carrier: parcel.carrier ?? null,
      trackingNo: parcel.trackingNo ?? null,
      shippingType: shipping.shippingType,
      recipientName: shipping.recipientName,
      destination:
        shipping.shippingType === ShippingType.CVS
          ? `${shipping.cvsStoreName} (${shipping.cvsStoreId})`
          : [shipping.city, shipping.district, shipping.detailAddress]
              .filter(Boolean)
              .join(''),
      items: this.toItems(parcel, order),
    });
  }

  private static toItems(parcel: OrderParcelEntity, order: OrderEntity) {
    return parcel.items.map(({ orderItemId, quantity }) => {
      const item = order.items.find((line) => line.id === orderItemId);

      return {
        orderItemId,
        productName: item?.productNameSnapshot ?? null,
        optionText: item?.optionTextSnapshot ?? null,
        quantity,
      };
    });
  }
}

export class PostAdminParcelRegisterItemRequest {
  @ApiProperty({ example: 12 })
  @IsInt()
  @IsPositive()
  parcelId: number;

  @ApiProperty({
    description: '박스의 channels 중 isAvailable 이 true 인 것',
    enum: LogisticsChannel,
  })
  @IsEnum(LogisticsChannel)
  channel: LogisticsChannel;
}

export class PostAdminParcelRegisterRequest {
  @ApiProperty({
    description: '접수할 박스 (1~20개). 박스마다 따로 성공·실패한다',
    type: [PostAdminParcelRegisterItemRequest],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(20)
  @ArrayUnique((item?: PostAdminParcelRegisterItemRequest) => item?.parcelId)
  @ValidateNested({ each: true })
  @Type(() => PostAdminParcelRegisterItemRequest)
  parcels: PostAdminParcelRegisterItemRequest[];
}

export class AdminParcelRegisterResultResponse {
  @ApiProperty({ example: 12 })
  parcelId: number;

  @ApiProperty({ example: true })
  isSuccess: boolean;

  @ApiPropertyOptional({
    description: '대만 국내운송장 번호. 박스에도 같이 저장된다',
    nullable: true,
    example: 'D12345678901',
  })
  trackingNo: string | null;

  @ApiPropertyOptional({ enum: ParcelRegisterFailure, nullable: true })
  failure: ParcelRegisterFailure | null;

  @ApiPropertyOptional({
    description: 'ECPay 가 준 사유 (중국어 원문) 또는 부족한 값',
    nullable: true,
  })
  message: string | null;
}

export class PostAdminParcelPrintRequest {
  @ApiProperty({
    description:
      '출력할 박스 ID (1~100개). 접수(CREATED)되지 않은 박스가 있으면 409',
    example: [12, 13],
    type: [Number],
  })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsInt({ each: true })
  @IsPositive({ each: true })
  parcelIds: number[];

  @ApiPropertyOptional({
    description:
      '1 = A4, 2 = A6 감열 라벨. 7-ELEVEN C2C 와 우체국만 따른다. 생략하면 1',
    example: 1,
    enum: [1, 2],
  })
  @IsOptional()
  @IsIn([1, 2])
  printMode?: number;
}

export class AdminParcelPrintFormResponse {
  @ApiProperty({ enum: LogisticsChannel })
  channel: LogisticsChannel;

  @ApiProperty({ type: [Number], example: [12, 13] })
  parcelIds: number[];

  @ApiProperty({
    description: 'form POST 로 보낼 ECPay 주소',
    example:
      'https://logistics-stage.ecpay.com.tw/Express/PrintUniMartC2COrderInfo',
  })
  action: string;

  @ApiProperty({
    description: 'form 의 hidden input 들. 이름·값을 그대로 넣는다',
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  fields: Record<string, string>;
}

export class PostAdminOrderCvsStoreRequest {
  @ApiProperty({
    description:
      '전자지도에서 새로 고른 매장의 토큰 (GET /logistics/cvs/map → cvsStoreToken). 원래와 같은 편의점 브랜드만 된다',
    example: '3f9c1a7b2e4d6f8a0b1c',
  })
  @IsString()
  cvsStoreToken: string;
}
