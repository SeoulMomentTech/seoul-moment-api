import {
  PostFeeRow,
  ShippingPolicyEntity,
} from '@app/repository/entity/shipping-policy.entity';
import { LogisticsChannel } from '@app/repository/enum/logistics.enum';
import { CvsChain, ShippingType } from '@app/repository/enum/order.enum';
import { ShipFrom } from '@app/repository/enum/product.enum';
import { getChannelsOf } from '@app/repository/helper/logistics.helper';

/**
 * 박스 단위 배송비 (배송 정책 2026-12-15).
 * shortcut: 우체국 구간 요금만 ADMIN 에서 고친다. 아래 값은 코드 상수, 자주 바뀌면 정책 테이블로 옮긴다.
 */
export const CVS_BOX_FEE = 70;
export const KOREA_BASE_FEE = 990;
const KOREA_BASE_KG = 5;
const KOREA_EXTRA_FEE_PER_KG = 170;

/** 발송지 106 台北市大安區 와 같은 우체국 요금 권역. 발송지가 바뀌면 같이 바꾼다 */
const SAME_ZONE_CITIES = ['臺北市', '新北市', '基隆市'];

export enum PostZone {
  SAME = 'SAME',
  MAIN = 'MAIN',
  REMOTE = 'REMOTE',
}

export enum ShippingUnavailableReason {
  /** 출고처·무게·포장 크기가 입력되지 않은 상품이 있다 */
  MISSING_PRODUCT_INFO = 'MISSING_PRODUCT_INFO',
  /** 상품 1개가 박스 크기 한도를 넘는다 */
  OVER_SIZE = 'OVER_SIZE',
  /** 상품 1개가 박스 무게 한도를 넘는다 */
  OVER_WEIGHT = 'OVER_WEIGHT',
  /** 상품 1개가 편의점 박스당 금액 한도를 넘는다 */
  OVER_AMOUNT = 'OVER_AMOUNT',
  /** 고른 편의점·매장으로는 보내지 않는다 (Hi-Life, 외섬 FamilyMart) */
  UNSUPPORTED_STORE = 'UNSUPPORTED_STORE',
  /** 이 방법으로 보낼 수 없게 관리자가 막아 둔 상품이 있다 */
  PRODUCT_RESTRICTED = 'PRODUCT_RESTRICTED',
}

/** 박스 한도. 경계값은 포함한다. 크기는 긴 변부터 본다 */
interface BoxLimit {
  weightG: number;
  longestCm: number;
  secondCm: number;
  sumCm: number;
  amount: number;
}

const POST_LIMIT: BoxLimit = {
  weightG: 20_000,
  longestCm: 150,
  secondCm: 150,
  sumCm: 150,
  amount: Infinity,
};

/** ECPay C2C 규격 (support.ecpay.com.tw/34586, 34320). 계약 채널이 둘 다 C2C 다 */
const CVS_LIMITS: Partial<Record<CvsChain, BoxLimit>> = {
  [CvsChain.UNIMART]: {
    weightG: 10_000,
    longestCm: 45,
    secondCm: 45,
    sumCm: 105,
    amount: 20_000,
  },
  [CvsChain.FAMI]: {
    weightG: 10_000,
    longestCm: 45,
    secondCm: 30,
    sumCm: 105,
    amount: 20_000,
  },
};

/** 같은 상품 n개 */
export interface ShippingItem {
  productItemId: number | null;
  quantity: number;
  unitAmount: number;
  shipFrom: ShipFrom | null;
  weightG: number | null;
  /** 세 변. 하나라도 비면 null */
  sizeCm: [number, number, number] | null;
  /** 이 상품을 보낼 수 없는 채널. 없으면 모두 가능 */
  blockedChannels?: LogisticsChannel[] | null;
}

export interface ShippingTarget {
  /** 아직 안 골랐으면(장바구니) null — 주소배송, 안 되면 싼 편의점으로 예상한다 */
  shippingType: ShippingType | null;
  postZone: PostZone;
  /** 아직 매장을 안 골랐으면 null */
  cvsChain: CvsChain | null;
  isRemoteStore: boolean;
  /** 관리자가 켜 둔 채널. 생략하면 모두 켜진 것으로 본다 */
  enabledChannels?: LogisticsChannel[];
}

