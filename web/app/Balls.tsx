import { pad } from "@/lib/db";

export function Balls({ nums, slug, hits, trevos, trevosHits, res }: {
  nums: number[] | null; slug: string; hits?: number[] | null; trevos?: number[] | null; trevosHits?: number[] | null; res?: boolean;
}) {
  if (!nums) return <span className="muted">—</span>;
  const colunas = slug === "supersete";
  const set = new Set(hits ?? []);
  const tset = new Set(trevosHits ?? []);
  return (
    <span className="balls">
      {nums.map((n, i) => {
        const hit = hits ? (colunas ? hits[i] === n : set.has(n)) : false;
        return <span key={i} className={`ball${hit ? " hit" : ""}${res ? " res" : ""}`} title={colunas ? `Coluna ${i + 1}` : undefined}>{pad(n, slug)}</span>;
      })}
      {trevos?.map((t, i) => <span key={"t" + i} className={`ball trevo${tset.has(t) ? " hit" : ""}`} title="Trevo">♣{t}</span>)}
    </span>
  );
}
