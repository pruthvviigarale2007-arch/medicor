import type { Prisma } from "@prisma/client";

/**
 * Splits a medicine search string into letter/number tokens (e.g. "DOLO650" -> ["DOLO", "650"])
 * so queries without spaces match "Dolo 650".
 */
export function extractSearchTokens(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const parts = trimmed.match(/[a-zA-Z]+|\d+/g);
  return parts && parts.length > 0 ? parts : [trimmed];
}

export function normalizeSearchText(value: string | null | undefined): string {
  return (value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function buildMedicineSearchWhere(rawQuery: string): Prisma.MedicineWhereInput | undefined {
  const tokens = extractSearchTokens(rawQuery);
  if (tokens.length === 0) return undefined;

  return {
    AND: tokens.map((token) => ({
      OR: [
        { name: { contains: token, mode: "insensitive" } },
        { genericName: { contains: token, mode: "insensitive" } },
        { brandName: { contains: token, mode: "insensitive" } },
        { strength: { contains: token, mode: "insensitive" } },
        { composition: { contains: token, mode: "insensitive" } },
        { medicineCode: { contains: token, mode: "insensitive" } },
        { rackLocation: { contains: token, mode: "insensitive" } },
        { barcode: { contains: token, mode: "insensitive" } },
      ],
    })),
  };
}

export function matchesNormalizedQuery(
  fields: Array<string | null | undefined>,
  rawQuery: string
): boolean {
  const normQuery = normalizeSearchText(rawQuery);
  if (!normQuery) return true;
  const combined = fields.map((f) => normalizeSearchText(f)).join("");
  if (combined.includes(normQuery)) return true;

  const tokens = extractSearchTokens(rawQuery).map((t) => normalizeSearchText(t)).filter(Boolean);
  return tokens.length > 0 && tokens.every((tok) => combined.includes(tok));
}
