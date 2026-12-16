import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@monetio/ui";
import { TrashList, type TrashRow } from "./TrashList";

type Result = { ok: boolean; message: string };
const restoreTrashItem = vi.fn<(id: string) => Promise<Result>>(async () => ({ ok: true, message: "Ripristinato." }));
const purgeTrashItem = vi.fn<(id: string) => Promise<Result>>(async () => ({ ok: true, message: "Eliminato definitivamente." }));
vi.mock("@/app/actions/trash", () => ({ restoreTrashItem: (id: string) => restoreTrashItem(id), purgeTrashItem: (id: string) => purgeTrashItem(id) }));

const row: TrashRow = { id: "t1", kind: "transaction", label: "Spesa", amountCents: -1250, detail: "Conto · 10 dic 2026", deleted: "Eliminato il 16 dic 2026", left: "Ancora 29 giorni" };
const renderList = (items: TrashRow[]) => render(<ToastProvider><TrashList items={items} /></ToastProvider>);

describe("TrashList", () => {
  it("restores an item", async () => {
    renderList([row]);
    expect(screen.getByText("Movimento")).toBeInTheDocument();
    expect(screen.getByText(/Ancora 29 giorni/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ripristina" }));
    expect(restoreTrashItem).toHaveBeenCalledWith("t1");
  });

  it("purges an item only after confirming", async () => {
    renderList([row]);
    await userEvent.click(screen.getByRole("button", { name: "Elimina definitivamente" }));
    expect(purgeTrashItem).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Elimina" }));
    expect(purgeTrashItem).toHaveBeenCalledWith("t1");
  });

  it("explains an empty trash", () => {
    renderList([]);
    expect(screen.getByText("Il cestino è vuoto")).toBeInTheDocument();
  });
});
