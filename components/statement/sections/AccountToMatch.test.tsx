import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { matchingAccount } from "@/components/matching/fixtures";
import { AccountToMatch } from "./AccountToMatch";

vi.mock("@/lib/data/bank-matching", () => ({ loadBankMatching: vi.fn(async () => ({ accounts: [matchingAccount()], auto: [], count: 1 })) }));

describe("AccountToMatch (#146)", () => {
  it("links this account's movements to match", async () => {
    render(await AccountToMatch({ accountId: "acc" }));
    expect(screen.getByText(/1 movimento della banca/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Abbina ora" })).toHaveAttribute("href", "/da-abbinare?conto=acc");
  });

  it("renders nothing when the account has nothing to match", async () => {
    const { container } = render(<>{await AccountToMatch({ accountId: "other" })}</>);
    expect(container).toBeEmptyDOMElement();
  });
});
