import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppNavSection } from "./AppNavSection";

vi.mock("next/navigation", () => ({ usePathname: () => "/", unstable_rethrow: vi.fn() }));
const count = vi.fn(async () => 3);
vi.mock("@/lib/data/bank-matching", () => ({ countToMatch: () => count() }));

describe("AppNavSection (#146)", () => {
  it("shows the count of bank movements to match on the nav item", async () => {
    render(await AppNavSection());
    expect(screen.getAllByRole("link", { name: /Abbina/ })[0]).toHaveTextContent("3");
  });

  it("keeps the nav when the count fails", async () => {
    count.mockRejectedValueOnce(new Error("db down"));
    render(await AppNavSection());
    expect(screen.getAllByRole("link", { name: /Abbina/ })[0]).not.toHaveTextContent("3");
  });
});
