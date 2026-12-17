import { getTokenSubjectId } from '@app/auth/auth.token';
import { ResponseData } from '@app/common/decorator/response-data.decorator';
import { ResponseException } from '@app/common/decorator/response-exception.decorator';
import { SwaggerAuthName } from '@app/common/docs/swagger.dto';
import { ResponseDataDto } from '@app/common/type/response-data';
import {
  Body,
  Controller,
  Delete,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { AdminRoleGuard } from 'apps/api/src/guard/admin-role.guard';

import {
  PatchAdminOrderParcelRequest,
  PostAdminOrderParcelRequest,
  PostAdminOrderParcelResponse,
  PostAdminOrderParcelStatusRequest,
} from './admin.parcel.dto';
import { AdminParcelService } from './admin.parcel.service';

@ApiBearerAuth(SwaggerAuthName.ACCESS_TOKEN)
@Controller('admin/order')
@UseGuards(AdminRoleGuard)
@ResponseException(HttpStatus.UNAUTHORIZED, '토큰 만료 / 관리자 토큰 아님')
export class AdminParcelController {
  constructor(private readonly adminParcelService: AdminParcelService) {}

  @Post(':id(\\d+)/parcel')
  @ApiOperation({
    summary: '박스 만들기',
    description:
      '주문상품을 박스에 나눠 담는다. 첫 상태는 주문의 지금 배송 단계를 따른다 (준비 전이면 PREPARING). ' +
      '박스를 만들면 주문 배송 단계는 가장 뒤처진 박스로 계산된다. 담지 않은 상품이 남은 동안은 주문 단계가 저절로 나아가지 않고, ' +
      'POST /admin/order/delivery-stage 로 담지 않은 상품의 단계를 바꾼다.',
  })
  @ResponseData(PostAdminOrderParcelResponse, HttpStatus.CREATED)
  @ResponseException(HttpStatus.NOT_FOUND, 'Order not found')
  @ResponseException(
    HttpStatus.CONFLICT,
    '결제 완료 주문이 아님 / 이미 배송 완료 / 남은 수량보다 많이 담음 / 이 주문의 상품이 아님',
  )
  async postAdminOrderParcel(
    @Request() req: any,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: PostAdminOrderParcelRequest,
  ): Promise<ResponseDataDto<PostAdminOrderParcelResponse>> {
    const parcelId = await this.adminParcelService.create(
      getTokenSubjectId(req.user),
      id,
      body,
    );

    return new ResponseDataDto({ parcelId });
  }

  @Post('parcel/status')
  @ApiOperation({
    summary: '박스 상태 변경 · 운송사 인계 (여러 박스 한 번에)',
    description:
      'SHIPPED 로 바꾸는 것이 운송사 인계다. 운송장만 만든 상태에서는 누르지 않는다. ' +
      '출고 전 상태로 되돌리면 인계 기록도 지워진다. 주문의 배송 단계는 가장 뒤처진 박스로 다시 계산된다.',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ResponseException(HttpStatus.NOT_FOUND, '없는 박스')
  @ResponseException(
    HttpStatus.CONFLICT,
    '취소됐거나 취소 중인 주문의 박스, 또는 취소(접수 포함)한 상품이 든 박스를 출고하거나 출고 전으로 되돌리려 함 (data.orderIds, data.parcelIds)',
  )
  @ResponseException(
    HttpStatus.BAD_REQUEST,
    'deliveredAt 이 미래이거나 DELIVERED 가 아닌 상태와 함께 옴',
  )
  async postAdminOrderParcelStatus(
    @Request() req: any,
    @Body() body: PostAdminOrderParcelStatusRequest,
  ): Promise<void> {
    await this.adminParcelService.changeStatus(
      getTokenSubjectId(req.user),
      body,
    );
  }

  @Patch('parcel/:parcelId(\\d+)')
  @ApiOperation({
    summary: '박스 운송사 · 운송장 · 구매확정 보류',
    description:
      '보낸 필드만 고친다. 박스 상태는 바뀌지 않는다. isConfirmationHeld 를 true 로 두면 이 박스의 자동 구매확정이 멈추고, false 로 풀면 원래 수령일로 확정된다.',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ResponseException(HttpStatus.NOT_FOUND, '없는 박스')
  @ResponseException(HttpStatus.BAD_REQUEST, '고칠 필드가 없음')
  async patchAdminOrderParcel(
    @Request() req: any,
    @Param('parcelId', ParseIntPipe) parcelId: number,
    @Body() body: PatchAdminOrderParcelRequest,
  ): Promise<void> {
    await this.adminParcelService.updateTracking(
      getTokenSubjectId(req.user),
      parcelId,
      body,
    );
  }

  @Delete('parcel/:parcelId(\\d+)')
  @ApiOperation({
    summary: '박스 삭제',
    description:
      '잘못 만든 박스를 지우고 상품을 다시 담을 때 쓴다. 이미 운송사에 넘긴 박스는 지울 수 없다.',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ResponseException(HttpStatus.NOT_FOUND, '없는 박스')
  @ResponseException(HttpStatus.CONFLICT, '이미 운송사에 넘긴 박스')
  async deleteAdminOrderParcel(
    @Request() req: any,
    @Param('parcelId', ParseIntPipe) parcelId: number,
  ): Promise<void> {
    await this.adminParcelService.remove(getTokenSubjectId(req.user), parcelId);
  }
}
