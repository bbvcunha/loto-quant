// Coleta via ponte (Apps Script) e normalização dos dados da Caixa / planilha.

export type Concurso = {
  modalidade: string;
  concurso: number;
  data: string;
  dezenas: number[];
  dezenas_ordem: number[] | null;
  dezenas_2: number[] | null;
  trevos: number[] | null;
  extra: string | null;
  acumulado: boolean | null;
  rateio: { label: string; winners: number; value: number }[] | null;
  valor_estimado_proximo?: number | null;
  valor_acumulado_proximo?: number | null;
  data_proximo?: string | null;
  concurso_proximo?: number | null;
  fonte: string;
};

export async function relay(base: string, token: string, params: Record<string, string>) {
  const url = new URL(base);
  url.searchParams.set("token", token);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const r = await fetch(url, { redirect: "follow" });
  const txt = await r.text();
  let j: any;
  try { j = JSON.parse(txt); } catch { throw new Error(`ponte respondeu não-JSON (${r.status}): ${txt.slice(0, 200)}`); }
  if (j.error) throw new Error("ponte: " + j.error);
  return j;
}

const ints = (a: unknown): number[] | null => {
  if (!a) return null;
  const arr = Array.isArray(a) ? a : String(a).trim().split(/[\s,;-]+/);
  const out = arr.map((x) => parseInt(String(x), 10)).filter((x) => !Number.isNaN(x));
  return out.length ? out : null;
};
const brDate = (s: string | null | undefined): string | null => {
  if (!s) return null;
  const m = String(s).match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  const iso = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
};
const limpa = (s: unknown): string | null => {
  const t = String(s ?? "").replace(/\u0000/g, "").trim();
  return t ? t : null;
};

export function deApi(slug: string, d: any, fonte: string): Concurso {
  const colunas = slug === "supersete";
  const ordem = ints(d.dezenasSorteadasOrdemSorteio);
  const lista = ints(d.listaDezenas) ?? [];
  const dezenas = colunas ? (ordem ?? lista) : [...lista].sort((a, b) => a - b);
  const rateio = Array.isArray(d.listaRateioPremio)
    ? d.listaRateioPremio.map((f: any) => ({
        label: String(f.descricaoFaixa ?? "").trim(),
        winners: Number(f.numeroDeGanhadores ?? 0),
        value: Number(f.valorPremio ?? 0),
      }))
    : null;
  return {
    modalidade: slug,
    concurso: Number(d.numero),
    data: brDate(d.dataApuracao)!,
    dezenas,
    dezenas_ordem: ordem,
    dezenas_2: d.listaDezenasSegundoSorteio ? ints(d.listaDezenasSegundoSorteio)!.sort((a, b) => a - b) : null,
    trevos: d.trevosSorteados ? ints(d.trevosSorteados)!.sort((a, b) => a - b) : null,
    extra: limpa(d.nomeTimeCoracaoMesSorte),
    acumulado: typeof d.acumulado === "boolean" ? d.acumulado : null,
    rateio,
    valor_estimado_proximo: d.valorEstimadoProximoConcurso ?? null,
    valor_acumulado_proximo: d.valorAcumuladoProximoConcurso ?? null,
    data_proximo: brDate(d.dataProximoConcurso),
    concurso_proximo: d.numeroConcursoProximo ?? null,
    fonte,
  };
}

export function deLinhaPlanilha(slug: string, header: string[], row: string[]): Concurso | null {
  const get = (k: string) => {
    const i = header.indexOf(k);
    return i >= 0 ? row[i] : "";
  };
  const concurso = parseInt(get("concurso"), 10);
  const data = brDate(get("data"));
  if (!concurso || !data) return null;
  const colunas = slug === "supersete";
  const dez: number[] = [];
  header.forEach((h, i) => {
    if (/^(dezena|coluna)_\d+$/.test(h)) {
      const v = parseInt(row[i], 10);
      if (!Number.isNaN(v)) dez.push(v);
    }
  });
  if (!dez.length) return null;
  let rateio = null;
  try { rateio = get("premios_json") ? JSON.parse(get("premios_json")) : null; } catch { rateio = null; }
  const acc = get("acumulado").toLowerCase();
  const seg = ints(get("segundo_sorteio"));
  const tre = ints(get("trevos"));
  return {
    modalidade: slug,
    concurso,
    data,
    dezenas: colunas ? dez : dez.sort((a, b) => a - b),
    dezenas_ordem: ints(get("ordem_sorteio")),
    dezenas_2: seg ? seg.sort((a, b) => a - b) : null,
    trevos: tre ? tre.sort((a, b) => a - b) : null,
    extra: limpa(get("mes")) ?? limpa(get("time")),
    acumulado: acc === "sim" ? true : acc === "não" || acc === "nao" ? false : null,
    rateio,
    fonte: "planilha:" + (get("fonte") || "loto"),
  };
}
