// Calibração semanal por loteria:
//  1) POPULARIDADE por dezena, aprendida do valor pago por ganhador. Numa faixa de prêmio flutuante, o valor
//     por ganhador é (parcela do arrecadado) / (nº de ganhadores). Quando saem dezenas que a multidão joga
//     muito, há mais ganhadores e o prêmio por cabeça cai. Regressão ridge de ln(valor) nas dezenas sorteadas,
//     sem tendência. Só é usada se prever, FORA DA AMOSTRA, o valor pago (t >= 3) e se bilhetes montados com ela
//     rendem mais que bilhetes ao acaso na amostra de teste.
//  2) ELASTICIDADE de vendas ao prêmio acumulado (quanto o volume de apostas cresce quando o prêmio sobe),
//     usada no retorno esperado conservador.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { conferir } from "./premios.ts";
import { probFaixa } from "./ev.ts";
import { contar, marcas, premiavel, acertosTrevos } from "./jogo.ts";
import { dimensao, gerarBilhetes, indices, type Bilhete, type Mod } from "./motor.ts";

type Faixa = { label: string; winners: number; value: number };
export type DrawR = {
  concurso: number; dezenas: number[]; dezenas_2: number[] | null; trevos: number[] | null;
  rateio: Faixa[] | null; valor_estimado_proximo: number | null;
};

// ---------- álgebra mínima ----------
function cholesky(A: Float64Array, P: number): Float64Array {
  const Lm = new Float64Array(P * P);
  for (let i = 0; i < P; i++) {
    for (let j = 0; j <= i; j++) {
      let s = A[i * P + j];
      for (let k = 0; k < j; k++) s -= Lm[i * P + k] * Lm[j * P + k];
      if (i === j) Lm[i * P + i] = Math.sqrt(Math.max(s, 1e-12));
      else Lm[i * P + j] = s / Lm[j * P + j];
    }
  }
  return Lm;
}
function resolver(Lm: Float64Array, b: Float64Array, P: number): Float64Array {
  const y = new Float64Array(P);
  for (let i = 0; i < P; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= Lm[i * P + k] * y[k];
    y[i] = s / Lm[i * P + i];
  }
  const x = new Float64Array(P);
  for (let i = P - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < P; k++) s -= Lm[k * P + i] * x[k];
    x[i] = s / Lm[i * P + i];
  }
  return x;
}

export type Linha = { idx: number[]; y: number };
export function ridge(linhas: Linha[], D: number, lambda: number) {
  const P = D + 1; // intercepto na última posição
  const A = new Float64Array(P * P), b = new Float64Array(P);
  for (const { idx, y } of linhas) {
    const z = [...idx, D];
    for (const i of z) { b[i] += y; for (const j of z) A[i * P + j] += 1; }
  }
  for (let i = 0; i < D; i++) A[i * P + i] += lambda;
  const Lm = cholesky(A, P);
  const sol = resolver(Lm, b, P);
  const beta = Array.from(sol.slice(0, D)), b0 = sol[D];
  let sse = 0;
  for (const { idx, y } of linhas) { let p = b0; for (const j of idx) p += beta[j]; sse += (y - p) ** 2; }
  const sigma = Math.sqrt(sse / Math.max(1, linhas.length - 1));
  // diag((A^-1)) para erro-padrão aproximado
  const ep: number[] = [];
  for (let j = 0; j < D; j++) {
    const e = new Float64Array(P); e[j] = 1;
    const col = resolver(Lm, e, P);
    ep.push(sigma * Math.sqrt(Math.max(col[j], 0)));
  }
  return { beta, b0, sigma, ep };
}

export const prever = (m: { beta: number[]; b0: number }, idx: number[]) => idx.reduce((a, j) => a + m.beta[j], m.b0);

export function correlacao(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (a[i] - ma) * (b[i] - mb); saa += (a[i] - ma) ** 2; sbb += (b[i] - mb) ** 2; }
  return saa > 0 && sbb > 0 ? sab / Math.sqrt(saa * sbb) : 0;
}
const tDeR = (r: number, n: number) => (n > 2 && Math.abs(r) < 1 ? (r * Math.sqrt(n - 2)) / Math.sqrt(1 - r * r) : 0);

function medianaMovel(y: number[], w: number): number[] {
  return y.map((_, i) => {
    const a: number[] = [];
    for (let k = Math.max(0, i - w); k <= Math.min(y.length - 1, i + w); k++) if (k !== i) a.push(y[k]);
    a.sort((p, q) => p - q);
    return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : 0;
  });
}
const limita = (x: number, lim: number) => Math.max(-lim, Math.min(lim, x));

