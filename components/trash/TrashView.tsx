import { getContext } from "@/lib/data/context";
import { listAccounts } from "@/lib/data/queries";
import { listTrash } from "@/lib/data/trash";
import { TrashList } from "./TrashList";
import { toTrashRows } from "./trash-view";

/** Impostazioni > Cestino: deleted items of the accounts the user can see. */
export async function TrashView() {
  // Session first: makes the render request-time before reading the clock.
  const { members } = await getContext();
  const now = new Date();
  const [items, accounts] = await Promise.all([listTrash(), listAccounts()]);
  const accountNames = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  const memberNames = Object.fromEntries(members.filter((m) => m.userId).map((m) => [m.userId!, m.displayName]));
  return <TrashList items={toTrashRows(items, accountNames, memberNames, now)} />;
}
