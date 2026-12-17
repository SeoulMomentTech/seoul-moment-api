import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { AdminRoleEntity } from './entity/admin-role.entity';
import { AdminEntity } from './entity/admin.entity';
import { AiConsultLogEntity } from './entity/ai-consult-log.entity';
import { ArticleSectionImageEntity } from './entity/article-section-image.entity';
import { ArticleSectionEntity } from './entity/article-section.entity';
import { ArticleEntity } from './entity/article.entity';
import { BrandBannerImageEntity } from './entity/brand-banner-image.entity';
import { BrandMobileBannerImageEntity } from './entity/brand-mobile-banner-image.entity';
import { BrandPromotionBannerEntity } from './entity/brand-promotion-banner.entity';
import { BrandPromotionBannerImageEntity } from './entity/brand-promotion-banner.image.entity';
import { BrandPromotionEventCouponEntity } from './entity/brand-promotion-event-coupon.entity';
import { BrandPromotionEventEntity } from './entity/brand-promotion-event.entity';
import { BrandPromotionNoticeEntity } from './entity/brand-promotion-notice.entity';
import { BrandPromotionPopupImageEntity } from './entity/brand-promotion-popup-image.entity';
import { BrandPromotionPopupEntity } from './entity/brand-promotion-popup.entity';
import { BrandPromotionSectionImageEntity } from './entity/brand-promotion-section-image.entity';
import { BrandPromotionSectionEntity } from './entity/brand-promotion-section.entity';
import { BrandPromotionEntity } from './entity/brand-promotion.entity';
import { BrandSectionImageEntity } from './entity/brand-section-image.entity';
import { BrandSectionEntity } from './entity/brand-section.entity';
import { BrandEntity } from './entity/brand.entity';
import { CartItemEntity } from './entity/cart-item.entity';
import { CategoryEntity } from './entity/category.entity';
import { ExternalLinkEntity } from './entity/external-link.entity';
import { HomeBannerImageEntity } from './entity/home-banner-image.entity';
import { HomeSectionImageEntity } from './entity/home-section-image.entity';
import { HomeSectionEntity } from './entity/home-section.entity';
import { LanguageEntity } from './entity/language.entity';
import { LogisticsOrderEntity } from './entity/logistics-order.entity';
import { LogisticsSettingEntity } from './entity/logistics-setting.entity';
import { LookbookCommentEntity } from './entity/lookbook-comment.entity';
import { LookbookEntity } from './entity/lookbook.entity';
import { MultilingualTextEntity } from './entity/multilingual-text.entity';
import { NewsCategoryEntity } from './entity/news-category.entity';
import { NewsHashtagEntity } from './entity/news-hashtag.entity';
import { NewsSectionImageEntity } from './entity/news-section-image.entity';
import { NewsSectionEntity } from './entity/news-section.entity';
import { NewsEntity } from './entity/news.entity';
import { OptionValueEntity } from './entity/option-value.entity';
import { OptionEntity } from './entity/option.entity';
import { OrderEventEntity } from './entity/order-event.entity';
import { OrderInvoiceEntity } from './entity/order-invoice.entity';
import { OrderItemEntity } from './entity/order-item.entity';
import { OrderParcelEventEntity } from './entity/order-parcel-event.entity';
import { OrderParcelItemEntity } from './entity/order-parcel-item.entity';
import { OrderParcelEntity } from './entity/order-parcel.entity';
import { OrderRequestItemEntity } from './entity/order-request-item.entity';
import { OrderRequestEntity } from './entity/order-request.entity';
import { OrderShippingEntity } from './entity/order-shipping.entity';
import { OrderEntity } from './entity/order.entity';
import { PartnerCategoryEntity } from './entity/partner-category.entity';
import { PartnerEntity } from './entity/partner.entity';
import { PaymentEventEntity } from './entity/payment-event.entity';
import { PaymentEntity } from './entity/payment.entity';
import { ProductBannerEntity } from './entity/product-banner.entity';
import { ProductCategoryEntity } from './entity/product-category.entity';
import { ProductExternalEntity } from './entity/product-external.entity';
import { ProductFilterEntity } from './entity/product-filter.entity';
import { ProductImageEntity } from './entity/product-image.entity';
import { ProductItemImageEntity } from './entity/product-item-image.entity';
import { ProductItemEntity } from './entity/product-item.entity';
import { ProductVariantEntity } from './entity/product-variant.entity';
import { ProductEntity } from './entity/product.entity';
import { PromotionEntity } from './entity/promotion.entity';
import { RefundEntity } from './entity/refund.entity';
import { ShipmentOrderEntity } from './entity/shipment-order.entity';
import { ShipmentEntity } from './entity/shipment.entity';
import { ShippingPolicyEntity } from './entity/shipping-policy.entity';
import { ShippingRemoteAreaEntity } from './entity/shipping-remote-area.entity';
import { UserBrandLikeEntity } from './entity/user-brand-like.entity';
import { UserFitEntity } from './entity/user-fit.entity';
import { UserLookbookLikeEntity } from './entity/user-lookbook-like.entity';
import { UserProductLikeEntity } from './entity/user-product-like.entity';
import { UserProfileImageEntity } from './entity/user-profile-image.entity';
import { UserProfileEntity } from './entity/user-profile.entity';
import { UserSnsEntity } from './entity/user-sns.entity';
import { UserEntity } from './entity/user.entity';
import { UserRecentEntity } from './entity/user.recent.entity';
import { VariantOptionEntity } from './entity/variant-option.entity';
import { SortOrderHelper } from './helper/sort-order.helper';
import { AdminMemberRepositoryService } from './service/admin-member.repository.service';
import { AdminRoleRepositoryService } from './service/admin-role.repository.service';
import { AdminRepositoryService } from './service/admin.repository.service';
import { AiConsultLogRepositoryService } from './service/ai-consult-log.repository.service';
import { ArticleRepositoryService } from './service/article.repository.service';
import { BrandPromotionRepositoryService } from './service/brand-promotion.repository.service';
import { BrandRepositoryService } from './service/brand.repository.service';
import { CartRepositoryService } from './service/cart.repository.service';
import { CategoryRepositoryService } from './service/category.repository.service';
import { HomeRepositoryService } from './service/home.repository.service';
import { LanguageRepositoryService } from './service/language.repository.service';
import { LogisticsRepositoryService } from './service/logistics.repository.service';
import { NewsRepositoryService } from './service/news.repository.service';
import { OptionRepositoryService } from './service/option.repository.service';
import { OrderParcelRepositoryService } from './service/order-parcel.repository.service';
import { OrderRequestRepositoryService } from './service/order-request.repository.service';
import { OrderRepositoryService } from './service/order.repository.service';
import { PartnerRepositoryService } from './service/partner.repository.service';
import { PaymentRepositoryService } from './service/payment.repository.service';
import { ProductFilterRepositoryService } from './service/product-filter.repository.service';
import { ProductRepositoryService } from './service/product.repository.service';
import { RefundRepositoryService } from './service/refund.repository.service';
import { ShipmentRepositoryService } from './service/shipment.repository.service';
import { ShippingRepositoryService } from './service/shipping.repository.service';
import { UserSnsRepositoryService } from './service/user-sns.repository.service';
import { UserWithdrawRepositoryService } from './service/user-withdraw.repository.service';
import { UserLikeRepositoryService } from './service/user.like.repository.service';
import { UserRecentRepositoryService } from './service/user.recent.repository.service';
import { UserRepositoryService } from './service/user.repository.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      BrandEntity,
      BrandBannerImageEntity,
      BrandMobileBannerImageEntity,
      BrandSectionEntity,
      BrandSectionImageEntity,
      LanguageEntity,
      MultilingualTextEntity,
      CategoryEntity,
      NewsEntity,
      NewsSectionEntity,
      NewsSectionImageEntity,
      NewsHashtagEntity,
      NewsCategoryEntity,
      ArticleEntity,
      ArticleSectionEntity,
      ArticleSectionImageEntity,
      HomeSectionEntity,
      HomeSectionImageEntity,
      HomeBannerImageEntity,
      ProductEntity,
      ProductBannerEntity,
      ProductCategoryEntity,
      ProductItemEntity,
      ProductItemImageEntity,
      ProductImageEntity,
      ProductVariantEntity,
      OptionEntity,
      OptionValueEntity,
      VariantOptionEntity,
      PartnerEntity,
      PartnerCategoryEntity,
      ProductFilterEntity,
      AdminEntity,
      ProductExternalEntity,
      ExternalLinkEntity,
      AdminRoleEntity,
      BrandPromotionEntity,
      BrandPromotionBannerEntity,
      BrandPromotionBannerImageEntity,
      BrandPromotionSectionEntity,
      BrandPromotionSectionImageEntity,
      BrandPromotionPopupEntity,
      BrandPromotionPopupImageEntity,
      BrandPromotionNoticeEntity,
      BrandPromotionEventEntity,
      BrandPromotionEventCouponEntity,
      PromotionEntity,
      UserEntity,
      UserProfileEntity,
      UserProfileImageEntity,
      UserFitEntity,
      UserSnsEntity,
      UserProductLikeEntity,
      UserBrandLikeEntity,
      UserRecentEntity,
      LookbookEntity,
      UserLookbookLikeEntity,
      LookbookCommentEntity,
      AiConsultLogEntity,
      CartItemEntity,
      OrderEntity,
      OrderItemEntity,
      OrderShippingEntity,
      LogisticsSettingEntity,
      LogisticsOrderEntity,
      OrderInvoiceEntity,
      OrderEventEntity,
      OrderParcelEntity,
      OrderParcelItemEntity,
      OrderParcelEventEntity,
      OrderRequestEntity,
      OrderRequestItemEntity,
      RefundEntity,
      ShipmentEntity,
      ShipmentOrderEntity,
      PaymentEntity,
      PaymentEventEntity,
      ShippingPolicyEntity,
      ShippingRemoteAreaEntity,
    ]),
  ],
  providers: [
    SortOrderHelper,
    BrandRepositoryService,
    LanguageRepositoryService,
    NewsRepositoryService,
    ArticleRepositoryService,
    HomeRepositoryService,
    ProductRepositoryService,
    CategoryRepositoryService,
    PartnerRepositoryService,
    OptionRepositoryService,
    ProductFilterRepositoryService,
    AdminRepositoryService,
    AdminRoleRepositoryService,
    AdminRepositoryService,
    BrandPromotionRepositoryService,
    UserRepositoryService,
    UserLikeRepositoryService,
    UserRecentRepositoryService,
    UserSnsRepositoryService,
    UserWithdrawRepositoryService,
    AiConsultLogRepositoryService,
    CartRepositoryService,
    OrderRepositoryService,
    OrderParcelRepositoryService,
    OrderRequestRepositoryService,
    LogisticsRepositoryService,
    PaymentRepositoryService,
    ShippingRepositoryService,
    ShipmentRepositoryService,
    RefundRepositoryService,
    AdminMemberRepositoryService,
  ],
  exports: [
    SortOrderHelper,
    BrandRepositoryService,
    LanguageRepositoryService,
    NewsRepositoryService,
    ArticleRepositoryService,
    HomeRepositoryService,
    ProductRepositoryService,
    CategoryRepositoryService,
    PartnerRepositoryService,
    OptionRepositoryService,
    ProductFilterRepositoryService,
    AdminRepositoryService,
    AdminRoleRepositoryService,
    BrandPromotionRepositoryService,
    UserRepositoryService,
    UserLikeRepositoryService,
    UserRecentRepositoryService,
    UserSnsRepositoryService,
    UserWithdrawRepositoryService,
    AiConsultLogRepositoryService,
    CartRepositoryService,
    OrderRepositoryService,
    OrderParcelRepositoryService,
    OrderRequestRepositoryService,
    LogisticsRepositoryService,
    PaymentRepositoryService,
    ShippingRepositoryService,
    ShipmentRepositoryService,
    RefundRepositoryService,
    AdminMemberRepositoryService,
  ],
})
export class RepositoryModule {}
