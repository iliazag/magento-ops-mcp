import type { Address } from '../magento/types.js';

const EMAIL = /[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+/g;
/** Seven or more digits, with the separators people put in phone numbers. Dates such as 2026-12-30 are left alone. */
const PHONE = /(?<![\w#])(?!\d{4}-\d\d-\d\d\b)\+?\(?\d(?:[\s().-]*\d){6,}(?!\w)/g;

export interface Redactor {
  email(value: string | undefined): string | undefined;
  phone(value: string | undefined): string | undefined;
  address(value: Address | undefined): Address | undefined;
  /** Masks emails and phone numbers inside free text, such as an order comment. */
  text(value: string): string;
}

const maskEmail = (v: string) => `${v[0]}***${v.slice(v.lastIndexOf('@'))}`;
const maskPhone = (v: string) => `***${v.replace(/\D/g, '').slice(-2)}`;

export function createRedactor(showPii: boolean): Redactor {
  if (showPii) return { email: (v) => v, phone: (v) => v, address: (v) => v, text: (v) => v };
  return {
    email: (v) => v && maskEmail(v),
    phone: (v) => v && maskPhone(v),
    address: (v) =>
      v && {
        ...v,
        ...(v.street && { street: ['***'] }),
        ...(v.telephone && { telephone: maskPhone(v.telephone) }),
      },
    text: (v) => v.replace(EMAIL, maskEmail).replace(PHONE, maskPhone),
  };
}
