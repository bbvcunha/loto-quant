// Testes das correções de 11/12/2026: deno test -A tests/
import { assert, assertAlmostEquals, assertEquals } from "jsr:@std/assert@1";
import { planejar, semanaDe, type Candidata } from "../supabase/functions/loto/portfolio.ts";
import { calcularEV, ehVirada } from "../supabase/functions/loto/ev.ts";
import { agregarRetorno, esperadoAcaso } from "../supabase/functions/loto/retorno.ts";
import { buscarCaixa, deApi, espelho2ParaCaixa } from "../supabase/functions/loto/caixa.ts";
import { atrasadas, devidas } from "../supabase/functions/loto/saude.ts";
import { amostra } from "../supabase/functions/loto/motor.ts";

const quina: Candidata = { slug: "quina", preco: 3, p_premio: 0.0297, p_jackpot: 1 / 24040016, ev: 1.05, data_sorteio: "2026-12-15" };
const dia: Candidata = { slug: "diadesorte", preco: 2.5, p_premio: 0.0292, p_jackpot: 1 / 2629575, ev: 0.28, data_sorteio: "2026-12-15" };

Deno.test("semana da rodada vai de segunda a domingo", () => {
  assertEquals(semanaDe("2026-12-13"), "2026-12-07"); // domingo
  assertEquals(semanaDe("2026-12-14"), "2026-12-14"); // segunda
  assertEquals(semanaDe("2026-12-31"), "2026-12-28");
});

Deno.test("abaixo do limiar: não aposta e diz qual é a melhor", () => {
  const p = planejar([{ ...quina, ev: 0.64 }, dia], 100, {}, "ev", 0.85, 1);
  assertEquals(Object.keys(p.n).length, 0);
  assert(p.nota.includes("não apostar"), p.nota);
  assertEquals(p.melhor?.slug, "quina");
});

Deno.test("só a loteria acima do limiar recebe dinheiro, até o orçamento", () => {
  const p = planejar([quina, dia], 100, {}, "ev", 0.85, 1);
  assertEquals(Object.keys(p.n), ["quina"]);
  assert(p.n.quina * 3 <= 100);
  assertEquals(p.n.quina, 33);
});

Deno.test("o que já congelou na semana é descontado (teto por rodada)", () => {
  const sem = semanaDe("2026-12-15");
  assertEquals(Object.keys(planejar([quina], 100, { [sem]: 100 }, "ev", 0.85, 1).n).length, 0);
  const p = planejar([quina], 100, { [sem]: 70 }, "ev", 0.85, 1);
  assertEquals(p.n.quina, 10);
  assertEquals(p.rodadas[0].saldo, 30);
});

Deno.test("semanas diferentes têm orçamentos separados", () => {
  const prox: Candidata = { ...quina, slug: "megasena", preco: 6, data_sorteio: "2026-12-22" };
  const p = planejar([quina, prox], 100, { [semanaDe("2026-12-15")]: 100 }, "ev", 0.85, 1);
  assertEquals(p.n.quina ?? 0, 0);
  assertEquals(p.n.megasena, 16);
});

const mega = { slug: "megasena", tipo: "padrao", universo: 60, k_sorteio: 6, k_aposta: 6, preco: 6, p_jackpot: 1 / 50063860, min_premio: 4 };
const rateioMega = [{ label: "6 acertos", winners: 0, value: 0 }, { label: "5 acertos", winners: 38, value: 23349.62 }, { label: "4 acertos", winners: 2382, value: 532.13 }];

Deno.test("Mega da Virada: prêmio não acumula, retorno do principal = 70% do prêmio / apostas", () => {
  assert(ehVirada("megasena", "2026-12-31") && !ehVirada("megasena", "2026-12-30") && !ehVirada("quina", "2026-12-31"));
  assert(ehVirada("megasena", "2027-01-01") && !ehVirada("quina", "2027-01-01") && !ehVirada("megasena", "2027-01-02"));
  const ev = calcularEV(mega, 1.09e9, rateioMega, { virada: true });
  // 0,7 × razão prêmio/arrecadação (0,357) ≈ 0,25 por R$ 1 só no principal
  assertAlmostEquals(ev.ev_por_real!, 0.7 * 0.357, 1e-6);
  assert(ev.ev_conservador! > 0.25 && ev.ev_conservador! < 0.4, String(ev.ev_conservador));
  assertEquals(ev.detalhes.virada, true);
});

