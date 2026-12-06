import { cached, TTL } from "./cache";
import { httpFetch, readBodyBounded } from "./http";

const BASE = "https://forum.valuepickr.com";
const TIMEOUT_MS = 12_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36";

export interface ValuepickrThread {

  url: string;
  title: string;

  blurb: string;

  author: string;

  createdAt: string | null;
  likeCount: number | null;
}

interface DiscourseSearchJson {
  posts?: Array<{
    topic_id?: number;
    blurb?: string;
    name?: string;
    username?: string;
    created_at?: string;
    like_count?: number;
  }>;
  topics?: Array<{ id?: number; title?: string; slug?: string }>;
}

export async function searchValuepickr(company: string, limit = 6): Promise<ValuepickrThread[]> {
  const q = company.trim();
  if (!q) return [];
  try {
    const r = await cached(`vp:${q.toLowerCase()}`, TTL.news, async () => {

      const res = await httpFetch(`${BASE}/search.json?q=${encodeURIComponent(q)}`, {
        timeoutMs: TIMEOUT_MS,
        cache: "no-store",
        headers: { "User-Agent": UA, Accept: "application/json" },
      });
      if (!res.ok) return { threads: [] as ValuepickrThread[] };
      const json = JSON.parse(await readBodyBounded(res, TIMEOUT_MS)) as DiscourseSearchJson;
      const topicsById = new Map<number, { title: string; slug: string }>();
      for (const t of json.topics ?? []) {
        if (t.id != null) topicsById.set(t.id, { title: t.title ?? "", slug: t.slug ?? "" });
      }
      const threads: ValuepickrThread[] = [];
      for (const p of json.posts ?? []) {
        const topic = p.topic_id != null ? topicsById.get(p.topic_id) : undefined;
        if (!topic) continue;
        threads.push({
          url: `${BASE}/t/${topic.slug}/${p.topic_id}`,
          title: topic.title,
          blurb: (p.blurb ?? "").replace(/<[^>]+>/g, "").slice(0, 300),
          author: p.name ?? p.username ?? "",
          createdAt: p.created_at ?? null,
          likeCount: p.like_count ?? null,
        });
        if (threads.length >= limit) break;
      }
      return { threads };
    });
    return r.value.threads;
  } catch {
    return [];
  }
}
