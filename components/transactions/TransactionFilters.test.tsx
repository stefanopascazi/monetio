import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TransactionFilters } from "./TransactionFilters";

const accounts = [
  { id: "a", name: "Conto A" },
  { id: "b", name: "Conto B" },
  { id: "c", name: "Conto C" },
];

describe("TransactionFilters", () => {
  it("submits every selected account as a repeated conto param", async () => {
    const { container } = render(<TransactionFilters month="2026-12" accountIds={["a"]} accounts={accounts} categories={[]} />);
    await userEvent.click(screen.getByRole("button", { name: "Conto B" }));
    const data = new FormData(container.querySelector("form")!);
    expect(data.getAll("conto")).toEqual(["a", "b"]);
    expect(data.get("mese")).toBe("2026-12");
  });
});
