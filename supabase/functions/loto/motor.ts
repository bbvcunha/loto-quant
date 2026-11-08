// =====================================================================
// MOTOR DE PREVISÕES — walk-forward (sem olhar o futuro)
// Cada estratégia vê apenas os concursos ANTERIORES ao alvo.
// "aleatorio" é o grupo de controle: qualquer estratégia que não
// supere o aleatório de forma estatisticamente significativa não
// tem poder preditivo.
// =====================================================================

export const VERSAO = "v1.0";
export const WARMUP = 100; // concursos mínimos de histórico antes de prever

export type Mod = {
  slug: string;
  tipo: "padrao" | "colunas";
  num_min: number;
  num_max: number;
  k_sorteio: number;
  k_aposta: number;
};

export type Draw = { concurso: number; dezenas: number[]; trevos: number[] | null };

export type Pred = {
  modalidade: string;
  concurso_alvo: number;
  estrategia: string;
  dezenas: number[];
  trevos: number[] | null;
  detalhes: Record<string, unknown> | null;
};

export const DESCRICOES: Record<string, string> = {
  aleatorio: "Grupo de controle: sorteio aleatório puro. A régua contra a qual tudo é medido.",
  quentes_100: "Dezenas mais frequentes nos últimos 100 concursos (aposta em 'tendência').",
  atrasadas: "Dezenas há mais tempo sem sair (aposta em 'compensação').",
  ciclo: "Âncoras de ciclo (dezenas que faltam fechar o ciclo) + complemento pelas mais quentes.",
  motor_legado: "Score da planilha V7: 25% reversão total, 35% Ornstein 100j, 25% atraso, 15% momentum 30j, bônus >31.",
  anti_divisao: "Aleatório filtrado contra padrões da multidão (≥ metade >31, sem 3 consecutivas). Não busca acertar mais — busca dividir menos.",
  adaptativo: "Aprendizado: copia a estratégia com melhor média de acertos nos últimos 100 concursos avaliados.",
};

// ---------- RNG determinístico ----------
function hashStr(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}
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
function amostra(n: number, k: number, rnd: () => number): number[] {
  const arr = Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(rnd() * (n - i));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, k);
}

// ---------- Estado estatístico incremental de um universo ----------
class Estado {
  N: number;
  total: number[];
  f100: number[];
  f30: number[];
  ultimo: number[];
  n = 0;
  hist: number[][] = [];
  ciclo = new Set<number>();
  constructor(N: number) {
    this.N = N;
    this.total = new Array(N).fill(0);
    this.f100 = new Array(N).fill(0);
    this.f30 = new Array(N).fill(0);
    this.ultimo = new Array(N).fill(-1);
  }
  add(idx: number[]) {
    for (const i of idx) {
      this.total[i]++;
      this.f100[i]++;
      this.f30[i]++;
      this.ultimo[i] = this.n;
      this.ciclo.add(i);
    }
    this.hist.push(idx);
    if (this.hist.length > 100) for (const i of this.hist[this.hist.length - 101]) this.f100[i]--;
    if (this.hist.length > 30) for (const i of this.hist[this.hist.length - 31]) this.f30[i]--;
    if (this.ciclo.size >= this.N) this.ciclo.clear();
    this.n++;
  }
  atraso(i: number) {
    return this.ultimo[i] < 0 ? this.n : this.n - 1 - this.ultimo[i];
  }
  top(score: (i: number) => number, k: number, excluir?: Set<number>): number[] {
    const idx = [];
    for (let i = 0; i < this.N; i++) if (!excluir?.has(i)) idx.push(i);
    const s = idx.map((i) => score(i));
    return idx
      .map((i, j) => [i, s[j]] as [number, number])
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, k)
      .map((x) => x[0]);
  }
  z(arr: (i: number) => number): (i: number) => number {
    const v = Array.from({ length: this.N }, (_, i) => arr(i));
    const m = v.reduce((a, b) => a + b, 0) / this.N;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / this.N) || 1;
    return (i) => (v[i] - m) / sd;
  }
}