export interface ShippingOption {
  shippingType: ShippingType;
  cvsChain: CvsChain | null;
  isAvailable: boolean;
  unavailableReason: ShippingUnavailableReason | null;
  boxCount: number;
  fee: number;
  /** 이 방법을 막은 상품. 상품 탓이 아니면 빈 배열 */
  blockedProductItemIds: number[];
}

export interface ShippingQuote {
  koreaFee: number;
  options: ShippingOption[];
  selected: ShippingOption;
}

/** 쌓아 담는 박스. 바닥은 가장 큰 상품, 높이는 상품 두께의 합이다 */
interface Box {
  /** 똑같이 담긴 박스 수. 수량이 커도 한 묶음으로 계산한다 */
  count: number;
  weightG: number;
  amount: number;
  length: number;
  width: number;
  height: number;
}

type ReadyItem = ShippingItem & {
  shipFrom: ShipFrom;
  weightG: number;
  sizeCm: [number, number, number];
};

/** 한국 출고 상품의 합산 무게로 정한다. 반올림은 합산 뒤 한 번만 */
export function calculateKoreaFee(weightG: number): number {
  if (weightG <= 0) {
    return 0;
  }

  const kg = Math.floor((weightG + 500) / 1000);

  return (
    KOREA_BASE_FEE + Math.max(kg - KOREA_BASE_KG, 0) * KOREA_EXTRA_FEE_PER_KG
  );
}

export function calculatePostFee(
  rows: PostFeeRow[],
  weightG: number,
  zone: PostZone,
): number {
  const row = rows.find((r) => weightG <= r.maxWeightKg * 1000);

  if (!row) {
    throw new Error(`No post fee row for ${weightG}g`);
  }

  return {
    [PostZone.SAME]: row.sameZone,
    [PostZone.MAIN]: row.mainIsland,
    [PostZone.REMOTE]: row.remoteIsland,
  }[zone];
}

export function toPostZone(city: string, isRemoteIsland: boolean): PostZone {
  if (isRemoteIsland) {
    return PostZone.REMOTE;
  }

  return SAME_ZONE_CITIES.includes(city.trim().replace(/台/g, '臺'))
    ? PostZone.SAME
    : PostZone.MAIN;
}

/** 'FAMIC2C' → FAMI */
export function toCvsChain(logisticsSubType?: string | null): CvsChain | null {
  return (
    Object.values(CvsChain).find((chain) =>
      logisticsSubType?.startsWith(chain),
    ) ?? null
  );
}

function fitsSize(box: Box, limit: BoxLimit): boolean {
  const [longest, second] = [box.length, box.width, box.height].sort(
    (a, b) => b - a,
  );

  return (
    longest <= limit.longestCm &&
    second <= limit.secondCm &&
    box.length + box.width + box.height <= limit.sumCm
  );
}

function addItems(box: Box, item: ReadyItem, count: number): Box {
  const [length, width, height] = item.sizeCm;

  return {
    count: box.count,
    weightG: box.weightG + item.weightG * count,
    amount: box.amount + item.unitAmount * count,
    length: Math.max(box.length, length),
    width: Math.max(box.width, width),
    height: box.height + height * count,
  };
}

/** 이 박스에 몇 개까지 더 들어가는지 */
function countFit(box: Box, item: ReadyItem, limit: BoxLimit): number {
  let count = Math.min(
    item.quantity,
    Math.floor((limit.weightG - box.weightG) / item.weightG),
    Math.floor((limit.longestCm - box.height) / item.sizeCm[2]),
    item.unitAmount > 0
      ? Math.floor((limit.amount - box.amount) / item.unitAmount)
      : Infinity,
  );

  while (count > 0 && !fitsSize(addItems(box, item, count), limit)) {
    count -= 1;
  }

  return Math.max(count, 0);
}

const EMPTY_BOX: Box = {
  count: 1,
  weightG: 0,
  amount: 0,
  length: 0,
  width: 0,
  height: 0,
};

/** 상품 1개가 빈 박스에도 안 들어가는 이유. 들어가면 null */
function findBlockReason(
  item: ReadyItem,
  limit: BoxLimit,
): ShippingUnavailableReason | null {
  if (item.unitAmount > limit.amount) {
    return ShippingUnavailableReason.OVER_AMOUNT;
  }

  if (item.weightG > limit.weightG) {
    return ShippingUnavailableReason.OVER_WEIGHT;
  }

  return fitsSize(addItems(EMPTY_BOX, item, 1), limit)
    ? null
    : ShippingUnavailableReason.OVER_SIZE;
}

