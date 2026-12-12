// Placar em R$ com régua EXATA.
// Para cada concurso, o retorno esperado de um bilhete ao acaso nas faixas abaixo do prêmio principal é conhecido:
//   E = Σ_faixas P(faixa) × valor pago na faixa  (com o rateio daquele concurso).
// Cada estratégia é comparada, concurso a concurso, com esse valor — sem o ruído de um único bilhete aleatório de controle.
// O "aleatório" continua no placar só como teste de sanidade: deve ficar perto de zero.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { probFaixa } from "./ev.ts";
import { conferir } from "./premios.ts";

type Faixa = { label: string; winners: number; value: number };
type ModR = { slug: string; tipo: string; universo: number; k_sorteio: number; k_aposta: number; preco: number; p_jackpot: number; min_premio: number };

// Retorno esperado por R$ 1 de um bilhete ao acaso, nas mesmas faixas que `conferir` paga (sem o prêmio principal).
export function esperadoAcaso(m: ModR, rateio: Faixa[] | null): number | null {
  return momentosAcaso(m, rateio)?.media ?? null;
}

// Média e variância (por R$ 1) do retorno de um bilhete ao acaso. A variância vem da distribuição exata das faixas,
// não da amostra: nas loterias de prêmio raro (Mega: 1 quadra a cada ~2.300 bilhetes) uma estratégia pode passar
// milhares de concursos sem prêmio, e o desvio-padrão amostral, quase nulo, inventaria um z absurdo.
export function momentosAcaso(m: ModR, rateio: Faixa[] | null): { media: number; variancia: number } | null {
  if (!rateio?.length) return null;
  let e = 0, e2 = 0, pulou = false;
  for (const f of rateio) {
    const p = probFaixa(m as any, f.label);
    if (p == null) continue; // time do coração / mês da sorte: estratégias não escolhem
    if (p <= m.p_jackpot * 1.0001 && !pulou) { pulou = true; continue; }
    const v = (f.value > 0 ? f.value : 0) / m.preco;
    e += p * v;
    e2 += p * v * v;
  }
  return { media: e, variancia: Math.max(0, e2 - e * e) };
}

export type LinhaRetorno = { estrategia: string; origem: string; n: number; retorno_por_real: number; esperado_por_real: number; dif_medio: number; ep: number | null; z: number | null };

export function agregarRetorno(
  m: ModR,
  draws: { concurso: number; dezenas: number[]; dezenas_2: number[] | null; trevos: number[] | null; rateio: Faixa[] | null }[],
  preds: { concurso_alvo: number; estrategia: string; dezenas: number[]; trevos: number[] | null }[],
  origem: string,
): LinhaRetorno[] {
  const porConc = new Map(draws.map((d) => [d.concurso, d]));
  const esp = new Map<number, { media: number; variancia: number } | null>();
  const acc = new Map<string, { n: number; s: number; v: number; r: number; e: number }>();
  for (const p of preds) {
    const d = porConc.get(p.concurso_alvo);
    if (!d?.rateio) continue;
    if (!esp.has(d.concurso)) esp.set(d.concurso, momentosAcaso(m, d.rateio));
    const mo = esp.get(d.concurso);
    if (mo == null) continue;
    const e = mo.media;
    const c = conferir(m.slug, { dezenas: p.dezenas, trevos: p.trevos }, d as any, m.min_premio, m.k_sorteio);
    const r = (c.jackpot ? 0 : c.premio) / m.preco;
    const x = r - e;
    const a = acc.get(p.estrategia) ?? { n: 0, s: 0, v: 0, r: 0, e: 0 };
    a.n++; a.s += x; a.v += mo.variancia; a.r += r; a.e += e;
    acc.set(p.estrategia, a);
  }
  return [...acc.entries()].map(([estrategia, a]) => {
    const md = a.s / a.n;
    // Erro-padrão sob a hipótese nula (bilhete ao acaso), com a variância exata de cada concurso.
    const ep = a.v > 0 ? Math.sqrt(a.v) / a.n : null;
    return { estrategia, origem, n: a.n, retorno_por_real: a.r / a.n, esperado_por_real: a.e / a.n, dif_medio: md, ep, z: ep ? md / ep : null };
  });
}

async function todos<T>(q: () => any, page = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await q().range(from, from + page - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < page) break;
  }
  return out;
}

export async function retornoExato(sb: SupabaseClient, slug: string) {
  const { data: m, error } = await sb.from("modalidades").select("*").eq("slug", slug).single();
  if (error) throw error;
  const draws = await todos<any>(() => sb.from("concursos").select("concurso,dezenas,dezenas_2,trevos,rateio").eq("modalidade", slug).order("concurso"));
  const linhas: LinhaRetorno[] = [];
  for (const origem of ["backtest", "ao_vivo"]) {
    const preds = await todos<any>(() => sb.from("previsoes").select("concurso_alvo,estrategia,dezenas,trevos")
      .eq("modalidade", slug).eq("origem", origem).order("id"));
    linhas.push(...agregarRetorno(m as ModR, draws, preds, origem));
  }
  const agora = new Date().toISOString();
  if (linhas.length) {
    const { error: e2 } = await sb.from("retorno_exato").upsert(linhas.map((l) => ({ modalidade: slug, ...l, atualizado_em: agora })), { onConflict: "modalidade,estrategia,origem" });
    if (e2) throw e2;
  }
  return { slug, linhas: linhas.map((l) => `${l.origem}/${l.estrategia}: n=${l.n} z=${l.z?.toFixed(2)}`) };
}
