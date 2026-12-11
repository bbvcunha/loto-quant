// Divisão do orçamento entre loterias, por objetivo.
//
// Fatos que governam tudo aqui:
//  - O retorno esperado por R$ 1 é constante dentro de uma loteria; misturar loterias dá a MÉDIA ponderada,
//    nunca mais que a melhor delas. Portanto "max EV" = tudo na melhor loteria.
//  - O que a mistura muda é a DISTRIBUIÇÃO do resultado: P(algum prêmio) = 1 - Π(1-p_i)^n_i e
//    P(prêmio máximo) = Σ n_i·p_jackpot_i (sorteios independentes, bilhetes distintos).
//  - Logo os objetivos são compromissos explícitos entre retorno médio e probabilidades.
import { amostra, dimensao, indices, type Bilhete, type Mod } from "./motor.ts";
import { acertosTrevos, contar, premiavel } from "./jogo.ts";

export type Objetivo = "ev" | "prob" | "jackpot" | "equilibrado";
export const OBJETIVOS: Record<Objetivo, string> = {
  ev: "Maior retorno esperado (recomendado)",
  prob: "Mais prêmios pequenos (reduz o retorno)",
  jackpot: "Maior chance do prêmio principal",
  equilibrado: "Retorno com piso de chance de prêmio (reduz o retorno)",
};

export type Opcao = { slug: string; preco: number; p_premio: number; p_jackpot: number; ev: number };
export type Alocacao = { n: Record<string, number>; gasto: number; viavel: boolean; nota: string };

const mdc = (a: number, b: number): number => (b === 0 ? a : mdc(b, a % b));
const L = (p: number) => -Math.log(1 - Math.min(p, 0.999999));

// Mochila inteira ilimitada (valor linear). Custos em unidades inteiras.
function mochila(v: number[], c: number[], U: number): number[] {
  const dp = new Float64Array(U + 1);
  const de = new Int32Array(U + 1).fill(-1);
  for (let u = 1; u <= U; u++) {
    dp[u] = dp[u - 1];
    de[u] = -1;
    for (let i = 0; i < c.length; i++) {
      if (c[i] <= u && dp[u - c[i]] + v[i] > dp[u] + 1e-15) { dp[u] = dp[u - c[i]] + v[i]; de[u] = i; }
    }
  }
  const n = new Array(c.length).fill(0);
  for (let u = U; u > 0;) {
    if (de[u] === -1) u--;
    else { n[de[u]]++; u -= c[de[u]]; }
  }
  return n;
}

export function alocar(opcoes: Opcao[], orcamento: number, objetivo: Objetivo, piso = 0.85): Alocacao {
  const cents = opcoes.map((o) => Math.round(o.preco * 100));
  const g = cents.reduce((a, b) => mdc(a, b), 0) || 1;
  const c = cents.map((x) => x / g);
  const U = Math.floor(Math.round(orcamento * 100) / g);
  const resp = (cnt: number[], viavel = true, nota = ""): Alocacao => {
    const n: Record<string, number> = {};
    let gasto = 0;
    opcoes.forEach((o, i) => { if (cnt[i] > 0) { n[o.slug] = cnt[i]; gasto += cnt[i] * o.preco; } });
    return { n, gasto, viavel, nota };
  };
  if (!opcoes.length || U < 1) return resp([], false, "orçamento menor que o preço de um bilhete");

  const valEV = opcoes.map((o) => o.ev * o.preco);
  const valProb = opcoes.map((o) => L(o.p_premio));
  const valJack = opcoes.map((o) => o.p_jackpot);
  if (objetivo === "ev") return resp(mochila(valEV, c, U));
  if (objetivo === "prob") return resp(mochila(valProb, c, U));
  if (objetivo === "jackpot") return resp(mochila(valJack, c, U));

  // Equilibrado: maximiza o retorno esperado sujeito a P(algum prêmio) >= piso (com a fórmula de bilhetes
  // independentes, que é um limite inferior: bilhetes espalhados fazem um pouco melhor).
  const T = L(piso);
  const m = opcoes.length;
  let melhor: { cnt: number[]; ev: number } | null = null;
  const tenta = (cnt: number[]) => {
    const risco = cnt.reduce((a, n, i) => a + n * valProb[i], 0);
    if (risco + 1e-12 < T) return;
    const ev = cnt.reduce((a, n, i) => a + n * valEV[i], 0);
    if (!melhor || ev > melhor.ev + 1e-12) melhor = { cnt, ev };
  };
  const preenche = (cnt: number[], resta: number) => {
    // Sobra: gasta com o melhor retorno que couber, repetidamente.
    for (;;) {
      let bi = -1;
      for (let i = 0; i < m; i++) if (c[i] <= resta && (bi < 0 || valEV[i] / c[i] > valEV[bi] / c[bi])) bi = i;
      if (bi < 0) break;
      cnt[bi]++;
      resta -= c[bi];
    }
    return cnt;
  };
  for (let i = 0; i < m; i++) {
    for (let ni = 0; ni * c[i] <= U; ni++) {
      const r1 = U - ni * c[i];
      const base = new Array(m).fill(0);
      base[i] = ni;
      tenta(preenche([...base], r1)); // só i (+ sobra)
      for (let j = 0; j < m; j++) {
        if (j === i || c[j] > r1) continue;
        const nj = Math.floor(r1 / c[j]);
        const cnt = [...base];
        cnt[j] = nj;
        tenta(preenche(cnt, r1 - nj * c[j]));
      }
    }
  }
  if (melhor) return resp((melhor as { cnt: number[] }).cnt);
  return resp(mochila(valProb, c, U), false, `com este orçamento nenhuma combinação chega a ${(piso * 100).toFixed(0)}% de chance; maximizando a chance`);
}

