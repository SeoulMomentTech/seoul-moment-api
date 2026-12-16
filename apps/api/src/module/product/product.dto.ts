/* eslint-disable max-lines-per-function */
import { DatabaseSort } from '@app/common/enum/global.enum';
import { BrandEntity } from '@app/repository/entity/brand.entity';
import { MultilingualTextEntity } from '@app/repository/entity/multilingual-text.entity';
import { OptionValueEntity } from '@app/repository/entity/option-value.entity';
import { OptionEntity } from '@app/repository/entity/option.entity';
import { ProductBannerEntity } from '@app/repository/entity/product-banner.entity';
import { ProductCategoryEntity } from '@app/repository/entity/product-category.entity';
import { ProductExternalEntity } from '@app/repository/entity/product-external.entity';
import { ProductFilterEntity } from '@app/repository/entity/product-filter.entity';
import { ProductItemEntity } from '@app/repository/entity/product-item.entity';
import { VariantOptionEntity } from '@app/repository/entity/variant-option.entity';
import { LanguageCode } from '@app/repository/enum/language.enum';
import { OptionUiType } from '@app/repository/enum/option.enum';
import { ProductSortColumn } from '@app/repository/enum/product.enum';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDefined,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  ValidateNested,
} from 'class-validator';

import { MultilingualFieldDto } from '../dto/multilingual.dto';
import { GetDispatchInfoResponse } from '../shipping/shipping.dto';