/**
 * 무거운 상품부터, 들어가는 첫 박스에 담는다.
 * shortcut: 한 방향으로만 쌓아 실제보다 박스가 많게 나올 수 있다. 박스 수 민원이 생기면 3D 적재로 바꾼다.
 */
function pack(items: ReadyItem[], limit: BoxLimit): Box[] {
  return [...items]
    .sort((a, b) => b.weightG - a.weightG)
    .reduce<Box[]>((boxes, item) => addToBoxes(boxes, item, limit), []);
}

function addToBoxes(boxes: Box[], item: ReadyItem, limit: BoxLimit): Box[] {
  const result: Box[] = [];
  let left = item.quantity;

  for (const box of [...boxes, { ...EMPTY_BOX, count: Infinity }]) {
    let rest = box.count;

    // 첫 바퀴는 가득 채우는 박스들, 다음 바퀴는 나머지를 담는 한 박스
    while (left > 0 && rest > 0) {
      const perBox = countFit(box, { ...item, quantity: left }, limit);

      if (perBox === 0) {
        break;
      }

      const count = Math.min(rest, Math.floor(left / perBox));
      result.push({ ...addItems(box, item, perBox), count });
      left -= perBox * count;
      rest -= count;
    }

    if (rest > 0 && rest !== Infinity) {
      result.push({ ...box, count: rest });
    }
  }

  return result;
}

/** 출고처가 다르면 배송 건이 따로라 한 박스에 섞지 않는다 */
function packByShipFrom(items: ReadyItem[], limit: BoxLimit): Box[] {
  return Object.values(ShipFrom).flatMap((shipFrom) =>
    pack(
      items.filter((item) => item.shipFrom === shipFrom),
      limit,
    ),
  );
}

function hasShippingInfo(item: ShippingItem): boolean {
  return !!item.shipFrom && !!item.weightG && !!item.sizeCm;
}

interface ShippingProblem {
  reason: ShippingUnavailableReason;
  items: ShippingItem[];
}

/**
 * 채널 설정과 상품별 제한으로 이 방법이 막히는지. 한 상품이라도 켜진 채널이 전부 막혀 있으면
 * 주문 전체에서 막는다. 우체국은 꺼져 있어도 관리자가 직접 부칠 수 있어 상품 제한만 본다.
 */
function findChannelProblem(
  items: ShippingItem[],
  shippingType: ShippingType,
  chain: CvsChain | null,
  enabled?: LogisticsChannel[],
): ShippingProblem | null {
  const channels = getChannelsOf(shippingType, chain)?.filter(
    (channel) =>
      shippingType === ShippingType.HOME ||
      !enabled ||
      enabled.includes(channel),
  );

  if (!channels) {
    return null;
  }

  if (channels.length === 0) {
    return { reason: ShippingUnavailableReason.UNSUPPORTED_STORE, items: [] };
  }

  const blocked = items.filter((item) =>
    channels.every((channel) => item.blockedChannels?.includes(channel)),
  );

  return blocked.length > 0
    ? { reason: ShippingUnavailableReason.PRODUCT_RESTRICTED, items: blocked }
    : null;
}

/** 새 요금을 쓰지 않을 때도 고른 방법으로 보낼 수 있는지만 본다 */
export function findTargetProblem(
  items: ShippingItem[],
  target: ShippingTarget,
): ShippingProblem | null {
  if (!target.shippingType) {
    return null;
  }

  const chains =
    target.shippingType === ShippingType.HOME || target.cvsChain
      ? [target.cvsChain]
      : [CvsChain.UNIMART, CvsChain.FAMI];
  const problems = chains.map((chain) =>
    findChannelProblem(
      items,
      target.shippingType,
      chain,
      target.enabledChannels,
    ),
  );

  // 매장을 아직 안 골랐으면 한 곳이라도 되면 된다
  return problems.every((problem) => problem) ? problems[0] : null;
}