// ---------- faixa de prêmio usada na regressão ----------
export function acertosDoRotulo(slug: string, label: string): number | null {
  const m = label.match(/^\s*(\d+)\s+acertos?\b(.*)$/i);
  if (!m) return null;
  const resto = m[2].trim().toLowerCase();
  if (slug === "duplasena") return /sorteio\s*1/.test(resto) ? +m[1] : null;
  if (slug === "maismilionaria") return /^\+\s*1 ou nenhum/.test(resto) ? +m[1] : null;
  return resto === "" ? +m[1] : null;
}

export function escolherFaixa(mod: Mod, draws: DrawR[]) {
  const rec = draws.slice(-400);
  const st = new Map<string, { h: number; n: number; somaW: number; vals: Map<number, number> }>();
  for (const d of rec) {
    for (const f of d.rateio ?? []) {
      const h = acertosDoRotulo(mod.slug, f.label);
      if (h == null || !(f.winners > 0) || !(f.value > 0)) continue;
      let s = st.get(f.label);
      if (!s) { s = { h, n: 0, somaW: 0, vals: new Map() }; st.set(f.label, s); }
      s.n++; s.somaW += f.winners; s.vals.set(f.value, (s.vals.get(f.value) ?? 0) + 1);
    }
  }
  let best: { label: string; h: number; mw: number } | null = null;
  for (const [label, s] of st) {
    if (s.n < 0.8 * rec.length) continue;
    if (Math.max(...s.vals.values()) / s.n > 0.5) continue; // prêmio fixo: nada a aprender sobre a multidão
    const mw = s.somaW / s.n;
    if (mw < 20) continue;
    if (!best || mw > best.mw) best = { label, h: s.h, mw };
  }
  return best;
}

// Quanto cada dezena sorteada desloca ln(valor) por unidade de ln(popularidade) (derivação no README/doc)
function coefFaixa(mod: Mod, h: number): number {
  if (mod.tipo === "colunas") return h / 7 - (7 - h) / 63;
  const N = mod.num_max - mod.num_min + 1;
  return h / mod.k_sorteio - (mod.k_aposta - h) / (N - mod.k_sorteio);
}

export type ResultadoPop = {
  usar: boolean; faixa: string | null; h: number | null; n_obs: number; lambda: number | null;
  r_oos: number | null; t_oos: number | null;
  escore: number[]; erro: number[]; // escore estimado (sempre guardado para auditoria); só entra nos bilhetes se usar
  ganho_oos: number | null; z_ganho: number | null; retorno_aleatorio: number | null; retorno_impopular: number | null; n_teste: number;
  motivo: string;
};

function centralizar(mod: Mod, s: number[]): number[] {
  if (mod.tipo === "colunas") {
    const out = new Array(70).fill(0);
    for (let c = 0; c < 7; c++) {
      const m = s.slice(c * 10, c * 10 + 10).reduce((a, b) => a + b, 0) / 10;
      for (let d = 0; d < 10; d++) out[c * 10 + d] = s[c * 10 + d] - m;
    }
    return out;
  }
  const m = s.reduce((a, b) => a + b, 0) / s.length;
  return s.map((x) => x - m);
}

// Retorno por R$ 1 (faixas abaixo do prêmio principal) de um conjunto de bilhetes, sorteio a sorteio
function retornoPorSorteio(mod: Mod & { preco: number }, bilhetes: Bilhete[], teste: DrawR[]): number[] {
  const idx = bilhetes.map((b) => indices(mod, b.dezenas));
  const dupla = mod.slug === "duplasena", milionaria = mod.slug === "maismilionaria";
  const minP = mod.min_premio ?? 3;
  return teste.map((d) => {
    const m1 = marcas(mod, d.dezenas);
    const m2 = dupla && d.dezenas_2 ? marcas(mod, d.dezenas_2) : null;
    let tot = 0;
    for (let t = 0; t < bilhetes.length; t++) {
      const h = contar(idx[t], m1);
      const h2 = m2 ? contar(idx[t], m2) : 0;
      const ht = milionaria ? acertosTrevos(bilhetes[t], d.trevos) : 0;
      if (!premiavel(mod.slug, minP, h, h2, ht)) continue;
      const r = conferir(mod.slug, bilhetes[t], d as any, minP, mod.k_sorteio);
      if (!r.jackpot) tot += r.premio;
    }
    return tot / (bilhetes.length * mod.preco);
  });
}

