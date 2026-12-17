import { getTokenSubjectId } from '@app/auth/auth.token';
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
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiHeader, ApiOperation } from '@nestjs/swagger';
import { AdminRoleGuard } from 'apps/api/src/guard/admin-role.guard';

import { AdminCvsStoreService } from './admin.cvs-store.service';
import {
  AdminParcelPrintFormResponse,
  AdminParcelRegisterResultResponse,
  GetAdminLogisticsParcelListRequest,
  GetAdminLogisticsParcelResponse,
  GetAdminLogisticsSettingResponse,
  PatchAdminLogisticsSettingRequest,
  PostAdminOrderCvsStoreRequest,
  PostAdminParcelPrintRequest,
  PostAdminParcelRegisterRequest,
} from './admin.logistics.dto';
import { AdminLogisticsService } from './admin.logistics.service';
import { AdminParcelRegistrationService } from './admin.parcel-registration.service';

@ApiBearerAuth(SwaggerAuthName.ACCESS_TOKEN)
@Controller('admin/logistics')
@UseGuards(AdminRoleGuard)
@ResponseException(HttpStatus.UNAUTHORIZED, '토큰 만료 / 관리자 토큰 아님')
export class AdminLogisticsController {
  constructor(
    private readonly adminLogisticsService: AdminLogisticsService,
    private readonly registrationService: AdminParcelRegistrationService,
    private readonly adminCvsStoreService: AdminCvsStoreService,
  ) {}

  @Get('setting')
  @ApiOperation({ summary: '배송 접수 설정 조회 (채널 · 발송인 · 보상 한도)' })
  @ResponseData(GetAdminLogisticsSettingResponse)
  async getAdminLogisticsSetting(): Promise<
    ResponseDataDto<GetAdminLogisticsSettingResponse>
  > {
    return new ResponseDataDto(await this.adminLogisticsService.getSetting());
  }

  @Patch('setting')
  @ApiOperation({
    summary: '배송 접수 설정 수정',
    description:
      '보낸 필드만 바뀐다. 발송인을 바꿔도 이미 접수한 박스의 발송인은 그대로다.',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ResponseException(HttpStatus.BAD_REQUEST, '형식 오류 / 바꿀 필드가 없음')
  async patchAdminLogisticsSetting(
    @Body() body: PatchAdminLogisticsSettingRequest,
  ): Promise<void> {
    await this.adminLogisticsService.updateSetting(body);
  }

  @Get('parcel')
  @ApiOperation({
    summary: '배송 접수 화면의 박스 목록',
    description: 'search 는 주문번호 · 받는 분 · 운송장 번호를 찾는다.',
  })
  @ApiHeader({ name: 'Accept-language', enum: LanguageCode, required: false })
  @ResponseList(GetAdminLogisticsParcelResponse)
  async getAdminLogisticsParcelList(
    @Query() query: GetAdminLogisticsParcelListRequest,
    @Headers('Accept-language') language?: LanguageCode,
  ): Promise<ResponseListDto<GetAdminLogisticsParcelResponse>> {
    const [list, total] = await this.adminLogisticsService.getParcels(
      query,
      language,
    );

    return new ResponseListDto(list, total);
  }

  @Post('parcel/register')
  @ApiOperation({
    summary: 'ECPay 배송 접수 (최대 20개)',
    description:
      '박스마다 따로 처리해 결과를 돌려준다 — 일부가 실패해도 200 이다. 성공하면 운송사·운송장 번호가 박스에 저장된다. ' +
      '접수만으로는 배송 상태가 바뀌지 않는다 (운송사에 넘길 때 POST /admin/order/parcel/status 로 SHIPPED). ' +
      'RESULT_UNKNOWN 은 실패가 아니라 확인 전이다 — 3분 뒤 같은 요청을 다시 보내면 조회부터 해서 중복 접수를 막는다.',
  })
  @HttpCode(HttpStatus.OK)
  @ResponseList(AdminParcelRegisterResultResponse)
  async postAdminLogisticsParcelRegister(
    @Request() req: any,
    @Body() body: PostAdminParcelRegisterRequest,
  ): Promise<ResponseListDto<AdminParcelRegisterResultResponse>> {
    const list = await this.registrationService.register(
      getTokenSubjectId(req.user),
      body.parcels,
    );

    return new ResponseListDto(list, list.length);
  }

  @Post('parcel/print')
  @ApiOperation({
    summary: '운송장 출력 form',
    description:
      '채널마다 form 이 하나씩 온다. 각각 target="_blank" 인 <form method="post"> 로 새 창에 보낸다 (iframe 안에서는 열리지 않는다). ' +
      '출력할 때마다 다시 받는다.',
  })
  @HttpCode(HttpStatus.OK)
  @ResponseList(AdminParcelPrintFormResponse)
  @ResponseException(
    HttpStatus.CONFLICT,
    '접수되지 않은 박스가 섞임 (data.parcelIds)',
  )
  async postAdminLogisticsParcelPrint(
    @Body() body: PostAdminParcelPrintRequest,
  ): Promise<ResponseListDto<AdminParcelPrintFormResponse>> {
    const list = await this.registrationService.print(body);

    return new ResponseListDto(list, list.length);
  }

  @Delete('parcel/:parcelId(\\d+)/registration')
  @ApiOperation({
    summary: 'ECPay 접수 취소',
    description:
      '운송사에 넘기기 전만 된다. 7-ELEVEN C2C 는 ECPay 에서도 취소된다. 나머지 채널은 ECPay 취소 API 가 없어 우리 기록만 닫는다 — 이미 뽑은 운송장은 버려야 한다.',
  })
  @HttpCode(HttpStatus.NO_CONTENT)
  @ResponseException(HttpStatus.NOT_FOUND, '접수 기록이 없음')
  @ResponseException(
    HttpStatus.CONFLICT,
    '이미 운송사에 넘김 / 접수 결과 확인 전 / ECPay 가 거절',
  )
  async deleteAdminLogisticsParcelRegistration(
    @Request() req: any,
    @Param('parcelId', ParseIntPipe) parcelId: number,
  ): Promise<void> {
    await this.registrationService.cancel(
      getTokenSubjectId(req.user),
      parcelId,
    );
  }

  @Post('order/:orderId(\\d+)/store')
  @ApiOperation({
    summary: '편의점 수령 매장 재지정',
    description:
      '주문의 매장은 바로 바뀌고, 이미 접수한 박스는 ECPay 에 변경을 요청한 결과가 박스별로 온다. ' +
      '실패한 박스가 아직 출고 전이면 접수를 취소하고 다시 접수한다. 배송비는 다시 계산하지 않는다.',
  })
  @HttpCode(HttpStatus.OK)
  @ResponseList(AdminParcelRegisterResultResponse)
  @ResponseException(HttpStatus.NOT_FOUND, '없는 주문 / 매장 토큰 만료')
  @ResponseException(
    HttpStatus.CONFLICT,
    '결제 완료 주문이 아님 / 다른 편의점 브랜드',
  )
  async postAdminLogisticsOrderStore(
    @Request() req: any,
    @Param('orderId', ParseIntPipe) orderId: number,
    @Body() body: PostAdminOrderCvsStoreRequest,
  ): Promise<ResponseListDto<AdminParcelRegisterResultResponse>> {
    const list = await this.adminCvsStoreService.changeStore(
      getTokenSubjectId(req.user),
      orderId,
      body.cvsStoreToken,
    );

    return new ResponseListDto(list, list.length);
  }
}
