import { redirect } from "next/navigation";

type SearchParams = Record<string, string | string[] | undefined>;

/** Milestone Library moved under Settings: keep old bookmarks working, filters included. */
export default async function OldLibrary({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) for (const x of [v].flat()) if (typeof x === "string") sp.append(k, x);
  const qs = sp.toString();
  redirect(qs ? `/settings/library?${qs}` : "/settings/library");
}
