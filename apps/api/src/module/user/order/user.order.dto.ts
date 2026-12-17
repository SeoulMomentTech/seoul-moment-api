import { OrderItemEntity } from '@app/repository/entity/order-item.entity';
import { OrderParcelEntity } from '@app/repository/entity/order-parcel.entity';
import { OrderRequestEntity } from '@app/repository/entity/order-request.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import { PaymentEntity } from '@app/repository/entity/payment.entity';
import { RefundEntity } from '@app/repository/entity/refund.entity';
import { LanguageCode } from '@app/repository/enum/language.enum';
import { OrderRequestKind } from '@app/repository/enum/order-request.enum';
import {
  DeliveryStage,
  OrderStatus,
  ParcelStatus,
  PaymentMethod,
  ShippingType,
  UserOrderListFilter,
} from '@app/repository/enum/order.enum';
import { RefundStatus } from '@app/repository/enum/refund.enum';
import {
  getCancelKind,
  getConfirmsAt,
  getItemQuantity,
} from '@app/repository/helper/order-quantity.helper';
import {
  canRequestCancel,
  getDeliveryStageLabel,
  getDeliveryStep,
  getOrderStatusLabel,
  getPaymentMethodLabel,
  getReadyAt,
  isQuickCancelPeriod,
} from '@app/repository/helper/order-status.helper';
import { getParcelStatusLabel } from '@app/repository/helper/parcel-status.helper';
import { getRefundedAmount } from '@app/repository/helper/refund.helper';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, plainToInstance } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDefined,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPositive,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import {
  GetOrderInvoiceResponse,
  UserOrderInvoiceRequest,
} from '../../invoice/invoice.dto';
import { OrderRequestResponse } from '../../order-request/order-request.dto';
import { GetOrderPaymentResponse } from '../../payment/payment.dto';
import {
  GetDispatchInfoResponse,
  GetShippingOptionResponse,
  ShippingFeeBreakdownResponse,
} from '../../shipping/shipping.dto';
import { CartAmountDto } from '../cart/cart.calculator';
import {
  GetUserCartBrandGroupResponse,
  MAX_CART_QUANTITY,
} from '../cart/user.cart.dto';

/** 한 주문에 담을 수 있는 라인 수 상한 */
export const MAX_ORDER_LINE = 100;

