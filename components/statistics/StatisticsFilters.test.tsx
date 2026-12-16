import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { StatisticsFilters } from "./StatisticsFilters";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const accounts = [
  { id: "a1", name: "Cointestato" },
  { id: "a2", name: "Carta" },
  { id: "a3", name: "Risparmi" },
];

describe("StatisticsFilters", () => {
  beforeEach(() => push.mockClear());

  it("keeps accounts and period in the URL", async () => {
    render(<StatisticsFilters accounts={accounts} accountIds={["a2"]} period="6" />);
    await userEvent.click(screen.getByRole("button", { name: "Risparmi" }));
    expect(push).toHaveBeenLastCalledWith("/analisi/statistiche?conto=a2&conto=a3", { scroll: false });
    await userEvent.click(screen.getByRole("radio", { name: "12 mesi" }));
    expect(push).toHaveBeenLastCalledWith("/analisi/statistiche?conto=a2&mesi=12", { scroll: false });
  });

  it("drops the accounts when going back to all accounts", async () => {
    render(<StatisticsFilters accounts={accounts} accountIds={["a1"]} period="3" />);
    await userEvent.click(screen.getByRole("button", { name: "Tutti i conti" }));
    expect(push).toHaveBeenLastCalledWith("/analisi/statistiche?mesi=3", { scroll: false });
  });
});
