import { Configuration } from '@app/config/configuration';
import { formatTaipeiDateTime } from '@app/external/ecpay/ecpay.date';
import { LogisticsOrderEntity } from '@app/repository/entity/logistics-order.entity';
import { LogisticsSettingEntity } from '@app/repository/entity/logistics-setting.entity';
import { OrderParcelEntity } from '@app/repository/entity/order-parcel.entity';
import { OrderShippingEntity } from '@app/repository/entity/order-shipping.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import {
  LogisticsChannel,
  ParcelRegisterFailure,
} from '@app/repository/enum/logistics.enum';
import { randomBytes } from 'crypto';

import { normalizeTaiwanPhone } from '../../invoice/invoice.util';
import {
  CVS_PHONE_PATTERN,
  CVS_RECIPIENT_NAME_PATTERN,
} from '../../user/order/user.order.dto';

/** 박스 하나가 접수되지 못한 이유. 같이 보낸 다른 박스는 계속 접수한다 */
export class RegisterFailure extends Error {
  constructor(
    readonly failure: ParcelRegisterFailure,
    readonly detail: string | null = null,
  ) {
    super(failure);
  }
}

/** ECPay MerchantTradeNo 는 영숫자 20자까지, 상점 안에서 유일해야 한다 */
export function newTradeNo(parcelId: number): string {
  return `L${parcelId}X${randomBytes(5).toString('hex').toUpperCase()}`;
}

/** 우체국은 발송지 우편번호·주소까지 있어야 접수된다 */
export function toSender(
  channel: LogisticsChannel,
  setting: LogisticsSettingEntity,
): LogisticsOrderEntity['sender'] {
  const required: (keyof LogisticsSettingEntity)[] = [
    'senderName',
    'senderCellphone',
  ];

  if (channel === LogisticsChannel.POST) {
    required.push('senderZipCode', 'senderAddress');
  }

  const missing = required.filter((key) => !setting[key]);

  if (missing.length > 0) {
    throw new RegisterFailure(
      ParcelRegisterFailure.SENDER_REQUIRED,
      missing.join(', '),
    );
  }

  return {
    name: setting.senderName,
    cellphone: setting.senderCellphone,
    companyName: setting.senderCompanyName ?? null,
    zipCode: setting.senderZipCode ?? null,
    address: setting.senderAddress ?? null,
  };
}

/** ECPay 접수 요청 (developers.ecpay.com.tw/8809 편의점 · 7414 우체국) */
export function buildCreateFields(
  draft: Pick<
    LogisticsOrderEntity,
    'channel' | 'merchantTradeNo' | 'goodsAmount' | 'requestedAt' | 'sender'
  >,
  order: OrderEntity,
  parcel: OrderParcelEntity,
  weightG: number | null,
): Record<string, string> {
  const isPost = draft.channel === LogisticsChannel.POST;
  const firstItem = order.items.find(
    (item) => item.id === parcel.items[0]?.orderItemId,
  );

  return {
    MerchantTradeNo: draft.merchantTradeNo,
    MerchantTradeDate: formatTaipeiDateTime(draft.requestedAt),
    LogisticsType: isPost ? 'HOME' : 'CVS',
    LogisticsSubType: draft.channel,
    GoodsAmount: String(draft.goodsAmount),
    IsCollection: 'N',
    GoodsName: toGoodsName(firstItem?.productNameSnapshot),
    SenderName: draft.sender.name,
    SenderCellPhone: draft.sender.cellphone,
    ...toContact(order.shipping),
    ServerReplyURL: `${Configuration.getConfig().PAYMENT_CALLBACK_BASE_URL}/logistics/status`,
    ...(isPost
      ? {
          GoodsWeight: String(weightG / 1000),
          SenderZipCode: draft.sender.zipCode,
          SenderAddress: draft.sender.address,
          ...toAddress(order.shipping),
        }
      : { ReceiverStoreID: order.shipping.cvsStoreId }),
  };
}

/** 중문·영숫자만 남긴다 (한글·기호는 거절된다). 다 빠지면 '商品' */
function toGoodsName(name: string | null | undefined): string {
  const cleaned = (name ?? '').replace(/[^一-鿿A-Za-z0-9 ]/g, '').trim();

  return cleaned.slice(0, 25).trim() || '商品';
}

/** 주소배송 주문은 이름·전화 형식을 검사하지 않고 받았으므로 여기서 본다 */
function toContact(shipping: OrderShippingEntity) {
  const name = shipping.recipientName.replace(/\s/g, '');
  const phone = normalizeTaiwanPhone(shipping.phone);

  if (
    !CVS_RECIPIENT_NAME_PATTERN.test(name) ||
    !CVS_PHONE_PATTERN.test(phone)
  ) {
    throw new RegisterFailure(
      ParcelRegisterFailure.INVALID_RECIPIENT,
      'recipientName, phone',
    );
  }

  return { ReceiverName: name, ReceiverCellPhone: phone };
}

function toAddress(shipping: OrderShippingEntity) {
  const zipCode = (shipping.postalCode ?? '').trim();
  const address = [shipping.city, shipping.district, shipping.detailAddress]
    .filter(Boolean)
    .join('');

  if (!/^\d{3,6}$/.test(zipCode) || address.length < 7 || address.length > 60) {
    throw new RegisterFailure(
      ParcelRegisterFailure.INVALID_RECIPIENT,
      'postalCode, address',
    );
  }

  return { ReceiverZipCode: zipCode, ReceiverAddress: address };
}