// Escolhe k índices por estratégia num universo
function escolher(e: Estado, estr: string, k: number, rnd: () => number, offset: number, antiDiv: boolean): number[] {
  switch (estr) {
    case "aleatorio":
      return amostra(e.N, k, rnd);
    case "quentes_100":
      return e.top((i) => e.f100[i] * 1e6 + e.total[i], k);
    case "atrasadas":
      return e.top((i) => e.atraso(i), k);
    case "ciclo": {
      const faltam = [];
      for (let i = 0; i < e.N; i++) if (!e.ciclo.has(i)) faltam.push(i);
      const ancoras = faltam.length <= k ? faltam : e.top((i) => (e.ciclo.has(i) ? -1 : e.atraso(i)), k);
      const set = new Set(ancoras);
      return [...ancoras, ...e.top((i) => e.f100[i] * 1e6 + e.total[i], k - ancoras.length, set)];
    }
    case "motor_legado": {
      const zt = e.z((i) => e.total[i]);
      const z100 = e.z((i) => e.f100[i]);
      const z30 = e.z((i) => e.f30[i]);
      const za = e.z((i) => e.atraso(i));
      return e.top((i) => 0.25 * -zt(i) + 0.35 * -z100(i) + 0.25 * za(i) + 0.15 * z30(i) + (antiDiv && i + offset > 31 ? 0.1 : 0), k);
    }
    case "anti_divisao": {
      for (let t = 0; t < 500; t++) {
        const s = amostra(e.N, k, rnd).sort((a, b) => a - b);
        const nums = s.map((i) => i + offset);
        const altos = nums.filter((x) => x > 31).length;
        let seq = 1, maxSeq = 1;
        for (let j = 1; j < nums.length; j++) {
          seq = nums[j] === nums[j - 1] + 1 ? seq + 1 : 1;
          maxSeq = Math.max(maxSeq, seq);
        }
        if (altos >= Math.ceil(k / 2) && maxSeq < 3) return s;
      }
      return amostra(e.N, k, rnd);
    }
  }
  throw new Error("estratégia desconhecida: " + estr);
}

export function estrategiasDe(mod: Mod): string[] {
  const base = ["aleatorio", "quentes_100", "atrasadas", "ciclo", "motor_legado"];
  const universo = mod.num_max - mod.num_min + 1;
  if (mod.tipo === "padrao" && universo >= 50 && mod.k_aposta <= 10) base.push("anti_divisao");
  return [...base, "adaptativo"];
}

function acertos(mod: Mod, prev: number[], real: number[]): number {
  if (mod.tipo === "colunas") return prev.reduce((a, d, i) => a + (d === real[i] ? 1 : 0), 0);
  const s = new Set(real);
  return prev.reduce((a, d) => a + (s.has(d) ? 1 : 0), 0);
}

