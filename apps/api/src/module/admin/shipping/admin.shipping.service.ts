import { ServiceErrorCode } from '@app/common/exception/dto/exception.dto';
import { ServiceError } from '@app/common/exception/service.error';
import { DEFAULT_POST_FEES } from '@app/repository/entity/shipping-policy.entity';
import { ShippingRemoteAreaEntity } from '@app/repository/entity/shipping-remote-area.entity';
import { ShippingRepositoryService } from '@app/repository/service/shipping.repository.service';
import { Injectable } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';

import {
  GetAdminShippingPolicyResponse,
  GetAdminShippingRemoteAreaResponse,
  PatchAdminShippingPolicyRequest,
  PostAdminShippingRemoteAreaRequest,
} from './admin.shipping.dto';

@Injectable()
export class AdminShippingService {
  constructor(
    private readonly shippingRepositoryService: ShippingRepositoryService,
  ) {}

  async getPolicy(): Promise<GetAdminShippingPolicyResponse> {
    const policy = await this.shippingRepositoryService.getPolicy();

    return GetAdminShippingPolicyResponse.from(policy);
  }

  async updatePolicy(dto: PatchAdminShippingPolicyRequest) {
    // @IsOptional 은 null 도 통과시킨다. 그대로 두면 500 이 나거나 요금표가 초기화된다
    if (Object.values(dto).includes(null)) {
      throw new ServiceError(
        'Policy values must not be null',
        ServiceErrorCode.BAD_REQUEST,
      );
    }

    const weights = DEFAULT_POST_FEES.map((row) => row.maxWeightKg).join();

    // 구간이 빠지면 그 무게의 박스는 요금을 못 정한다
    if (
      dto.postFees &&
      dto.postFees.map((row) => row.maxWeightKg).join() !== weights
    ) {
      throw new ServiceError(
        `postFees must have rows for ${weights}kg in order`,
        ServiceErrorCode.BAD_REQUEST,
      );
    }

    await this.shippingRepositoryService.updatePolicy(dto);
  }

  async getRemoteAreaList(): Promise<GetAdminShippingRemoteAreaResponse[]> {
    const areas = await this.shippingRepositoryService.findAllRemoteAreas();

    return areas.map((area) => GetAdminShippingRemoteAreaResponse.from(area));
  }

  async createRemoteArea(dto: PostAdminShippingRemoteAreaRequest) {
    const district = dto.district ?? null;

    const exist = await this.shippingRepositoryService.existRemoteArea(
      dto.city,
      district,
    );

    if (exist) {
      throw new ServiceError(
        `Already registered remote area: ${dto.city} ${district ?? '(all)'}`,
        ServiceErrorCode.CONFLICT,
      );
    }

    await this.shippingRepositoryService.createRemoteArea(
      plainToInstance(ShippingRemoteAreaEntity, {
        city: dto.city,
        district,
        isActive: dto.isActive ?? true,
      }),
    );
  }

  async deleteRemoteArea(id: number) {
    const area = await this.shippingRepositoryService.findRemoteAreaById(id);

    if (!area) {
      throw new ServiceError(
        `No exist remote area ID: ${id}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );
    }

    await this.shippingRepositoryService.deleteRemoteArea(id);
  }
}
