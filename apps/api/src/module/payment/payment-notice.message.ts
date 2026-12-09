import { formatTaipeiDateTime } from '@app/external/ecpay/ecpay.date';
import { OrderShippingEntity } from '@app/repository/entity/order-shipping.entity';
import { OrderEntity } from '@app/repository/entity/order.entity';
import { PaymentEntity } from '@app/repository/entity/payment.entity';
import { PaymentMethod, ShippingType } from '@app/repository/enum/order.enum';

import { escapeHtml } from './payment.html';

type PaidPayment = Pick<PaymentEntity, 'method' | 'pgPaymentType'> | null;

const CELL = 'padding:8px;border-bottom:1px solid #eee';

function money(amount: number): string {
  return `NT$${amount.toLocaleString('en-US')}`;
}

/** 'yyyy/MM/dd HH:mm' (대만 시각) */
function paidTime(order: OrderEntity): string {
  return formatTaipeiDateTime(order.paidAt ?? new Date()).slice(0, 16);
}

/** 고객에게 보여줄 결제수단 이름. ECPay 는 PaymentType 접두사로 가른다 (Credit_CreditCard · ATM_TAISHIN …) */
export function paymentMethodLabel(payment: PaidPayment): string {
  const type = payment?.pgPaymentType ?? '';

  if (payment?.method === PaymentMethod.LINE_PAY) return 'LINE Pay';
  if (type.startsWith('Credit')) return '信用卡';
  if (type.startsWith('WebATM')) return '網路 ATM';
  if (type.startsWith('ATM')) return 'ATM 轉帳';
  if (type.startsWith('CVS')) return '超商代碼繳費';
  if (type.startsWith('BARCODE')) return '超商條碼繳費';

  return '綠界 ECPay';
}

export function buildPaidMailSubject(orderNumber: string): string {
  return `[SEOUL MOMENT] 訂單付款完成通知 (訂單 ${orderNumber})`;
}

function shippingLine(shipping: OrderShippingEntity | null): string {
  if (!shipping) return '';

  const text =
    shipping.shippingType === ShippingType.CVS
      ? `超商取貨：${shipping.cvsStoreName ?? ''} ${shipping.cvsStoreAddress ?? ''}`
      : `宅配：${shipping.recipientName} / ${shipping.postalCode} ${shipping.city}${shipping.district}${shipping.detailAddress}`;

  return `<p>${escapeHtml(text.trim())}</p>`;
}

function itemRows(order: OrderEntity): string {
  return order.items
    .map(
      (item) =>
        `<tr><td style="${CELL}">${escapeHtml(item.productNameSnapshot ?? 'Item')}` +
        (item.optionTextSnapshot
          ? `<br><span style="color:#888;font-size:12px">${escapeHtml(item.optionTextSnapshot)}</span>`
          : '') +
        `</td><td style="${CELL};text-align:center">${item.quantity}</td>` +
        `<td style="${CELL};text-align:right">${money(item.totalPrice)}</td></tr>`,
    )
    .join('');
}

function totalRows(order: OrderEntity): string {
  const lines: [string, string][] = [
    ['商品金額', money(order.totalProductAmount)],
    ['運費', money(order.shippingFeeApplied)],
  ];

  if (order.internationalDiscount > 0) {
    lines.push(['國際運費補貼', `-${money(order.internationalDiscount)}`]);
  }

  return (
    lines
      .map(
        ([label, value]) =>
          `<tr><td colspan="2" style="padding:4px 8px;text-align:right">${label}</td>` +
          `<td style="padding:4px 8px;text-align:right">${value}</td></tr>`,
      )
      .join('') +
    `<tr><td colspan="2" style="padding:8px;text-align:right"><b>付款金額</b></td>` +
    `<td style="padding:8px;text-align:right"><b>${money(order.totalAmount)}</b></td></tr>`
  );
}

/**
 * 결제 완료 메일 (주문 내역). 세금용 전자발표가 아니다 — 발표는 ECPay 가 따로 통지한다.
 * 상품명·주소는 고객·관리자가 입력한 값이라 모두 이스케이프한다.
 */
export function buildPaidMail(
  order: OrderEntity,
  payment: PaidPayment,
  storefrontUrl: string,
): string {
  return [
    '<div style="max-width:560px;font-family:sans-serif;color:#222">',
    '<p>您好，感謝您的訂購。以下訂單已付款完成。</p>',
    '<ul>',
    `<li>訂單編號：<b>${escapeHtml(order.orderNumber)}</b></li>`,
    `<li>付款時間：${paidTime(order)}</li>`,
    `<li>付款方式：${paymentMethodLabel(payment)}</li>`,
    '</ul>',
    '<table style="width:100%;border-collapse:collapse">',
    `<tr><th style="${CELL};text-align:left">商品</th><th style="${CELL}">數量</th>` +
      `<th style="${CELL};text-align:right">金額</th></tr>`,
    itemRows(order),
    totalRows(order),
    '</table>',
    shippingLine(order.shipping),
    '<p>電子發票將由綠界科技 ECPay 另行通知。</p>',
    storefrontUrl
      ? `<p>訂單詳情請至官網會員專區查看：<a href="${escapeHtml(storefrontUrl)}">${escapeHtml(storefrontUrl)}</a></p>`
      : '',
    '<p>SEOUL MOMENT</p>',
    '</div>',
  ].join('');
}

/** LINE 공식계정으로 보내는 결제 완료 메시지 (텍스트) */
export function buildPaidLineText(
  order: OrderEntity,
  payment: PaidPayment,
  storefrontUrl: string,
): string {
  const first = order.items[0];
  const product =
    order.items.length > 1
      ? `${first?.productNameSnapshot ?? 'Item'} 等 ${order.items.length} 件`
      : `${first?.productNameSnapshot ?? 'Item'} x ${first?.quantity ?? 1}`;

  return [
    '【SEOUL MOMENT】付款完成通知',
    `您已使用 ${paymentMethodLabel(payment)} 完成付款，感謝您的訂購。`,
    '',
    `商品：${product}`,
    `付款金額：${money(order.totalAmount)}`,
    `訂單編號：${order.orderNumber}`,
    `付款時間：${paidTime(order)}`,
    '',
    '訂單明細已寄至您的電子信箱。',
    storefrontUrl,
  ]
    .join('\n')
    .trim();
}
