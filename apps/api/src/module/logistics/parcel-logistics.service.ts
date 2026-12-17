import { LogisticsOrderEntity } from '@app/repository/entity/logistics-order.entity';
import { LogisticsSettingEntity } from '@app/repository/entity/logistics-setting.entity';
import { OrderParcelEntity } from '@app/repository/entity/order-parcel.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import { ProductItemEntity } from '@app/repository/entity/product-item.entity';
import {
  LogisticsChannel,
  ParcelRegisterFailure,
} from '@app/repository/enum/logistics.enum';
import { getChannelsOf } from '@app/repository/helper/logistics.helper';
import { LogisticsRepositoryService } from '@app/repository/service/logistics.repository.service';
import { ProductRepositoryService } from '@app/repository/service/product.repository.service';
import { Injectable } from '@nestjs/common';

import {
  ParcelChannelResponse,
  ParcelLogisticsResponse,
  ParcelRegistrationResponse,
} from './logistics.dto';
import { ParcelProgressService } from './parcel-progress.service';
import { toCvsChain } from '../shipping/shipping-quote';

/** 편의점 박스 하나의 상품금액 상한 (ECPay) */
const CVS_MAX_AMOUNT = 20_000;
/** 우체국 접수 무게 상한 (ECPay) */
const POST_MAX_WEIGHT_G = 20_000;

/** 박스를 어떤 채널로 보낼 수 있는지 정한다. 화면 표시와 실제 접수가 같은 규칙을 쓴다 */
@Injectable()
export class ParcelLogisticsService {
  constructor(
    private readonly logisticsRepositoryService: LogisticsRepositoryService,
    private readonly productRepositoryService: ProductRepositoryService,
    private readonly parcelProgressService: ParcelProgressService,
  ) {}

  /** orders 는 shipping·items 까지 읽은 것이어야 한다. 주문이 없는 박스는 빠진다 */
  async describe(
    orders: OrderEntity[],
    parcels: OrderParcelEntity[],
  ): Promise<ParcelLogisticsResponse[]> {
    if (parcels.length === 0) {
      return [];
    }

    const [setting, products, registrations, blocked] = await Promise.all([
      this.logisticsRepositoryService.getSetting(),
      this.productRepositoryService.findProductItemsByIds([
        ...new Set(
          orders.flatMap((order) => order.items.map((x) => x.productItemId)),
        ),
      ]),
      this.logisticsRepositoryService.findLatestByParcelIds(
        parcels.map((parcel) => parcel.id),
      ),
      this.parcelProgressService.findBlockedParcelIds(orders),
    ]);

    return parcels.flatMap((parcel) => {
      const order = orders.find((x) => x.id === parcel.orderId);

      return order
        ? {
            ...this.describeParcel(
              order,
              parcel,
              setting,
              products,
              registrations.find((x) => x.parcelId === parcel.id) ?? null,
            ),
            isShippingBlocked: blocked.includes(parcel.id),
          }
        : [];
    });
  }

  private describeParcel(
    order: OrderEntity,
    parcel: OrderParcelEntity,
    setting: LogisticsSettingEntity,
    products: ProductItemEntity[],
    registration: LogisticsOrderEntity | null,
  ): Omit<ParcelLogisticsResponse, 'isShippingBlocked'> {
    const lines = parcel.items.flatMap(({ orderItemId, quantity }) => {
      const item = order.items.find((x) => x.id === orderItemId);

      return item ? [{ item, quantity }] : [];
    });
    const goodsAmount = lines.reduce(
      (sum, x) => sum + x.item.unitDiscountPrice * x.quantity,
      0,
    );
    const weightG = lines.every((x) => x.item.weightG)
      ? lines.reduce((sum, x) => sum + x.item.weightG * x.quantity, 0)
      : null;
    const blocked = products
      .filter((p) => lines.some((x) => x.item.productItemId === p.id))
      .flatMap((p) => p.blockedChannels ?? []);
    const channels =
      getChannelsOf(
        order.shipping.shippingType,
        toCvsChain(order.shipping.cvsLogisticsSubType),
      ) ?? [];

    return {
      parcelId: parcel.id,
      isConfirmationHeld: parcel.isConfirmationHeld,
      goodsAmount,
      weightG,
      registration: toRegistration(registration),
      channels: channels.map((channel) =>
        toChannel(channel, setting, {
          goodsAmount,
          weightG,
          isBlocked: blocked.includes(channel),
          isRemoteIsland: order.isRemoteIsland,
        }),
      ),
    };
  }
}

interface ParcelFacts {
  goodsAmount: number;
  weightG: number | null;
  isBlocked: boolean;
  isRemoteIsland: boolean;
}

function toChannel(
  channel: LogisticsChannel,
  setting: LogisticsSettingEntity,
  facts: ParcelFacts,
): ParcelChannelResponse {
  const reason = setting.getEnabledChannels().includes(channel)
    ? findFailure(channel, facts)
    : ParcelRegisterFailure.CHANNEL_DISABLED;
  const compensationLimit = setting.getCompensationLimit(channel);

  return {
    channel,
    isAvailable: !reason,
    unavailableReason: reason,
    compensationLimit,
    exceededAmount:
      compensationLimit === null
        ? 0
        : Math.max(0, facts.goodsAmount - compensationLimit),
  };
}

function findFailure(
  channel: LogisticsChannel,
  facts: ParcelFacts,
): ParcelRegisterFailure | null {
  if (facts.isBlocked) {
    return ParcelRegisterFailure.PRODUCT_RESTRICTED;
  }

  if (facts.goodsAmount < 1) {
    return ParcelRegisterFailure.INVALID_AMOUNT;
  }

  if (channel !== LogisticsChannel.POST) {
    return facts.goodsAmount > CVS_MAX_AMOUNT
      ? ParcelRegisterFailure.INVALID_AMOUNT
      : null;
  }

  if (facts.isRemoteIsland) {
    return ParcelRegisterFailure.REMOTE_ISLAND;
  }

  if (!facts.weightG) {
    return ParcelRegisterFailure.MISSING_WEIGHT;
  }

  return facts.weightG > POST_MAX_WEIGHT_G
    ? ParcelRegisterFailure.OVER_WEIGHT
    : null;
}

function toRegistration(
  entity: LogisticsOrderEntity | null,
): ParcelRegistrationResponse | null {
  return (
    entity && {
      channel: entity.channel,
      status: entity.status,
      merchantTradeNo: entity.merchantTradeNo,
      logisticsId: entity.logisticsId,
      receiverStoreId: entity.receiverStoreId,
      failureMessage: entity.failureMessage,
      lastStatusCode: entity.lastStatusCode,
      lastStatusMessage: entity.lastStatusMessage,
      lastStatusAt: entity.lastStatusAt,
      senderName: entity.sender.name,
      requestedAt: entity.requestedAt,
    }
  );
}
