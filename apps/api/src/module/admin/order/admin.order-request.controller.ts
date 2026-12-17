import { getTokenSubjectId } from '@app/auth/auth.token';
import { ResponseData } from '@app/common/decorator/response-data.decorator';
import { ResponseException } from '@app/common/decorator/response-exception.decorator';
import { ResponseList } from '@app/common/decorator/response-list.decorator';
import { SwaggerAuthName } from '@app/common/docs/swagger.dto';
import { ResponseDataDto } from '@app/common/type/response-data';
import { ResponseListDto } from '@app/common/type/response-list';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { AdminRole } from 'apps/api/src/decorator/admin-role.decorator';
import { AdminRoleGuard } from 'apps/api/src/guard/admin-role.guard';

import {
  GetAdminOrderRequestListRequest,
  GetAdminOrderRequestResponse,
  PostAdminOrderRequestApproveRequest,
  PostAdminOrderRequestCloseRequest,
} from './admin.order-request.dto';
import { AdminOrderRequestService } from './admin.order-request.service';

@ApiBearerAuth(SwaggerAuthName.ACCESS_TOKEN)
@Controller('admin/order/request')
@UseGuards(AdminRoleGuard)
@ResponseException(HttpStatus.UNAUTHORIZED, '토큰 만료 / 관리자 토큰 아님')
export class AdminOrderRequestController {
  constructor(
    private readonly adminOrderRequestService: AdminOrderRequestService,
  ) {}

  @Get()
  @ApiOperation({
    summary: '취소(CN)·반품(RF) 접수 목록',
    description:
      '고객이 상품·수량을 골라 접수한 취소와 반품. 처리할 것은 status=REQUESTED 다. 즉시 취소(INSTANT_CANCEL)는 이미 APPROVED 로 나온다.',
  })
  @ResponseList(GetAdminOrderRequestResponse)
  async getAdminOrderRequests(
    @Query() query: GetAdminOrderRequestListRequest,
  ): Promise<ResponseListDto<GetAdminOrderRequestResponse>> {
    const [list, total] = await this.adminOrderRequestService.getList(query);

    return new ResponseListDto(list, total);
  }

  @Post(':requestId(\\d+)/approve')
  @AdminRole('super_admin')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '취소·반품 승인과 환불',
    description:
      'super_admin 만 된다. 수량을 확정하고 refundAmount 만큼 환불을 시작한다. 출고 전 취소는 재고를 돌려준다(한국에 발주한 상품과 반품은 돌려주지 않는다). ' +
      '취소 확인(CANCEL_REVIEW)은 estimatedRefund.totalAmount 를 기본값으로 쓰고, 철회(WITHDRAWAL)·반품은 물건을 확인한 뒤 금액을 정한다. ' +
      '환불이 실패해도 승인은 그대로다 — refundStatus 를 보고 POST /admin/order/:id/refund 로 다시 시도하거나 /refund/complete 로 끝낸다. 되돌릴 수 없다.',
  })
  @ResponseData(GetAdminOrderRequestResponse)
  @ResponseException(HttpStatus.NOT_FOUND, 'Request not found')
  @ResponseException(HttpStatus.FORBIDDEN, 'super_admin 이 아님')
  @ResponseException(HttpStatus.BAD_REQUEST, '환불 가능 금액을 넘음')
  @ResponseException(
    HttpStatus.CONFLICT,
    '이미 처리한 접수 / 주문에 끝나지 않은 환불이 있음 / 결제가 둘 이상',
  )
  async postAdminOrderRequestApprove(
    @Request() req: any,
    @Param('requestId', ParseIntPipe) requestId: number,
    @Body() body: PostAdminOrderRequestApproveRequest,
  ): Promise<ResponseDataDto<GetAdminOrderRequestResponse>> {
    return new ResponseDataDto(
      await this.adminOrderRequestService.approve(
        getTokenSubjectId(req.user),
        requestId,
        body,
      ),
    );
  }

  @Post(':requestId(\\d+)/close')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: '취소·반품 접수를 환불 없이 종료',
    description:
      '고객이 거뒀거나, 받아들이지 않거나, 교환 등 다른 방법으로 처리했을 때. 접수 수량이 풀려 배송·구매확정이 다시 진행되고 고객은 다시 신청할 수 있다.',
  })
  @ResponseData(GetAdminOrderRequestResponse)
  @ResponseException(HttpStatus.NOT_FOUND, 'Request not found')
  @ResponseException(HttpStatus.CONFLICT, '이미 처리한 접수')
  async postAdminOrderRequestClose(
    @Request() req: any,
    @Param('requestId', ParseIntPipe) requestId: number,
    @Body() body: PostAdminOrderRequestCloseRequest,
  ): Promise<ResponseDataDto<GetAdminOrderRequestResponse>> {
    return new ResponseDataDto(
      await this.adminOrderRequestService.close(
        getTokenSubjectId(req.user),
        requestId,
        body.note,
      ),
    );
  }
}
