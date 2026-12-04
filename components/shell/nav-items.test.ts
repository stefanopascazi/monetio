import { describe, expect, it } from "vitest";
import { activeNavId, MORE_ENTRIES, NAV_ENTRIES } from "./nav-items";

describe("activeNavId", () => {
  it("matches sections and nested routes", () => {
    expect(activeNavId("/")).toBe("home");
    expect(activeNavId("/conti")).toBe("conti");
    expect(activeNavId("/conti/abc")).toBe("conti");
    expect(activeNavId("/scadenze")).toBe("scadenze");
    expect(activeNavId("/da-abbinare")).toBe("abbina");
    expect(activeNavId("/sconosciuta")).toBe("");
  });

  it("matches secondary sections", () => {
    expect(activeNavId("/analisi/proiezioni")).toBe("analisi");
    expect(activeNavId("/dati/storico")).toBe("dati");
    // Settings live behind the profile icon in the top bar, not in the nav.
    expect(activeNavId("/impostazioni")).toBe("");
  });
});

describe("entries", () => {
  it("keeps the phone bar at five items and ids unique", () => {
    expect(NAV_ENTRIES).toHaveLength(5);
    const ids = [...NAV_ENTRIES, ...MORE_ENTRIES].map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