Deno.test("volume de apostas vem do arrecadado quando a Caixa informa", () => {
  const ev = calcularEV(mega, 12e6, rateioMega, { arrecadado: 28946130 });
  assertEquals(ev.detalhes.fonte_volume, "arrecadado");
  assertEquals(ev.apostas_estimadas, Math.round(28946130 / 6));
});

Deno.test("faixas secundárias usam a mediana, não o último concurso", () => {
  const hist = Array.from({ length: 9 }, (_, i) => [{ label: "4 acertos", winners: 1, value: 500 + i }]);
  const fora = [{ label: "6 acertos", winners: 0, value: 0 }, { label: "4 acertos", winners: 1, value: 5000 }];
  const a = calcularEV(mega, 0, fora, { historico: hist });
  const b = calcularEV(mega, 0, fora, {});
  assert(a.detalhes.ev_faixas_secundarias < b.detalhes.ev_faixas_secundarias / 5);
});

Deno.test("régua exata: bilhetes ao acaso ficam em torno de zero", () => {
  let s = 7;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const draws = Array.from({ length: 3000 }, (_, i) => ({ concurso: i + 1, dezenas: amostra(60, 6, rnd).map((x) => x + 1).sort((a, b) => a - b), dezenas_2: null, trevos: null, rateio: rateioMega }));
  const preds = draws.map((d) => ({ concurso_alvo: d.concurso, estrategia: "aleatorio", dezenas: amostra(60, 6, rnd).map((x) => x + 1), trevos: null }));
  const [l] = agregarRetorno(mega as any, draws, preds, "backtest");
  assertAlmostEquals(l.esperado_por_real, esperadoAcaso(mega as any, rateioMega)!, 1e-12);
  assert(Math.abs(l.z!) < 4, `z=${l.z}`);
});

Deno.test("régua exata: estratégia sem nenhum prêmio em 3000 concursos não vira z absurdo", () => {
  // Mega: ~1,3 quadra esperada em 3000 bilhetes. Zero prêmios é comum e não pode parecer um desastre estatístico.
  const draws = Array.from({ length: 3000 }, (_, i) => ({ concurso: i + 1, dezenas: [1, 2, 3, 4, 5, 6], dezenas_2: null, trevos: null, rateio: rateioMega }));
  const preds = draws.map((d) => ({ concurso_alvo: d.concurso, estrategia: "x", dezenas: [55, 56, 57, 58, 59, 60], trevos: null }));
  const [l] = agregarRetorno(mega as any, draws, preds, "backtest");
  assertEquals(l.retorno_por_real, 0);
  assert(l.z! > -4 && l.z! < 0, `z=${l.z}`);
});

const jsonCaixa = {
  acumulado: true, dataApuracao: "10/12/2026", dataProximoConcurso: "13/12/2026", dezenasSorteadasOrdemSorteio: ["12", "08", "60", "33", "37", "39"],
  indicadorConcursoEspecial: 1, listaDezenas: ["08", "12", "33", "37", "39", "60"], listaDezenasSegundoSorteio: null,
  listaRateioPremio: [{ descricaoFaixa: "6 acertos", faixa: 1, numeroDeGanhadores: 0, valorPremio: 0 }],
  nomeTimeCoracaoMesSorte: "\u0000\u0000", numero: 3097, numeroConcursoProximo: 3098, valorArrecadado: 28946130.0,
  valorAcumuladoConcursoEspecial: 179538429.28, valorEstimadoProximoConcurso: 12000000.0,
};

Deno.test("deApi guarda arrecadado, reserva da Virada e indicador especial", () => {
  const c = deApi("megasena", jsonCaixa, "teste");
  assertEquals(c.concurso, 3097);
  assertEquals(c.valor_arrecadado, 28946130);
  assertEquals(c.valor_acumulado_especial, 179538429.28);
  assertEquals(c.concurso_especial, false);
  assertEquals(c.data_proximo, "2026-12-13");
});