// ---------- Caminhada walk-forward ----------
export function caminhar(
  mod: Mod,
  draws: Draw[],
  emitirDesde: number, // emite previsões de backtest para alvos >= este concurso
  proximoAlvo: number | null, // se informado, emite a previsão ao vivo para este concurso
  emitirAte = Infinity, // limite superior do lote de backtest (controle de CPU)
): { backtest: Pred[]; aoVivo: Pred[] } {
  const estrs = estrategiasDe(mod);
  const baseEstrs = estrs.filter((s) => s !== "adaptativo");
  const colunas = mod.tipo === "colunas";
  const N = mod.num_max - mod.num_min + 1;
  const off = mod.num_min;
  const temTrevos = mod.slug === "maismilionaria";
  const antiDiv = !colunas && N > 31;

  const est = colunas ? Array.from({ length: 7 }, () => new Estado(10)) : [new Estado(N)];
  const estTrevo = temTrevos ? new Estado(6) : null;
  const perf: Record<string, number[]> = Object.fromEntries(estrs.map((s) => [s, []]));

  const gerar = (alvo: number): Pred[] => {
    const out: Pred[] = [];
    const picks: Record<string, { d: number[]; t: number[] | null }> = {};
    for (const s of baseEstrs) {
      const rnd = mulberry32(hashStr(`${mod.slug}|${alvo}|${s}|${VERSAO}`));
      let d: number[];
      if (colunas) d = est.map((e) => escolher(e, s, 1, rnd, 0, false)[0]);
      else d = escolher(est[0], s, mod.k_aposta, rnd, off, antiDiv).map((i) => i + off).sort((a, b) => a - b);
      let t: number[] | null = null;
      if (estTrevo) {
        const sT = s === "anti_divisao" ? "aleatorio" : s;
        t = escolher(estTrevo, sT, 2, rnd, 1, false).map((i) => i + 1).sort((a, b) => a - b);
      }
      picks[s] = { d, t };
      out.push({ modalidade: mod.slug, concurso_alvo: alvo, estrategia: s, dezenas: d, trevos: t, detalhes: null });
    }
    // Adaptativo: segue o líder recente (mín. 20 avaliações)
    let lider = "aleatorio", melhor = -Infinity;
    const ranking: Record<string, number> = {};
    for (const s of baseEstrs) {
      const h = perf[s];
      if (h.length < 20) continue;
      const m = h.reduce((a, b) => a + b, 0) / h.length;
      ranking[s] = Math.round(m * 1000) / 1000;
      if (m > melhor) { melhor = m; lider = s; }
    }
    out.push({
      modalidade: mod.slug, concurso_alvo: alvo, estrategia: "adaptativo",
      dezenas: picks[lider].d, trevos: picks[lider].t,
      detalhes: { seguindo: lider, media_100: ranking },
    });
    return out;
  };

  // O adaptativo só precisa dos últimos 100 resultados de cada estratégia:
  // gerar previsões só a partir de 100 concursos antes do primeiro alvo necessário.
  const idxEmit = draws.findIndex((d) => d.concurso >= emitirDesde);
  const inicioGerar = Math.max(WARMUP, (idxEmit < 0 ? draws.length : idxEmit) - 100);
  const backtest: Pred[] = [];
  for (let i = 0; i < draws.length; i++) {
    const dr = draws[i];
    if (i >= inicioGerar && dr.concurso <= emitirAte) {
      const preds = gerar(dr.concurso);
      for (const p of preds) {
        const h = acertos(mod, p.dezenas, dr.dezenas);
        perf[p.estrategia].push(h);
        if (perf[p.estrategia].length > 100) perf[p.estrategia].shift();
      }
      if (dr.concurso >= emitirDesde) backtest.push(...preds);
    } else if (i >= inicioGerar && proximoAlvo == null) {
      break;
    }
    if (colunas) dr.dezenas.forEach((d, c) => est[c].add([d]));
    else est[0].add(dr.dezenas.map((d) => d - off));
    if (estTrevo && dr.trevos) estTrevo.add(dr.trevos.map((t) => t - 1));
  }
  const aoVivo = proximoAlvo && draws.length >= WARMUP ? gerar(proximoAlvo) : [];
  return { backtest, aoVivo };
}

// ---------- Bilhetes para apostar (todos distintos) ----------
// A escolha dos números não muda a chance de acertar; o filtro anti-divisão
// reduz a chance de dividir o prêmio com a multidão.
export function gerarBilhetes(mod: Mod, n: number, semente: string): { dezenas: number[]; trevos: number[] | null }[] {
  const rnd = mulberry32(hashStr(semente));
  const N = mod.num_max - mod.num_min + 1;
  const e = new Estado(N);
  const anti = mod.tipo === "padrao" && N >= 50 && mod.k_aposta <= 10;
  const out: { dezenas: number[]; trevos: number[] | null }[] = [];
  const vistos = new Set<string>();
  for (let t = 0; out.length < n && t < n * 50; t++) {
    let d: number[];
    if (mod.tipo === "colunas") d = Array.from({ length: 7 }, () => Math.floor(rnd() * 10));
    else d = escolher(e, anti ? "anti_divisao" : "aleatorio", mod.k_aposta, rnd, mod.num_min, false)
      .map((i) => i + mod.num_min).sort((a, b) => a - b);
    const tr = mod.slug === "maismilionaria" ? amostra(6, 2, rnd).map((i) => i + 1).sort((a, b) => a - b) : null;
    const chave = d.join(",") + "|" + (tr ?? []).join(",");
    if (vistos.has(chave)) continue;
    vistos.add(chave);
    out.push({ dezenas: d, trevos: tr });
  }
  return out;
}
