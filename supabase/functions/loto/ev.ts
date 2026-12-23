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

// Prêmios acima do limite de isenção pagam 30% de IR (vale para todas as faixas, não só a principal).
export const IR = 0.3;
export const LIMITE_ISENCAO = 2428.8;
const liquido = (v: number) => (v > LIMITE_ISENCAO ? v * (1 - IR) : v);

// Mega da Virada 2025: R$ 1,09 bi pagos no prêmio principal sobre R$ 3,05 bi arrecadados (fonte: Caixa/InfoMoney).
// Usado para estimar o volume de apostas da Virada a partir do prêmio estimado.
export const RAZAO_PREMIO_ARRECADACAO_VIRADA = 0.357;
// A Virada costuma sair em 31/12; a de 2026 (concurso 3100) sai em 1º/01/2027 às 11h, com apostas até 22h de 31/12.
// Não existe Mega-Sena comum em 1º de janeiro, então as duas datas marcam a Virada.
export const ehVirada = (slug: string, data: string | null | undefined) =>
  slug === "megasena" && !!data && (data.endsWith("-12-31") || data.endsWith("-01-01"));

export type OpcoesEV = {
  fatorVendas?: number;
  arrecadado?: number | null; // valor arrecadado no último concurso (Caixa); vira o volume de apostas exato
  historico?: (Faixa[] | null)[]; // rateios recentes: valor de cada faixa secundária = mediana, não o último
  virada?: boolean; // concurso especial cujo prêmio principal NÃO acumula (cai para a faixa seguinte)
  razaoVirada?: number;
};

const mediana = (xs: number[]) => {
  if (!xs.length) return null;
  const a = [...xs].sort((p, q) => p - q), m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
};

// Retorno esperado por R$ 1 de uma aposta mínima.
// fatorVendas: quanto o volume de apostas deve crescer até o sorteio-alvo (>= 1).
export function calcularEV(m: ModEV, premio: number | null, rateio: Faixa[] | null, fatorVendasOuOpcoes: number | OpcoesEV = 1) {
  const o: OpcoesEV = typeof fatorVendasOuOpcoes === "number" ? { fatorVendas: fatorVendasOuOpcoes } : fatorVendasOuOpcoes;
  const fatorVendas = o.fatorVendas ?? 1;
  const faixas = (rateio ?? [])
    .map((f) => ({ ...f, p: probFaixa(m, f.label) }))
    .filter((f) => f.p && f.p > 0 && f.winners > 0) as (Faixa & { p: number })[];
  const ref = faixas.sort((a, b) => b.winners - a.winners)[0];
  // Volume de apostas (em apostas mínimas): pelo arrecadado, quando a Caixa informa; senão pela faixa mais populosa
  // (este segundo método é enviesado pela popularidade das dezenas sorteadas).
  const fonteVolume = o.arrecadado && o.arrecadado > 0 ? "arrecadado" : ref ? "faixa_mais_populosa" : null;
  let apostas = o.arrecadado && o.arrecadado > 0 ? o.arrecadado / m.preco : ref ? ref.winners / ref.p : null;
  if (o.virada && premio) apostas = premio / (o.razaoVirada ?? RAZAO_PREMIO_ARRECADACAO_VIRADA) / m.preco;
  const lambda = apostas ? apostas * m.p_jackpot : null;
  const fatia = lambda && lambda > 1e-9 ? (1 - Math.exp(-lambda)) / lambda : 1;
  // Virada: o prêmio sempre é pago a alguém (se ninguém acertar 6, vai para quem acertou 5). Por simetria, cada aposta
  // recebe em média prêmio/apostas — o que equivale a multiplicar a chance pelo número esperado de cotas.
  const evJackVirada = o.virada && premio && apostas ? (premio * (1 - IR)) / apostas : null;
  const evJack = evJackVirada ?? (premio ? premio * (1 - IR) * m.p_jackpot * fatia : null);
  // Faixas secundárias: mediana dos rateios recentes (o último concurso sozinho é ruidoso), líquida de IR
  const hist = (o.historico ?? []).filter(Boolean) as Faixa[][];
  const valorTipico = (label: string, atual: number) => {
    const vs = hist.map((r) => r.find((f) => f.label === label)?.value ?? 0).filter((v) => v > 0);
    return vs.length >= 5 ? mediana(vs)! : atual;
  };
  const vistos = new Set<string>();
  let evSec = 0, pulouJackpot = false;
  for (const f of (rateio ?? [])) {
    const l = f.label.toLowerCase();
    let p = probFaixa(m, f.label);
    if (p == null && /time do cora/.test(l)) p = 1 / 80;
    if (p == null && /m[eê]s da sorte/.test(l)) p = 1 / 12;
    if (!p) continue;
    const ehJackpot = p <= m.p_jackpot * 1.0001;
    if (ehJackpot && !pulouJackpot) { pulouJackpot = true; continue; }
    if (vistos.has(f.label) && m.slug !== "duplasena") continue;
    vistos.add(f.label);
    const v = valorTipico(f.label, f.value);
    if (v <= 0) continue;
    evSec += p * liquido(v);
  }
  const lambdaC = lambda != null ? lambda * (o.virada ? 1 : fatorVendas) : null;
  const fatiaC = lambdaC && lambdaC > 1e-9 ? (1 - Math.exp(-lambdaC)) / lambdaC : 1;
  const evJackC = evJackVirada ?? (premio ? premio * (1 - IR) * m.p_jackpot * fatiaC : null);
  return {
    ev_conservador: evJackC != null ? (evJackC + evSec) / m.preco : null,
    fator_vendas: o.virada ? 1 : fatorVendas,
    prob_jackpot: m.p_jackpot,
    apostas_estimadas: apostas ? Math.round(apostas) : null,
    lambda_ganhadores: lambda,
    fatia_esperada: fatia,
    ev_jackpot_liquido: evJack,
    ev_por_real: evJack != null ? evJack / m.preco : null,
    detalhes: {
      faixa_referencia: ref?.label ?? null,
      fonte_volume: o.virada ? "virada:premio/razao" : fonteVolume,
      virada: !!o.virada,
      ev_faixas_secundarias: evSec,
      ev_total_por_real: evJack != null ? (evJack + evSec) / m.preco : null,
      nota: o.virada
        ? "Mega da Virada: o prêmio principal não acumula. Volume de apostas estimado pela razão prêmio/arrecadação de 2025. Abaixo de 1,00 = perda esperada."
        : "Retorno esperado por R$1 apostado, líquido de IR. Abaixo de 1,00 = perda esperada. Faixas menores pela mediana dos últimos concursos.",
    },
  };
}
