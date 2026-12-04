// Domain types shared by the server data layer, pure logic and UI.

/** Calendar date as `YYYY-MM-DD` (no time zone). */
export type ISODate = string;

export type AccountType = "checking" | "savings" | "investment" | "card" | "cash";
export type Visibility = "shared" | "private";
export type TransactionKind = "income" | "expense" | "transfer" | "adjustment";
export type TransactionStatus = "booked" | "planned";
/** How an expense was paid when it may carry a fee (bonifico, CBill). */
export type PaymentMethod = "bank_transfer" | "cbill";
export type RuleFrequency = "weekly" | "monthly" | "bimonthly" | "quarterly" | "semiannual" | "yearly";
export type RuleSchedule = "auto" | "due" | "estimate";

export type MemberRole = "admin" | "member";

export interface Member {
  id: string;
  displayName: string;
  email: string | null;
  userId: string | null;
  role: MemberRole;
}

export interface Account {
  id: string;
  name: string;
  institution: string | null;
  type: AccountType;
  visibility: Visibility;
  ownerMemberId: string | null;
  openingBalanceCents: number;
  openingDate: ISODate;
  sortOrder: number;
  archived: boolean;
  /** Masked IBAN ("IT60 •••• 3456"): the full value never leaves the server. */
  ibanMasked: string | null;
  bic: string | null;
  /** Last 4 digits of the linked cards. */
  cardLast4: string[];
}

export interface Category {
  id: string;
  name: string;
  kind: "income" | "expense" | "both";
  icon: string | null;
  colorIndex: 1 | 2 | 3 | 4 | 5 | 6;
  archived: boolean;
}

export interface Transaction {
  id: string;
  accountId: string;
  counterpartAccountId: string | null;
  categoryId: string | null;
  kind: TransactionKind;
  status: TransactionStatus;
  amountCents: number;
  bookedOn: ISODate;
  description: string;
  notes: string | null;
  transferGroupId: string | null;
  paymentMethod: PaymentMethod | null;
  /** Set on fee rows: the payment they belong to. */
  parentTransactionId: string | null;
  /** Total of the linked fee rows of a payment (positive); null when it has none or was not loaded. */
  feeCents: number | null;
  recurringRuleId: string | null;
  contributionRuleId: string | null;
  occurrenceDate: ISODate | null;
  source: "manual" | "import" | "rule" | "contribution" | "bank";
  /** Auth user id of whoever entered it; null for imports and automatic bookings. */
  createdBy: string | null;
  /** Kept out of decreasing estimates even when its category matches. */
  skipEstimates: boolean;
  /** Bank movement without details whose description and category came from this many similar ones (#132). */
  inferredFrom: number | null;
  /** Day the bank booked it, when it came from the bank; `bookedOn` is the day it was made (#133). */
  bankBookedOn: ISODate | null;
  /** Bank movement reconciled with this row alone (#144); optional for rows built in memory. */
  bankRef?: string | null;
  /** Bank movement that paid this row together with others (cumulative payment). */
  bankBatchRef?: string | null;
  /** The bank's own text for the movement, kept when it was matched to an expectation. */
  bankDescription?: string | null;
}

export interface RecurringRule {
  id: string;
  accountId: string;
  counterpartAccountId: string | null;
  categoryId: string | null;
  kind: "income" | "expense" | "transfer";
  description: string;
  /** Signed from the point of view of accountId. */
  amountCents: number;
  frequency: RuleFrequency;
  schedule: RuleSchedule;
  dayOfMonth: number;
  startDate: ISODate;
  endDate: ISODate | null;
  active: boolean;
  paymentMethod: PaymentMethod | null;
  /** Fee booked with each occurrence of a bonifico/CBill rule (positive, 0 = none). */
  feeCents: number;
  /** Estimate rules: categories whose booked movements reduce it in the month (empty = fixed estimate). */
  decrementCategoryIds: string[];
  /** Day it was created (Europe/Rome) and by whom; null creator for rules older than the column. */
  createdOn?: ISODate;
  createdBy?: string | null;
}

/** Actual amount/due date of one occurrence of a rule, entered before paying (e.g. a bill). */
export interface OccurrenceOverride {
  ruleId: string;
  /** `YYYY-MM` for month-based rules, the date for weekly ones. */
  period: string;
  /** Signed from the point of view of the rule's account. */
  amountCents: number;
  dueDate: ISODate;
  note: string | null;
}

export interface ContributionRule {
  id: string;
  fromAccountId: string;
  toAccountId: string;
  description: string;
  fixedCents: number;
  sharePercent: number;
  categoryIds: string[];
  roundingCents: number;
  dayOfMonth: number;
  estimatedSpendingCents: number;
  /** Account whose spending is shared; null means the receiving account. */
  spendingAccountId: string | null;
  /** 0 = same month as the transfer, -1 = previous month (e.g. card statement). */
  spendingMonthOffset: 0 | -1;
  startDate: ISODate;
  endDate: ISODate | null;
  active: boolean;
  /** Day it was created (Europe/Rome) and by whom; null creator for contributions older than the column. */
  createdOn?: ISODate;
  createdBy?: string | null;
}
