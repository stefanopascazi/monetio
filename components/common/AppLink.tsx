import Link from "next/link";
import type { ComponentProps } from "react";

/**
 * next/link without automatic prefetch: on Vercel every prefetched link is a server render billed as
 * Active CPU, and the app has few visits per page. Pass `prefetch` explicitly to opt back in.
 */
export default function AppLink(props: ComponentProps<typeof Link>) {
  return <Link prefetch={false} {...props} />;
}
