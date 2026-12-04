import type { AccountMatching } from "@/lib/data/bank-matching";

/** One bank-fed account with a cumulative transfer to match. */
export const matchingAccount = (over: Partial<AccountMatching> = {}): AccountMatching => ({
  accountId: "acc",
  accountName: "Conto",
  rows: [{ id: "row1", ref: "b1", bookedOn: "2026-12-03", amountCents: -105000, description: "Bonifico cointestato", categoryId: null }],
  expectations: [
    { id: "fixed", bookedOn: "2026-12-03", amountCents: -80000, description: "Quota fissa", virtual: false, kind: "planned", counterpartName: "Cointestato" },
    { id: "v:c:share|2026-12", bookedOn: "2026-12-03", amountCents: -23300, description: "Quota spesa", virtual: true, kind: "contribution", counterpartName: "Cointestato" },
  ],
  proposals: [{ rowId: "row1", options: [{ ids: ["fixed", "v:c:share|2026-12"], score: 1, reasons: ["exact_amount", "batch"], amountCents: -103300, sure: false }] }],
  ...over,
});