export class GetProductBannerByBrandResponse {
  @ApiProperty({
    description: '브랜드 아이디',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  brandId: number;

  @ApiProperty({
    description: '배너 이미지',
    example: 'https://example.com/image1.jpg',
  })
  @IsString()
  @IsDefined()
  banner: string;

  @ApiProperty({
    description: '브랜드 이름',
    example: '브랜드 이름',
  })
  @IsString()
  @IsDefined()
  name: string;

  @ApiProperty({
    description: '브랜드 영문 이름',
    example: 'Brand Name',
  })
  @IsString()
  @IsDefined()
  englishName: string;

  @ApiProperty({
    description: '브랜드 설명',
    example: '브랜드 설명',
  })
  @IsString()
  @IsDefined()
  description: string;

  @ApiProperty({
    description: '좋아요 수',
    example: 54244,
  })
  @IsNumber()
  @IsDefined()
  @Type(() => Number)
  like: number;

  @ApiProperty({
    description: '좋아요 여부 (로그인 사용자만 확인 가능)',
    example: true,
  })
  isLiked: boolean;

  static from(entity: BrandEntity, multilingualText: MultilingualTextEntity[]) {
    const name = MultilingualFieldDto.fromByEntityList(
      multilingualText,
      'name',
    );
    const description = MultilingualFieldDto.fromByEntityList(
      multilingualText,
      'description',
    );

    return plainToInstance(this, {
      brandId: entity.id,
      banner: entity.getBannerImage(),
      name: name.getContent(),
      englishName: entity.englishName,
      description: description.getContent(),
      like: Math.floor(Math.random() * 50001),
      isLiked: entity.userBrandLikes.length > 0,
    });
  }
}

export class GetProductBannerResponse {
  @ApiProperty({
    description: '상품 배너',
    example: 'https://example.com/image1.jpg',
  })
  banner: string;

  @ApiProperty({
    description: '모바일 상품 배너',
    example: 'https://example.com/mobile-image1.jpg',
  })
  mobileBanner: string;

  @ApiProperty({
    description: '상품 배너 URL',
    example: 'https://example.com',
  })
  url: string;

  static from(entity: ProductBannerEntity) {
    return plainToInstance(this, {
      banner: entity.getImage(),
      mobileBanner: entity.getMobileImage(),
      url: entity.url,
    });
  }
}

export class GetProductCategoryResponse {
  @ApiProperty({
    description: 'id',
    example: 1,
  })
  id: number;

  @ApiProperty({
    description: '상품 카테고리 이미지',
    example: 'https://example.com/image1.jpg',
  })
  image: string;

  @ApiProperty({
    description: '상품 카테고리',
    example: '상의(kr), top(en), 上衣(zh)',
  })
  name: string;

  static from(
    entity: ProductCategoryEntity,
    multilingualText: MultilingualTextEntity[],
  ) {
    multilingualText = multilingualText.filter((v) => v.entityId === entity.id);

    const name = MultilingualFieldDto.fromByEntityList(
      multilingualText,
      'name',
    );

    return plainToInstance(this, {
      id: entity.id,
      name: name.getContent(),
      image: entity.getImage(),
    });
  }
}

/**
 * 쿼리스트링은 `?id=1` 과 `?id=1&id=2` 를 각각 문자열·배열로 준다.
 * 둘 다 받아 넘기고, 값이 없으면 undefined 로 정리한다.
 */
function toNumberOrNumberList(value: unknown): number | number[] | undefined {
  if (Array.isArray(value)) return value.map(Number);

  if (value === undefined || value === null || value === '') return undefined;

  return Number(value);
}

export class GetProductRequest {
  @ApiProperty({
    description: '현재 페이지',
    example: 1,
  })
  @IsNumber()
  @IsDefined()
  @Type(() => Number)
  page: number;

  @ApiProperty({
    description: '보여줄 item 갯수',
    example: 10,
  })
  @IsNumber()
  @IsDefined()
  @Type(() => Number)
  count: number;

  @ApiPropertyOptional({
    description: '정렬할 컬럼 이름',
    example: ProductSortColumn.CREATE,
    default: ProductSortColumn.CREATE,
    enum: ProductSortColumn,
  })
  @IsEnum(ProductSortColumn)
  @IsOptional()
  sortColumn?: ProductSortColumn;

  @ApiPropertyOptional({
    description: '오름 차순(asc) 내림 차순(desc)',
    example: DatabaseSort.DESC,
    default: DatabaseSort.DESC,
    enum: DatabaseSort,
  })
  @IsEnum(DatabaseSort)
  @IsOptional()
  sort?: DatabaseSort;

  @ApiPropertyOptional({
    description: '검색어 상품이름',
    example: '홍길동',
  })
  @IsString()
  @IsOptional()
  search?: string;

  @ApiPropertyOptional({
    description: '브랜드 id',
    example: 1,
  })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  brandId: number;

  /**
   * 여러 개를 넘기면 그중 하나라도 속하면 걸린다(OR).
   *
   * AI 상담이 "모자 뭐 있어?" 같은 넓은 말을 받으면 "러닝 모자"·"비니 모자"가 함께
   * 걸리는데, 하나만 골라 보여주면 나머지는 취급하지 않는 것처럼 보인다.
   */
  @ApiPropertyOptional({
    description: '카테고리 id (숫자 하나 또는 배열)',
    example: 1,
    oneOf: [{ type: 'number' }, { type: 'array', items: { type: 'number' } }],
  })
  @IsOptional()
  @Transform(({ value }) => toNumberOrNumberList(value))
  categoryId: number | number[];

  @ApiPropertyOptional({
    description: '상품 카테고리 id (숫자 하나 또는 배열)',
    example: 1,
    oneOf: [{ type: 'number' }, { type: 'array', items: { type: 'number' } }],
  })
  @IsOptional()
  @Transform(({ value }) => toNumberOrNumberList(value))
  productCategoryId: number | number[];

  @ApiPropertyOptional({
    description: '옵션 id 목록 (숫자 하나 또는 배열)',
    example: [1, 2, 3],
    oneOf: [{ type: 'array', items: { type: 'number' } }, { type: 'number' }],
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (Array.isArray(value)) {
      return value.map(Number);
    }
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    return [Number(value)];
  })
  @IsArray()
  @IsNumber({}, { each: true })
  optionIdList: number[];

  @ApiPropertyOptional({
    description: '메인 페이지 노출 여부',
    example: true,
  })
  @IsBoolean()
  @Transform(({ value }) =>
    value === undefined || value === null
      ? undefined
      : value === 'true' || value === true,
  )
  @IsOptional()
  mainView: boolean;

  static from(
    page: number,
    count: number,
    sortColumn?: ProductSortColumn,
    sort?: DatabaseSort,
    search?: string,
    brandId?: number,
    categoryId?: number | number[],
    productCategoryId?: number | number[],
    optionIdList?: number[],
    mainView?: boolean,
  ) {
    return plainToInstance(this, {
      page,
      count,
      sortColumn,
      sort,
      search,
      brandId,
      categoryId,
      productCategoryId,
      optionIdList,
      mainView,
    });
  }

  isNotExistSort(): boolean {
    return !this.sortColumn || !this.sort;
  }
}

export class GetProductResponse {
  @ApiProperty({
    description: '상품 id',
    example: 1,
  })
  id: number;

  @ApiProperty({
    description: '브랜드 이름',
    example: '51퍼센트',
  })
  brandName: string;

  @ApiProperty({
    description: '상품 이름',
    example: '51퍼센트',
  })
  productName: string;

  @ApiProperty({
    description: '옵션값',
    example: '빨강',
  })
  colorName: string;

  @ApiProperty({
    description: '옵션값 코드',
    example: '#FF0000',
  })
  colorCode: string;

  @ApiProperty({
    description: '가격 (할인 가격이 있으면 할인가격 보여줌)',
    example: 189000,
  })
  price: number;

  @ApiProperty({
    description: '좋아요 수',
    example: 54244,
  })
  like: number;

  @ApiProperty({
    description: '리뷰 수',
    example: 54244,
  })
  review: number;

  @ApiProperty({
    description: '별점 평균',
    example: 4.5,
  })
  reviewAverage: number;

  @ApiProperty({
    description: '상품이미지',
    example: 'https://image-dev.seoulmoment.com.tw/product/product_red_1.png',
  })
  image: string;

  @ApiProperty({
    description: '좋아요 여부 (로그인 사용자만 확인 가능)',
    example: true,
  })
  isLiked: boolean;

  static from(
    entity: ProductItemEntity,
    multilingualText: {
      brand: MultilingualTextEntity[];
      product: MultilingualTextEntity[];
      optionValue: MultilingualTextEntity[];
    },
    likeCount: number,
  ) {
    multilingualText.brand = multilingualText.brand.filter(
      (v) => v.entityId === entity.product.brand.id,
    );

    multilingualText.product = multilingualText.product.filter(
      (v) => v.entityId === entity.product.id,
    );

    multilingualText.optionValue = multilingualText.optionValue.filter((text) =>
      entity.variants
        .flatMap((v) => v.variantOptions.map((v) => v.optionValueId))
        .includes(text.entityId),
    );

    const brandName = MultilingualFieldDto.fromByEntityList(
      multilingualText.brand,
      'name',
    );
    const productName = MultilingualFieldDto.fromByEntityList(
      multilingualText.product,
      'name',
    );
    const optionValue = MultilingualFieldDto.fromByEntityList(
      multilingualText.optionValue,
      'value',
    );

    return plainToInstance(this, {
      id: entity.id,
      brandName: brandName.getContent(),
      productName: productName.getContent(),
      colorName: optionValue.getContent(),
      colorCode:
        entity.variants.flatMap((v) =>
          v.variantOptions
            .filter((v) => v.optionValue.option.type === 'COLOR')
            .map((v) => v.optionValue.colorCode),
        )[0] || null,
      price: entity.getEffectivePrice(),
      like: likeCount,
      review: Math.floor(Math.random() * 101),
      reviewAverage: Math.round((Math.random() + 4) * 10) / 10,
      image: entity.getMainImage(),
      isLiked: entity.userProductLikes.length > 0,
    });
  }
}

export class GetProductDetailOptionValue {
  @ApiProperty({
    description: '옵션값 ID',
    example: 1,
  })
  id: number;

  @ApiProperty({
    description: '옵션값',
    example: 'Red',
  })
  value: string;
}

export class GetProductDetailBrand {
  @ApiProperty({
    description: '브랜드 아이디',
    example: 1,
  })
  id: number;

  @ApiProperty({
    description: '브랜드 프로필 이미지 URL',
    example:
      'https://image-dev.seoulmoment.com.tw/brand-profiles/2025-09-16/seoul-moment-profile.jpg',
  })
  profileImg: string;

  @ApiProperty({
    description: '브랜드 이름',
    example: '서울모먼트',
  })
  name: string;

  static from(id: number, profileImg: string, name: string) {
    return plainToInstance(this, {
      id,
      profileImg,
      name,
    });
  }
}

export class GetProductDetailExternal {
  @ApiProperty({
    description: '외부 링크 아이디',
    example: 1,
  })
  id: number;

  @ApiProperty({
    description: '외부 링크 이름',
    example: '외부 링크 이름',
  })
  name: string;

  @ApiProperty({
    description: '외부 링크 이미지 URL',
    example: 'https://example.com/image1.jpg',
  })
  imageUrl: string;

  @ApiProperty({
    description: '외부 링크 URL',
    example: 'https://example.com',
  })
  url: string;

  static from(entity: ProductExternalEntity) {
    return plainToInstance(this, {
      id: entity.id,
      name: entity.externalLink.name,
      imageUrl: entity.externalLink.getImageUrl(),
      url: entity.url,
    });
  }
}

export class GetProductDetailResponse {
  @ApiProperty({
    description: '상품 ID',
    example: 1,
  })
  id: number;

  @ApiProperty({
    description: '상품 이름',
    example: '오가닉 코튼 티셔츠',
  })
  name: string;

  @ApiProperty({
    description: '브랜드 정보',
    type: GetProductDetailBrand,
  })
  brand: GetProductDetailBrand;

  @ApiProperty({
    description: '정가',
    example: 259000,
  })
  price: number;

  @ApiProperty({
    description: '할인가',
    example: 189000,
  })
  discountPrice: number;

  @ApiProperty({
    description: '원산지',
    example: '대한민국',
  })
  origin: string;

  @ApiProperty({
    description: '배송 정보 (일)',
    example: 3,
  })
  shippingInfo: number;

  @ApiProperty({
    description: '배송 구분·예상 출고일. 출고처 입력 전이면 null',
    type: GetDispatchInfoResponse,
    nullable: true,
  })
  dispatch: GetDispatchInfoResponse | null;

  @ApiProperty({
    description: '배송비',
    example: 3000,
  })
  shippingCost: number;

  @ApiProperty({
    description: '상품 옵션 목록',
    example: {
      color: [
        {
          id: 1,
          value: '빨강',
        },
      ],
      size: [
        {
          id: 1,
          value: 'S',
        },
      ],
    },
  })
  option: Record<string, GetProductDetailOptionValue[]>;

  @ApiProperty({
    description: '좋아요 수',
    example: 54244,
  })
  like: number;

  @ApiProperty({
    description: '리뷰 수',
    example: 54244,
  })
  review: number;

  @ApiProperty({
    description: '별점 평균',
    example: 4.5,
  })
  reviewAverage: number;

  @ApiProperty({
    description: '상품 상세 이미지 URL',
    example:
      'https://image-dev.seoulmoment.com.tw/product/detail/product-detail-01.jpg',
  })
  detailImg: string;

  @ApiProperty({
    description: '서브 이미지 URL 목록',
    example: [
      'https://image-dev.seoulmoment.com.tw/product/sub/product-sub-01.jpg',
      'https://image-dev.seoulmoment.com.tw/product/sub/product-sub-02.jpg',
    ],
    type: [String],
  })
  subImage: string[];

  @ApiProperty({
    description: '연관 상품 목록',
    type: () => GetProductResponse,
    isArray: true,
    example: [
      {
        id: 1,
        brandName: '51퍼센트',
        productName: '오버핏 맨투맨',
        price: 189000,
        like: 3200,
        review: 150,
        reviewAverage: 4.3,
        image: 'https://image-dev.seoulmoment.com.tw/product/product_red_1.png',
      },
      {
        id: 2,
        brandName: 'ABC 브랜드',
        productName: '데님 팬츠',
        price: 99000,
        like: 2100,
        review: 88,
        reviewAverage: 4.6,
        image:
          'https://image-dev.seoulmoment.com.tw/product/product_blue_2.png',
      },
    ],
  })
  relate: GetProductResponse[];

  @ApiProperty({
    description: '외부 링크 목록',
    type: [GetProductDetailExternal],
    example: [
      {
        id: 1,
        name: '외부 링크 이름',
        imageUrl: 'https://example.com/image1.jpg',
        url: 'https://example.com',
      },
      {
        id: 2,
        name: '외부 링크 이름',
        imageUrl: 'https://example.com/image2.jpg',
        url: 'https://example.com',
      },
    ],
  })
  external: GetProductDetailExternal[];

  @ApiProperty({
    description: '좋아요 여부 (로그인 사용자만 확인 가능)',
    example: true,
  })
  isLiked: boolean;

  static from(
    entity: ProductItemEntity,
    productExternalEntity: ProductExternalEntity[],
    multilingualText: {
      brand: MultilingualTextEntity[];
      product: MultilingualTextEntity[];
    },
    option: Record<string, any>,
    relate: GetProductResponse[],
    likeCount: number,
    language?: LanguageCode,
  ) {
    const name = MultilingualFieldDto.fromByEntityList(
      multilingualText.product,
      'name',
    );

    const origin = MultilingualFieldDto.fromByEntityList(
      multilingualText.product,
      'origin',
    );

    const brandName = MultilingualFieldDto.fromByEntityList(
      multilingualText.brand,
      'name',
    );

    return plainToInstance(this, {
      id: entity.id,
      name: name.getContent(),
      brand: GetProductDetailBrand.from(
        entity.product.brand.id,
        entity.product.brand.getProfileImage(),
        brandName.getContent(),
      ),
      price: entity.price,
      discountPrice: entity.discountPrice,
      origin: origin.getContent(),
      shippingInfo: entity.shippingInfo,
      dispatch: GetDispatchInfoResponse.from(entity, language),
      shippingCost: entity.shippingCost,
      option,
      like: likeCount,
      review: Math.floor(Math.random() * 101),
      reviewAverage: Math.round((Math.random() + 4) * 10) / 10,
      detailImg: entity.product.getDetailInfoImage(),
      subImage: entity.images.map((v) => v.getImage()),
      relate,
      external: productExternalEntity.map((v) =>
        GetProductDetailExternal.from(v),
      ),
      isLiked: entity.userProductLikes.length > 0,
    });
  }
}

export class PostProductCategoryInfo {
  @ApiProperty({
    description: '언어 ID',
    example: 1,
  })
  @IsInt()
  @IsDefined()
  languageId: number;

  @ApiProperty({
    description: '카테고리 이름',
    example: '상의',
  })
  @IsString()
  @IsDefined()
  name: string;
}

export class PostProductCategoryRequest {
  @ApiProperty({
    description: '카테고리 국가별 object list',
    type: [PostProductCategoryInfo],
    example: [
      {
        languageId: 1,
        name: '귀걸이',
      },
      {
        languageId: 2,
        name: 'Earrings',
      },
      {
        languageId: 3,
        name: '耳環',
      },
    ],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PostProductCategoryInfo)
  @IsDefined()
  list: PostProductCategoryInfo[];

  @ApiProperty({
    description: '카테고리 아이디',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  categoryId: number;

  @ApiProperty({
    description: '카테고리 이미지 URL',
    example: 'https://example.com/image1.jpg',
  })
  @IsString()
  @IsDefined()
  imageUrl: string;
}

export class GetProductCategoryRequest {
  @ApiPropertyOptional({
    description: '카테고리 아이디',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsOptional()
  categoryId: number;
}
export class GetProductOptionResponse {
  @ApiProperty({
    description: 'option id',
    example: 1,
  })
  id: number;

  @ApiProperty({
    description: '상품 옵션 타입',
    example: 'COLOR',
  })
  type: string;

  static from(entity: OptionEntity) {
    return plainToInstance(this, {
      id: entity.id,
      type: entity.type,
    });
  }
}

export class GetProductOptionValueRequest {
  @ApiProperty({
    description: 'option Id',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  optionId: number;
}

export class GetProductOptionValueResponse {
  @ApiProperty({
    description: 'option value id',
    example: 1,
  })
  id: number;

  @ApiProperty({
    description: 'option 값',
    example: '빨강',
  })
  value: string;

  static from(
    entity: OptionValueEntity,
    multilingual: MultilingualTextEntity[],
  ) {
    const value = MultilingualFieldDto.fromByEntityList(multilingual, 'value');

    return plainToInstance(this, {
      id: entity.id,
      value: value.getContent(),
    });
  }
}

export class PostProductLanguage {
  @ApiProperty({
    description: '국가 코드 아이디',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  languageId: number;

  @ApiProperty({
    description: '상품 이름',
    example: '나이키 드라이핏 티셔츠',
  })
  @IsString()
  @IsDefined()
  name: string;

  @ApiProperty({
    description: '상품 원산지',
    example: '일본',
  })
  @IsString()
  @IsDefined()
  origin: string;
}

export class PostProductRequest {
  @ApiProperty({
    description: '브랜드 아이디',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  brandId: number;

  @ApiProperty({
    description: '카테고리 아이디',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  categoryId: number;

  @ApiProperty({
    description: '상품 카테고리 아이디',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  productCategoryId: number;

  @ApiProperty({
    description: '삼품 상세 페이지 (원 이미지 상세 페이지)',
    example: '/product/product_detail_1.png',
  })
  @IsString()
  @IsDefined()
  detailInfoImageUrl: string;

  @ApiProperty({
    description: '국가별 글자',
    type: [PostProductLanguage],
    example: [
      {
        languageId: 1,
        name: '나이키 드라이핏 티셔츠',
        origin: '일본',
      },
      {
        languageId: 2,
        name: 'Nike Dri-FIT T-shirt',
        origin: 'USA',
      },
      {
        languageId: 3,
        name: '耐克 Dri-FIT T恤',
        origin: '中国',
      },
    ],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PostProductLanguage)
  text: PostProductLanguage[];
}

export class GetProductBannerRequest {
  @ApiProperty({
    description: '브랜드 아이디',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  brandId: number;
}

export class GetProductSortFilterResponse {
  @ApiProperty({
    description: '필터 아이디',
    example: 1,
  })
  id: number;

  @ApiProperty({
    description: '필터 이름',
    example: '새로운 상품',
  })
  name: string;

  @ApiProperty({
    description: '정렬 컬럼',
    example: 'createDate',
  })
  sortColumn: string;

  @ApiProperty({
    description: '정렬 방식',
    example: DatabaseSort.ASC,
    enum: DatabaseSort,
  })
  sort: DatabaseSort;

  static from(
    entity: ProductFilterEntity,
    multilingual: MultilingualTextEntity[],
  ) {
    multilingual = multilingual.filter((v) => v.entityId === entity.id);

    const name = MultilingualFieldDto.fromByEntityList(multilingual, 'name');
    return plainToInstance(this, {
      id: entity.id,
      name: name.getContent(),
      sortColumn: entity.sortColumn,
      sort: entity.sort,
    });
  }
}

export class ProductFilterOptionValue {
  @ApiProperty({
    description: '옵션 ID',
    example: 1,
  })
  optionId: number;

  @ApiProperty({
    description: '옵션 값',
    example: '남자',
  })
  value: string;

  @ApiPropertyOptional({
    description: '색상 코드',
    example: '#FF0000',
  })
  @IsOptional()
  colorCode: string | null;

  static from(optionId: number, value: string, colorCode?: string | null) {
    return plainToInstance(this, { optionId, value, colorCode });
  }
}

export class ProductFilterSize {
  @ApiProperty({
    description: '사이즈 아이디',
    example: 1,
  })
  id: number;

  @ApiProperty({
    description: '사이즈 이름',
    example: 'S(34)',
  })
  name: string;

  static from(entity: VariantOptionEntity, value: string) {
    return plainToInstance(this, {
      id: entity.variantId,
      name: value,
    });
  }
}

export class ProductFilterColor {
  @ApiProperty({
    description: '색상 아이디',
    example: 1,
  })
  id: number;

  @ApiProperty({
    description: '색상 이름',
    example: '빨강',
  })
  name: string;

  @ApiProperty({
    description: '색상 코드',
    example: '#FF0000',
  })
  code: string;

  static from(entity: VariantOptionEntity, value: string) {
    return plainToInstance(this, {
      id: entity.variantId,
      name: value,
      code: entity.optionValue.colorCode,
    });
  }
}

export class GetProductFilterRequest {
  @ApiProperty({
    description: '카테고리 아이디',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  categoryId: number;

  @ApiPropertyOptional({
    description: '브랜드 아이디',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsOptional()
  brandId?: number;

  @ApiPropertyOptional({
    description: '상품 카테고리 아이디',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsOptional()
  productCategoryId?: number;
}

export class GetProductFilterResponse {
  @ApiProperty({
    description: '옵션 제목',
    example: '색상',
  })
  title: string;

  @ApiProperty({
    description: '옵션 타입',
    example: OptionUiType.GRID,
    enum: OptionUiType,
  })
  type: OptionUiType;

  @ApiProperty({
    description: '옵션 값 목록',
    type: [ProductFilterOptionValue],
    example: [
      { optionId: 1, value: '빨강', colorCode: '#FF0000' },
      { optionId: 2, value: '파랑', colorCode: '#0000FF' },
      { optionId: 3, value: '노랑', colorCode: '#FFFF00' },
    ],
  })
  optionValueList: ProductFilterOptionValue[];

  static from(
    title: string,
    type: string,
    optionValueList: ProductFilterOptionValue[],
  ) {
    return plainToInstance(this, {
      title,
      type,
      optionValueList,
    });
  }
}

export class PostOptionText {
  @ApiProperty({
    description: '언어 ID',
    example: 1,
  })
  @IsInt()
  @IsDefined()
  languageId: number;

  @ApiProperty({
    description: '카테고리 이름',
    example: '상의',
  })
  @IsString()
  @IsDefined()
  name: string;
}

export class PostOptionRequest {
  @ApiProperty({
    description: '국가별 글자',
    type: [PostOptionText],
    example: [
      {
        languageId: 1,
        name: '색상',
      },
      {
        languageId: 2,
        name: 'Color',
      },
      {
        languageId: 3,
        name: '颜色',
      },
    ],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PostOptionText)
  text: PostOptionText[];

  @ApiProperty({
    description: '옵션 타입',
    example: 'COLOR',
  })
  @IsString()
  @IsDefined()
  type: string;

  @ApiProperty({
    description: '옵션 타입',
    example: OptionUiType.GRID,
    enum: OptionUiType,
  })
  @IsEnum(OptionUiType)
  @IsDefined()
  uiType: OptionUiType;
}

export class PostOptionValueText {
  @ApiProperty({
    description: '언어 ID',
    example: 1,
  })
  @IsInt()
  @IsDefined()
  languageId: number;

  @ApiProperty({
    description: '옵션 값',
    example: '빨강',
  })
  @IsString()
  @IsDefined()
  value: string;
}

export class PostOptionValueRequest {
  @ApiProperty({
    description: '국가별 글자',
    type: [PostOptionValueText],
    example: [
      {
        languageId: 1,
        value: '빨강',
      },
      {
        languageId: 2,
        value: 'Red',
      },
      {
        languageId: 3,
        value: '红色',
      },
    ],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PostOptionValueText)
  @IsDefined()
  text: PostOptionValueText[];

  @ApiProperty({
    description: '옵션 ID',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  optionId: number;

  @ApiPropertyOptional({
    description: '색상 코드',
    example: '#FF0000',
  })
  @IsString()
  @IsOptional()
  colorCode?: string;
}

export class PostProductItemRequest {
  @ApiProperty({
    description: '상품 ID',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  productId: number;

  @ApiProperty({
    description: '목록 페이지용 대표 이미지 URL',
    example: 'https://example.com/image1.jpg',
  })
  @IsString()
  @IsDefined()
  mainImageUrl: string;

  @ApiProperty({
    description: '가격',
    example: 10000,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  price: number;

  @ApiPropertyOptional({
    description: '할인 가격',
    example: 10000,
  })
  @IsNumber()
  @Type(() => Number)
  @IsOptional()
  discountPrice?: number;

  @ApiProperty({
    description: '배송비용',
    example: 10000,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  shippingCost: number;

  @ApiProperty({
    description: '배송출고 일자',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  shippingInfo: number;

  @ApiProperty({
    description: '이미지 URL 목록',
    example: [
      'https://example.com/image1.jpg',
      'https://example.com/image2.jpg',
    ],
  })
  @IsArray()
  @IsString({ each: true })
  @IsDefined()
  imageUrlList: string[];
}

export class PostProductVariantRequest {
  @ApiProperty({
    description: '상품 아이템 ID',
    example: 1,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  productItemId: number;

  @ApiProperty({
    description: 'SKU',
    example: '1234567890',
  })
  @IsString()
  @IsDefined()
  sku: string;

  @ApiProperty({
    description: '재고 수량',
    example: 10,
  })
  @IsNumber()
  @Type(() => Number)
  @IsDefined()
  stockQuantity: number;

  @ApiProperty({
    description: '옵션 값 ID 목록',
    example: [1, 2, 3],
  })
  @IsArray()
  @IsNumber({}, { each: true })
  @IsDefined()
  optionValueIdList: number[];
}