Deno.test("cascata: ponte com 403 cai para o Firecrawl só nos caminhos permitidos", async () => {
  const orig = globalThis.fetch;
  const chamadas: string[] = [];
  globalThis.fetch = ((url: any, init?: any) => {
    const u = String(url);
    chamadas.push(u);
    if (u.startsWith("https://ponte")) return Promise.resolve(new Response(JSON.stringify({ results: { megasena: { status: 403 }, quina: { status: 403 } } })));
    if (u.includes("guidi")) return Promise.resolve(new Response("bloqueado", { status: 403 }));
    const alvo = JSON.parse(init.body).url as string;
    return Promise.resolve(new Response(JSON.stringify({ success: true, data: { rawHtml: JSON.stringify({ ...jsonCaixa, alvo }), metadata: { statusCode: 200 } } })));
  }) as typeof fetch;
  try {
    const r = await buscarCaixa({ relay_url: "https://ponte.exemplo/exec", relay_token: "x", firecrawl_key: "k", espelho2_desligado: "1" }, ["megasena", "quina"], ["megasena"]);
    assertEquals(r.megasena.status, 200);
    assertEquals(r.megasena.fonte, "firecrawl");
    assertEquals(r.quina.status, 403);
    assertEquals(chamadas.filter((c) => c.includes("firecrawl")).length, 1);
    const sem = await buscarCaixa({ relay_url: "https://ponte.exemplo/exec", relay_token: "x", espelho2_desligado: "1" }, ["megasena"]);
    assertEquals(sem.megasena.status, 403); // sem chave, sem reserva
  } finally {
    globalThis.fetch = orig;
  }
});

Deno.test("cascata: espelho guidi (grátis) vem antes do Firecrawl e é conferido", async () => {
  const orig = globalThis.fetch;
  const chamadas: string[] = [];
  globalThis.fetch = ((url: any) => {
    const u = String(url);
    chamadas.push(u);
    if (u.startsWith("https://ponte")) return Promise.resolve(new Response(JSON.stringify({ results: {} })));
    if (u.endsWith("/megasena/ultimo")) return Promise.resolve(new Response(JSON.stringify(jsonCaixa)));
    if (u.endsWith("/megasena/3000")) return Promise.resolve(new Response(JSON.stringify(jsonCaixa))); // veio 3097: rejeitar
    return Promise.resolve(new Response(JSON.stringify({ success: true, data: { rawHtml: JSON.stringify({ ...jsonCaixa, numero: 3000 }), metadata: { statusCode: 200 } } })));
  }) as typeof fetch;
  try {
    const r = await buscarCaixa({ relay_url: "https://ponte.exemplo/exec", relay_token: "x", firecrawl_key: "k", espelho2_desligado: "1" }, ["megasena", "megasena/3000"]);
    assertEquals(r.megasena.fonte, "guidi");
    assertEquals(r.megasena.data.numero, 3097);
    assertEquals(r["megasena/3000"].fonte, "firecrawl"); // guidi devolveu outro concurso
    assertEquals(chamadas.filter((c) => c.includes("firecrawl")).length, 1);
    const off = await buscarCaixa({ relay_url: "https://ponte.exemplo/exec", relay_token: "x", guidi_desligado: "1", espelho2_desligado: "1" }, ["megasena"]);
    assertEquals(off.megasena.status, 0);
  } finally {
    globalThis.fetch = orig;
  }
});

Deno.test("saúde: devidas e atrasadas pelo relógio de Brasília", () => {
  const prox = [
    { modalidade: "megasena", proximo_concurso: 3092, data_proximo: "2026-11-29" },
    { modalidade: "quina", proximo_concurso: 7200, data_proximo: "2026-12-11" },
    { modalidade: "lotofacil", proximo_concurso: 3860, data_proximo: "2026-12-12" },
  ];
  const t = new Date("2026-12-11T22:00:00-03:00").getTime(); // sexta, 22h
  assertEquals(devidas(prox, t).map((p) => p.modalidade), ["megasena", "quina"]);
  assertEquals(atrasadas(prox, t).map((p) => p.modalidade), ["megasena"]);
  const manha = new Date("2026-12-12T10:00:00-03:00").getTime();
  assertEquals(atrasadas(prox, manha).map((p) => p.modalidade), ["megasena", "quina"]);
});

