"use client";

import { ArrowLeftRight, CalendarClock, ChartLine, DatabaseZap, Landmark, LayoutDashboard, Link2 } from "lucide-react";
import Link from "@/components/common/AppLink";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { BottomNav, type LinkLikeProps } from "@monetio/ui";
import { activeNavId, MORE_ENTRIES, NAV_ENTRIES, type NavBadges, type NavEntry } from "./nav-items";

const ICONS: Record<string, ReactNode> = {
  home: <LayoutDashboard />,
  conti: <Landmark />,
  movimenti: <ArrowLeftRight />,
  scadenze: <CalendarClock />,
  abbina: <Link2 />,
  analisi: <ChartLine />,
  dati: <DatabaseZap />,
};

const withIcon = (badges: NavBadges) => (e: NavEntry) => ({ ...e, icon: ICONS[e.id], badge: badges[e.id] });

function NextLink({ href, ...rest }: LinkLikeProps) {
  return <Link href={href} {...rest} />;
}

/** Sections shown only when the household uses them (bank matching). */
const OPTIONAL = new Set(["abbina"]);

function Nav({ activeId, badges = {}, hidden = [...OPTIONAL] }: { activeId: string; badges?: NavBadges; hidden?: string[] }) {
  const shown = (e: NavEntry) => !hidden.includes(e.id);
  return (
    <BottomNav
      aria-label="Navigazione principale"
      linkAs={NextLink}
      activeId={activeId}
      items={NAV_ENTRIES.filter(shown).map(withIcon(badges))}
      moreItems={MORE_ENTRIES.filter(shown).map(withIcon(badges))}
    />
  );
}

/** Bottom bar on phones (secondary sections behind the drag handle), rail on wide screens. Render inside Suspense. */
export function AppNav({ badges, hidden }: { badges?: NavBadges; hidden?: string[] }) {
  return <Nav activeId={activeNavId(usePathname())} badges={badges} hidden={hidden} />;
}

/** Same nav without an active item and without optional sections, used as the prerendered Suspense fallback. */
export function AppNavFallback() {
  return <Nav activeId="" />;
}
