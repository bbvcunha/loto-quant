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
  valor_arrecadado?: number | null;
  valor_acumulado_especial?: number | null;
  concurso_especial?: boolean | null;
  fonte: string;
};

export async function relay(base: string, token: string, params: Record<string, string>, timeoutMs?: number) {
  const url = new URL(base);
  url.searchParams.set("token", token);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const r = await fetch(url, { redirect: "follow", ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}) });
  const txt = await r.text();
  let j: any;
  try { j = JSON.parse(txt); } catch { throw new Error(`ponte respondeu não-JSON (${r.status}): ${txt.slice(0, 200)}`); }
  if (j.error) throw new Error("ponte: " + j.error);
  return j;
}

// ---------- Busca na Caixa com fontes em cascata ----------
// A Caixa bloqueia IPs de nuvem. Ordem: (1) ponte Apps Script; (2) api.guidi.dev.br, espelho gratuito que repassa o JSON
// da própria Caixa (aceita só IPs do Brasil; desligue com `guidi_desligado` em private.config); (3) loteriascaixa-api,
// segundo espelho gratuito com formato próprio, convertido para o da Caixa (desligue com `espelho2_desligado`); (4) Firecrawl
// com saída no Brasil, pago, só para os caminhos em `reserva` e só se houver `firecrawl_key`. Cada resultado diz de qual
// fonte veio. Desde 30/11/2026 a API da própria Caixa devolve 500 para a Super Sete: só o segundo espelho a tem.
export type Resposta = { status: number; data?: any; fonte?: string; erro?: string };

// `reserva`: caminhos que podem usar a fonte paga quando a ponte falhar (padrão: todos).
// `prazo` (instante, em ms): nenhuma consulta começa depois dele, e o tempo de espera de cada uma é cortado para caber.
// Assim a coleta inteira cabe no limite de tempo da Edge Function mesmo se todas as fontes travarem.
export async function buscarCaixa(
  cfg: Record<string, string>, paths: string[], reserva?: string[], prazo = Infinity,
): Promise<Record<string, Resposta>> {
  const out: Record<string, Resposta> = {};
  if (!paths.length) return out;
  const resta = () => prazo - Date.now();
  const espera = (ms: number) => Math.max(1, Math.min(ms, resta()));
  const temTempo = () => resta() >= MIN_TEMPO_MS;
  if (temTempo()) {
    try {
      const r = await relay(cfg.relay_url, cfg.relay_token, { action: "caixa", paths: paths.join(",") }, espera(25000));
      for (const p of paths) out[p] = { ...(r.results?.[p] ?? { status: 0 }), fonte: "ponte" };
    } catch (e) {
      for (const p of paths) out[p] = { status: 0, fonte: "ponte", erro: String(e instanceof Error ? e.message : e) };
    }
  } else {
    for (const p of paths) out[p] = { status: 0, fonte: "ponte", erro: "sem tempo" };
  }
  if (!cfg.guidi_desligado) {
    // Espelho de terceiros: educado com o limite dele (no máximo 10 consultas por chamada). Depois de um 429 ele recusa
    // o resto da rajada, então para de insistir nesta execução e deixa o resto para o próximo espelho.
    const lim = Math.max(0, Number(cfg.guidi_max_por_execucao ?? 10));
    for (const p of paths.filter((p) => out[p].status !== 200).slice(0, lim)) {
      if (Date.now() < guidiPausadoAte || !temTempo()) break;
      const r = await viaGuidi(p, espera(15000));
      if (r.status === 429) guidiPausadoAte = Date.now() + 60_000;
      if (r.status === 200) out[p] = r;
      else out[p] = { ...out[p], erro: `${out[p].erro ?? "ponte " + out[p].status}; guidi ${r.status}${r.erro ? " " + r.erro : ""}` };
    }
  }
  if (!cfg.espelho2_desligado) {
    const lim = Math.max(0, Number(cfg.espelho2_max_por_execucao ?? 20));
    for (const p of paths.filter((p) => out[p].status !== 200).slice(0, lim)) {
      if (!temTempo()) break;
      const r = await viaEspelho2(p, espera(15000));
      if (r.status === 200) out[p] = r;
      else out[p] = { ...out[p], erro: `${out[p].erro ?? "ponte " + out[p].status}; espelho2 ${r.status}${r.erro ? " " + r.erro : ""}` };
    }
  }
  const podeReserva = new Set(reserva ?? paths);
  const faltam = paths.filter((p) => out[p].status !== 200 && podeReserva.has(p));
  if (faltam.length && cfg.firecrawl_key) {
    const lim = Math.max(0, Number(cfg.firecrawl_max_por_execucao ?? 12));
    for (const p of faltam.slice(0, lim)) {
      if (!temTempo()) break;
      const r = await viaFirecrawl(cfg.firecrawl_key, p, espera(45000));
      if (r.status === 200) out[p] = r;
      else out[p] = { ...out[p], erro: `${out[p].erro ?? "ponte " + out[p].status}; firecrawl ${r.status}${r.erro ? " " + r.erro : ""}` };
    }
  }
  if (!temTempo()) {
    for (const p of paths) if (out[p].status !== 200) out[p] = { ...out[p], erro: `${out[p].erro ?? "ponte " + out[p].status}; sem tempo` };
  }
  return out;
}

