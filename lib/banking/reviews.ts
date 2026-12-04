// Why the engine was unsure about a bank movement, shown in the first-sync preview.

export type BankReviewReason = "amount_differs" | "possible_duplicate" | "ambiguous";

export const REVIEW_REASON_LABEL: Record<BankReviewReason, string> = {
  amount_differs: "Importo diverso dal previsto",
  possible_duplicate: "Possibile doppione",
  ambiguous: "Più movimenti simili",
};
