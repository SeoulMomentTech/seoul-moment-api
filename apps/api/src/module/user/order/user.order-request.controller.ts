import { ResponseData } from '@app/common/decorator/response-data.decorator';
import { ResponseException } from '@app/common/decorator/response-exception.decorator';
import { SwaggerAuthName } from '@app/common/docs/swagger.dto';
import { ResponseDataDto } from '@app/common/type/response-data';
import {
  Body,
  Controller,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { UserOneTimeTokenGuard } from 'apps/api/src/guard/user-one-time-token.guard';

import {
  OrderRequestResponse,
  PostUserOrderCancelPreviewRequest,
  PostUserOrderCancelPreviewResponse,
  PostUserOrderItemCancelRequest,
  PostUserOrderReturnRequest,
} from '../../order-request/order-request.dto';
import { OrderRequestService } from '../../order-request/order-request.service';

@Controller('user/order')
@ApiBearerAuth(SwaggerAuthName.ACCESS_TOKEN)
@UseGuards(UserOneTimeTokenGuard)
@ResponseException(HttpStatus.NOT_FOUND, 'Order or order item not found')
export class UserOrderRequestController {
  constructor(private readonly orderRequestService: OrderRequestService) {}

  @Post(':id(\\d+)/cancel/preview')
  @ApiOperation({
    summary: '상품·수량 취소 미리보기 (처리 방법·환불액)',
    description:
      '고른 상품과 수량을 취소하면 바로 취소되는지, 관리자 확인이 필요한지와 환불액을 준다. DB 를 바꾸지 않는다. ' +
      '상품 금액은 지원 할인을 뺀 실제 결제액이고, 배송비는 남은 상품으로 다시 계산해 줄어든 만큼만 돌려준다(늘어도 더 받지 않는다). 남은 상품이 없으면 남은 결제 금액 전부다. ' +
      '선택·수량이 바뀔 때마다 다시 부르고, 신청할 때 refund.totalAmount 를 expectedRefundAmount 로 보낸다.',
  })
  @ResponseData(PostUserOrderCancelPreviewResponse)
  @ResponseException(
    HttpStatus.CONFLICT,
    '취소할 수 있는 수량보다 많음 (data.items 에 상품별 availableQuantity)',
  )
  async postCancelPreview(
    @Request() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: PostUserOrderCancelPreviewRequest,
  ): Promise<ResponseDataDto<PostUserOrderCancelPreviewResponse>> {
    return new ResponseDataDto(
      await this.orderRequestService.previewCancel(req.user.id, id, body.items),
    );
  }

  @Post(':id(\\d+)/cancel')
  @ApiOperation({
    summary: '상품·수량 취소 신청 (CN)',
    description:
      '결제 후 24시간 안이고 한국 출고 상품은 발주 전, 대만 출고 상품은 운송사 인계 전이면 바로 취소되고(INSTANT_CANCEL·APPROVED) 환불이 시작된다. ' +
      '그 밖의 출고 전 취소는 관리자가 확인하고(CANCEL_REVIEW·REQUESTED), 이미 배송이 시작된 수량이 들어 있으면 철회(WITHDRAWAL·REQUESTED)로 접수한다. ' +
      '한 번에 고른 상품은 접수번호 하나로 묶이고 가장 까다로운 처리 방법을 따른다. 환불 결과는 refundStatus 로 본다 — FAILED 여도 취소는 확정이고 환불은 운영팀이 이어서 처리한다.',
  })
  @ResponseData(OrderRequestResponse, HttpStatus.CREATED)
  @ResponseException(
    HttpStatus.CONFLICT,
    '취소할 수 있는 수량보다 많음(data.items) / 안내한 환불액과 다름(data.preview 에 새 미리보기) / 결제 완료 주문이 아님',
  )
  async postCancel(
    @Request() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: PostUserOrderItemCancelRequest,
  ): Promise<ResponseDataDto<OrderRequestResponse>> {
    return new ResponseDataDto(
      await this.orderRequestService.cancel(req.user.id, id, body),
    );
  }

  @Post(':id(\\d+)/return')
  @ApiOperation({
    summary: '상품·수량 반품 신청 (RF)',
    description:
      '수령한 상품만 된다. 접수한 수량은 자동 구매확정이 멈추고 나머지는 그대로 진행된다. 환불액은 관리자가 확인한 뒤 정한다. ' +
      '수령 다음 날부터 7일(대만 날짜)이 지난 상품은 하자·오배송·파손·누락·설명 불일치 같은 상품 문제(PRODUCT_ISSUE)로만 접수된다.',
  })
  @ResponseData(OrderRequestResponse, HttpStatus.CREATED)
  @ResponseException(
    HttpStatus.CONFLICT,
    '반품할 수 있는 수량보다 많음(data.items) / 기한이 지났는데 단순 변심(data.orderItemIds) / 결제 완료 주문이 아님',
  )
  async postReturn(
    @Request() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: PostUserOrderReturnRequest,
  ): Promise<ResponseDataDto<OrderRequestResponse>> {
    return new ResponseDataDto(
      await this.orderRequestService.return(req.user.id, id, body),
    );
  }
}
