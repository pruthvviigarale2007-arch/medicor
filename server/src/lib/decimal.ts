import { Prisma } from "@prisma/client";

export function toDecimal(value: number | string | Prisma.Decimal): Prisma.Decimal {
  return new Prisma.Decimal(value);
}

export function roundMoney(value: number | string | Prisma.Decimal): number {
  const d = new Prisma.Decimal(value);
  return Number(d.toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP).toString());
}

export function computeGstSplit(
  taxableAmount: number,
  gstRate: number,
  isInterState = false
): { cgst: number; sgst: number; igst: number; totalTax: number } {
  const taxable = new Prisma.Decimal(taxableAmount);
  const rate = new Prisma.Decimal(gstRate).div(100);
  const totalTax = Number(taxable.mul(rate).toDecimalPlaces(2).toString());
  if (isInterState) {
    return { cgst: 0, sgst: 0, igst: totalTax, totalTax };
  }
  const half = new Prisma.Decimal(totalTax).div(2).toDecimalPlaces(2);
  const cgst = Number(half.toString());
  const sgst = Number(new Prisma.Decimal(totalTax).minus(half).toDecimalPlaces(2).toString());
  return { cgst, sgst, igst: 0, totalTax };
}

export function num(val: Prisma.Decimal | number | string | null | undefined): number {
  if (val === null || val === undefined) return 0;
  return Number(val.toString());
}
