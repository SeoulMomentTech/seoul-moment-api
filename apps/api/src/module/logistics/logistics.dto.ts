import {
  LogisticsChannel,
  LogisticsOrderStatus,
  ParcelRegisterFailure,
} from '@app/repository/enum/logistics.enum';
import { CvsChain } from '@app/repository/enum/order.enum';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';

/** 전자지도에서 고른 매장. 서버가 Redis 에 잠시 보관했다가 주문 생성 때 꺼내 쓴다 */
export class GetCvsStoreResponse {
  @ApiProperty({
    description:
      '주문 생성(cvsPickup.storeToken) · 미리보기(cvsStoreToken)에 그대로 넘긴다. 1시간 유효',
    example: '3f9c1a7b2e4d6f8a0b1c',
  })
  storeToken: string;

  @ApiProperty({ enum: CvsChain, example: CvsChain.UNIMART })
  chain: CvsChain;

  @ApiProperty({
    description: 'ECPay LogisticsSubType',
    example: 'UNIMARTC2C',
  })
  logisticsSubType: string;

  @ApiProperty({ description: '매장 ID', example: '131386' })
  storeId: string;

  @ApiProperty({ description: '매장명', example: '建盛門市' })
  storeName: string;

  @ApiProperty({
    description: '매장 주소',
    example: '台北市中正區重慶南路一段122號',
  })
  storeAddress: string;

  @ApiPropertyOptional({
    description: '매장 전화. 7-ELEVEN 은 ECPay 가 주지 않는다',
    nullable: true,
  })
  storeTelephone: string | null;

  @ApiProperty({
    description:
      '離島(澎湖·金門·馬祖 등) 매장이면 true — 외섬 배송비가 붙는다. Hi-Life 는 ECPay 가 알려주지 않아 항상 false',
    example: false,
  })
  isOutsideIsland: boolean;

  static of(fields: GetCvsStoreResponse): GetCvsStoreResponse {
    return plainToInstance(this, fields);
  }
}

/** Redis 에 넣는 전자지도 요청 상태 */
export interface CvsMapState {
  chain: CvsChain;
  logisticsSubType: string;
  returnUrl: string | null;
}

export class ParcelChannelResponse {
  @ApiProperty({ enum: LogisticsChannel })
  channel: LogisticsChannel;

  @ApiProperty({ description: '이 방식으로 접수할 수 있는지', example: true })
  isAvailable: boolean;

  @ApiPropertyOptional({
    description: '접수할 수 없는 이유',
    enum: ParcelRegisterFailure,
    nullable: true,
  })
  unavailableReason: ParcelRegisterFailure | null;

  @ApiPropertyOptional({
    description: '이 채널의 분실 보상 한도 (NT$). 설정하지 않았으면 null',
    nullable: true,
    example: 4000,
  })
  compensationLimit: number | null;

  @ApiProperty({
    description:
      '보상 한도를 넘는 금액 (NT$). 0 보다 크면 경고를 띄운다. 접수를 막지는 않는다',
    example: 0,
  })
  exceededAmount: number;
}

export class ParcelRegistrationResponse {
  @ApiProperty({ enum: LogisticsChannel })
  channel: LogisticsChannel;

  @ApiProperty({
    description:
      'REQUESTED 결과 확인 전(다시 접수하면 조회부터 한다) / CREATED 접수됨 / FAILED 거절됨 / CANCELED 취소함',
    enum: LogisticsOrderStatus,
  })
  status: LogisticsOrderStatus;

  @ApiProperty({ description: '우리 물류 거래번호' })
  merchantTradeNo: string;

  @ApiPropertyOptional({
    description: 'ECPay 물류 거래번호 (AllPayLogisticsID)',
    nullable: true,
  })
  logisticsId: string | null;

  @ApiPropertyOptional({
    description: '접수한 수령 매장 ID',
    nullable: true,
  })
  receiverStoreId: string | null;

  @ApiPropertyOptional({
    description:
      '접수가 거절되거나 무효가 된 이유 (중국어 원문). 무효는 기한 안에 맡기지 않았을 때(2036·7013) 등이고 다시 접수하면 된다',
    nullable: true,
  })
  failureMessage: string | null;

  @ApiPropertyOptional({
    description: 'ECPay 가 마지막으로 알린 상태 코드 원본',
    nullable: true,
    example: '2073',
  })
  lastStatusCode: string | null;

  @ApiPropertyOptional({
    description: 'ECPay 상태 원문. 알림이 아니라 조회로 알았으면 null',
    nullable: true,
    example: '商品配達買家取貨門市',
  })
  lastStatusMessage: string | null;

  @ApiPropertyOptional({
    description: '마지막 상태가 일어난 시각. 조회로 알았으면 비어 있을 수 있다',
    nullable: true,
  })
  lastStatusAt: Date | null;

  @ApiProperty({ description: '접수 시점 발송인 이름' })
  senderName: string;

  @ApiProperty()
  requestedAt: Date;
}

export class ParcelLogisticsResponse {
  @ApiProperty({ example: 12 })
  parcelId: number;

  @ApiProperty({
    description: '박스에 담긴 상품 금액 합 (NT$). 분실 보상·신고 기준이다',
    example: 1200,
  })
  goodsAmount: number;

  @ApiPropertyOptional({
    description: '박스 무게 합 (g). 주문 때 무게가 없던 상품이 있으면 null',
    nullable: true,
    example: 850,
  })
  weightG: number | null;

  @ApiProperty({
    description:
      '발송 금지. 주문이 취소·환불됐거나 진행 중이거나, 취소했거나 취소 접수된 상품이 아직 담겨 있다. ' +
      '접수·출력·배송 시작이 409 로 막힌다. 접수했으면 접수를 취소하고 박스를 지운 뒤 남은 상품만 다시 담는다',
  })
  isShippingBlocked: boolean;

  @ApiProperty({
    description:
      '자동 구매확정을 보류한 박스인지. PATCH /admin/order/parcel/:parcelId 로 바꾼다',
  })
  isConfirmationHeld: boolean;

  @ApiPropertyOptional({
    description: '마지막 접수 기록. 접수한 적이 없으면 null',
    type: ParcelRegistrationResponse,
    nullable: true,
  })
  registration: ParcelRegistrationResponse | null;

  @ApiProperty({
    description:
      '고객이 고른 수령 방법에 맞는 채널들. Hi-Life 는 자동 접수가 없어 빈 배열',
    type: [ParcelChannelResponse],
  })
  channels: ParcelChannelResponse[];
}
