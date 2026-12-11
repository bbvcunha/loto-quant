// Testes do gerador de bilhetes, da calibração (ridge) e da divisão por objetivo.
import { gerarBilhetes, amostra, type Mod } from "../supabase/functions/loto/motor.ts";
import { alocar, pAlgumFormula, simularCobertura, type Opcao } from "../supabase/functions/loto/portfolio.ts";
import { ridge, prever, correlacao, ajustarPopularidade } from "../supabase/functions/loto/calibracao.ts";

let falhas = 0;
const ok = (c: boolean, msg: string) => { console.log(c ? "ok  " : "FALHA", msg); if (!c) falhas++; };

const dia: Mod = { slug: "diadesorte", tipo: "padrao", num_min: 1, num_max: 31, k_sorteio: 7, k_aposta: 7, min_premio: 4 };
const mega: Mod = { slug: "megasena", tipo: "padrao", num_min: 1, num_max: 60, k_sorteio: 6, k_aposta: 6, min_premio: 4 };
const super7: Mod = { slug: "supersete", tipo: "colunas", num_min: 0, num_max: 9, k_sorteio: 7, k_aposta: 7, min_premio: 3 };
const mil: Mod = { slug: "maismilionaria", tipo: "padrao", num_min: 1, num_max: 50, k_sorteio: 6, k_aposta: 6, min_premio: 3 };

// ---- bilhetes: distintos, determinísticos, dentro do universo
for (const m of [dia, mega, super7, mil]) {
  const b = gerarBilhetes(m, 30, `${m.slug}|1|100`);
  ok(b.length === 30 && new Set(b.map((x) => x.dezenas.join(",") + "|" + (x.trevos ?? []).join(","))).size === 30, `${m.slug}: 30 bilhetes distintos`);
  ok(JSON.stringify(b) === JSON.stringify(gerarBilhetes(m, 30, `${m.slug}|1|100`)), `${m.slug}: determinístico`);
  ok(b.every((x) => x.dezenas.every((d) => d >= m.num_min && d <= m.num_max) && (m.tipo === "colunas" || new Set(x.dezenas).size === m.k_aposta)), `${m.slug}: dezenas válidas`);
}
ok(gerarBilhetes(mil, 20, "x").every((b) => b.trevos?.length === 2), "+Milionária: 2 trevos");
// prefixo: os 10 primeiros de 30 == os 10 gerados com n=10? (M depende de n, então só exige validade) 
// ---- cobertura: menos sobreposição que bilhetes aleatórios puros
const sobreposicao = (bs: number[][], h: number) => {
  const c = (n: number, k: number) => { let r = 1; for (let i = 1; i <= k; i++) r = r * (n - k + i) / i; return n < k ? 0 : r; };
  let s = 0;
  for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) s += c(bs[i].filter((x) => bs[j].includes(x)).length, h);
  return s;
};
const rnd = (() => { let a = 12345; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; })();
const aleat = Array.from({ length: 40 }, () => amostra(31, 7, rnd).map((x) => x + 1));
const espal = gerarBilhetes(dia, 40, "dia|1|100").map((b) => b.dezenas);
ok(sobreposicao(espal, 4) < 0.6 * sobreposicao(aleat, 4), `cobertura: sobreposição ${sobreposicao(espal, 4).toFixed(0)} < 60% do aleatório (${sobreposicao(aleat, 4).toFixed(0)})`);
const pEsp = simularCobertura(dia, gerarBilhetes(dia, 40, "dia|1|100"), "mc", 6000);
const pRand = pAlgumFormula(0.0292, 40);
ok(pEsp > pRand + 0.03, `P(algum prêmio) espalhado ${(pEsp * 100).toFixed(1)}% > aleatório ${(pRand * 100).toFixed(1)}%`);

// ---- aversão à multidão: escore alto nas dezenas <= 31 => bilhetes com menos dezenas baixas
const esc = Array.from({ length: 60 }, (_, i) => (i + 1 <= 31 ? 0.4 : -0.4));
const baixas = (bs: { dezenas: number[] }[]) => bs.reduce((a, b) => a + b.dezenas.filter((d) => d <= 31).length, 0) / bs.length;
ok(baixas(gerarBilhetes(mega, 40, "m", esc)) < baixas(gerarBilhetes(mega, 40, "m", null)) - 0.4, // GAMMA 1,5 (era 3): efeito moderado de propósito
  `popularidade: dezenas ≤31 por bilhete ${baixas(gerarBilhetes(mega, 40, "m", esc)).toFixed(2)} < ${baixas(gerarBilhetes(mega, 40, "m", null)).toFixed(2)}`);

// ---- ridge recupera coeficientes sintéticos
{
  const N = 30, k = 6, verd = Array.from({ length: N }, (_, j) => (j < 10 ? -0.15 : 0.05));
  const r2 = (() => { let a = 7; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; })();
  const linhas = Array.from({ length: 1500 }, () => {
    const idx = amostra(N, k, r2);
    const y = idx.reduce((s, j) => s + verd[j], 0) + (r2() - 0.5) * 0.4;
    return { idx, y };
  });
  const m = ridge(linhas, N, 10);
  const c = correlacao(m.beta, verd);
  ok(c > 0.95, `ridge: correlação com coeficientes verdadeiros ${c.toFixed(3)} > 0.95`);
  const nova = amostra(N, k, r2);
  ok(Math.abs(prever(m, nova) - (nova.reduce((s, j) => s + verd[j], 0))) < 0.15, "ridge: previsão fora da amostra próxima do valor verdadeiro");
}

