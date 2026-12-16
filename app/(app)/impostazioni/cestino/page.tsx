import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/common/PageSkeleton";
import { TrashView } from "@/components/trash/TrashView";

export const metadata: Metadata = { title: "Cestino · Impostazioni" };

export default function SettingsTrashPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <TrashView />
    </Suspense>
  );
}
