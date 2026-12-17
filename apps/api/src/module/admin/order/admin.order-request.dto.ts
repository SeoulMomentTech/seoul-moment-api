import { OrderRequestEntity } from '@app/repository/entity/order-request.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import { RefundEntity } from '@app/repository/entity/refund.entity';
import {
  OrderRequestStatus,
  OrderRequestType,
} from '@app/repository/enum/order-request.enum';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type, plainToInstance } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { RefundBreakdown } from '../../order-request/cancel-refund';
import {
  OrderRequestItemResponse,
  OrderRequestRefundResponse,
  OrderRequestResponse,
} from '../../order-request/order-request.dto';
import { ListFilterDto } from '../admin.dto';

export class GetAdminOrderRequestListRequest extends ListFilterDto {
  @ApiPropertyOptional({ description: '페이지 번호', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  declare page?: number;

  @ApiPropertyOptional({ description: '페이지 크기 (최대 50)', default: 10 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  declare count?: number;

  @ApiPropertyOptional({
    description:
      '취소(CN)·반품(RF). 생략하면 전부. search 는 접수번호·주문번호·받는 분',
    enum: OrderRequestType,
  })
  @IsOptional()
  @IsEnum(OrderRequestType)
  type?: OrderRequestType;

  @ApiPropertyOptional({
    description: '처리할 것만 보려면 REQUESTED. 생략하면 전부',
    enum: OrderRequestStatus,
  })
  @IsOptional()
  @IsEnum(OrderRequestStatus)
  status?: OrderRequestStatus;
}

export class PostAdminOrderRequestApproveRequest {
  @ApiProperty({
    description:
      '돌려줄 금액 NT$ (0 이상). 0 이면 환불 없이 수량만 확정한다. 환불 가능 금액을 넘으면 400',
    example: 1000,
  })
  @IsInt()
  @Min(0)
  refundAmount: number;

  @ApiPropertyOptional({
    description: '처리 메모 (500자). 고객에게 보이지 않는다',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class PostAdminOrderRequestCloseRequest {
  @ApiProperty({
    description:
      '환불 없이 끝낸 이유 (500자). 고객이 거둠·반려·교환으로 처리 등. 고객에게 보이지 않는다',
    example: '고객이 취소를 거둠 (LINE 상담)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  note: string;
}

export class GetAdminOrderRequestItemResponse extends OrderRequestItemResponse {
  @ApiPropertyOptional({ nullable: true })
  productName: string | null;

  @ApiPropertyOptional({ nullable: true })
  optionText: string | null;

  @ApiPropertyOptional({ nullable: true })
  imageUrl: string | null;
}

export class GetAdminOrderRequestResponse extends OrderRequestResponse {
  @ApiProperty({ example: 481 })
  orderId: number;

  @ApiProperty({ example: 'SM26121448203957' })
  orderNumber: string;

  @ApiPropertyOptional({ nullable: true })
  recipientName: string | null;

  @ApiPropertyOptional({
    description:
      '지금 다시 계산한 예상 환불액. CANCEL_REVIEW 이고 아직 처리 전일 때만 있다. refund 는 고객에게 안내한 금액이다',
    type: OrderRequestRefundResponse,
    nullable: true,
  })
  estimatedRefund: OrderRequestRefundResponse | null;

  @ApiPropertyOptional({ nullable: true })
  adminNote: string | null;

  @ApiPropertyOptional({
    description: '처리한 관리자 ID. 즉시 취소거나 처리 전이면 null',
    nullable: true,
  })
  handledByAdminId: number | null;

  @ApiProperty({ type: [GetAdminOrderRequestItemResponse] })
  declare items: GetAdminOrderRequestItemResponse[];

  static of(
    request: OrderRequestEntity,
    order: OrderEntity,
    refunds: RefundEntity[],
    estimated: RefundBreakdown | null,
  ): GetAdminOrderRequestResponse {
    const base = this.toPlain(request, refunds);

    return plainToInstance(this, {
      ...base,
      orderId: order.id,
      orderNumber: order.orderNumber,
      recipientName: order.shipping?.recipientName ?? null,
      estimatedRefund:
        estimated && OrderRequestRefundResponse.toPlain(estimated),
      adminNote: request.adminNote ?? null,
      handledByAdminId: request.handledByAdminId ?? null,
      items: base.items.map((line) => {
        const item = order.items.find((x) => x.id === line.orderItemId);

        return {
          ...line,
          productName: item?.productNameSnapshot ?? null,
          optionText: item?.optionTextSnapshot ?? null,
          imageUrl: item?.imageUrlSnapshot ?? null,
        };
      }),
    });
  }
}
