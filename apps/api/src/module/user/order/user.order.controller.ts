import { ResponseData } from '@app/common/decorator/response-data.decorator';
import { ResponseException } from '@app/common/decorator/response-exception.decorator';
import { ResponseList } from '@app/common/decorator/response-list.decorator';
import { SwaggerAuthName } from '@app/common/docs/swagger.dto';
import { ResponseDataDto } from '@app/common/type/response-data';
import { ResponseListDto } from '@app/common/type/response-list';
import { LanguageCode } from '@app/repository/enum/language.enum';
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation } from '@nestjs/swagger';
import { PurchaseOpenGuard } from 'apps/api/src/guard/purchase-open.guard';
import { UserOneTimeTokenGuard } from 'apps/api/src/guard/user-one-time-token.guard';

import {
  GetUserOrderListItemResponse,
  GetUserOrderListRequest,
  GetUserOrderResponse,
  PostUserOrderCancelRequest,
  PostUserOrderPreviewRequest,
  PostUserOrderPreviewResponse,
  PostUserOrderRequest,
  PostUserOrderResponse,
} from './user.order.dto';
import { UserOrderService } from './user.order.service';

@Controller('user/order')
export class UserOrderController {
  constructor(private readonly userOrderService: UserOrderService) {}

  @Post('preview')
  @ApiOperation({
    summary: '주문서 금액 미리보기 (장바구니 주문 · 상품상세 구매하기)',
    description:
      '장바구니에서 주문하면 cartItemIds, 상품상세 "구매하기" 면 items[{productVariantId, quantity}] 를 보낸다. 둘 중 정확히 하나만 보낸다. ' +
      '"구매하기" 는 장바구니에 저장하지 않고, 이미 담긴 수량과 합산하지도 않는다. ' +
      '배송비가 배송지 지역으로 정해지므로 縣市·區 를 함께 받는다. 생략하면 본섬 기준 예상 배송비(isShippingEstimated=true)다. ' +
      '주소를 바꾸면 다시 호출해야 한다. DB 를 변경하지 않는다.',
  })
  @ApiHeader({
    name: 'Accept-language',
    required: true,
    description: 'Alternative way to specify language preference (ko, en, zh)',
    enum: LanguageCode,
  })
  @ApiBearerAuth(SwaggerAuthName.ACCESS_TOKEN)
  @UseGuards(UserOneTimeTokenGuard, PurchaseOpenGuard)
  @ResponseData(PostUserOrderPreviewResponse)
  @ResponseException(HttpStatus.FORBIDDEN, '서비스 준비중 (결제 오픈 전)')
  @ResponseException(
    HttpStatus.NOT_FOUND,
    'Cart item or product variant not found',
  )
  @ResponseException(
    HttpStatus.BAD_REQUEST,
    'Exactly one of cartItemIds or items is required',
  )
  async postUserOrderPreview(
    @Request() req: any,
    @Body() body: PostUserOrderPreviewRequest,
    @Headers('Accept-language') acceptLanguage: LanguageCode,
  ): Promise<ResponseDataDto<PostUserOrderPreviewResponse>> {
    const data = await this.userOrderService.preview(
      req.user.id,
      body,
      acceptLanguage,
    );

    return new ResponseDataDto(data);
  }

  @Post()
  @ApiOperation({
    summary: '주문 생성 (결제하기 직전)',
    description:
      'preview 와 같이 cartItemIds 또는 items("구매하기") 중 하나를 보낸다. ' +
      '주문은 PENDING 으로 생성되고 재고는 차감하지 않는다. 장바구니도 비우지 않는다 — 결제 성공 후에 비운다.',
  })
  @ApiHeader({
    name: 'Accept-language',
    required: true,
    description: 'Alternative way to specify language preference (ko, en, zh)',
    enum: LanguageCode,
  })
  @ApiBearerAuth(SwaggerAuthName.ACCESS_TOKEN)
  @UseGuards(UserOneTimeTokenGuard, PurchaseOpenGuard)
  @ResponseData(PostUserOrderResponse, HttpStatus.CREATED)
  @ResponseException(HttpStatus.FORBIDDEN, '서비스 준비중 (결제 오픈 전)')
  @ResponseException(
    HttpStatus.NOT_FOUND,
    'Cart item or product variant not found',
  )
  @ResponseException(HttpStatus.CONFLICT, 'Some cart items are not purchasable')
  @ResponseException(
    HttpStatus.BAD_REQUEST,
    'Shipping address is incomplete / exactly one of cartItemIds or items is required',
  )
  async postUserOrder(
    @Request() req: any,
    @Body() body: PostUserOrderRequest,
    @Headers('Accept-language') acceptLanguage: LanguageCode,
  ): Promise<ResponseDataDto<PostUserOrderResponse>> {
    const data = await this.userOrderService.createOrder(
      req.user.id,
      body,
      acceptLanguage,
    );

    return new ResponseDataDto(data);
  }