// ---- ridge não inventa sinal em ruído puro (modelo deve ser rejeitado)
{
  const mod: any = { ...mega, preco: 6, universo: 60 };
  const r3 = (() => { let a = 99; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; })();
  const draws = Array.from({ length: 1500 }, (_, i) => {
    const dz = amostra(60, 6, r3).map((x) => x + 1).sort((a, b) => a - b);
    return { concurso: i + 1, dezenas: dz, dezenas_2: null, trevos: null, valor_estimado_proximo: null,
      rateio: [{ label: "4 acertos", winners: 3000 + Math.floor(r3() * 3000), value: 400 + r3() * 600 }] };
  });
  const res = ajustarPopularidade(mod, draws as any);
  ok(!res.usar, `ruído puro: modelo rejeitado (${res.motivo}; t_oos=${res.t_oos?.toFixed(2)})`);
}

// ---- ridge acha a multidão quando ela existe
{
  const mod: any = { ...mega, preco: 6, universo: 60 };
  const r4 = (() => { let a = 4242; return () => { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; })();
  const pop = (j: number) => (j < 31 ? 0.35 : -0.35); // dezenas <= 31 são populares
  const draws = Array.from({ length: 3000 }, (_, i) => {
    const idx = amostra(60, 6, r4);
    const lnQ = 0.63 * idx.reduce((s, j) => s + pop(j), 0);
    const valor = 800 * Math.exp(-lnQ + (r4() - 0.5) * 0.3);
    return { concurso: i + 1, dezenas: idx.map((x) => x + 1).sort((a, b) => a - b), dezenas_2: null, trevos: null, valor_estimado_proximo: null,
      rateio: [{ label: "4 acertos", winners: 5000, value: valor }, { label: "5 acertos", winners: 100, value: 40000 }, { label: "6 acertos", winners: 0, value: 0 }] };
  });
  const res = ajustarPopularidade(mod, draws as any);
  ok(res.r_oos! > 0.5 && res.t_oos! > 3, `multidão sintética: r_oos=${res.r_oos?.toFixed(2)} t=${res.t_oos?.toFixed(1)}`);
  const baixoMed = res.escore.slice(0, 31).reduce((a, b) => a + b, 0) / 31, altoMed = res.escore.slice(31).reduce((a, b) => a + b, 0) / 29;
  ok(baixoMed > altoMed + 0.3, `escore médio dezenas ≤31 (${baixoMed.toFixed(2)}) > >31 (${altoMed.toFixed(2)})`);
}

// ---- divisão por objetivo
const ops: Opcao[] = [
  { slug: "mega", preco: 6, p_premio: 0.000435, p_jackpot: 2e-8, ev: 0.45 },
  { slug: "lotofacil", preco: 3.5, p_premio: 0.1059, p_jackpot: 3.06e-7, ev: 0.62 },
  { slug: "dia", preco: 2.5, p_premio: 0.0292, p_jackpot: 3.8e-7, ev: 0.40 },
  { slug: "quina", preco: 3, p_premio: 0.0293, p_jackpot: 4.2e-8, ev: 0.35 },
];
const custo = (a: { n: Record<string, number> }) => Object.entries(a.n).reduce((s, [k, n]) => s + n * ops.find((o) => o.slug === k)!.preco, 0);
const evTot = (a: { n: Record<string, number> }) => Object.entries(a.n).reduce((s, [k, n]) => { const o = ops.find((x) => x.slug === k)!; return s + n * o.preco * o.ev; }, 0);
const pTot = (a: { n: Record<string, number> }) => 1 - Object.entries(a.n).reduce((s, [k, n]) => s * Math.pow(1 - ops.find((x) => x.slug === k)!.p_premio, n), 1);
for (const orc of [20, 50, 100, 333]) {
  const e = alocar(ops, orc, "ev"), p = alocar(ops, orc, "prob"), j = alocar(ops, orc, "jackpot"), q = alocar(ops, orc, "equilibrado", 0.85);
  ok([e, p, j, q].every((a) => custo(a) <= orc + 1e-9), `R$${orc}: nenhum plano estoura o orçamento`);
  ok(evTot(e) >= evTot(p) - 1e-9 && evTot(e) >= evTot(j) - 1e-9 && evTot(e) >= evTot(q) - 1e-9, `R$${orc}: "ev" tem o maior retorno esperado`);
  ok(pTot(p) >= pTot(e) - 1e-9 && pTot(p) >= pTot(q) - 1e-9, `R$${orc}: "prob" tem a maior chance de algum prêmio (${(pTot(p) * 100).toFixed(1)}%)`);
  ok(!q.viavel || pTot(q) >= 0.85 - 1e-9, `R$${orc}: equilibrado respeita o piso (${(pTot(q) * 100).toFixed(1)}%, viável=${q.viavel})`);
  ok(evTot(q) <= evTot(e) + 1e-9 && evTot(q) >= evTot(p) - 1e-9, `R$${orc}: equilibrado entre os extremos (EV ${evTot(q).toFixed(2)})`);
}
ok(alocar(ops, 1, "ev").gasto === 0, "orçamento menor que um bilhete: nada alocado");
console.log(falhas ? `\n${falhas} FALHA(S)` : "\ntudo certo");
if (falhas) Deno.exit(1);
