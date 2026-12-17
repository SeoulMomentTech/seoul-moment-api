import { Configuration } from '@app/config/configuration';
import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';

import { CommonEntity } from './common.entity';
import { ProductExternalEntity } from './product-external.entity';
import { ProductItemImageEntity } from './product-item-image.entity';
import { ProductVariantEntity } from './product-variant.entity';
import { ProductEntity } from './product.entity';
import { UserProductLikeEntity } from './user-product-like.entity';
import { UserRecentEntity } from './user.recent.entity';
import { LogisticsChannel } from '../enum/logistics.enum';
import { ProductItemStatus, ShipFrom } from '../enum/product.enum';

@Entity('product_item')
@Index(['productId'])
@Index(['status'])
@Index(['productId', 'status'])
@Index(['status', 'createDate'])
export class ProductItemEntity extends CommonEntity {
  @PrimaryGeneratedColumn('increment')
  id: number;

  @Column('int', {
    name: 'product_id',
    comment: '상품 변형 ID',
  })
  productId: number;

  @Column('varchar', {
    name: 'main_image_url',
    length: 500,
    nullable: true,
    comment: '목록 페이지용 대표 이미지 URL',
  })
  mainImageUrl: string;

  @Column('int', {
    default: 0,
    nullable: false,
    comment: '가격',
  })
  price: number;

  @Column('int', {
    default: 0,
    nullable: true,
    comment: '할인 가격',
  })
  discountPrice: number;

  @Column('int', {
    nullable: false,
    default: 0,
    comment: '배송비용',
  })
  shippingCost: number;

  @Column('int', {
    nullable: false,
    default: 0,
    comment: '배송출고 정보',
  })
  shippingInfo: number;

  @Column('enum', {
    name: 'ship_from',
    enum: ShipFrom,
    nullable: true,
    comment: '출고처. 입력 전이면 NULL',
  })
  shipFrom: ShipFrom | null;

  @Column('int', {
    name: 'dispatch_min_days',
    nullable: true,
    comment: '예상 출고 최소일 (달력일)',
  })
  dispatchMinDays: number | null;

  @Column('int', {
    name: 'dispatch_max_days',
    nullable: true,
    comment: '예상 출고 최대일 (달력일)',
  })
  dispatchMaxDays: number | null;

  @Column('int', {
    name: 'weight_g',
    nullable: true,
    comment: '포장 포함 무게 (g). 배송비 계산 기준',
  })
  weightG: number | null;

  @Column('int', {
    name: 'package_length_cm',
    nullable: true,
    comment: '포장 크기 (cm, 올림)',
  })
  packageLengthCm: number | null;

  @Column('int', {
    name: 'package_width_cm',
    nullable: true,
    comment: '포장 크기 (cm, 올림)',
  })
  packageWidthCm: number | null;

  @Column('int', {
    name: 'package_height_cm',
    nullable: true,
    comment: '포장 크기 (cm, 올림)',
  })
  packageHeightCm: number | null;

  @Column('jsonb', {
    name: 'blocked_channels',
    nullable: true,
    comment:
      '이 상품을 보낼 수 없는 배송 채널 (LogisticsChannel[]). NULL 이면 모두 가능',
  })
  blockedChannels: LogisticsChannel[] | null;

  @Column('boolean', {
    default: false,
    nullable: false,
    comment: '메인 페이지 노출 여부',
  })
  mainView: boolean;

  @Column('enum', {
    enum: ProductItemStatus,
    default: ProductItemStatus.NORMAL,
    nullable: false,
    comment: '상품 상태',
  })
  status: ProductItemStatus;

  @Column('int', {
    name: 'like_count',
    default: 0,
    nullable: false,
    comment: '좋아요 수 (비정규화)',
  })
  likeCount: number;

  getEffectivePrice(): number {
    return this.discountPrice || this.price;
  }

  getMainImage(): string {
    return this.mainImageUrl
      ? `${Configuration.getConfig().IMAGE_DOMAIN_NAME}${this.mainImageUrl}`
      : '';
  }

  @ManyToOne(() => ProductEntity, (product) => product.productItems, {
    onDelete: 'CASCADE',
    createForeignKeyConstraints: process.env.NODE_ENV !== 'test',
    eager: false,
  })
  @JoinColumn({ name: 'product_id' })
  product: ProductEntity;

  @OneToMany(() => ProductItemImageEntity, (image) => image.productItem, {
    cascade: true,
    createForeignKeyConstraints: process.env.NODE_ENV !== 'test',
  })
  images: ProductItemImageEntity[];

  @OneToMany(() => ProductVariantEntity, (variant) => variant.productItem, {
    cascade: true,
    createForeignKeyConstraints: process.env.NODE_ENV !== 'test',
  })
  variants: ProductVariantEntity[];

  @OneToMany(
    () => ProductExternalEntity,
    (productExternal) => productExternal.productItem,
    {
      cascade: true,
      createForeignKeyConstraints: process.env.NODE_ENV !== 'test',
    },
  )
  productExternals: ProductExternalEntity[];

  @OneToMany(
    () => UserProductLikeEntity,
    (userProductLike) => userProductLike.productItem,
    {
      createForeignKeyConstraints: process.env.NODE_ENV !== 'test',
    },
  )
  userProductLikes: UserProductLikeEntity[];

  @OneToMany(() => UserRecentEntity, (recent) => recent.productItem)
  userRecents: UserRecentEntity[];
}
