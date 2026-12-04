import type { Metadata } from "next";
import { Suspense } from "react";
import { PageSkeleton } from "@/components/common/PageSkeleton";
import { MatchingView } from "@/components/matching/MatchingView";

export const metadata: Metadata = { title: "Da abbinare" };

export default function MatchingPage({ searchParams }: PageProps<"/da-abbinare">) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <MatchingView searchParams={searchParams} />
    </Suspense>
  );
}
