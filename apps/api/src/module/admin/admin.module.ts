import { RepositoryModule } from '@app/repository/repository.module';
import { Module } from '@nestjs/common';
import { OneTimeTokenStrategy } from 'apps/api/src/strategy/one-time-token.strategy';
import { RefreshTokenStrategy } from 'apps/api/src/strategy/refresh-token.strategy';

import { AdminArticleModule } from './article/admin.article.module';
import { AdminAuthModule } from './auth/admin.auth.module';
import { AdminBrandModule } from './brand/admin.brand.module';
import { AdminBrandPromotionModule } from './brand/promotion/admin.brand.promotion.module';
import { AdminCategoryModule } from './category/admin.category.module';
import { AdminHomeModule } from './home/admin.home.module';
import { AdminImageModule } from './image/admin.image.module';
import { AdminLogisticsModule } from './logistics/admin.logistics.module';
import { AdminMemberModule } from './member/admin.member.module';
import { AdminNewsModule } from './news/admin.news.module';
import { AdminOrderModule } from './order/admin.order.module';
import { AdminProductModule } from './product/admin.product.module';
import { AdminPromotionModule } from './promotion/admin.promotion.module';
import { AdminShippingModule } from './shipping/admin.shipping.module';
import { AdminUserModule } from './user/admin.user.module';

@Module({
  imports: [
    RepositoryModule,
    AdminHomeModule,
    AdminCategoryModule,
    AdminBrandModule,
    AdminImageModule,
    AdminAuthModule,
    AdminNewsModule,
    AdminArticleModule,
    AdminProductModule,
    AdminUserModule,
    AdminMemberModule,
    AdminBrandPromotionModule,
    AdminPromotionModule,
    AdminShippingModule,
    AdminLogisticsModule,
    AdminOrderModule,
  ],
  providers: [OneTimeTokenStrategy, RefreshTokenStrategy],
})
export class AdminModule {}
