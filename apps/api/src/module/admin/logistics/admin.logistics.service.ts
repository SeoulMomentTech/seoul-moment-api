import { DatabaseSort } from '@app/common/enum/global.enum';
import { ServiceErrorCode } from '@app/common/exception/dto/exception.dto';
import { ServiceError } from '@app/common/exception/service.error';
import { LanguageCode } from '@app/repository/enum/language.enum';
import { LogisticsRepositoryService } from '@app/repository/service/logistics.repository.service';
import { OrderParcelRepositoryService } from '@app/repository/service/order-parcel.repository.service';
import { OrderRepositoryService } from '@app/repository/service/order.repository.service';
import { Injectable } from '@nestjs/common';

import {
  GetAdminLogisticsParcelListRequest,
  GetAdminLogisticsParcelResponse,
  GetAdminLogisticsSettingResponse,
  PatchAdminLogisticsSettingRequest,
} from './admin.logistics.dto';
import { ParcelLogisticsService } from '../../logistics/parcel-logistics.service';
import { ParcelProgressService } from '../../logistics/parcel-progress.service';

@Injectable()
export class AdminLogisticsService {
  constructor(
    private readonly logisticsRepositoryService: LogisticsRepositoryService,
    private readonly orderParcelRepositoryService: OrderParcelRepositoryService,
    private readonly orderRepositoryService: OrderRepositoryService,
    private readonly parcelLogisticsService: ParcelLogisticsService,
    private readonly parcelProgressService: ParcelProgressService,
  ) {}

  async getSetting(): Promise<GetAdminLogisticsSettingResponse> {
    return GetAdminLogisticsSettingResponse.from(
      await this.logisticsRepositoryService.getSetting(),
    );
  }

  async updateSetting(dto: PatchAdminLogisticsSettingRequest): Promise<void> {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new ServiceError(
        'At least one field is required',
        ServiceErrorCode.BAD_REQUEST,
      );
    }

    await this.logisticsRepositoryService.updateSetting(dto);
  }

  async getParcels(
    dto: GetAdminLogisticsParcelListRequest,
    language?: LanguageCode,
  ): Promise<[GetAdminLogisticsParcelResponse[], number]> {
    const [parcels, total] =
      await this.orderParcelRepositoryService.findRegistrationPage({
        filter: dto.filter,
        deliveryStage: dto.deliveryStage,
        keyword: dto.search?.trim() || undefined,
        skip: (dto.page - 1) * dto.count,
        take: dto.count,
        ascending: dto.sort === DatabaseSort.ASC,
      });
    const orders = await this.orderRepositoryService.findWithItemsByIds([
      ...new Set(parcels.map((parcel) => parcel.orderId)),
    ]);
    const logistics = await this.parcelLogisticsService.describe(
      orders,
      parcels,
    );
    const blocked = await this.parcelProgressService.findBlockedParcelIds(
      orders,
      parcels,
    );

    return [
      logistics.map((info) => {
        const parcel = parcels.find((x) => x.id === info.parcelId);

        return GetAdminLogisticsParcelResponse.fromParcel(
          parcel,
          orders.find((order) => order.id === parcel.orderId),
          { ...info, isShippingBlocked: blocked.includes(info.parcelId) },
          language,
        );
      }),
      total,
    ];
  }
}
