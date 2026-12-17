import { LogisticsChannel } from '../enum/logistics.enum';
import { ParcelStatus } from '../enum/order.enum';

type CodeTable = Partial<Record<ParcelStatus, string>>;

/**
 * ECPay 물류 상태 코드 (developers.ecpay.com.tw/7440 의 공식 표) → 박스 상태.
 * 1차 개발 가이드의 매핑 96개에 공식 표의 나머지 이상·반송 코드를 더했다.
 * 같은 편의점이면 C2C 와 B2C 의 코드 뜻이 같다.
 * 여기 없는 코드(매장 변경 신청, 반품 접수 등)는 원본만 남기고 박스 상태는 그대로 둔다.
 */
const SEVEN: CodeTable = {
  PREPARING: '300 310 2001 2024 2031',
  SHIPPED: '2068',
  IN_TRANSIT: '2030 2041',
  READY_FOR_PICKUP: '2063 2073 2098',
  DELIVERED: '2067',
  PICKUP_EXPIRED: '2065 2074',
  RETURN_IN_TRANSIT:
    '2016 2026 2034 2038 2039 2040 2045 2047 2049 2050 2051 2052 2054 2060 2066 2069 ' +
    '2079 2080 2081 2082 2083 2084 2085 2086 2087 2089 2092 2093 2097',
  RETURNED_TO_HUB: '2046 2055 2076 2078',
  RETURN_READY_FOR_PICKUP: '2072 2075 2077 2096 2099',
  RETURN_COMPLETED: '2044 2070',
  DELIVERY_DELAYED: '2027 2043 2057 2058 2059 2095',
  STORE_RESELECTION: '2028 2029 2037 2101 2103 2104',
  PACKAGE_OVERSIZED: '2033',
  PACKAGE_LOST: '2042 2088 4004 7018 7020',
  // 2053: 매장이 수령으로 잘못 찍어 반송 중. 이미 수령 완료여도 되돌린다
  DELIVERY_EXCEPTION:
    '2032 2048 2053 2061 2062 2094 4003 7017 7019 7021 7022 7023 7038',
  // 2002~2023, 2071: 접수 자료가 편의점에서 거절됐다
  LOGISTICS_CREATE_FAILED:
    '4444 2002 2003 2004 2005 2006 2007 2008 2009 2010 2011 2012 2013 2014 2015 ' +
    '2017 2018 2019 2020 2021 2022 2023 2071',
};

const FAMI: CodeTable = {
  PREPARING: '300 310 7014',
  SHIPPED: '3032',
  IN_TRANSIT: '3024',
  READY_FOR_PICKUP: '3018 3029',
  DELIVERED: '3022',
  PICKUP_EXPIRED: '3020',
  RETURN_IN_TRANSIT: '7012',
  RETURNED_TO_HUB: '3025',
  RETURN_READY_FOR_PICKUP: '3019 3021 3031',
  RETURN_COMPLETED: '3023',
  STORE_RESELECTION: '7011',
  PACKAGE_OVERSIZED: '7016',
  PACKAGE_LOST: '7006 7007',
  PACKAGE_DAMAGED: '7008 7036',
  DELIVERY_EXCEPTION: '5009 7009 7010 7015 7032 7034 7035',
  LOGISTICS_CREATE_FAILED: '4444 7033 7037',
};

const POST: CodeTable = {
  PREPARING: '300 320',
  SHIPPED: '3301',
  IN_TRANSIT: '3313',
  OUT_FOR_DELIVERY: '3312',
  READY_FOR_PICKUP: '3302 3314',
  DELIVERED: '3307 3308 3309',
  POST_OFFICE_HOLD: '3315',
  DELIVERY_FAILED: '3303',
  DELIVERY_REFUSED: '3305',
  RETURN_IN_TRANSIT: '3306 3311',
  RETURN_COMPLETED: '3310',
  PACKAGE_LOST: '7302',
  PACKAGE_DAMAGED: '7301',
  DELIVERY_EXCEPTION: '3304',
  LOGISTICS_CREATE_FAILED: '4444 7300',
};

const TABLES: Record<LogisticsChannel, CodeTable> = {
  UNIMARTC2C: SEVEN,
  UNIMART: SEVEN,
  FAMIC2C: FAMI,
  FAMI,
  POST,
};

/** 기한 안에 맡기지 않아 접수가 무효가 됐다. 다시 접수해야 한다 */
const EXPIRED_CODES = ['2036', '7013'];
/** 같은 번호가 이미 있다는 오류. 먼저 넣은 접수는 살아 있을 수 있어 운송장을 지우지 않는다 */
const DUPLICATE_CODES = ['2003', '2004', '2015', '2021'];
/** 접수가 취소됐다 (7-ELEVEN C2C) */
export const CANCELED_CODE = '9999';

/** 모르는 코드는 null */
export function getParcelStatusByCode(
  channel: LogisticsChannel,
  code: string,
): ParcelStatus | null {
  const found = Object.entries(TABLES[channel]).find(([, codes]) =>
    codes.split(' ').includes(code),
  );

  return (found?.[0] as ParcelStatus) ?? null;
}

/** 이 코드가 오면 접수가 무효다. 운송장을 지우고 다시 접수할 수 있게 해야 한다 */
export function isVoidedByCode(
  channel: LogisticsChannel,
  code: string,
): boolean {
  return (
    code === CANCELED_CODE ||
    (EXPIRED_CODES.includes(code) && channel !== LogisticsChannel.POST) ||
    (!DUPLICATE_CODES.includes(code) &&
      getParcelStatusByCode(channel, code) ===
        ParcelStatus.LOGISTICS_CREATE_FAILED)
  );
}
