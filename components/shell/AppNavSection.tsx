import { unstable_rethrow } from "next/navigation";
import { countToMatch } from "@/lib/data/bank-matching";
import { AppNav } from "./AppNav";

async function safeCount(): Promise<number> {
  try {
    return await countToMatch();
  } catch (e) {
    // Redirects and prerender bail-outs belong to Next; a failing count never takes the nav down.
    unstable_rethrow(e);
    return 0;
  }
}

/** Nav with its server counts. */
export async function AppNavSection() {
  return <AppNav badges={{ abbina: await safeCount() }} />;
}
