import { OrderRequestEntity } from '@app/repository/entity/order-request.entity';
import { RefundEntity } from '@app/repository/entity/refund.entity';
import {
  CANCEL_REASONS,
  OrderRequestKind,
  OrderRequestReason,
  OrderRequestStatus,
  OrderRequestType,
  RETURN_REASONS,
} from '@app/repository/enum/order-request.enum';
import { RefundStatus } from '@app/repository/enum/refund.enum';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, plainToInstance } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsPositive,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { RefundBreakdown, getRefundTotal } from './cancel-refund';

/** 한 주문의 상품 줄 수보다 넉넉한 상한 */
const MAX_ITEMS = 100;

class OrderRequestItemRequest {
  @ApiProperty({ description: '주문상품 ID (items[].orderItemId)', example: 1 })
  @IsInt()
  @IsPositive()
  orderItemId: number;

  @ApiProperty({ description: '신청 수량', example: 1 })
  @IsInt()
  @IsPositive()
  quantity: number;

  @ApiPropertyOptional({
    description: '상세 사유 (500자). reason 이 OTHER 일 때만 저장된다',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reasonDetail?: string | null;
}

export class OrderCancelItemRequest extends OrderRequestItemRequest {
  @ApiPropertyOptional({
    description: '취소 사유. 상품마다 하나, 고르지 않아도 접수된다',
    enum: CANCEL_REASONS,
    nullable: true,
  })
  @IsOptional()
  @IsIn(CANCEL_REASONS)
  reason?: OrderRequestReason | null;
}

export class OrderReturnItemRequest extends OrderRequestItemRequest {
  @ApiPropertyOptional({
    description:
      '반품 사유. 상품마다 하나, 고르지 않아도 접수된다. 기한이 지난 상품(returnKind=PRODUCT_ISSUE)은 CHANGE_OF_MIND 로 접수할 수 없다',
    enum: RETURN_REASONS,
    nullable: true,
  })
  @IsOptional()
  @IsIn(RETURN_REASONS)
  reason?: OrderRequestReason | null;
}

export class PostUserOrderCancelPreviewRequest {
  @ApiProperty({ type: [OrderCancelItemRequest] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_ITEMS)
  @ArrayUnique((item?: OrderCancelItemRequest) => item?.orderItemId)
  @ValidateNested({ each: true })
  @Type(() => OrderCancelItemRequest)
  items: OrderCancelItemRequest[];
}

export class PostUserOrderItemCancelRequest extends PostUserOrderCancelPreviewRequest {
  @ApiProperty({
    description:
      '신청 창을 열 때 화면이 만든 UUID. 같은 값으로 다시 보내면 새로 접수하지 않고 처음 접수를 돌려준다',
    example: '0b1f8a52-6f6b-4b0e-9d4e-1f2a3b4c5d6e',
  })
  @IsUUID()
  requestKey: string;

  @ApiPropertyOptional({
    description:
      '고객에게 보여 준 미리보기의 refund.totalAmount. 미리보기의 refund 가 null 이었으면 null. 지금 계산과 다르면 409 이고 data.preview 에 새 미리보기가 온다',
    nullable: true,
    example: 1000,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  expectedRefundAmount?: number | null;
}

export class PostUserOrderReturnRequest {
  @ApiProperty({
    description:
      '신청 창을 열 때 화면이 만든 UUID. 같은 값으로 다시 보내면 처음 접수를 돌려준다',
    example: '0b1f8a52-6f6b-4b0e-9d4e-1f2a3b4c5d6e',
  })
  @IsUUID()
  requestKey: string;

  @ApiProperty({ type: [OrderReturnItemRequest] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(MAX_ITEMS)
  @ArrayUnique((item?: OrderReturnItemRequest) => item?.orderItemId)
  @ValidateNested({ each: true })
  @Type(() => OrderReturnItemRequest)
  items: OrderReturnItemRequest[];
}

export class OrderRequestRefundResponse {
  @ApiProperty({ description: '상품 금액 NT$', example: 1000 })
  productAmount: number;

  @ApiProperty({ description: '한국배송비 NT$', example: 0 })
  koreaShippingFee: number;

  @ApiProperty({ description: '대만 국내 배송비 NT$', example: 0 })
  domesticShippingFee: number;

  @ApiProperty({ description: '합계 NT$', example: 1000 })
  totalAmount: number;

  static toPlain(refund: RefundBreakdown): OrderRequestRefundResponse {
    return {
      productAmount: refund.productRefundAmount,
      koreaShippingFee: refund.koreaShippingRefundAmount,
      domesticShippingFee: refund.domesticShippingRefundAmount,
      totalAmount: getRefundTotal(refund),
    };
  }
}

export class PostUserOrderCancelPreviewResponse {
  @ApiProperty({
    description:
      'INSTANT_CANCEL 신청하면 바로 취소되고 환불이 시작된다 / CANCEL_REVIEW 관리자 확인 뒤 취소 / WITHDRAWAL 이미 배송이 시작돼 철회로 접수',
    enum: [
      OrderRequestKind.INSTANT_CANCEL,
      OrderRequestKind.CANCEL_REVIEW,
      OrderRequestKind.WITHDRAWAL,
    ],
  })
  kind: OrderRequestKind;

  @ApiPropertyOptional({
    description:
      'INSTANT_CANCEL 이면 확정 금액, CANCEL_REVIEW 면 예상 금액, WITHDRAWAL 이면 관리자가 정하므로 null',
    type: OrderRequestRefundResponse,
    nullable: true,
  })
  refund: OrderRequestRefundResponse | null;

  static from(kind: OrderRequestKind, refund: RefundBreakdown | null) {
    return plainToInstance(this, {
      kind,
      refund: refund && OrderRequestRefundResponse.toPlain(refund),
    });
  }
}

export class OrderRequestItemResponse {
  @ApiProperty({ example: 1 })
  orderItemId: number;

  @ApiProperty({ example: 1 })
  quantity: number;

  @ApiPropertyOptional({ enum: OrderRequestReason, nullable: true })
  reason: OrderRequestReason | null;

  @ApiPropertyOptional({ nullable: true })
  reasonDetail: string | null;

  @ApiProperty({ description: '반품 기한이 지난 뒤 접수한 상품인지' })
  isOverdue: boolean;
}

export class OrderRequestResponse {
  @ApiProperty({ example: 31 })
  requestId: number;

  @ApiProperty({
    description: '접수번호. 취소는 CN, 반품은 RF 로 시작한다',
    example: 'CN26121748203957',
  })
  requestNumber: string;

  @ApiProperty({ enum: OrderRequestType })
  type: OrderRequestType;

  @ApiProperty({ enum: OrderRequestKind })
  kind: OrderRequestKind;

  @ApiProperty({
    description:
      'REQUESTED 확인 중 / APPROVED 승인 (환불 진행은 refundStatus) / CLOSED 환불 없이 종료',
    enum: OrderRequestStatus,
  })
  status: OrderRequestStatus;

  @ApiProperty()
  requestedAt: Date;

  @ApiPropertyOptional({ description: '승인·종료 시각', nullable: true })
  handledAt: Date | null;

  @ApiPropertyOptional({
    description:
      '환불 금액. REQUESTED 면 접수 때 안내한 예상액, APPROVED 면 확정액. 금액이 아직 정해지지 않았거나(철회·반품) CLOSED 면 null',
    type: OrderRequestRefundResponse,
    nullable: true,
  })
  refund: OrderRequestRefundResponse | null;

  @ApiPropertyOptional({
    description:
      '이 접수로 시작된 환불의 상태. 승인 전이거나 돌려줄 금액이 0이면 null',
    enum: RefundStatus,
    nullable: true,
  })
  refundStatus: RefundStatus | null;

  @ApiProperty({ type: [OrderRequestItemResponse] })
  items: OrderRequestItemResponse[];

  static toPlain(
    request: OrderRequestEntity,
    refunds: RefundEntity[],
  ): OrderRequestResponse {
    const isEstimated =
      request.status === OrderRequestStatus.REQUESTED &&
      request.kind === OrderRequestKind.CANCEL_REVIEW;
    const isSettled = request.status === OrderRequestStatus.APPROVED;

    return {
      requestId: request.id,
      requestNumber: request.requestNumber,
      type: request.type,
      kind: request.kind,
      status: request.status,
      requestedAt: request.requestedAt,
      handledAt: request.handledAt ?? null,
      refund:
        isEstimated || isSettled
          ? OrderRequestRefundResponse.toPlain(request)
          : null,
      refundStatus:
        refunds.find((refund) => refund.orderRequestId === request.id)
          ?.status ?? null,
      items: request.items.map((item) => ({
        orderItemId: item.orderItemId,
        quantity: item.quantity,
        reason: item.reason ?? null,
        reasonDetail: item.reasonDetail ?? null,
        isOverdue: item.isOverdue,
      })),
    };
  }

  static from(request: OrderRequestEntity, refunds: RefundEntity[]) {
    return plainToInstance(this, this.toPlain(request, refunds));
  }
}