Deno.test("avisos: Telegram entrega mesmo quando o ntfy grátis devolve 429", async () => {
  const { avisar, temCanal } = await import("../supabase/functions/loto/recomendar.ts");
  const orig = globalThis.fetch;
  const chamadas: { url: string; body: any }[] = [];
  globalThis.fetch = ((url: any, init?: any) => {
    const u = String(url);
    chamadas.push({ url: u, body: JSON.parse(init.body) });
    if (u.startsWith("https://api.telegram.org/")) return Promise.resolve(new Response(JSON.stringify({ ok: true })));
    return Promise.resolve(new Response("daily message quota reached", { status: 429 }));
  }) as typeof fetch;
  try {
    const cfg = { telegram_token: "123:abc", telegram_chat_id: "42", pref_ntfy_topico: "t", site_url: "https://s" };
    assert(temCanal(cfg));
    assert(await avisar(cfg, "Título", "Corpo", ["x"]));
    const tg = chamadas.find((c) => c.url.includes("telegram"))!;
    assertEquals(tg.url, "https://api.telegram.org/bot123:abc/sendMessage");
    assertEquals(tg.body.chat_id, "42");
    assert(tg.body.text.startsWith("Título\n\nCorpo"));
    assertEquals(await avisar({ pref_ntfy_topico: "t" }, "a", "b", []), false); // só ntfy com 429
    assert(!temCanal({ telegram_token: "123:abc" })); // sem chat_id não conta
  } finally {
    globalThis.fetch = orig;
  }
});

// Segundo espelho (loteriascaixa-api): formato próprio convertido para o da Caixa. Amostras reais de 22/12/2026,
// comparadas com as mesmas linhas gravadas a partir da API da Caixa.
Deno.test("espelho2: Dupla Sena separa os dois sorteios como a Caixa", () => {
  const d = {
    loteria: "duplasena", concurso: 3047, data: "21/12/2026", concursoEspecial: false,
    dezenasOrdemSorteio: ["25", "32", "16", "34", "19", "38", "38", "32", "36", "09", "34", "15"],
    dezenas: ["16", "19", "25", "32", "34", "38", "09", "15", "32", "34", "36", "38"], trevos: [], timeCoracao: null, mesSorte: null,
    premiacoes: [{ descricao: "6 acertos", faixa: 1, ganhadores: 0, valorPremio: 0 }, { descricao: "5 acertos", faixa: 2, ganhadores: 15, valorPremio: 2897.89 }],
    acumulou: true, proximoConcurso: 3048, dataProximoConcurso: "23/12/2026", valorArrecadado: 1489863.0,
    valorAcumuladoConcursoEspecial: 1.27130697e7, valorAcumuladoProximoConcurso: 695953.14, valorEstimadoProximoConcurso: 850000.0,
  };
  const c = deApi("duplasena", espelho2ParaCaixa("duplasena", d), "teste");
  assertEquals(c.concurso, 3047);
  assertEquals(c.data, "2026-12-21");
  assertEquals(c.dezenas, [16, 19, 25, 32, 34, 38]);
  assertEquals(c.dezenas_2, [9, 15, 32, 34, 36, 38]);
  assertEquals(c.dezenas_ordem, [25, 32, 16, 34, 19, 38, 38, 32, 36, 9, 34, 15]);
  assertEquals(c.rateio?.[1], { label: "5 acertos", winners: 15, value: 2897.89 });
  assertEquals(c.data_proximo, "2026-12-23");
  assertEquals(c.concurso_proximo, 3048);
  assertEquals(c.concurso_especial, false);
  assertEquals(c.acumulado, true);
});

Deno.test("espelho2: +Milionária com trevos e Super Sete em ordem de coluna", () => {
  const mm = deApi("maismilionaria", espelho2ParaCaixa("maismilionaria", {
    loteria: "maismilionaria", concurso: 417, data: "18/12/2026", dezenasOrdemSorteio: ["33", "19", "32", "49", "39", "02", "01", "06"],
    dezenas: ["02", "19", "32", "33", "39", "49"], trevos: ["1", "6"], premiacoes: [], acumulou: true,
  }), "teste");
  assertEquals(mm.dezenas, [2, 19, 32, 33, 39, 49]);
  assertEquals(mm.trevos, [1, 6]);
  assertEquals(mm.dezenas_ordem, [33, 19, 32, 49, 39, 2, 1, 6]);
  const s7 = deApi("supersete", espelho2ParaCaixa("supersete", {
    loteria: "supersete", concurso: 937, data: "21/12/2026", dezenasOrdemSorteio: ["2", "1", "2", "3", "7", "5", "3"],
    dezenas: ["2", "1", "2", "3", "7", "5", "3"], trevos: [], premiacoes: [{ descricao: "7 acertos", faixa: 1, ganhadores: 0, valorPremio: 0 }],
    acumulou: true, proximoConcurso: 938, dataProximoConcurso: "23/12/2026", valorEstimadoProximoConcurso: 1850000.0,
  }), "teste");
  assertEquals(s7.dezenas, [2, 1, 2, 3, 7, 5, 3]);
  assertEquals(s7.concurso_proximo, 938);
  assertEquals(s7.valor_estimado_proximo, 1850000);
});

