/* eslint-disable max-lines-per-function */
import { PagingDto } from '@app/common/dto/global.dto';
import { DatabaseSort } from '@app/common/enum/global.enum';
import { ServiceErrorCode } from '@app/common/exception/dto/exception.dto';
import { ServiceError } from '@app/common/exception/service.error';
import { Injectable, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { GetProductDetailOptionValue } from 'apps/api/src/module/product/product.dto';
import { In, Not, Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';

import { LanguageRepositoryService } from './language.repository.service';
import {
  ProductFilterDto,
  ProductLikeCountDto,
  ProductSortDto,
  UpdateProductBannerDto,
  UpdateProductDto,
  UpdateProductItemDto,
} from '../dto/product.dto';
import { ProductBannerEntity } from '../entity/product-banner.entity';
import { ProductCategoryEntity } from '../entity/product-category.entity';
import { ProductExternalEntity } from '../entity/product-external.entity';
import { ProductFilterEntity } from '../entity/product-filter.entity';
import { ProductItemImageEntity } from '../entity/product-item-image.entity';
import { ProductItemEntity } from '../entity/product-item.entity';
import { ProductVariantEntity } from '../entity/product-variant.entity';
import { ProductEntity } from '../entity/product.entity';
import { VariantOptionEntity } from '../entity/variant-option.entity';
import { EntityType } from '../enum/entity.enum';
import { LanguageCode } from '../enum/language.enum';
import {
  ProductItemStatus,
  ProductSortColumn,
  ProductStatus,
  ProductVariantStatus,
} from '../enum/product.enum';
import { SortOrderHelper } from '../helper/sort-order.helper';

/**
 * 단일 id 와 id 목록을 한 형태로 모은다.
 * 0·NaN·null 은 "조건 없음"이므로 걸러야 `IN ()` 로 빈 결과가 나오지 않는다.
 */
function toIdList(value?: number | number[]): number[] {
  const list = value === undefined || value === null ? [] : [value].flat();

  return list.filter((id) => Number.isFinite(id) && id > 0);
}

@Injectable()
export class ProductRepositoryService implements OnModuleInit {
  constructor(
    @InjectRepository(ProductEntity)
    private readonly productRepository: Repository<ProductEntity>,

    @InjectRepository(ProductItemEntity)
    private readonly productItemRepository: Repository<ProductItemEntity>,

    @InjectRepository(ProductBannerEntity)
    private readonly productBannerRepository: Repository<ProductBannerEntity>,

    @InjectRepository(ProductCategoryEntity)
    private readonly productCategoryRepository: Repository<ProductCategoryEntity>,

    @InjectRepository(ProductItemImageEntity)
    private readonly productItemImageRepository: Repository<ProductItemImageEntity>,

    @InjectRepository(VariantOptionEntity)
    private readonly variantOptionRepository: Repository<VariantOptionEntity>,

    @InjectRepository(ProductVariantEntity)
    private readonly productVariantRepository: Repository<ProductVariantEntity>,

    @InjectRepository(ProductFilterEntity)
    private readonly productFilterRepository: Repository<ProductFilterEntity>,

    @InjectRepository(ProductExternalEntity)
    private readonly productExternalRepository: Repository<ProductExternalEntity>,

    private readonly sortOrderHelper: SortOrderHelper,

    private readonly languageRepositoryService: LanguageRepositoryService,
  ) {}

  async onModuleInit(): Promise<void> {
    const count = await this.productFilterRepository.count();
    if (count === 0) {
      await this.productFilterRepository.save([
        {
          sortColumn: 'createDate',
          sort: DatabaseSort.DESC,
          sortOrder: 1,
        },
        {
          sortColumn: 'createDate',
          sort: DatabaseSort.ASC,
          sortOrder: 2,
        },
      ]);

      await this.languageRepositoryService.saveMultilingualText(
        EntityType.PRODUCT_FILTER,
        1,
        'name',
        1,
        '최신순',
      );
      await this.languageRepositoryService.saveMultilingualText(
        EntityType.PRODUCT_FILTER,
        1,
        'name',
        2,
        'Latest',
      );
      await this.languageRepositoryService.saveMultilingualText(
        EntityType.PRODUCT_FILTER,
        1,
        'name',
        3,
        '最新順序',
      );
      await this.languageRepositoryService.saveMultilingualText(
        EntityType.PRODUCT_FILTER,
        2,
        'name',
        1,
        '등록순',
      );
      await this.languageRepositoryService.saveMultilingualText(
        EntityType.PRODUCT_FILTER,
        2,
        'name',
        2,
        'Oldest',
      );
      await this.languageRepositoryService.saveMultilingualText(
        EntityType.PRODUCT_FILTER,
        2,
        'name',
        3,
        '註冊順序',
      );
    }
  }

  async findProduct(
    pageDto: PagingDto,
    sortDto: ProductSortDto = ProductSortDto.from(
      ProductSortColumn.CREATE,
      DatabaseSort.DESC,
    ),
  ): Promise<[ProductEntity[], number]> {
    const query = this.productRepository.createQueryBuilder('p');

    query.orderBy(`p.${sortDto.sortColumn}`, sortDto.sort);

    return query
      .limit(pageDto.count)
      .offset((pageDto.page - 1) * pageDto.count)
      .getManyAndCount();
  }

  async findBanner(): Promise<ProductBannerEntity[]> {
    return this.productBannerRepository.find({
      order: { sortOrder: 'ASC' },
    });
  }

  async findCategory(): Promise<ProductCategoryEntity[]> {
    return this.productCategoryRepository.find({
      order: { sortOrder: 'ASC' },
    });
  }

  async findCategoryByCategoryId(
    categoryId: number,
  ): Promise<ProductCategoryEntity[]> {
    return this.productCategoryRepository.find({
      where: {
        category: {
          id: categoryId,
        },
      },
      order: { sortOrder: 'ASC' },
    });
  }

  async findProductItem(
    pageDto: PagingDto,
    sortDto: ProductSortDto = ProductSortDto.from(
      ProductSortColumn.CREATE,
      DatabaseSort.DESC,
    ),
    brandId?: number,
    // 여러 개면 그중 하나라도 속하면 걸린다(OR). AI 상담이 "모자"처럼 넓은 말을
    // 받으면 "러닝 모자"·"비니 모자"를 함께 걸어야 해서 목록도 받는다.
    categoryId?: number | number[],
    productCategoryId?: number | number[],
    search?: string,
    withoutId?: number,
    optionIdList?: number[],
    mainView?: boolean,
    withoutIdList?: number[],
    userId?: number,
  ): Promise<[ProductItemEntity[], number]> {
    /**
     * 옵션 필터링을 위한 서브쿼리.
     *
     * **같은 옵션 안에서는 OR, 다른 옵션끼리는 AND** 다.
     * 색상 [레드, 버건디] + 사이즈 [M] 이면 "레드 또는 버건디이면서 M 이 있는" 상품이다.
     * 색상 여러 개를 **전부** 가진 상품을 찾는 요구는 존재하지 않는데, 값 개수로 세면
     * (`COUNT(DISTINCT option_value_id) = 목록 길이`) 그게 된다 — AI 상담이 "빨강"을
     * 레드·버건디·와인으로 넓혀 넘기는 순간 항상 0건이 나왔다.
     *
     * 그래서 값이 아니라 **옵션(그룹) 개수**로 센다. 요청한 id 가 몇 개 옵션에 걸쳐
     * 있는지는 SQL 안에서 세므로, 호출부는 옵션 구성을 몰라도 된다.
     */
    const buildOptionFilterSubquery = () => {
      if (!optionIdList || optionIdList.length === 0) {
        return null;
      }

      // 옵션 필터링: EXISTS 서브쿼리로 최적화 (JOIN 대신)
      return this.productItemRepository.manager
        .createQueryBuilder()
        .select('DISTINCT pv_sub.product_item_id')
        .from('product_variant', 'pv_sub')
        .innerJoin('variant_option', 'vo_sub', 'pv_sub.id = vo_sub.variant_id')
        .innerJoin(
          'option_value',
          'ov_sub',
          'ov_sub.id = vo_sub.option_value_id',
        )
        .where('pv_sub.status = :productVariantStatus', {
          productVariantStatus: ProductVariantStatus.ACTIVE,
        })
        .andWhere('vo_sub.option_value_id IN (:...optionIdList)', {
          optionIdList,
        })
        .groupBy('pv_sub.product_item_id')
        .having(
          `COUNT(DISTINCT ov_sub.option_id) = (
            SELECT COUNT(DISTINCT ov_req.option_id)
            FROM option_value ov_req
            WHERE ov_req.id IN (:...optionGroupIdList)
          )`,
          { optionGroupIdList: optionIdList },
        );
    };

    // 대용량 최적화: 검색 조건을 위한 서브쿼리 생성
    const buildSearchSubquery = () => {
      if (!search) {
        return null;
      }

      // 검색: 인덱스를 활용할 수 있도록 서브쿼리 사용
      return this.productItemRepository.manager
        .createQueryBuilder()
        .select('DISTINCT mt.entity_id')
        .from('multilingual_text', 'mt')
        .where("mt.entityType = 'product'")
        .andWhere("mt.field_name = 'name'")
        .andWhere('mt.text_content ILIKE :search', { search: `%${search}%` });
    };

    // 메인 쿼리 빌더 (최적화된 구조)
    const buildMainQuery = (selectFields: string = 'pc.id') => {
      const query = this.productItemRepository
        .createQueryBuilder('pc')
        .innerJoin('pc.product', 'p')
        .innerJoin('p.brand', 'b')
        .leftJoin('p.category', 'c');

      // 인덱스 활용을 위한 조건 순서 최적화 (선택도가 높은 순서)
      // status 조건을 먼저 적용 (인덱스 활용)
      query
        .where('pc.status = :productItemStatus', {
          productItemStatus: ProductItemStatus.NORMAL,
        })
        .andWhere('p.status = :productStatus', {
          productStatus: ProductStatus.NORMAL,
        })
        .andWhere('b.deleteDate IS NULL');

      if (mainView !== undefined) {
        query.andWhere('pc.main_view = :mainView', { mainView });
      }

      // 필터 조건들
      if (brandId) {
        query.andWhere('p.brand_id = :brandId', { brandId });
      }

      const productCategoryIdList = toIdList(productCategoryId);

      if (productCategoryIdList.length > 0) {
        query.andWhere('p.product_category_id IN (:...productCategoryIdList)', {
          productCategoryIdList,
        });
      }

      const categoryIdList = toIdList(categoryId);

      if (categoryIdList.length > 0) {
        query.andWhere('c.id IN (:...categoryIdList)', { categoryIdList });
      }

      if (withoutId) {
        query.andWhere('pc.id != :withoutId', { withoutId });
      }

      if (withoutIdList && withoutIdList.length > 0) {
        query.andWhere('pc.id NOT IN (:...withoutIdList)', { withoutIdList });
      }

      // 옵션 필터링: EXISTS 서브쿼리 사용 (JOIN 대신)
      const optionSubquery = buildOptionFilterSubquery();
      if (optionSubquery) {
        query.andWhere(
          `pc.id IN (${optionSubquery.getQuery()})`,
          optionSubquery.getParameters(),
        );
      }

      // 검색 조건: 서브쿼리 사용
      const searchSubquery = buildSearchSubquery();
      if (searchSubquery) {
        query.andWhere(
          `p.id IN (${searchSubquery.getQuery()})`,
          searchSubquery.getParameters(),
        );
      }

      if (selectFields !== 'pc.id') {
        query.select(selectFields);
      }

      return query;
    };

    // Count 쿼리 최적화: 서브쿼리 활용
    const getOptimizedCount = async (): Promise<number> => {
      const countQuery = buildMainQuery('COUNT(DISTINCT pc.id) as count');
      const result = await countQuery.getRawOne();
      return parseInt(result?.count || '0', 10);
    };

    const totalCount = await getOptimizedCount();

    if (totalCount === 0) {
      return [[], 0];
    }

    // ID 조회 쿼리 (대용량 최적화: 필요한 컬럼만 SELECT)
    const idQuery = buildMainQuery('pc.id');

    // 정렬 최적화: 계산된 가격 vs 단일 컬럼
    if (sortDto.sortColumn === ProductSortColumn.PRICE) {
      idQuery.orderBy(
        'CASE WHEN pc.discountPrice > 0 THEN pc.discountPrice ELSE pc.price END',
        sortDto.sort,
      );
    } else {
      idQuery.orderBy(`pc.${sortDto.sortColumn}`, sortDto.sort);
    }

    // 페이징 적용
    idQuery.limit(pageDto.count).offset((pageDto.page - 1) * pageDto.count);

    const productItemIds = await idQuery.getRawMany();

    if (productItemIds.length === 0) {
      return [[], totalCount];
    }

    const ids = productItemIds.map((item) => item.pc_id);

    // 메인 데이터 조회: IN 절 최적화 (필요한 관계만 로드)
    const results = await this.productItemRepository
      .createQueryBuilder('pc')
      .leftJoinAndSelect('pc.product', 'p')
      .leftJoinAndSelect('p.brand', 'b')
      .leftJoinAndSelect('p.category', 'c')
      .leftJoinAndSelect('p.productCategory', 'pcg')
      .leftJoinAndSelect('pc.variants', 'pv')
      .leftJoinAndSelect('pv.variantOptions', 'vo')
      .leftJoinAndSelect('vo.optionValue', 'ov')
      .leftJoinAndSelect('ov.option', 'o')
      .leftJoinAndSelect('pc.userProductLikes', 'upl', 'upl.userId = :userId', {
        userId,
      })
      .where('pc.id = ANY(:ids)', { ids }) // IN 대신 ANY 사용 (PostgreSQL 최적화)
      .andWhere('(pv.status = :productVariantStatus OR pv.status IS NULL)', {
        productVariantStatus: ProductVariantStatus.ACTIVE,
      })
      .orderBy(
        // 동일한 정렬 조건 적용
        sortDto.sortColumn === ProductSortColumn.PRICE
          ? 'CASE WHEN pc.discountPrice > 0 THEN pc.discountPrice ELSE pc.price END'
          : `pc.${sortDto.sortColumn}`,
        sortDto.sort,
      )
      .getMany();

    return [results, totalCount];
  }

  async getProductByProductId(productId: number): Promise<ProductEntity> {
    const result = await this.productRepository.findOne({
      where: {
        id: productId,
      },
    });

    if (!result)
      throw new ServiceError(
        `No exist product ID: ${productId}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );

    return result;
  }

  async existProductItemById(id: number): Promise<boolean> {
    const result = await this.productItemRepository.findOne({
      where: {
        id,
        status: ProductItemStatus.NORMAL,
      },
    });
    return !!result?.id;
  }

  async getProductItemById(id: number): Promise<ProductItemEntity> {
    const result = await this.productItemRepository.findOne({
      where: {
        id,
      },
      relations: [
        'product',
        'product.brand',
        'images',
        'variants',
        'variants.variantOptions',
        'variants.variantOptions.optionValue',
        'variants.variantOptions.optionValue.option',
      ],
    });

    if (!result)
      throw new ServiceError(
        `No exist product item ID: ${id}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );

    return result;
  }

  async incrementLikeCount(productItemId: number): Promise<number> {
    const result = await this.productItemRepository
      .createQueryBuilder()
      .update(ProductItemEntity)
      .set({ likeCount: () => 'like_count + 1' })
      .where('id = :id', { id: productItemId })
      .returning(['like_count'])
      .execute();

    return Number(result.raw[0]?.like_count ?? 0);
  }

  async decrementLikeCount(productItemId: number): Promise<number> {
    const result = await this.productItemRepository
      .createQueryBuilder()
      .update(ProductItemEntity)
      .set({ likeCount: () => 'GREATEST(like_count - 1, 0)' })
      .where('id = :id', { id: productItemId })
      .returning(['like_count'])
      .execute();

    return Number(result.raw[0]?.like_count ?? 0);
  }

  async findLikeCounts(ids: number[]): Promise<ProductLikeCountDto[]> {
    if (ids.length === 0) {
      return [];
    }

    const rows = await this.productItemRepository.find({
      select: { id: true, likeCount: true },
      where: { id: In(ids) },
    });

    return rows.map((row) => ProductLikeCountDto.from(row.id, row.likeCount));
  }

  async getProductItemDetail(
    id: number,
    userId?: number,
  ): Promise<ProductItemEntity> {
    const result = await this.productItemRepository
      .createQueryBuilder('pi')
      .leftJoinAndSelect('pi.product', 'product')
      .leftJoinAndSelect('product.brand', 'brand')
      .leftJoinAndSelect('pi.images', 'images')
      .leftJoinAndSelect('pi.userProductLikes', 'upl', 'upl.userId = :userId', {
        userId: userId ?? 0,
      })
      .where('pi.id = :id', { id })
      .andWhere('pi.status = :status', { status: ProductItemStatus.NORMAL })
      .getOne();

    if (!result)
      throw new ServiceError(
        'no exist product',
        ServiceErrorCode.NOT_FOUND_DATA,
      );

    return result;
  }

  async getProductOption(
    type: string,
    productId: number,
    languageId: number,
  ): Promise<GetProductDetailOptionValue[]> {
    const subQuery = this.productRepository.manager
      .createQueryBuilder()
      .select('pv.id')
      .from('product_variant', 'pv')
      .where('pv.product_item_id = :productId', { productId });

    const result = await this.productRepository.manager
      .createQueryBuilder()
      .select('ov.id', 'id')
      .addSelect('mt.text_content', 'value')
      .from('variant_option', 'vo')
      .leftJoin('option_value', 'ov', 'vo.option_value_id = ov.id')
      .leftJoin('option', 'o', 'o.id = ov.option_id')
      .leftJoin(
        'multilingual_text',
        'mt',
        "mt.entity_id = ov.id AND mt.field_name = 'value' AND mt.language_id = :languageId AND mt.entityType = 'option_value'",
        { languageId },
      )
      .where(`vo.variant_id IN (${subQuery.getQuery()})`)
      .andWhere('o.type = :type', { type })
      .groupBy('ov.id')
      .addGroupBy('mt.text_content')
      .orderBy('ov.sort_order')
      .setParameters(subQuery.getParameters())
      .getRawMany();

    return result;
  }

  async getProductOptionTypes(productId: number): Promise<string[]> {
    const subQuery = this.productRepository.manager
      .createQueryBuilder()
      .select('pv.id')
      .from('product_variant', 'pv')
      .where('pv.product_item_id = :productId', { productId });

    const result = await this.productRepository.manager
      .createQueryBuilder()
      .select('o.type', 'type')
      .from('variant_option', 'vo')
      .leftJoin('option_value', 'ov', 'vo.option_value_id = ov.id')
      .leftJoin('option', 'o', 'o.id = ov.option_id')
      .where(`vo.variant_id IN (${subQuery.getQuery()})`)
      .andWhere('o.is_active = true')
      .groupBy('o.type')
      .setParameters(subQuery.getParameters())
      .getRawMany();

    return result.map((item) => item.type);
  }

  async insert(entity: ProductEntity): Promise<ProductEntity> {
    return this.productRepository.save(entity);
  }

  async bulkInsertBanner(
    entity: ProductBannerEntity[],
  ): Promise<ProductBannerEntity[]> {
    return this.productBannerRepository.save(entity);
  }

  async insertBanner(entity: ProductBannerEntity) {
    await this.sortOrderHelper.setNextSortOrder(
      entity,
      this.productBannerRepository,
    );

    return this.productBannerRepository.save(entity);
  }

  async updateBanner(entity: UpdateProductBannerDto) {
    return this.productBannerRepository.save(entity);
  }

  async deleteBanner(id: number) {
    return this.productBannerRepository.delete(id);
  }

  async bulkUpdateBannerSortOrder(entity: ProductBannerEntity[]) {
    return this.productBannerRepository.save(entity);
  }

  async findVariantOptionsByProduct(
    categoryId: number,
    brandId?: number,
    productCategoryId?: number,
  ): Promise<VariantOptionEntity[]> {
    const query = this.variantOptionRepository
      .createQueryBuilder('vo')
      .leftJoinAndSelect('vo.variant', 'pv')
      .leftJoinAndSelect('vo.optionValue', 'ov')
      .leftJoinAndSelect('ov.option', 'o')
      .leftJoinAndSelect('pv.productItem', 'pi')
      .leftJoinAndSelect('pi.product', 'p')
      .leftJoinAndSelect('p.brand', 'brand')
      .leftJoinAndSelect('p.category', 'category')
      .leftJoinAndSelect('p.productCategory', 'productCategory')
      .where('category.id = :categoryId', { categoryId });

    if (brandId) {
      query.andWhere('p.brand_id = :brandId', { brandId });
    }

    if (productCategoryId) {
      query.andWhere('p.product_category_id = :productCategoryId', {
        productCategoryId,
      });
    }

    return query.getMany();
  }

  async findDistinctFilterOptionsByProduct(
    categoryId: number,
    languageCode: LanguageCode,
    brandId?: number,
    productCategoryId?: number,
  ): Promise<ProductFilterDto[]> {
    const query = this.variantOptionRepository
      .createQueryBuilder('vo')
      .select([
        'ov.id AS "optionValueId"',
        'mt_option.text_content AS "optionType"',
        'ov.color_code AS "colorCode"',
        'mt_option_value.text_content AS "textContent"',
        'o.ui_type AS "optionUiType"',
      ])
      .leftJoin('vo.optionValue', 'ov')
      .leftJoin('ov.option', 'o')
      .leftJoin('vo.variant', 'pv')
      .leftJoin('pv.productItem', 'pi')
      .leftJoin('pi.product', 'p')
      .leftJoin('p.category', 'category')
      .leftJoin(
        'multilingual_text',
        'mt_option_value',
        'mt_option_value.entity_id = ov.id AND mt_option_value.entity_type = :entityTypeOV AND mt_option_value.field_name = :fieldNameOV AND mt_option_value.language_id IN (SELECT id FROM language WHERE code = :languageCodeOV AND is_active = true)',
        {
          entityTypeOV: EntityType.OPTION_VALUE,
          fieldNameOV: 'value',
          languageCodeOV: languageCode,
        },
      )
      .leftJoin(
        'multilingual_text',
        'mt_option',
        'mt_option.entity_id = o.id AND mt_option.entity_type = :entityTypeO AND mt_option.field_name = :fieldNameO AND mt_option.language_id IN (SELECT id FROM language WHERE code = :languageCodeO AND is_active = true)',
        {
          entityTypeO: EntityType.OPTION,
          fieldNameO: 'name',
          languageCodeO: languageCode,
        },
      )
      .where('category.id = :categoryId', { categoryId });

    if (brandId) {
      query.andWhere('p.brand_id = :brandId', { brandId });
    }

    if (productCategoryId) {
      query.andWhere('p.product_category_id = :productCategoryId', {
        productCategoryId,
      });
    }

    const results = await query
      .groupBy(
        'ov.id, o.type, ov.color_code, mt_option_value.text_content, mt_option.text_content, o.ui_type',
      )
      .getRawMany();

    const allMap = new Map<
      string,
      {
        optionValueId: number;
        name: string;
        code: string | null;
        optionType: string;
        optionUiType: string;
      }
    >();

    for (const row of results) {
      const optionValueId = row.optionValueId;
      const name = row.textContent || '';
      const optionType = row.optionType;

      allMap.set(name, {
        optionValueId,
        name,
        code: row.colorCode || null,
        optionType,
        optionUiType: row.optionUiType,
      });
    }
    return Array.from(allMap.values());
  }

  async insertProductItem(
    entity: ProductItemEntity,
  ): Promise<ProductItemEntity> {
    return this.productItemRepository.save(entity);
  }

  async insertProductItemImage(
    entity: ProductItemImageEntity,
  ): Promise<ProductItemImageEntity> {
    await this.sortOrderHelper.setNextSortOrder(
      entity,
      this.productItemImageRepository,
    );

    return this.productItemImageRepository.save(entity);
  }

  async insertProductVariant(
    entity: ProductVariantEntity,
  ): Promise<ProductVariantEntity> {
    return this.productVariantRepository.save(entity);
  }

  async getProductVariantBySku(sku: string): Promise<ProductVariantEntity> {
    const result = await this.productVariantRepository.findOneBy({
      sku,
      status: ProductVariantStatus.ACTIVE,
    });

    if (!result)
      throw new ServiceError(
        `No exist product variant SKU: ${sku}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );
    return result;
  }

  async existProductVariantBySku(sku: string): Promise<boolean> {
    const result = await this.productVariantRepository.findOneBy({
      sku,
      status: ProductVariantStatus.ACTIVE,
    });
    return !!result;
  }

  async existProductVariantBySkuAndId(
    sku: string,
    productItemId: number,
  ): Promise<boolean> {
    const result = await this.productVariantRepository.findOneBy({
      sku,
      productItemId: Not(productItemId),
      status: ProductVariantStatus.ACTIVE,
    });
    return !!result;
  }

  async findBannerByFilter(
    page: number,
    count: number,
    sort: DatabaseSort = DatabaseSort.DESC,
  ): Promise<[ProductBannerEntity[], number]> {
    const [productBannerEntities, total] =
      await this.productBannerRepository.findAndCount({
        order: {
          sortOrder: sort,
        },
        skip: (page - 1) * count,
        take: count,
      });
    return [productBannerEntities, total];
  }

  async delete(id: number) {
    return this.productRepository.delete(id);
  }

  @Transactional()
  async deleteWithMultilingual(id: number): Promise<void> {
    await this.productRepository.delete(id);
    await this.languageRepositoryService.deleteMultilingualTexts(
      EntityType.PRODUCT,
      id,
    );
  }

  async update(entity: UpdateProductDto) {
    return this.productRepository.save(entity);
  }

  async findCategoryWithFilter(
    pageDto: PagingDto,
    sortDto: ProductSortDto = ProductSortDto.from(
      ProductSortColumn.CREATE,
      DatabaseSort.DESC,
    ),
  ): Promise<[ProductCategoryEntity[], number]> {
    const query = this.productCategoryRepository.createQueryBuilder('pc');

    query.orderBy(`pc.${sortDto.sortColumn}`, sortDto.sort);

    return query
      .limit(pageDto.count)
      .offset((pageDto.page - 1) * pageDto.count)
      .getManyAndCount();
  }

  async getBannerById(id: number): Promise<ProductBannerEntity> {
    const result = await this.productBannerRepository.findOneBy({
      id,
    });

    if (!result)
      throw new ServiceError(
        `No exist product banner ID: ${id}`,
        ServiceErrorCode.NOT_FOUND_DATA,
      );
    return result;
  }

  async getProductItemCount(status?: ProductItemStatus): Promise<number> {
    const query = this.productItemRepository.createQueryBuilder('pi');

    if (status) {
      query.where('pi.status = :status', { status });
    }

    return query.getCount();
  }

  async getProductExternalByProductItemId(
    productItemId: number,
  ): Promise<ProductExternalEntity[]> {
    return this.productExternalRepository.find({
      where: { productItemId },
      relations: ['externalLink'],
    });
  }

  /** 배송 채널 제한만 필요할 때. 지운 상품은 빠진다 */
  async findProductItemsByIds(ids: number[]): Promise<ProductItemEntity[]> {
    return this.productItemRepository.findBy({ id: In(ids) });
  }

  async updateProductItem(
    entity: UpdateProductItemDto,
  ): Promise<ProductItemEntity> {
    return this.productItemRepository.save(entity);
  }

  async deleteProductItemImage(productItemId: number) {
    return this.productItemImageRepository.delete({ productItemId });
  }

  async deleteProductVariant(productItemId: number) {
    return this.productVariantRepository.delete({ productItemId });
  }

  async deleteProductItemById(id: number) {
    return this.productItemRepository.delete(id);
  }

  /**
   * 장바구니·주문이 SKU 를 검증할 때 쓴다.
   * 가격은 product_item 에, 브랜드는 product 를 한 단계 더 타야 나온다.
   */
  async findProductVariantDetailById(
    id: number,
  ): Promise<ProductVariantEntity | null> {
    return this.productVariantRepository
      .createQueryBuilder('pv')
      .leftJoinAndSelect('pv.productItem', 'pi')
      .leftJoinAndSelect('pi.product', 'p')
      .leftJoinAndSelect('p.brand', 'b')
      .where('pv.id = :id', { id })
      .getOne();
  }

  /**
   * 상품상세 "구매하기" 로 주문서를 그릴 때. 장바구니 상세 조회와 같은 모양
   * (가격·브랜드·옵션 텍스트)이 필요해서 같은 조인을 건다. 없는 SKU 는 결과에서 빠진다.
   */
  async findVariantDetailListByIds(
    ids: number[],
  ): Promise<ProductVariantEntity[]> {
    if (ids.length === 0) {
      return [];
    }

    return this.productVariantRepository
      .createQueryBuilder('pv')
      .leftJoinAndSelect('pv.productItem', 'pi')
      .leftJoinAndSelect('pi.product', 'p')
      .leftJoinAndSelect('p.brand', 'b')
      .leftJoinAndSelect('pv.variantOptions', 'vo')
      .leftJoinAndSelect('vo.optionValue', 'ov')
      .leftJoinAndSelect('ov.option', 'o')
      .where('pv.id IN (:...ids)', { ids })
      .getMany();
  }

  /**
   * 결제 시작 때 재고를 잡는다. 조건부 UPDATE 라 동시에 마지막 1개를 두 명이
   * 잡으려 해도 한 명만 성공한다. 판매 중(ACTIVE)이 아닌 SKU 는 잡히지 않는다.
   */
  async decreaseStock(variantId: number, quantity: number): Promise<boolean> {
    const result = await this.productVariantRepository
      .createQueryBuilder()
      .update(ProductVariantEntity)
      .set({ stockQuantity: () => 'stock_quantity - :quantity' })
      .where('id = :variantId', { variantId })
      .andWhere('stock_quantity >= :quantity', { quantity })
      .andWhere('status = :status', { status: ProductVariantStatus.ACTIVE })
      .execute();

    return (result.affected ?? 0) === 1;
  }

  /** 잡았던 재고를 돌려준다. 판매 상태와 상관없이 수량만 되돌린다 */
  async increaseStock(variantId: number, quantity: number): Promise<void> {
    await this.productVariantRepository
      .createQueryBuilder()
      .update(ProductVariantEntity)
      .set({ stockQuantity: () => 'stock_quantity + :quantity' })
      .where('id = :variantId', { variantId })
      .setParameter('quantity', quantity)
      .execute();
  }

  /** 옵션 조합까지 붙여서 여러 SKU 를 한 번에 가져온다 */
  async getProductVariantsByIds(
    ids: number[],
  ): Promise<ProductVariantEntity[]> {
    if (ids.length === 0) {
      return [];
    }

    return this.productVariantRepository
      .createQueryBuilder('pv')
      .leftJoinAndSelect('pv.variantOptions', 'vo')
      .leftJoinAndSelect('vo.optionValue', 'ov')
      .leftJoinAndSelect('ov.option', 'o')
      .where('pv.id IN (:...ids)', { ids })
      .orderBy('pv.id', 'ASC')
      .getMany();
  }

  /**
   * 상품상세 v1 전용. 기존 getProductOption 은 GROUP BY 로 옵션값을 뭉개서
   * 어느 variant 조합인지가 사라지므로, 조합·재고를 그대로 내려줄 조회가 따로 필요하다.
   */
  async findVariantsByProductItemId(
    productItemId: number,
  ): Promise<ProductVariantEntity[]> {
    return this.productVariantRepository
      .createQueryBuilder('pv')
      .leftJoinAndSelect('pv.variantOptions', 'vo')
      .leftJoinAndSelect('vo.optionValue', 'ov')
      .leftJoinAndSelect('ov.option', 'o')
      .where('pv.productItemId = :productItemId', { productItemId })
      .orderBy('pv.id', 'ASC')
      .getMany();
  }
}