function findProblem(
  items: ShippingItem[],
  limit: BoxLimit | undefined,
  method: Pick<ShippingOption, 'shippingType' | 'cvsChain'>,
  enabled?: LogisticsChannel[],
): ShippingProblem | null {
  if (!limit) {
    return { reason: ShippingUnavailableReason.UNSUPPORTED_STORE, items: [] };
  }

  const channelProblem = findChannelProblem(
    items,
    method.shippingType,
    method.cvsChain,
    enabled,
  );

  if (channelProblem) {
    return channelProblem;
  }

  const missing = items.filter((item) => !hasShippingInfo(item));

  if (missing.length > 0) {
    return {
      reason: ShippingUnavailableReason.MISSING_PRODUCT_INFO,
      items: missing,
    };
  }

  const blocked = (items as ReadyItem[])
    .map((item) => ({ item, reason: findBlockReason(item, limit) }))
    .filter(({ reason }) => reason);

  return blocked.length > 0
    ? { reason: blocked[0].reason, items: blocked.map(({ item }) => item) }
    : null;
}

export function toProductItemIds(items: ShippingItem[]): number[] {
  return [...new Set(items.flatMap((item) => item.productItemId ?? []))];
}

function quoteOption(
  items: ShippingItem[],
  limit: BoxLimit | undefined,
  method: Pick<ShippingOption, 'shippingType' | 'cvsChain'>,
  toFee: (box: Box) => number,
  enabled?: LogisticsChannel[],
): ShippingOption {
  const problem = findProblem(items, limit, method, enabled);

  if (!limit || problem) {
    return {
      ...method,
      isAvailable: false,
      unavailableReason: problem.reason,
      boxCount: 0,
      fee: 0,
      blockedProductItemIds: toProductItemIds(problem.items),
    };
  }

  const boxes = packByShipFrom(items as ReadyItem[], limit);

  return {
    ...method,
    isAvailable: true,
    unavailableReason: null,
    boxCount: boxes.reduce((sum, box) => sum + box.count, 0),
    fee: boxes.reduce((sum, box) => sum + toFee(box) * box.count, 0),
    blockedProductItemIds: [],
  };
}

/** 매장을 아직 안 골랐으면 보낼 수 있는 편의점 중 싼 쪽을 예상값으로 쓴다 */
function selectOption(
  options: ShippingOption[],
  target: ShippingTarget,
): ShippingOption {
  const stores = options.slice(1);

  if (
    target.shippingType === ShippingType.HOME ||
    (!target.shippingType &&
      (options[0].isAvailable || !stores.some((option) => option.isAvailable)))
  ) {
    return options[0];
  }

  if (target.cvsChain) {
    return stores.find((option) => option.cvsChain === target.cvsChain);
  }

  return (
    stores
      .filter((option) => option.isAvailable)
      .sort((a, b) => a.fee - b.fee)[0] ?? stores[0]
  );
}

/** 수령 방법별 박스 수와 배송비를 모두 계산하고, 고른 방법을 selected 로 돌려준다 */
export function quoteShipping(
  items: ShippingItem[],
  policy: ShippingPolicyEntity,
  target: ShippingTarget,
  isFreeShipping: boolean,
): ShippingQuote {
  const rows = policy.getPostFees();
  const chains = [CvsChain.UNIMART, CvsChain.FAMI];

  if (target.cvsChain && !chains.includes(target.cvsChain)) {
    chains.push(target.cvsChain);
  }

  const options = [
    quoteOption(
      items,
      POST_LIMIT,
      { shippingType: ShippingType.HOME, cvsChain: null },
      (box) => calculatePostFee(rows, box.weightG, target.postZone),
      target.enabledChannels,
    ),
    ...chains.map((cvsChain) =>
      quoteOption(
        items,
        // 외섬은 7-ELEVEN 지원 점포만 운영한다
        target.isRemoteStore &&
          target.cvsChain === cvsChain &&
          cvsChain !== CvsChain.UNIMART
          ? undefined
          : CVS_LIMITS[cvsChain],
        { shippingType: ShippingType.CVS, cvsChain },
        () => CVS_BOX_FEE,
        target.enabledChannels,
      ),
    ),
  ].map((option) => (isFreeShipping ? { ...option, fee: 0 } : option));

  return {
    koreaFee: calculateKoreaFee(
      items
        .filter((item) => item.shipFrom === ShipFrom.KOREA)
        .reduce((sum, item) => sum + (item.weightG ?? 0) * item.quantity, 0),
    ),
    options,
    selected: selectOption(options, target),
  };
}