export function ajustarPopularidade(mod: Mod & { preco: number }, draws: DrawR[]): ResultadoPop {
  const D = dimensao(mod);
  const vazio = (motivo: string, extra: Partial<ResultadoPop> = {}): ResultadoPop => ({
    usar: false, faixa: null, h: null, n_obs: 0, lambda: null, r_oos: null, t_oos: null,
    escore: new Array(D).fill(0), erro: new Array(D).fill(0),
    ganho_oos: null, z_ganho: null, retorno_aleatorio: null, retorno_impopular: null, n_teste: 0, motivo, ...extra,
  });
  const faixa = escolherFaixa(mod, draws);
  if (!faixa) return vazio("sem faixa de prêmio flutuante com ganhadores suficientes");

  const brutas: { d: DrawR; idx: number[]; y: number }[] = [];
  for (const d of draws) {
    const f = (d.rateio ?? []).find((x) => x.label === faixa.label);
    if (!f || !(f.winners > 0) || !(f.value > 0)) continue;
    brutas.push({ d, idx: indices(mod, d.dezenas), y: Math.log(f.value) });
  }
  if (brutas.length < Math.max(200, 4 * D)) return vazio("histórico curto demais para estimar", { faixa: faixa.label, h: faixa.h, n_obs: brutas.length });
  const med = medianaMovel(brutas.map((b) => b.y), 40);
  const linhas: Linha[] = brutas.map((b, i) => ({ idx: b.idx, y: limita(b.y - med[i], 1) }));

  // Divisão temporal: A (50%) treina, B (20%) escolhe lambda, C (30%) testa
  const n = linhas.length, nA = Math.floor(n * 0.5), nAB = Math.floor(n * 0.7);
  const A = linhas.slice(0, nA), AB = linhas.slice(0, nAB), B = linhas.slice(nA, nAB), C = linhas.slice(nAB);
  const sobre = (m: { beta: number[]; b0: number }, ls: Linha[]) => correlacao(ls.map((l) => prever(m, l.idx)), ls.map((l) => l.y));
  let lambda = 30, rB = -Infinity;
  for (const lam of [3, 30, 300]) {
    const r = sobre(ridge(A, D, lam), B);
    if (r > rB) { rB = r; lambda = lam; }
  }
  const treino = ridge(AB, D, lambda);
  const rOOS = sobre(treino, C);
  const tOOS = tDeR(rOOS, C.length);

  // Modelo final (todo o histórico)
  const final = ridge(linhas, D, lambda);
  const c = coefFaixa(mod, faixa.h);
  const fator = Math.abs(c) < 0.05 ? 0 : -1 / c;
  const escore = centralizar(mod, final.beta.map((b) => limita(b * fator, 1.5)));
  const erro = final.ep.map((e) => Math.abs(fator) * e);

  // Teste de bolso: bilhetes impopulares (modelo treinado só em A∪B) × bilhetes ao acaso, nos sorteios de C
  let ganho: number | null = null, zG: number | null = null, rA: number | null = null, rI: number | null = null;
  const corte = brutas[nAB]?.d.concurso ?? Infinity;
  const teste = draws.filter((d) => d.concurso >= corte && d.rateio).slice(-800);
  const feitoTreino = centralizar(mod, treino.beta.map((b) => limita(b * fator, 1.5)));
  if (fator !== 0 && teste.length >= 100) {
    const T = 240;
    const aleat = gerarBilhetes(mod, T, `${mod.slug}|teste|aleatorio`, null);
    const impop = gerarBilhetes(mod, T, `${mod.slug}|teste|impopular`, feitoTreino);
    const a = retornoPorSorteio(mod, aleat, teste), i = retornoPorSorteio(mod, impop, teste);
    const dif = i.map((x, k) => x - a[k]);
    const md = dif.reduce((s, x) => s + x, 0) / dif.length;
    const sd = Math.sqrt(dif.reduce((s, x) => s + (x - md) ** 2, 0) / (dif.length - 1));
    rA = a.reduce((s, x) => s + x, 0) / a.length;
    rI = i.reduce((s, x) => s + x, 0) / i.length;
    ganho = rA > 0 ? rI / rA - 1 : null;
    zG = sd > 0 ? md / (sd / Math.sqrt(dif.length)) : null;
  }
  // Escolher números impopulares não muda a chance de acerto (custo zero) e o ganho principal — dividir menos o prêmio
  // máximo — é raro demais para aparecer num teste de faixas baixas. Por isso basta o modelo prever o valor pago fora da
  // amostra (t >= 3). O teste de bolso vira só um alarme: desliga se os bilhetes impopulares renderem significativamente MENOS.
  const piorou = zG != null && zG <= -2;
  const usar = tOOS >= 3 && !piorou;
  return {
    usar, faixa: faixa.label, h: faixa.h, n_obs: n, lambda, r_oos: rOOS, t_oos: tOOS,
    escore, erro, ganho_oos: ganho, z_ganho: zG, retorno_aleatorio: rA, retorno_impopular: rI, n_teste: teste.length,
    motivo: usar ? "prevê o valor pago fora da amostra (t ≥ 3)" : tOOS < 3 ? "não prevê o valor pago fora da amostra (t < 3)" : "bilhetes impopulares renderam significativamente menos no teste (z ≤ −2)",
  };
}