  @Get()
  @ApiOperation({
    summary: '내 주문 목록 (주문조회)',
    description:
      '최신 주문부터. status 필터와 최근 N개월로 거른다. 결제 전(PENDING) 주문은 나오지 않는다. ' +
      'deliveryStage(코드)로 분기하고 deliveryStageLabel/statusLabel 은 Accept-Language 로 번역된 문구다.',
  })
  @ApiHeader({
    name: 'Accept-language',
    required: true,
    description:
      'Alternative way to specify language preference (ko, en, zh-TW)',
    enum: LanguageCode,
  })
  @ApiBearerAuth(SwaggerAuthName.ACCESS_TOKEN)
  @UseGuards(UserOneTimeTokenGuard)
  @ResponseList(GetUserOrderListItemResponse)
  async getUserOrderList(
    @Request() req: any,
    @Query() query: GetUserOrderListRequest,
    @Headers('Accept-language') acceptLanguage: LanguageCode,
  ): Promise<ResponseListDto<GetUserOrderListItemResponse>> {
    const [list, total] = await this.userOrderService.getOrderList(
      req.user.id,
      query,
      acceptLanguage,
    );

    return new ResponseListDto(list, total);
  }

  @Get(':id(\\d+)')
  @ApiOperation({ summary: '주문 상세 조회' })
  @ApiHeader({
    name: 'Accept-language',
    required: false,
    description: 'Language for status labels (ko, en, zh-TW). Default ko',
    enum: LanguageCode,
  })
  @ApiBearerAuth(SwaggerAuthName.ACCESS_TOKEN)
  @UseGuards(UserOneTimeTokenGuard)
  @ResponseData(GetUserOrderResponse)
  @ResponseException(HttpStatus.NOT_FOUND, 'Order not found')
  async getUserOrder(
    @Request() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Headers('Accept-language') acceptLanguage: LanguageCode,
  ): Promise<ResponseDataDto<GetUserOrderResponse>> {
    const data = await this.userOrderService.getOrder(
      req.user.id,
      id,
      acceptLanguage,
    );

    return new ResponseDataDto(data);
  }

  @Post(':id(\\d+)/cancel-request')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: '주문 전체 취소·계약해제 신청 (통지 접수)',
    description:
      '상품·수량을 골라 취소하는 새 화면은 POST /user/order/:id/cancel 을 쓴다. 이 API 는 주문 전체를 한 번에 취소하는 기존 경로다. ' +
      '결제 완료(PAID) 주문이면 24시간 경과·한국 발주·해외배송·수령 여부와 무관하게 접수된다. ' +
      '접수 시각을 남기고 한국 발주를 막는다. 결제 후 24시간 안이고 아직 한국에 발주하지 않은 주문이면 접수와 함께 자동으로 환불을 시작한다 ' +
      '(LINE Pay·ECPay 카드는 바로 환불, ECPay ATM·편의점 결제는 환불 요청만 만들어지고 관리자가 처리) — 응답은 그대로 204 이니 주문 상세를 다시 불러 refund 를 본다. ' +
      '24시간이 지났거나 이미 발주한 주문은 접수만 되고 환불은 관리자가 확인한 뒤 진행한다. 자동 환불이 실패해도 접수는 유지되고 204 다. ' +
      '이미 접수된 주문에 다시 보내도 204 이고 처음 접수 시각이 유지된다.',
  })
  @ApiBearerAuth(SwaggerAuthName.ACCESS_TOKEN)
  @UseGuards(UserOneTimeTokenGuard)
  @ResponseException(HttpStatus.NOT_FOUND, 'Order not found')
  @ResponseException(
    HttpStatus.CONFLICT,
    '결제 완료 주문이 아님 (결제 전·입금 대기·취소·실패)',
  )
  async postUserOrderCancelRequest(
    @Request() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: PostUserOrderCancelRequest,
  ): Promise<void> {
    await this.userOrderService.requestCancel(req.user.id, id, body.reason);
  }
}
