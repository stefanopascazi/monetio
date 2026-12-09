// Shapes shared by the reconciliation engine and the bank sync.
import type { DueEntry } from "../../domain/schedule.ts";
import type { ISODate } from "../../domain/types.ts";
import type { BankMovement } from "../sync/normalize.ts";
import type { RuleProfile } from "./profiles.ts";

/** How an expectation came to be: drives how far its amount may be from the bank's. */
export type ExpectationSchedule = "auto" | "due" | "estimate" | "contribution";

export type Candidate = {
  id: string;
  bookedOn: ISODate;
  amountCents: number;
  description: string;
  /** Booked by a recurring rule or a contribution: its amount may be an estimate. */
  fromRule: boolean;
  /** Bank reference already attached by a previous sync (alone or in a batch); null when never reconciled. */
  bankRef: string | null;
  /** Other account of a transfer: movements paid by one cumulative transfer share it. */
  counterpartId: string | null;
  /** Schedule of the rule behind it; unknown for older callers (treated as a fixed rule). */
  schedule?: ExpectationSchedule | null;
  /** Amount still depends on spending not booked yet (contributions). */
  estimated?: boolean;
  categoryId?: string | null;
  /** Agenda entry behind a virtual expectation (not recorded yet), see expectations.ts. */
  entry?: DueEntry;
  /** Rule behind it (`r:`/`c:` + id), to look up its learned profile (#145). */
  ruleRef?: string | null;
};

export type ReviewReason = "amount_differs" | "possible_duplicate" | "ambiguous";

/** Evidence behind a match, shown to the user. */
export type MatchReason = "exact_amount" | "close_amount" | "same_day" | "close_date" | "iban" | "text" | "category" | "batch" | "history" | "fee";

export type Decision =
  | { type: "skip"; movement: BankMovement }
  /** One movement, or several paid together by this bank movement. */
  | { type: "reconcile"; movement: BankMovement; transactionIds: string[]; score?: number; reasons?: MatchReason[] }
  /**
   * `inferred`: description taken from the account history for a movement without details (#132).
   * `executedOn`: day the payment was made, before the bank booked it (#133).
   */
  /** `pairWith`: plain movement on another own bank-fed account that is the other leg of this transfer. */
  | {
      type: "insert";
      movement: BankMovement;
      categoryId?: string;
      inferred?: { description: string; count: number };
      executedOn?: ISODate;
      pairWith?: { transactionId: string; accountId: string };
    }
  | { type: "review"; movement: BankMovement; reason: ReviewReason; candidateId: string | null; score?: number; reasons?: MatchReason[] };

/** What the engine knows besides movements and candidates; every field is optional evidence. */
export type MatchContext = {
  /** Household account per normalised IBAN: a transfer to an own account names its counterpart. */
  accountByIban?: ReadonlyMap<string, string>;
  /** Category the account's learned matches give a bank movement (#91), as identity evidence. */
  categoryOf?: (movement: BankMovement) => string | null;
  /** Words never treated as evidence (household members' names). */
  stopWords?: ReadonlySet<string>;
  /** Learned profiles by rule reference (#145). */
  profiles?: ReadonlyMap<string, RuleProfile>;
  /** Pairs a person said do not belong together (#146), as `rejectionKey(ref, candidateId)`. */
  rejected?: ReadonlySet<string>;
};

/** Key of a rejected pair: bank reference and expectation id (transaction id, or `v:` agenda key). */
export const rejectionKey = (ref: string, candidateId: string) => `${ref}\u0000${candidateId}`;
