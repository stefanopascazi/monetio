"use server";

import { refresh } from "next/cache";
import { getContext } from "@/lib/data/context";
import { isUUID } from "@/lib/forms/parse";
import { createClient } from "@/lib/supabase/server";
import { type ActionState, dbErrorMessage, failure, success } from "./state";

const NOT_FOUND = "Elemento non trovato nel cestino.";

/** Puts a trashed movement, rule or contribution back as it was. */
export async function restoreTrashItem(id: string): Promise<ActionState> {
  if (!isUUID(id)) return failure(NOT_FOUND);
  await getContext();
  const supabase = await createClient();
  const { error } = await supabase.rpc("restore_trash_item", { p_id: id });
  if (error?.code === "P0002") return failure(NOT_FOUND);
  // The same occurrence or bank movement was recorded again after the deletion.
  if (error?.code === "23505") return failure("Non posso ripristinarlo: nel frattempo è stato registrato un movimento uguale.");
  if (error) return failure(dbErrorMessage(error));
  refresh();
  return success("Ripristinato.");
}

/** Empties one item for good: it can no longer be restored. */
export async function purgeTrashItem(id: string): Promise<ActionState> {
  if (!isUUID(id)) return failure(NOT_FOUND);
  await getContext();
  const supabase = await createClient();
  const { error } = await supabase.rpc("purge_trash_item", { p_id: id });
  if (error?.code === "P0002") return failure(NOT_FOUND);
  if (error) return failure(dbErrorMessage(error));
  refresh();
  return success("Eliminato definitivamente.");
}
