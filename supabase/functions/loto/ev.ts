// Valor esperado honesto por aposta mínima.
// - Volume da multidão inferido pelos ganhadores da faixa mais populosa do último concurso.
// - Divisão do prêmio modelada por Poisson: E[fatia] = (1 - e^-λ) / λ.
// - IR de 30% sobre o prêmio principal.

function comb(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  k = Math.min(k, n - k);
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}
const hiper = (N: number, K: number, k: number, h: number) => (comb(K, h) * comb(N - K, k - h)) / comb(N, k);

type ModEV = { slug: string; tipo: string; universo: number; k_sorteio: number; k_aposta: number; preco: number; p_jackpot: number };
type Faixa = { label: string; winners: number; value: number };

// Probabilidade de uma faixa (aposta mínima) a partir do rótulo da Caixa
export function probFaixa(m: ModEV, label: string): number | null {
  const l = label.toLowerCase();
  const h = parseInt((l.match(/(\d+)\s*acerto/) ?? [])[1] ?? "", 10);
  if (Number.isNaN(h)) return null;
  if (m.tipo === "colunas") return comb(7, h) * 0.1 ** h * 0.9 ** (7 - h);
  const p = hiper(m.universo, m.k_sorteio, m.k_aposta, h);
  if (m.slug === "maismilionaria") {
    const t2 = 1 / 15, t1 = 8 / 15, t0 = 6 / 15;
    if (/2 trevos/.test(l)) return p * t2;
    if (/1 ou nenhum/.test(l)) return p * (t1 + t0);
    if (/1 trevo/.test(l)) return p * t1;
    return null;
  }
  return p;
}

// fatorVendas: quanto o volume de apostas deve crescer até o sorteio-alvo (>= 1).
// Versão conservadora: vendas crescem na proporção do prêmio (prêmio alvo / prêmio do último sorteio).
export function calcularEV(m: ModEV, premio: number | null, rateio: Faixa[] | null, fatorVendas = 1) {
  const faixas = (rateio ?? [])
    .map((f) => ({ ...f, p: probFaixa(m, f.label) }))
    .filter((f) => f.p && f.p > 0 && f.winners > 0) as (Faixa & { p: number })[];
  const ref = faixas.sort((a, b) => b.winners - a.winners)[0];
  const apostas = ref ? ref.winners / ref.p : null;
  const lambda = apostas ? apostas * m.p_jackpot : null;
  const fatia = lambda && lambda > 1e-9 ? (1 - Math.exp(-lambda)) / lambda : 1;
  const evJack = premio ? premio * 0.7 * m.p_jackpot * fatia : null;
  // Faixas secundárias: média do último concurso × probabilidade (bruto)
  const vistos = new Set<string>();
  let evSec = 0, pulouJackpot = false;
  for (const f of (rateio ?? [])) {
    const l = f.label.toLowerCase();
    let p = probFaixa(m, f.label);
    if (p == null && /time do cora/.test(l)) p = 1 / 80;
    if (p == null && /m[eê]s da sorte/.test(l)) p = 1 / 12;
    if (!p || f.value <= 0) continue;
    const ehJackpot = p <= m.p_jackpot * 1.0001;
    if (ehJackpot && !pulouJackpot) { pulouJackpot = true; continue; }
    if (vistos.has(f.label) && m.slug !== "duplasena") continue;
    vistos.add(f.label);
    evSec += p * f.value;
  }
  const lambdaC = lambda != null ? lambda * fatorVendas : null;
  const fatiaC = lambdaC && lambdaC > 1e-9 ? (1 - Math.exp(-lambdaC)) / lambdaC : 1;
  const evJackC = premio ? premio * 0.7 * m.p_jackpot * fatiaC : null;
  return {
    ev_conservador: evJackC != null ? (evJackC + evSec) / m.preco : null,
    fator_vendas: fatorVendas,
    prob_jackpot: m.p_jackpot,
    apostas_estimadas: apostas ? Math.round(apostas) : null,
    lambda_ganhadores: lambda,
    fatia_esperada: fatia,
    ev_jackpot_liquido: evJack,
    ev_por_real: evJack != null ? evJack / m.preco : null,
    detalhes: {
      faixa_referencia: ref?.label ?? null,
      ev_faixas_secundarias: evSec,
      ev_total_por_real: evJack != null ? (evJack + evSec) / m.preco : null,
      nota: "Retorno esperado por R$1 apostado. Abaixo de 1,00 = perda esperada. Volume da multidão estimado pelo último concurso (subestima quando o prêmio sobe).",
    },
  };
}
