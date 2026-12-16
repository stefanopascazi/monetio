import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { AccountFilter } from "./AccountFilter";

const accounts = [
  { id: "a", name: "Conto A" },
  { id: "b", name: "Conto B" },
  { id: "c", name: "Conto C" },
];

const chip = (name: string) => screen.getByRole("button", { name });

describe("AccountFilter", () => {
  it("selects several accounts and goes back to all", async () => {
    const onChange = vi.fn();
    render(<AccountFilter accounts={accounts} onChange={onChange} />);
    expect(chip("Tutti i conti")).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(chip("Conto A"));
    await userEvent.click(chip("Conto C"));
    expect(onChange).toHaveBeenLastCalledWith(["a", "c"]);
    expect(chip("Conto A")).toHaveAttribute("aria-pressed", "true");
    expect(chip("Tutti i conti")).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(chip("Tutti i conti"));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("follows a controlled value", () => {
    render(<AccountFilter accounts={accounts} value={["b"]} />);
    expect(chip("Conto B")).toHaveAttribute("aria-pressed", "true");
    expect(chip("Conto A")).toHaveAttribute("aria-pressed", "false");
  });

  it("writes one hidden input per selected account for GET forms", async () => {
    const { container } = render(<AccountFilter accounts={accounts} name="conto" defaultValue={["a"]} />);
    await userEvent.click(chip("Conto B"));
    const values = [...container.querySelectorAll<HTMLInputElement>('input[name="conto"]')].map((i) => i.value);
    expect(values).toEqual(["a", "b"]);
  });

  it("hides itself with a single account", () => {
    const { container } = render(<AccountFilter accounts={[accounts[0]]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
