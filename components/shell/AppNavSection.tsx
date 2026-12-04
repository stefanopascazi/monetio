import { unstable_rethrow } from "next/navigation";
import { matchingStatus } from "@/lib/data/bank-matching";
import { AppNav } from "./AppNav";

async function safeStatus(): Promise<{ enabled: boolean; count: number }> {
  try {
    return await matchingStatus();
  } catch (e) {
    // Redirects and prerender bail-outs belong to Next; a failing count never takes the nav down.
    unstable_rethrow(e);
    return { enabled: false, count: 0 };
  }
}

/** Nav with its server data: "Abbina" only with a bank link (#146), with its count. */
export async function AppNavSection() {
  const { enabled, count } = await safeStatus();
  return <AppNav badges={{ abbina: count }} hidden={enabled ? [] : ["abbina"]} />;
}
