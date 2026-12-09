import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const linkProps = vi.fn();
vi.mock("next/link", () => ({
  default: (props: { href: string; prefetch?: boolean | null; children?: React.ReactNode }) => {
    linkProps(props);
    return <a href={props.href}>{props.children}</a>;
  },
}));

const { default: AppLink } = await import("./AppLink");

describe("AppLink", () => {
  it("disables prefetch by default", () => {
    render(<AppLink href="/conti">Conti</AppLink>);
    expect(linkProps).toHaveBeenLastCalledWith(expect.objectContaining({ href: "/conti", prefetch: false }));
  });

  it("keeps an explicit prefetch", () => {
    render(<AppLink href="/conti" prefetch>Conti</AppLink>);
    expect(linkProps).toHaveBeenLastCalledWith(expect.objectContaining({ prefetch: true }));
  });
});
