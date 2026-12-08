import { redirect } from "next/navigation";

type SearchParams = Record<string, string | string[] | undefined>;

/** Portfolio moved under Projects: keep old bookmarks working, filters included. */
export default async function OldPortfolio({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(await searchParams)) for (const x of [v].flat()) if (typeof x === "string") sp.append(k, x);
  const qs = sp.toString();
  redirect(qs ? `/projects/portfolio?${qs}` : "/projects/portfolio");
}
