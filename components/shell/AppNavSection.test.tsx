import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { AppNavSection } from "./AppNavSection";

vi.mock("next/navigation", () => ({ usePathname: () => "/", unstable_rethrow: vi.fn() }));
const status = vi.fn(async () => ({ enabled: true, count: 3 }));
vi.mock("@/lib/data/bank-matching", () => ({ matchingStatus: () => status() }));

describe("AppNavSection (#146)", () => {
  it("shows Abbina with the count when a bank link feeds an account", async () => {
    render(await AppNavSection());
    expect(screen.getAllByRole("link", { name: /Abbina/ })[0]).toHaveTextContent("3");
  });

  it("hides Abbina without a bank link, and when the status fails", async () => {
    status.mockResolvedValueOnce({ enabled: false, count: 0 });
    const { unmount } = render(await AppNavSection());
    expect(screen.queryByRole("link", { name: /Abbina/ })).toBeNull();
    unmount();
    status.mockRejectedValueOnce(new Error("db down"));
    render(await AppNavSection());
    expect(screen.queryByRole("link", { name: /Abbina/ })).toBeNull();
    expect(screen.getAllByRole("link", { name: /Movimenti/ }).length).toBeGreaterThan(0);
  });
});