// Consulta só começa se sobrar pelo menos este tempo antes do prazo.
const MIN_TEMPO_MS = 2000;

// Quando o guidi responde 429, ele fica fora até este instante (vale para as chamadas seguintes da mesma execução).
let guidiPausadoAte = 0;

// Segundo espelho gratuito (projeto aberto loteriascaixa-api). Formato próprio: convertido para o JSON da Caixa,
// para `deApi` tratar igual às outras fontes.
async function viaEspelho2(path: string, timeoutMs = 15000): Promise<Resposta> {
  const [slug, n] = path.split("/");
  try {
    const r = await fetch(`https://loteriascaixa-api.herokuapp.com/api/${slug}/${n ?? "latest"}`, {
      headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return { status: r.status, fonte: "espelho2" };
    const d = await r.json().catch(() => null);
    const c = espelho2ParaCaixa(slug, d);
    if (!c) return { status: 502, fonte: "espelho2", erro: "resposta sem resultado" };
    if (n && Number(c.numero) !== Number(n)) return { status: 502, fonte: "espelho2", erro: `pediu ${n}, veio ${c.numero}` };
    return { status: 200, data: c, fonte: "espelho2" };
  } catch (e) {
    return { status: 0, fonte: "espelho2", erro: String(e instanceof Error ? e.message : e).slice(0, 120) };
  }
}

// Converte a resposta do loteriascaixa-api para os campos da API da Caixa que `deApi` lê.
export function espelho2ParaCaixa(slug: string, d: any): Record<string, unknown> | null {
  if (!d?.concurso || !Array.isArray(d.dezenas) || !d.dezenas.length || !d.data) return null;
  if (d.loteria && d.loteria !== slug) return null;
  // Dupla Sena: `dezenas` traz os dois sorteios em sequência (6 + 6), cada metade em ordem crescente.
  const dupla = slug === "duplasena" && d.dezenas.length === 12;
  return {
    numero: d.concurso,
    dataApuracao: d.data,
    listaDezenas: dupla ? d.dezenas.slice(0, 6) : d.dezenas,
    listaDezenasSegundoSorteio: dupla ? d.dezenas.slice(6) : null,
    dezenasSorteadasOrdemSorteio: Array.isArray(d.dezenasOrdemSorteio) && d.dezenasOrdemSorteio.length ? d.dezenasOrdemSorteio : null,
    trevosSorteados: Array.isArray(d.trevos) && d.trevos.length ? d.trevos : null,
    nomeTimeCoracaoMesSorte: d.timeCoracao ?? d.mesSorte ?? null,
    acumulado: typeof d.acumulou === "boolean" ? d.acumulou : null,
    listaRateioPremio: Array.isArray(d.premiacoes)
      ? d.premiacoes.map((p: any) => ({ descricaoFaixa: p.descricao, numeroDeGanhadores: p.ganhadores, valorPremio: p.valorPremio }))
      : null,
    valorEstimadoProximoConcurso: d.valorEstimadoProximoConcurso ?? null,
    valorAcumuladoProximoConcurso: d.valorAcumuladoProximoConcurso ?? null,
    dataProximoConcurso: d.dataProximoConcurso ?? null,
    numeroConcursoProximo: d.proximoConcurso ?? null,
    valorArrecadado: d.valorArrecadado ?? null,
    valorAcumuladoConcursoEspecial: d.valorAcumuladoConcursoEspecial ?? null,
    indicadorConcursoEspecial: typeof d.concursoEspecial === "boolean" ? (d.concursoEspecial ? 2 : 1) : null,
  };
}

// Caminho "megasena" = último concurso; "megasena/3000" = concurso específico (mesmo formato da API da Caixa).
async function viaGuidi(path: string, timeoutMs = 15000): Promise<Resposta> {
  const [slug, n] = path.split("/");
  try {
    const r = await fetch(`https://api.guidi.dev.br/loteria/${slug}/${n ?? "ultimo"}`, {
      headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) return { status: r.status, fonte: "guidi" };
    const d = await r.json().catch(() => null);
    // Fonte de terceiros: só aceita se tiver a cara de um resultado da Caixa e for o concurso pedido.
    if (!d?.numero || !Array.isArray(d.listaDezenas) || !d.dataApuracao) return { status: 502, fonte: "guidi", erro: "resposta sem resultado" };
    if (n && Number(d.numero) !== Number(n)) return { status: 502, fonte: "guidi", erro: `pediu ${n}, veio ${d.numero}` };
    return { status: 200, data: d, fonte: "guidi" };
  } catch (e) {
    return { status: 0, fonte: "guidi", erro: String(e instanceof Error ? e.message : e).slice(0, 120) };
  }
}

async function viaFirecrawl(key: string, path: string, timeoutMs = 45000): Promise<Resposta> {
  try {
    const r = await fetch("https://api.firecrawl.dev/v2/scrape", {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({
        url: `https://servicebus2.caixa.gov.br/portaldeloterias/api/${path}`,
        formats: ["rawHtml"], location: { country: "BR" }, maxAge: 0, onlyMainContent: false,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const j = await r.json().catch(() => null);
    const raw = j?.data?.rawHtml ?? j?.data?.html;
    const st = Number(j?.data?.metadata?.statusCode ?? r.status);
    if (!r.ok || !raw || st !== 200) return { status: st || r.status, fonte: "firecrawl", erro: j?.error ? String(j.error).slice(0, 120) : undefined };
    // O Firecrawl devolve o JSON da Caixa como texto; às vezes embrulhado em <pre>.
    const t = String(raw), i = t.indexOf("{"), f = t.lastIndexOf("}");
    return { status: 200, data: JSON.parse(t.slice(i, f + 1)), fonte: "firecrawl" };
  } catch (e) {
    return { status: 0, fonte: "firecrawl", erro: String(e instanceof Error ? e.message : e).slice(0, 120) };
  }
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
const num = (v: unknown): number | null => (v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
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
    valor_arrecadado: num(d.valorArrecadado),
    valor_acumulado_especial: num(d.valorAcumuladoConcursoEspecial),
    // indicadorConcursoEspecial: 1 = concurso normal, 2 = especial (Mega da Virada, Quina de São João...)
    concurso_especial: d.indicadorConcursoEspecial == null ? null : Number(d.indicadorConcursoEspecial) === 2,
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