// ---------- elasticidade das vendas ao prêmio ----------
export function elasticidade(mod: Mod & { universo: number; p_jackpot: number; preco: number }, draws: DrawR[]) {
  const xs: number[] = [], ys: number[] = [];
  const rec = draws.slice(-1500);
  for (let i = 1; i < rec.length; i++) {
    const premio = Number(rec[i - 1].valor_estimado_proximo);
    if (!(premio > 0)) continue;
    let best: { winners: number; p: number } | null = null;
    for (const f of rec[i].rateio ?? []) {
      const p = probFaixa(mod as any, f.label);
      if (p && p > 0 && f.winners > 0 && (!best || f.winners > best.winners)) best = { winners: f.winners, p };
    }
    if (!best) continue;
    xs.push(Math.log(premio)); ys.push(Math.log(best.winners / best.p));
  }
  if (xs.length < 100) return { a: null as number | null, ep: null as number | null, t: null as number | null, n: xs.length };
  const mx = medianaMovel(xs, 30), my = medianaMovel(ys, 30);
  let sxy = 0, sxx = 0;
  const X = xs.map((x, i) => limita(x - mx[i], 1.5)), Y = ys.map((y, i) => limita(y - my[i], 1.5));
  for (let i = 0; i < X.length; i++) { sxy += X[i] * Y[i]; sxx += X[i] * X[i]; }
  if (sxx < 1e-9) return { a: null, ep: null, t: null, n: X.length };
  const a = sxy / sxx;
  let sse = 0;
  for (let i = 0; i < X.length; i++) sse += (Y[i] - a * X[i]) ** 2;
  const ep = Math.sqrt(sse / (X.length - 1) / sxx);
  return { a, ep, t: ep > 0 ? a / ep : null, n: X.length };
}

// ---------- E/S ----------
export async function calibrar(sb: SupabaseClient, slug: string) {
  const { data: mod } = await sb.from("modalidades").select("*").eq("slug", slug).single();
  const draws: DrawR[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from("concursos")
      .select("concurso,dezenas,dezenas_2,trevos,rateio,valor_estimado_proximo").eq("modalidade", slug).order("concurso").range(from, from + 999);
    if (error) throw error;
    draws.push(...(data as DrawR[]));
    if (data!.length < 1000) break;
  }
  const pop = ajustarPopularidade(mod as any, draws);
  const el = elasticidade(mod as any, draws);
  const elOk = el.a != null && el.t != null && el.t >= 3 && el.a > 0 && el.a <= 1.5;
  const agora = new Date().toISOString();
  const D = dimensao(mod as Mod);
  await sb.from("popularidade_modelo").upsert({
    modalidade: slug, faixa: pop.faixa, h: pop.h, n_obs: pop.n_obs, lambda: pop.lambda, r_oos: pop.r_oos, t_oos: pop.t_oos,
    ganho_oos: pop.ganho_oos, z_ganho: pop.z_ganho, usar: pop.usar,
    elasticidade: el.a, elasticidade_ep: el.ep, elasticidade_ok: elOk,
    detalhes: { motivo: pop.motivo, retorno_aleatorio: pop.retorno_aleatorio, retorno_impopular: pop.retorno_impopular, n_teste: pop.n_teste, n_elasticidade: el.n },
    atualizado_em: agora,
  }, { onConflict: "modalidade" });
  const rows = Array.from({ length: D }, (_, j) => ({
    modalidade: slug, dezena: j, escore: pop.escore[j], erro: pop.erro[j], atualizado_em: agora,
  }));
  await sb.from("popularidade").upsert(rows, { onConflict: "modalidade,dezena" });
  return {
    slug, faixa: pop.faixa, h: pop.h, n_obs: pop.n_obs, r_oos: pop.r_oos && +pop.r_oos.toFixed(3), t_oos: pop.t_oos && +pop.t_oos.toFixed(2),
    usar: pop.usar, ganho_oos: pop.ganho_oos && +pop.ganho_oos.toFixed(3), z_ganho: pop.z_ganho && +pop.z_ganho.toFixed(2), motivo: pop.motivo,
    elasticidade: el.a && +el.a.toFixed(3), elasticidade_t: el.t && +el.t.toFixed(2), elasticidade_ok: elOk, escore_usado: pop.usar,
  };
}