Deno.test("espelho2: rejeita resposta vazia ou de outra loteria", () => {
  assertEquals(espelho2ParaCaixa("supersete", null), null);
  assertEquals(espelho2ParaCaixa("supersete", { loteria: "quina", concurso: 1, data: "01/01/2026", dezenas: ["1"] }), null);
  assertEquals(espelho2ParaCaixa("supersete", { loteria: "supersete", concurso: 1, data: "01/01/2026", dezenas: [] }), null);
});

// Fica por último: o 429 do guidi pausa o espelho por 60 s no estado do módulo.
Deno.test("cascata: depois de um 429 do guidi, o resto vai direto ao segundo espelho", async () => {
  const orig = globalThis.fetch;
  const chamadas: string[] = [];
  globalThis.fetch = ((url: any) => {
    const u = String(url);
    chamadas.push(u);
    if (u.startsWith("https://ponte")) return Promise.resolve(new Response(JSON.stringify({ results: {} })));
    if (u.includes("guidi")) return Promise.resolve(new Response("calma", { status: 429 }));
    if (u.endsWith("/api/supersete/latest")) {
      return Promise.resolve(new Response(JSON.stringify({ loteria: "supersete", concurso: 937, data: "21/12/2026", dezenas: ["2", "1", "2", "3", "7", "5", "3"] })));
    }
    if (u.endsWith("/api/quina/latest")) {
      return Promise.resolve(new Response(JSON.stringify({ loteria: "quina", concurso: 7192, data: "21/12/2026", dezenas: ["1", "2", "3", "4", "5"] })));
    }
    return Promise.resolve(new Response("x", { status: 500 }));
  }) as typeof fetch;
  try {
    const r = await buscarCaixa({ relay_url: "https://ponte.exemplo/exec", relay_token: "x" }, ["supersete", "quina"]);
    assertEquals(r.supersete.fonte, "espelho2");
    assertEquals(r.supersete.data.numero, 937);
    assertEquals(r.quina.fonte, "espelho2");
    assertEquals(chamadas.filter((c) => c.includes("guidi")).length, 1); // não insiste depois do 429
  } finally {
    globalThis.fetch = orig;
  }
});

Deno.test("cascata: com o prazo quase no fim, nenhuma fonte nova é consultada", async () => {
  const orig = globalThis.fetch;
  const chamadas: string[] = [];
  globalThis.fetch = ((url: any) => {
    chamadas.push(String(url));
    return Promise.resolve(new Response(JSON.stringify({ results: {} })));
  }) as typeof fetch;
  try {
    const r = await buscarCaixa({ relay_url: "https://ponte.exemplo/exec", relay_token: "x", firecrawl_key: "k" }, ["supersete"], undefined, Date.now() + 500);
    assertEquals(chamadas.length, 0);
    assertEquals(r.supersete.status, 0);
    assert(r.supersete.erro!.includes("sem tempo"), r.supersete.erro);
  } finally {
    globalThis.fetch = orig;
  }
});

Deno.test("Virada sorteada em 1º/01: prazo conta da véspera (apostas fecham em 31/12)", async () => {
  const { prazoDe } = await import("../supabase/functions/loto/recomendar.ts");
  assertEquals(prazoDe("2027-01-01", "megasena").toISOString(), "2026-12-31T11:00:00.000Z");
  assertEquals(prazoDe("2027-01-01", "quina").toISOString(), "2027-01-01T11:00:00.000Z");
  assertEquals(prazoDe("2026-12-31", "megasena").toISOString(), "2026-12-31T11:00:00.000Z");
});

Deno.test("Virada de R$ 1 bi em 1º/01 não vira oportunidade", () => {
  const m = { slug: "megasena", tipo: "padrao", universo: 60, k_sorteio: 6, k_aposta: 6, preco: 6, p_jackpot: 1 / 50063860 };
  const ev = calcularEV(m, 1e9, [{ label: "6 acertos", winners: 0, value: 0 }, { label: "5 acertos", winners: 30, value: 50000 }, { label: "4 acertos", winners: 2000, value: 1000 }],
    { arrecadado: 36e6, virada: ehVirada("megasena", "2027-01-01") });
  assert(ev.ev_conservador! < 0.5, `retorno ${ev.ev_conservador}`);
});