export class UserOrderShippingRequest {
  @ApiProperty({ description: '받는 분', example: '李佳蓉' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  recipientName: string;

  @ApiProperty({ description: '연락처', example: '+886 912 345 678' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  phone: string;

  @ApiProperty({ description: '우편번호', example: '110' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  postalCode: string;

  @ApiProperty({ description: '縣市', example: '臺北市' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  city: string;

  @ApiProperty({ description: '區/鄉', example: '信義區' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  district: string;

  @ApiProperty({ description: '상세 주소', example: '松高路 11號 5樓' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  detailAddress: string;

  @ApiPropertyOptional({
    description: '배송 요청사항',
    example: '부재 시 경비실에 맡겨주세요',
  })
  @IsString()
  @IsOptional()
  @MaxLength(255)
  requestMessage?: string;
}

/**
 * 편의점 수령인. 편의점은 이름을 신분증과 대조하고 문자로 도착을 알린다.
 * ECPay 규칙: 중문 2–5자 또는 영문 4–10자(숫자·특수문자·공백 불가), 휴대폰 09 로 시작하는 10자리.
 */
export const CVS_RECIPIENT_NAME_PATTERN = /^([一-鿿]{2,5}|[A-Za-z]{4,10})$/;
export const CVS_PHONE_PATTERN = /^09\d{8}$/;

export class UserOrderCvsPickupRequest {
  @ApiProperty({
    description:
      '전자지도에서 매장을 고른 뒤 받은 cvsStoreToken (GET /logistics/cvs/map). 1시간 유효',
    example: '3f9c1a7b2e4d6f8a0b1c',
  })
  @IsString()
  @IsNotEmpty()
  storeToken: string;

  @ApiProperty({
    description:
      '받는 분 실명 — 수령 시 신분증과 대조한다. 중문 2–5자 또는 영문 4–10자(공백·숫자 불가)',
    example: '李佳蓉',
  })
  @IsString()
  @Matches(CVS_RECIPIENT_NAME_PATTERN, {
    message:
      'recipientName must be 2–5 Chinese characters or 4–10 English letters',
  })
  recipientName: string;

  @ApiProperty({
    description: '받는 분 휴대폰 (09 로 시작하는 10자리). 도착 문자가 간다',
    example: '0912345678',
  })
  @IsString()
  @Matches(CVS_PHONE_PATTERN, { message: 'phone must be 09 + 8 digits' })
  phone: string;
}

export class UserOrderDirectItemRequest {
  @ApiProperty({
    description: '상품 변형(SKU) ID. 상품상세 v1 응답의 variants[].id',
    example: 101,
  })
  @IsInt()
  @IsPositive()
  @IsDefined()
  productVariantId: number;

  @ApiProperty({ description: '수량', example: 1 })
  @IsInt()
  @IsPositive()
  @Max(MAX_CART_QUANTITY)
  @IsDefined()
  quantity: number;
}

/**
 * 주문 라인을 어디서 가져올지. 장바구니에서 주문하면 cartItemIds,
 * 상품상세 "구매하기" 면 items 를 보낸다. 둘 중 정확히 하나만 보내야 한다.
 */
export class UserOrderLineSourceRequest {
  @ApiPropertyOptional({
    description:
      '장바구니에서 주문할 때 — 주문할 장바구니 라인 ID 목록. items 와 함께 보낼 수 없다',
    example: [1, 2],
    type: [Number],
  })
  @IsArray()
  @IsInt({ each: true })
  @IsPositive({ each: true })
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ORDER_LINE)
  @IsOptional()
  cartItemIds?: number[];

  @ApiPropertyOptional({
    description:
      '상품상세 "구매하기" 일 때 — 장바구니를 거치지 않고 SKU·수량을 바로 넘긴다. ' +
      '장바구니에 담긴 수량과 합산하지 않는다. 같은 SKU 가 여러 줄이면 수량을 합친다. ' +
      'cartItemIds 와 함께 보낼 수 없다',
    type: [UserOrderDirectItemRequest],
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ORDER_LINE)
  @ValidateNested({ each: true })
  @Type(() => UserOrderDirectItemRequest)
  @IsOptional()
  items?: UserOrderDirectItemRequest[];
}

export class PostUserOrderPreviewRequest extends UserOrderLineSourceRequest {
  @ApiPropertyOptional({
    description:
      '배송지 縣市. 생략하면 본섬 기준 예상 배송비를 내려준다 (isShippingEstimated=true)',
    example: '臺北市',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @IsOptional()
  city?: string;

  @ApiPropertyOptional({
    description:
      '배송지 區/鄉. 綠島鄉·蘭嶼鄉 은 臺東縣이지만 외섬이다. 생략하면 예상 배송비다',
    example: '信義區',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @IsOptional()
  district?: string;

  @ApiPropertyOptional({
    description:
      '배송 방법. CVS(편의점 픽업)면 cvsStoreToken 으로 배송비를 정한다 (離島 매장이면 외섬 요금). city·district 를 같이 보내면 shippingOptions 의 주소배송 비교 금액에만 쓴다',
    enum: ShippingType,
    example: ShippingType.HOME,
  })
  @IsEnum(ShippingType)
  @IsOptional()
  shippingType?: ShippingType;

  @ApiPropertyOptional({
    description:
      'CVS 일 때 고른 매장의 cvsStoreToken. 생략하면 본섬 기준 예상 배송비다',
    example: '3f9c1a7b2e4d6f8a0b1c',
  })
  @IsString()
  @IsOptional()
  cvsStoreToken?: string;
}

export class PostUserOrderRequest extends UserOrderLineSourceRequest {
  @ApiProperty({
    description: '결제 수단',
    enum: PaymentMethod,
    example: PaymentMethod.LINE_PAY,
  })
  @IsEnum(PaymentMethod)
  @IsDefined()
  paymentMethod: PaymentMethod;

  @ApiPropertyOptional({
    description:
      '배송 방법. 생략하면 HOME(택배). CVS 면 cvsPickup 이 필수이고 useDefaultShipping·shipping 은 보지 않는다',
    enum: ShippingType,
    example: ShippingType.HOME,
  })
  @IsEnum(ShippingType)
  @IsOptional()
  shippingType?: ShippingType;

  @ApiPropertyOptional({
    description:
      'HOME 일 때 필수. true 면 user_profile 과 user.phone 을 배송지로 쓴다',
    example: true,
  })
  @ValidateIf((o: PostUserOrderRequest) => o.shippingType !== ShippingType.CVS)
  @IsBoolean()
  @IsDefined()
  useDefaultShipping?: boolean;

  @ApiPropertyOptional({
    description: 'HOME 이고 useDefaultShipping 이 false 일 때 필수',
    type: UserOrderShippingRequest,
  })
  @ValidateNested()
  @Type(() => UserOrderShippingRequest)
  @IsOptional()
  shipping?: UserOrderShippingRequest;

  @ApiPropertyOptional({
    description: 'CVS(편의점 픽업)일 때 필수',
    type: UserOrderCvsPickupRequest,
  })
  @ValidateIf((o: PostUserOrderRequest) => o.shippingType === ShippingType.CVS)
  @IsDefined()
  @ValidateNested()
  @Type(() => UserOrderCvsPickupRequest)
  cvsPickup?: UserOrderCvsPickupRequest;

  @ApiPropertyOptional({
    description:
      '전자발표(電子發票) 받는 방법. 생략하면 ECPay 회원 載具(MEMBER_CARRIER, 회원 이메일로 받음). 결제가 확정되면 서버가 발행한다',
    type: UserOrderInvoiceRequest,
  })
  @ValidateNested()
  @Type(() => UserOrderInvoiceRequest)
  @IsOptional()
  invoice?: UserOrderInvoiceRequest;
}

export class PostUserOrderPreviewResponse extends ShippingFeeBreakdownResponse {
  @ApiProperty({
    description: '브랜드별 묶음 (표시용)',
    type: [GetUserCartBrandGroupResponse],
  })
  brandGroups: GetUserCartBrandGroupResponse[];

  @ApiProperty({ description: '상품 금액 합', example: 900 })
  totalProductAmount: number;

  @ApiProperty({
    description:
      '배송비 합 (한국배송비 + 대만 국내 배송비). isShippingEstimated 가 true 면 본섬 기준 예상값',
    example: 60,
  })
  shippingFee: number;

  @ApiProperty({
    description:
      '수령 방법별 박스 수·배송비 비교 (주소배송 · 7-ELEVEN · FamilyMart). 새 요금이 꺼져 있으면 빈 배열',
    type: [GetShippingOptionResponse],
  })
  shippingOptions: GetShippingOptionResponse[];

  @ApiProperty({ description: '외섬 여부', example: false })
  isRemoteIsland: boolean;

  @ApiProperty({
    description:
      '배송비가 예상값인지. city·district 를 생략하면 true 이고 본섬 기준으로 계산된다',
    example: false,
  })
  isShippingEstimated: boolean;

  @ApiProperty({
    description: '무료배송 임계금액. 0 이면 무료배송이 없다 (안내를 숨긴다)',
    example: 1150,
  })
  freeShippingThreshold: number;

  @ApiProperty({ description: '무료배송까지 남은 금액', example: 250 })
  amountToFreeShipping: number;

  @ApiProperty({
    description:
      '국제배송비 지원 할인액(NT$). 상품 합계에서 1회 차감된다. 기능이 꺼져 있으면 0',
    example: 120,
  })
  internationalDiscount: number;

  @ApiPropertyOptional({
    description:
      '다음 할인 구간의 상품 합계 기준 NT$. 기능이 꺼져 있거나 마지막 구간이면 null',
    nullable: true,
    example: 5000,
  })
  nextDiscountThreshold: number | null;

  @ApiPropertyOptional({
    description: '다음 구간에서 받는 할인액 NT$. 없으면 null',
    nullable: true,
    example: 250,
  })
  nextDiscountAmount: number | null;

  @ApiProperty({
    description: '다음 할인 구간까지 남은 금액 NT$. 다음 구간이 없으면 0',
    example: 1360,
  })
  amountToNextDiscount: number;

  @ApiProperty({ description: '최종 결제 금액', example: 960 })
  totalAmount: number;

  static from(
    groups: GetUserCartBrandGroupResponse[],
    amount: CartAmountDto,
    isShippingEstimated: boolean,
  ): PostUserOrderPreviewResponse {
    return plainToInstance(this, {
      brandGroups: groups,
      totalProductAmount: amount.totalProductAmount,
      shippingFee: amount.shippingFee,
      koreaShippingFee: amount.koreaShippingFee,
      domesticShippingFee: amount.domesticShippingFee,
      shippingUnavailableReason: amount.shippingUnavailableReason,
      shippingUnavailableProductItemIds:
        amount.shippingUnavailableProductItemIds,
      shippingOptions: amount.shippingOptions,
      isRemoteIsland: amount.isRemoteIsland,
      isShippingEstimated,
      freeShippingThreshold: amount.freeShippingThreshold,
      amountToFreeShipping: amount.amountToFreeShipping,
      internationalDiscount: amount.internationalDiscount,
      nextDiscountThreshold: amount.nextDiscountThreshold,
      nextDiscountAmount: amount.nextDiscountAmount,
      amountToNextDiscount: amount.amountToNextDiscount,
      totalAmount: amount.totalAmount,
    });
  }
}

export class PostUserOrderResponse {
  @ApiProperty({ description: '주문 ID', example: 481 })
  orderId: number;

  @ApiProperty({ description: '주문번호', example: 'SM26121448203957' })
  orderNumber: string;

  @ApiProperty({ description: '최종 결제 금액', example: 960 })
  totalAmount: number;

  static from(orderId: number, orderNumber: string, totalAmount: number) {
    return plainToInstance(this, { orderId, orderNumber, totalAmount });
  }
}

export class GetUserOrderItemResponse {
  @ApiProperty({ description: '주문 라인 ID', example: 1 })
  orderItemId: number;

  @ApiProperty({ description: '상품 아이템 ID', example: 10 })
  productItemId: number;

  @ApiProperty({ description: '브랜드 ID', example: 1 })
  brandId: number;

  @ApiProperty({ description: '주문 시점 브랜드명', example: '온도' })
  brandName: string;

  @ApiProperty({
    description: '주문 시점 상품명',
    example: '코튼 트윌 오버셔츠',
  })
  productName: string;

  @ApiProperty({ description: '옵션 조합', example: 'IVORY / M' })
  optionText: string;

  @ApiProperty({
    description: '주문 시점 이미지 URL',
    example: 'https://example.com/image.png',
  })
  imageUrl: string;

  @ApiProperty({ description: '정가', example: 1400 })
  unitPrice: number;

  @ApiProperty({ description: '적용가', example: 1280 })
  unitDiscountPrice: number;

  @ApiProperty({ description: '수량', example: 2 })
  quantity: number;

  @ApiProperty({ description: '라인 금액', example: 2560 })
  totalPrice: number;

  @ApiProperty({
    description:
      '주문 시점의 배송 구분·예상 출고일. 출고처 입력 전 주문이면 null',
    type: GetDispatchInfoResponse,
    nullable: true,
  })
  dispatch: GetDispatchInfoResponse | null;

  @ApiProperty({
    description: '취소가 확정된 수량. quantity 는 주문한 수량 그대로다',
    example: 0,
  })
  canceledQuantity: number;

  @ApiProperty({ description: '반품이 승인된 수량', example: 0 })
  returnedQuantity: number;

  @ApiProperty({ description: '자동 구매확정된 수량', example: 0 })
  confirmedQuantity: number;

  static from(entity: OrderItemEntity, language?: LanguageCode) {
    return plainToInstance(this, this.toPlain(entity, language));
  }

  static toPlain(entity: OrderItemEntity, language?: LanguageCode) {
    return {
      orderItemId: entity.id,
      productItemId: entity.productItemId,
      brandId: entity.brandId,
      brandName: entity.brandNameSnapshot,
      productName: entity.productNameSnapshot,
      optionText: entity.optionTextSnapshot,
      imageUrl: entity.imageUrlSnapshot,
      unitPrice: entity.unitPrice,
      unitDiscountPrice: entity.unitDiscountPrice,
      quantity: entity.quantity,
      totalPrice: entity.totalPrice,
      dispatch: GetDispatchInfoResponse.from(entity, language),
      canceledQuantity: entity.canceledQuantity,
      returnedQuantity: entity.returnedQuantity,
      confirmedQuantity: entity.confirmedQuantity,
    };
  }
}

export class GetUserOrderDetailItemResponse extends GetUserOrderItemResponse {
  @ApiProperty({
    description: '처리를 기다리는 취소·반품 접수 수량',
    example: 0,
  })
  requestedQuantity: number;

  @ApiProperty({
    description:
      '지금 취소(CN)를 신청할 수 있는 수량. 0 이면 취소 버튼을 숨긴다',
    example: 2,
  })
  cancelableQuantity: number;

  @ApiPropertyOptional({
    description:
      'cancelableQuantity 를 모두 취소할 때의 처리 방법. 수량을 줄이거나 다른 상품과 함께 신청하면 달라질 수 있으니 확정 문구는 cancel/preview 로 정한다. 취소할 수 없으면 null',
    enum: OrderRequestKind,
    nullable: true,
  })
  cancelKind: OrderRequestKind | null;

  @ApiProperty({
    description:
      '지금 반품(RF)을 신청할 수 있는 수량 (수령한 만큼). 0 이면 반품 버튼을 숨긴다',
    example: 0,
  })
  returnableQuantity: number;

  @ApiPropertyOptional({
    description:
      'RETURN 기한 안의 반품 / PRODUCT_ISSUE 기한(수령 다음 날부터 7일)이 지나 하자·오배송 등 상품 문제만 접수 / 신청할 수 없으면 null',
    enum: [OrderRequestKind.RETURN, OrderRequestKind.PRODUCT_ISSUE],
    nullable: true,
  })
  returnKind: OrderRequestKind | null;

  static toList(
    order: OrderEntity,
    parcels: OrderParcelEntity[],
    requests: OrderRequestEntity[],
    language?: LanguageCode,
  ) {
    const now = new Date();

    return (order.items ?? []).map((item) => {
      const state = getItemQuantity(order, item, parcels, requests, now);
      const { cancelable, returnable } = state;

      return {
        ...this.toPlain(item, language),
        requestedQuantity: state.requested,
        cancelableQuantity: cancelable,
        cancelKind:
          cancelable > 0
            ? getCancelKind(order, item, parcels, state, cancelable, now)
            : null,
        returnableQuantity: returnable,
        returnKind: this.toReturnKind(returnable, state.returnableInTime),
      };
    });
  }

  private static toReturnKind(returnable: number, inTime: number) {
    if (returnable === 0) {
      return null;
    }

    return inTime > 0
      ? OrderRequestKind.RETURN
      : OrderRequestKind.PRODUCT_ISSUE;
  }
}

export class GetUserOrderShippingResponse {
  @ApiProperty({
    description: '배송 방법',
    enum: ShippingType,
    example: ShippingType.HOME,
  })
  shippingType: ShippingType;

  @ApiProperty({ description: '받는 분', example: '李佳蓉' })
  recipientName: string;

  @ApiProperty({ description: '연락처', example: '+886 912 345 678' })
  phone: string;

  @ApiProperty({ description: '우편번호', example: '110' })
  postalCode: string;

  @ApiProperty({ description: '縣市', example: '臺北市' })
  city: string;

  @ApiProperty({ description: '區/鄉', example: '信義區' })
  district: string;

  @ApiProperty({ description: '상세 주소', example: '松高路 11號 5樓' })
  detailAddress: string;

  @ApiPropertyOptional({ description: '배송 요청사항', example: null })
  requestMessage?: string;

  @ApiPropertyOptional({
    description: '편의점 픽업 매장 (CVS 일 때만). 주소 필드는 null 이다',
    nullable: true,
    example: {
      logisticsSubType: 'UNIMARTC2C',
      storeId: '131386',
      storeName: '建盛門市',
      storeAddress: '台北市中正區重慶南路一段122號',
      storeTelephone: null,
      isOutsideIsland: false,
    },
  })
  cvsStore?: {
    logisticsSubType: string;
    storeId: string;
    storeName: string;
    storeAddress: string;
    storeTelephone: string | null;
    isOutsideIsland: boolean;
  } | null;
}

export class GetUserOrderParcelItemResponse {
  @ApiProperty({ description: '주문상품 ID (items[].orderItemId)', example: 1 })
  orderItemId: number;

  @ApiProperty({ description: '이 박스에 담긴 수량', example: 1 })
  quantity: number;
}

export class GetUserOrderParcelResponse {
  @ApiProperty({ description: '박스 ID', example: 12 })
  parcelId: number;

  @ApiProperty({ description: '주문 안에서의 박스 순서 (1부터)', example: 1 })
  boxNo: number;

  @ApiProperty({
    description: '박스 배송 상태',
    enum: ParcelStatus,
    example: ParcelStatus.READY_FOR_PICKUP,
  })
  status: ParcelStatus;

  @ApiProperty({
    description: '박스 배송 상태 문구 (Accept-Language 로 번역)',
    example: '待取貨',
  })
  statusLabel: string;

  @ApiPropertyOptional({
    description: '대만 국내운송사',
    nullable: true,
    example: '7-ELEVEN',
  })
  carrier: string | null;

  @ApiPropertyOptional({
    description: '대만 국내운송장 번호',
    nullable: true,
    example: 'D1234567890',
  })
  trackingNo: string | null;

  @ApiPropertyOptional({
    description: '운송사에 넘긴 시각. 출고 전이거나 시각을 모르면 null',
    nullable: true,
  })
  handedOverAt: Date | null;

  @ApiPropertyOptional({
    description:
      '실제 수령 시각. 수령 완료(DELIVERED)인데 null 이면 수령일을 아직 확인하지 못한 박스다',
    nullable: true,
  })
  deliveredAt: Date | null;

  @ApiPropertyOptional({
    description:
      '자동 구매확정 시각이자 기한 안 반품 마감 (수령 다음 날부터 7일이 지난 대만 0시). 수령일을 모르거나 확정이 보류된 박스, 취소됐거나 취소 중인 주문이면 null',
    nullable: true,
    example: '2026-12-24T16:00:00.000Z',
  })
  confirmsAt: Date | null;

  @ApiProperty({
    description: '담긴 상품과 수량. 한 상품이 여러 박스에 나뉠 수 있다',
    type: [GetUserOrderParcelItemResponse],
  })
  items: GetUserOrderParcelItemResponse[];

  /** parcels 는 한 주문의 박스 전부 (만든 순) */
  static toList(
    order: OrderEntity,
    parcels: OrderParcelEntity[],
    language?: LanguageCode,
  ) {
    const shippingType = order.shipping?.shippingType;

    return parcels.map((parcel, index) => ({
      parcelId: parcel.id,
      boxNo: index + 1,
      status: parcel.status,
      statusLabel: getParcelStatusLabel(parcel.status, shippingType, language),
      carrier: parcel.carrier ?? null,
      trackingNo: parcel.trackingNo ?? null,
      handedOverAt: parcel.handedOverAt ?? null,
      deliveredAt: parcel.deliveredAt ?? null,
      confirmsAt:
        isConfirmable(order) &&
        parcel.status === ParcelStatus.DELIVERED &&
        parcel.deliveredAt &&
        !parcel.isConfirmationHeld
          ? getConfirmsAt(parcel.deliveredAt)
          : null,
      items: parcel.items.map(({ orderItemId, quantity }) => ({
        orderItemId,
        quantity,
      })),
    }));
  }
}

export class GetUserOrderRefundResponse {
  @ApiProperty({
    description:
      'REQUESTED·PROCESSING 환불 진행 중 / COMPLETED 환불 완료 / FAILED 환불 처리 지연 (고객센터 확인 중)',
    enum: RefundStatus,
  })
  status: RefundStatus;

  @ApiProperty({
    description: '이 환불의 금액 NT$. 결제 금액보다 작으면 부분 환불이다',
    example: 3880,
  })
  amount: number;

  @ApiProperty({ description: '환불 접수 시각' })
  requestedAt: Date;

  @ApiPropertyOptional({
    description:
      '환불 완료 시각. 카드 명세서 반영은 카드사에 따라 더 걸릴 수 있다',
    nullable: true,
  })
  completedAt: Date | null;
}

/** 취소됐거나 전체 취소가 접수된 주문은 자동 구매확정 대상이 아니다 */
function isConfirmable(order: OrderEntity): boolean {
  return order.status === OrderStatus.PAID && !order.cancellationRequestedAt;
}

function toDeliveryStage(entity: OrderEntity, language?: LanguageCode) {
  return {
    deliveryStage: entity.deliveryStage,
    deliveryStageLabel: getDeliveryStageLabel(entity.deliveryStage, language),
    deliveryStep: getDeliveryStep(entity.deliveryStage),
  };
}

export class GetUserOrderResponse {
  @ApiProperty({ description: '주문 ID', example: 481 })
  orderId: number;

  @ApiProperty({ description: '주문번호', example: 'SM26121448203957' })
  orderNumber: string;

  @ApiProperty({
    description:
      '주문 상태. PENDING 결제 전(결제창 이탈 포함, 다시 결제 가능) / PAYMENT_WAITING ATM·편의점 입금 대기 / PAID 결제 완료 / CANCELED 취소(입금 기한 경과·장기 미결제·환불 완료) / FAILED 결제 후 재고 부족 등으로 환불 대상',
    example: 'PENDING',
  })
  status: string;

  @ApiPropertyOptional({
    description: '결제 수단',
    enum: PaymentMethod,
    example: PaymentMethod.LINE_PAY,
  })
  paymentMethod?: PaymentMethod;

  @ApiProperty({
    description:
      '화면에 보여줄 결제수단 이름 (Accept-Language 로 번역). paymentMethod 가 ECPAY 여도 고객이 결제창에서 고른 수단을 알면 괄호로 붙인다 (ECPay (信用卡) · ECPay (ATM 轉帳) …). 결제 전이라 모르면 ECPay',
    example: 'ECPay (信用卡)',
  })
  paymentMethodLabel: string;

  @ApiProperty({ description: '상품 금액 합', example: 900 })
  totalProductAmount: number;

  @ApiProperty({
    description: '청구된 배송비 합 (한국배송비 + 대만 국내 배송비)',
    example: 60,
  })
  shippingFee: number;

  @ApiProperty({
    description: 'shippingFee 중 한국배송비 NT$. 없으면 0',
    example: 990,
  })
  koreaShippingFee: number;

  @ApiProperty({
    description: 'shippingFee 중 대만 국내 배송비 NT$',
    example: 70,
  })
  domesticShippingFee: number;

  @ApiPropertyOptional({
    description: '배송비를 매긴 박스 수. 새 요금 전 주문은 null',
    nullable: true,
    example: 1,
  })
  shippingBoxCount: number | null;

  @ApiProperty({ description: '외섬 여부', example: false })
  isRemoteIsland: boolean;

  @ApiProperty({
    description: '주문 시점의 무료배송 임계금액. 무료배송이 없었으면 0',
    example: 1150,
  })
  freeShippingThreshold: number;

  @ApiProperty({
    description: '국제배송비 지원 할인액 스냅샷(NT$). 없으면 0',
    example: 120,
  })
  internationalDiscount: number;

  @ApiProperty({ description: '최종 결제 금액', example: 960 })
  totalAmount: number;

  @ApiProperty({
    description: '주문 상태 문구 (Accept-Language 로 번역)',
    example: '已付款',
  })
  statusLabel: string;

  @ApiProperty({
    description:
      '배송 6단계 코드. 결제·취소·환불 상태와 독립이다. 해외배송 중은 실제 국제운송이 시작된 때만, 대만 도착은 통관 완료와 다르다',
    enum: DeliveryStage,
    example: DeliveryStage.ORDER_CONFIRMED,
  })
  deliveryStage: DeliveryStage;

  @ApiProperty({ description: '배송 단계 문구', example: '訂單確認' })
  deliveryStageLabel: string;

  @ApiProperty({ description: '진행바 위치 (1~6)', example: 1 })
  deliveryStep: number;

  @ApiProperty({ description: '주문 일시' })
  orderedAt: Date;

  @ApiPropertyOptional({ description: '결제 완료 시각', nullable: true })
  paidAt: Date | null;

  @ApiPropertyOptional({
    description: '실제 수령·배송 완료 시각. 배송 완료 전이면 null',
    nullable: true,
  })
  deliveredAt: Date | null;

  @ApiPropertyOptional({ description: '대만 국내운송사', nullable: true })
  localCarrier: string | null;

  @ApiPropertyOptional({
    description: '대만 국내운송장 번호',
    nullable: true,
  })
  localTrackingNo: string | null;

  @ApiProperty({
    description:
      '취소·계약해제 신청 버튼을 보여도 되는지. 결제 완료 주문이면 발주·해외배송·수령 뒤에도 true 다. 이미 접수했으면 false',
    example: true,
  })
  canRequestCancel: boolean;

  @ApiProperty({
    description:
      '24시간 간편취소 구간인지(서버 시각 기준). 안내 문구만 바꾸는 값이다 — false 여도 canRequestCancel 이 true 면 신청 경로를 숨기지 않는다',
    example: true,
  })
  isQuickCancelPeriod: boolean;

  @ApiPropertyOptional({
    description: '간편취소 구간이 끝나는 시각 (결제 완료 + 24시간)',
    nullable: true,
  })
  quickCancelUntil: Date | null;

  @ApiPropertyOptional({
    description: '취소·계약해제를 접수한 시각. 접수 전이면 null',
    nullable: true,
  })
  cancellationRequestedAt: Date | null;

  @ApiPropertyOptional({
    description:
      '가장 최근 결제 시도. 결제를 시작하기 전이면 null. 입금 대기면 depositInfo 에 ATM 계좌·편의점 코드가 있다',
    type: GetOrderPaymentResponse,
    nullable: true,
  })
  payment: GetOrderPaymentResponse | null;

  @ApiPropertyOptional({
    description:
      '가장 최근 환불. 환불이 시작되지 않았으면 null. 결제 후 24시간 안 · 발주 전에 취소를 신청하면 신청 직후에 생긴다(자동 환불). ' +
      '전액이 환불되면 주문 status 가 CANCELED 로 바뀌고, 부분 환불이면 PAID 그대로다',
    type: GetUserOrderRefundResponse,
    nullable: true,
  })
  refund: GetUserOrderRefundResponse | null;

  @ApiProperty({
    description:
      '지금까지 환불이 완료된 합계 NT$. 부분 환불이 여러 번이면 더한 값이다. 없으면 0',
    example: 0,
  })
  refundedAmount: number;

  @ApiPropertyOptional({
    description:
      '전자발표. 결제가 확정되면 서버가 발행해 invoiceNo 가 채워진다',
    type: GetOrderInvoiceResponse,
    nullable: true,
  })
  invoice: GetOrderInvoiceResponse | null;

  @ApiProperty({
    description: '주문 라인',
    type: [GetUserOrderDetailItemResponse],
  })
  items: GetUserOrderDetailItemResponse[];

  @ApiProperty({
    description: '상품 단위 취소(CN)·반품(RF) 접수 (최신순)',
    type: [OrderRequestResponse],
  })
  requests: OrderRequestResponse[];

  @ApiPropertyOptional({
    description:
      '박스를 나누지 않은 주문의 자동 구매확정 시각. 박스가 있으면 null 이고 parcels[].confirmsAt 을 본다',
    nullable: true,
  })
  confirmsAt: Date | null;

  @ApiProperty({
    description:
      '박스별 배송 상태. 박스를 나누기 전이면 빈 배열이고 그때는 deliveryStage 를 보여 준다. ' +
      '박스가 있으면 deliveryStage 는 가장 뒤처진 박스나 아직 담지 않은 상품을 따른다',
    type: [GetUserOrderParcelResponse],
  })
  parcels: GetUserOrderParcelResponse[];

  @ApiProperty({ description: '배송지', type: GetUserOrderShippingResponse })
  shipping: GetUserOrderShippingResponse;

  static from(
    entity: OrderEntity,
    payment?: PaymentEntity | null,
    language?: LanguageCode,
    refunds: RefundEntity[] = [],
    parcels: OrderParcelEntity[] = [],
    requests: OrderRequestEntity[] = [],
  ) {
    const refund = refunds[refunds.length - 1];

    return plainToInstance(this, {
      refund: refund ? this.toRefund(refund) : null,
      refundedAmount: getRefundedAmount(refunds),
      orderId: entity.id,
      orderNumber: entity.orderNumber,
      status: entity.status,
      statusLabel: getOrderStatusLabel(entity.status, language),
      ...toDeliveryStage(entity, language),
      paymentMethod: entity.paymentMethod,
      paymentMethodLabel: this.toMethodLabel(entity, payment, language),
      totalProductAmount: entity.totalProductAmount,
      ...this.toShippingFees(entity),
      isRemoteIsland: entity.isRemoteIsland,
      freeShippingThreshold: entity.freeShippingThresholdSnapshot,
      internationalDiscount: entity.internationalDiscount,
      totalAmount: entity.totalAmount,
      orderedAt: entity.createDate,
      paidAt: entity.paidAt ?? null,
      deliveredAt: entity.deliveredAt ?? null,
      localCarrier: entity.localCarrier ?? null,
      localTrackingNo: entity.localTrackingNo ?? null,
      ...this.toCancellation(entity),
      payment: payment ? GetOrderPaymentResponse.from(payment) : null,
      invoice: entity.invoice
        ? GetOrderInvoiceResponse.from(entity.invoice)
        : null,
      ...this.toProgress(entity, parcels, requests, language),
      requests: requests.map((request) =>
        OrderRequestResponse.toPlain(request, refunds),
      ),
      shipping: this.toShipping(entity),
    });
  }

  /** 상품과 박스가 어디까지 진행됐는지 */
  private static toProgress(
    entity: OrderEntity,
    parcels: OrderParcelEntity[],
    requests: OrderRequestEntity[],
    language?: LanguageCode,
  ) {
    return {
      items: GetUserOrderDetailItemResponse.toList(
        entity,
        parcels,
        requests,
        language,
      ),
      parcels: GetUserOrderParcelResponse.toList(entity, parcels, language),
      confirmsAt:
        isConfirmable(entity) && parcels.length === 0 && entity.deliveredAt
          ? getConfirmsAt(entity.deliveredAt)
          : null,
    };
  }

  private static toCancellation(entity: OrderEntity) {
    return {
      canRequestCancel: canRequestCancel(entity),
      isQuickCancelPeriod: isQuickCancelPeriod(entity, new Date()),
      quickCancelUntil:
        entity.status === OrderStatus.PAID
          ? getReadyAt(entity.paidAt ?? null)
          : null,
      cancellationRequestedAt: entity.cancellationRequestedAt ?? null,
    };
  }

  private static toShippingFees(entity: OrderEntity) {
    return {
      shippingFee: entity.shippingFeeApplied,
      koreaShippingFee: entity.koreaShippingFee,
      domesticShippingFee: entity.shippingFeeApplied - entity.koreaShippingFee,
      shippingBoxCount: entity.shippingBoxCount ?? null,
    };
  }

  /** 결제를 시작하기 전(payment 없음)이면 주문에 고른 수단으로 이름을 정한다 */
  private static toMethodLabel(
    entity: OrderEntity,
    payment?: PaymentEntity | null,
    language?: LanguageCode,
  ) {
    return getPaymentMethodLabel(
      payment?.method ?? entity.paymentMethod,
      payment?.pgPaymentType,
      language,
    );
  }

  /** 처리자·PG 응답 같은 내부 값은 고객에게 주지 않는다 */
  private static toRefund(refund: RefundEntity) {
    return {
      status: refund.status,
      amount: refund.amount,
      requestedAt: refund.requestedAt,
      completedAt: refund.completedAt ?? null,
    };
  }

  private static toShipping(entity: OrderEntity) {
    const shipping = entity.shipping;

    if (!shipping) {
      return null;
    }

    return {
      shippingType: shipping.shippingType,
      recipientName: shipping.recipientName,
      phone: shipping.phone,
      postalCode: shipping.postalCode,
      city: shipping.city,
      district: shipping.district,
      detailAddress: shipping.detailAddress,
      requestMessage: shipping.requestMessage,
      cvsStore: shipping.cvsStoreId
        ? {
            logisticsSubType: shipping.cvsLogisticsSubType,
            storeId: shipping.cvsStoreId,
            storeName: shipping.cvsStoreName,
            storeAddress: shipping.cvsStoreAddress,
            storeTelephone: shipping.cvsStoreTelephone,
            isOutsideIsland: !!shipping.cvsOutside,
          }
        : null,
    };
  }
}

export class PostUserOrderCancelRequest {
  @ApiPropertyOptional({
    description: '취소·계약해제 사유 (선택, 500자). 사유가 없어도 접수된다',
    example: '사이즈를 잘못 골랐어요',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class GetUserOrderListRequest {
  @ApiPropertyOptional({
    description:
      'ALL 전체 / IN_PROGRESS 입금 대기·배송 전~배송 중 / COMPLETED 배송 완료 / CANCELED 취소·환불 대상. 결제 전(PENDING) 주문은 어느 필터에도 안 나온다',
    enum: UserOrderListFilter,
    default: UserOrderListFilter.ALL,
  })
  @IsOptional()
  @IsEnum(UserOrderListFilter)
  status: UserOrderListFilter = UserOrderListFilter.ALL;

  @ApiPropertyOptional({
    description: '최근 N개월만. 생략하면 전체 기간',
    example: 3,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(36)
  months?: number;

  @ApiPropertyOptional({ description: '페이지 번호', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({ description: '페이지 크기 (최대 50)', default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  count: number = 10;
}

export class GetUserOrderListItemResponse {
  @ApiProperty({ description: '주문 ID', example: 481 })
  orderId: number;

  @ApiProperty({ description: '주문번호', example: 'SM26121448203957' })
  orderNumber: string;

  @ApiProperty({ description: '주문 일시' })
  orderedAt: Date;

  @ApiPropertyOptional({ description: '결제 완료 시각', nullable: true })
  paidAt: Date | null;

  @ApiProperty({
    description: '주문 상태 코드 (PAID, PAYMENT_WAITING, CANCELED, FAILED)',
    example: 'PAID',
  })
  status: string;

  @ApiProperty({ description: '주문 상태 문구', example: '已付款' })
  statusLabel: string;

  @ApiProperty({
    description:
      '배송 6단계 코드. 취소·환불은 이 값에 섞지 않고 status 로 본다',
    enum: DeliveryStage,
  })
  deliveryStage: DeliveryStage;

  @ApiProperty({ description: '배송 단계 문구', example: '訂單確認' })
  deliveryStageLabel: string;

  @ApiProperty({ description: '진행바 위치 (1~6)', example: 1 })
  deliveryStep: number;

  @ApiProperty({ description: '최종 결제 금액 NT$', example: 3880 })
  totalAmount: number;

  @ApiProperty({ description: '국제배송비 지원 할인액 NT$', example: 120 })
  internationalDiscount: number;

  @ApiProperty({
    description:
      '취소·계약해제가 접수된 주문인지. 배송 진행바에 섞지 않고 배지로 보여준다',
    example: false,
  })
  cancellationRequested: boolean;

  @ApiPropertyOptional({ description: '대표 상품명', nullable: true })
  representativeProductName: string | null;

  @ApiPropertyOptional({ description: '대표 상품 이미지', nullable: true })
  representativeImageUrl: string | null;

  @ApiPropertyOptional({ description: '대표 상품 옵션', nullable: true })
  representativeOptionText: string | null;

  @ApiProperty({
    description: '주문 상품 라인 수 ("외 N건" 계산용)',
    example: 3,
  })
  itemCount: number;

  @ApiProperty({
    description:
      '주문 상품 전부 (담은 순). 목록에서 처음부터 모두 펼쳐 보여 준다. 개당 가격은 unitDiscountPrice',
    type: [GetUserOrderItemResponse],
  })
  items: GetUserOrderItemResponse[];

  @ApiProperty({
    description:
      '박스별 배송 상태. 상품 카드에는 orderItemId 가 같은 박스의 statusLabel 을 보여 준다. 박스를 나누기 전이면 빈 배열',
    type: [GetUserOrderParcelResponse],
  })
  parcels: GetUserOrderParcelResponse[];

  static from(
    entity: OrderEntity,
    language?: LanguageCode,
    parcels: OrderParcelEntity[] = [],
  ) {
    const first = entity.items?.[0];

    return plainToInstance(this, {
      orderId: entity.id,
      orderNumber: entity.orderNumber,
      orderedAt: entity.createDate,
      paidAt: entity.paidAt ?? null,
      status: entity.status,
      statusLabel: getOrderStatusLabel(entity.status, language),
      ...toDeliveryStage(entity, language),
      totalAmount: entity.totalAmount,
      internationalDiscount: entity.internationalDiscount,
      cancellationRequested: !!entity.cancellationRequestedAt,
      representativeProductName: first?.productNameSnapshot ?? null,
      representativeImageUrl: first?.imageUrlSnapshot ?? null,
      representativeOptionText: first?.optionTextSnapshot ?? null,
      itemCount: entity.items?.length ?? 0,
      parcels: GetUserOrderParcelResponse.toList(entity, parcels, language),
      items: (entity.items ?? []).map((item) =>
        GetUserOrderItemResponse.from(item, language),
      ),
    });
  }
}
