import { LogisticsChannel } from '../enum/logistics.enum';
import { CvsChain, ShippingType } from '../enum/order.enum';

const CARRIER: Record<LogisticsChannel, string> = {
  UNIMARTC2C: '7-ELEVEN',
  UNIMART: '7-ELEVEN',
  FAMIC2C: 'FamilyMart',
  FAMI: 'FamilyMart',
  POST: '中華郵政',
};

export function getCarrierName(channel: LogisticsChannel): string {
  return CARRIER[channel];
}

/**
 * 고객이 고른 수령 방법으로 쓸 수 있는 채널. 켜져 있는지는 보지 않는다.
 * null 은 채널 규칙을 적용하지 않는 편의점(Hi-Life)이다.
 */
export function getChannelsOf(
  shippingType: ShippingType,
  chain: CvsChain | null,
): LogisticsChannel[] | null {
  if (shippingType === ShippingType.HOME) {
    return [LogisticsChannel.POST];
  }

  switch (chain) {
    case CvsChain.UNIMART:
      return [LogisticsChannel.UNIMARTC2C, LogisticsChannel.UNIMART];
    case CvsChain.FAMI:
      return [LogisticsChannel.FAMIC2C, LogisticsChannel.FAMI];
    default:
      return null;
  }
}