// ---------- Métricas ----------
export const pAlgumFormula = (p: number, n: number) => 1 - Math.pow(1 - p, n);

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}

// Monte Carlo: probabilidade de pelo menos um bilhete do conjunto ser premiado (com a cobertura real dos bilhetes).
export function simularCobertura(mod: Mod, bilhetes: Bilhete[], semente: string, R: number): number {
  if (!bilhetes.length) return 0;
  const rnd = mulberry32(hash(semente));
  const col = mod.tipo === "colunas";
  const N = mod.num_max - mod.num_min + 1;
  const D = dimensao(mod);
  const idx = bilhetes.map((b) => indices(mod, b.dezenas));
  const min = mod.min_premio ?? 3;
  const dupla = mod.slug === "duplasena";
  const milionaria = mod.slug === "maismilionaria";
  const sorteio = (): Uint8Array => {
    const m = new Uint8Array(D);
    if (col) for (let c = 0; c < 7; c++) m[c * 10 + Math.floor(rnd() * 10)] = 1;
    else for (const j of amostra(N, mod.k_sorteio, rnd)) m[j] = 1;
    return m;
  };
  let ganhou = 0;
  for (let r = 0; r < R; r++) {
    const m1 = sorteio();
    const m2 = dupla ? sorteio() : m1;
    const tv = milionaria ? amostra(6, 2, rnd).map((x) => x + 1) : null;
    let ok = false;
    for (let t = 0; t < idx.length && !ok; t++) {
      const h = contar(idx[t], m1);
      const h2 = dupla ? contar(idx[t], m2) : 0;
      const ht = milionaria ? acertosTrevos(bilhetes[t], tv) : 0;
      ok = premiavel(mod.slug, min, h, h2, ht);
    }
    if (ok) ganhou++;
  }
  return ganhou / R;
}

export const pAlgumCarteira = (ps: number[]) => 1 - ps.reduce((a, p) => a * (1 - p), 1);

// ---------- Rodada: teto de orçamento + limiar de retorno ----------
// A rodada é a semana do sorteio (segunda a domingo). O orçamento vale para a rodada inteira: o que já foi indicado e
// congelou naquela semana é descontado antes de alocar o resto. Só recebe dinheiro a loteria cujo retorno esperado
// conservador por R$ 1 for >= limiar. Abaixo do limiar a resposta honesta é "não apostar".
export function semanaDe(data: string): string {
  const d = new Date(`${data}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // 0 = segunda
  return new Date(d.getTime() - dow * 86400e3).toISOString().slice(0, 10);
}

export type Candidata = Opcao & { data_sorteio: string };
export type Plano = {
  n: Record<string, number>; viavel: boolean; nota: string;
  rodadas: { semana: string; orcamento: number; comprometido: number; saldo: number; gasto: number }[];
  elegiveis: string[]; melhor: { slug: string; ev: number } | null;
};

export function planejar(
  cand: Candidata[], orcamento: number, comprometido: Record<string, number>, objetivo: Objetivo, piso: number, limiar: number,
): Plano {
  const melhor = cand.reduce<{ slug: string; ev: number } | null>((b, c) => (!b || c.ev > b.ev ? { slug: c.slug, ev: c.ev } : b), null);
  const eleg = cand.filter((c) => c.ev >= limiar);
  const n: Record<string, number> = {};
  const rodadas: Plano["rodadas"] = [];
  const notas: string[] = [];
  let viavel = true;
  const semanas = [...new Set(cand.map((c) => semanaDe(c.data_sorteio)))].sort();
  for (const s of semanas) {
    const comp = comprometido[s] ?? 0;
    const saldo = Math.max(0, orcamento - comp);
    const ops = eleg.filter((c) => semanaDe(c.data_sorteio) === s);
    const a = ops.length && saldo > 0 ? alocar(ops, saldo, objetivo, piso) : null;
    if (a) { Object.assign(n, a.n); viavel = viavel && a.viavel; if (a.nota) notas.push(a.nota); }
    rodadas.push({ semana: s, orcamento, comprometido: comp, saldo, gasto: a?.gasto ?? 0 });
    if (ops.length && saldo <= 0) notas.push(`orçamento da semana de ${s.split("-").reverse().join("/")} já comprometido`);
  }
  if (!eleg.length) {
    notas.unshift(melhor
      ? `nenhuma loteria aberta devolve R$ ${limiar.toFixed(2).replace(".", ",")} ou mais por R$ 1; a melhor agora devolve R$ ${melhor.ev.toFixed(2).replace(".", ",")}. Recomendação: não apostar`
      : "nenhuma loteria aberta");
  }
  return { n, viavel, nota: notas.join("; "), rodadas, elegiveis: eleg.map((c) => c.slug), melhor };
}
