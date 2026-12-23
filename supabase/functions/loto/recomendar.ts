// Otimizador de carteira + avisos + conferência das apostas indicadas.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { gerarBilhetes, type Mod } from "./motor.ts";
import { conferir } from "./premios.ts";
import { ehVirada } from "./ev.ts";
import { OBJETIVOS, pAlgumCarteira, pAlgumFormula, planejar, semanaDe, simularCobertura, type Candidata, type Objetivo } from "./portfolio.ts";
import { agoraBRT, atrasadas, avisarUmaVez, type Proximo } from "./saude.ts";

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBR = (s: string | null) => (s ? s.split("-").reverse().join("/") : "—");

/** Há algum canal de aviso configurado (Telegram ou ntfy)? */
export const temCanal = (cfg: Record<string, string>) => !!((cfg.telegram_token && cfg.telegram_chat_id) || cfg.pref_ntfy_topico);

// Telegram: limite por bot (não pelo IP compartilhado do Supabase, que esgota a cota grátis do ntfy).
async function viaTelegram(cfg: Record<string, string>, titulo: string, mensagem: string) {
  const texto = `${titulo}\n\n${mensagem}${cfg.site_url ? `\n\n${cfg.site_url}` : ""}`.slice(0, 4000);
  const r = await fetch(`https://api.telegram.org/bot${cfg.telegram_token}/sendMessage`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: cfg.telegram_chat_id, text: texto, disable_web_page_preview: true }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (!r?.ok) console.error("telegram falhou", r?.status);
  return !!r?.ok;
}

async function viaNtfy(cfg: Record<string, string>, titulo: string, mensagem: string, tags: string[], prioridade: number) {
  const r = await fetch("https://ntfy.sh", {
    method: "POST",
    // Conta grátis do ntfy conta mensagens por IP (compartilhado no Supabase): só é confiável com plano pago.
    headers: { "content-type": "application/json", ...(cfg.ntfy_token ? { authorization: `Bearer ${cfg.ntfy_token}` } : {}) },
    body: JSON.stringify({ topic: cfg.pref_ntfy_topico, title: titulo, message: mensagem, tags, priority: prioridade, click: cfg.site_url }),
    signal: AbortSignal.timeout(10000),
  }).catch(() => null);
  if (!r?.ok) console.error("ntfy falhou", r?.status);
  return !!r?.ok;
}

/** Envia por todos os canais configurados; vale como enviado se ao menos um entregou. */
export async function avisar(cfg: Record<string, string>, titulo: string, mensagem: string, tags: string[], prioridade = 4) {
  let ok = false;
  if (cfg.telegram_token && cfg.telegram_chat_id) ok = (await viaTelegram(cfg, titulo, mensagem)) || ok;
  if (cfg.pref_ntfy_topico) ok = (await viaNtfy(cfg, titulo, mensagem, tags, prioridade)) || ok;
  return ok;
}

// Confere as recomendações cujo sorteio já tem resultado
async function avaliar(sb: SupabaseClient, cfg: Record<string, string>) {
  const { data: pend } = await sb.from("recomendacoes").select("*").is("avaliado_em", null);
  let n = 0;
  for (const rec of pend ?? []) {
    const { data: res } = await sb.from("concursos").select("dezenas,dezenas_2,trevos,rateio")
      .eq("modalidade", rec.modalidade).eq("concurso", rec.concurso_alvo).maybeSingle();
    if (!res) continue;
    const { data: m } = await sb.from("modalidades").select("nome,min_premio,k_sorteio").eq("slug", rec.modalidade).single();
    const resultado = (rec.bilhetes as any[]).map((b) => conferir(rec.modalidade, b, res as any, m!.min_premio, m!.k_sorteio));
    const premio = resultado.reduce((a, r) => a + r.premio, 0);
    const jackpot = resultado.some((r) => r.jackpot);
    // Parte indicada na carteira: os n_carteira primeiros bilhetes
    const nc = rec.n_carteira == null ? null : Number(rec.n_carteira);
    const premioCarteira = nc == null ? null : resultado.slice(0, nc).reduce((a, r) => a + r.premio, 0);
    const jackpotCarteira = nc == null ? jackpot : resultado.slice(0, nc).some((r) => r.jackpot);
    await sb.from("recomendacoes").update({ resultado, premio_total: premio, premio_carteira: premioCarteira, jackpot, avaliado_em: new Date().toISOString() }).eq("id", rec.id);
    n++;
    // Só avisa quando o bilhete premiado fazia parte da carteira indicada (n_carteira > 0)
    const emCarteira = nc != null ? nc > 0 : !!rec.jogar;
    const premioAviso = premioCarteira ?? premio;
    if (rec.ativa && emCarteira && (premioAviso > 0 || jackpotCarteira)) {
      const melhores = Math.max(...resultado.slice(0, nc ?? resultado.length).map((r) => r.acertos));
      await avisar(cfg, jackpotCarteira ? `PRÊMIO MÁXIMO! ${m!.nome} ${rec.concurso_alvo}` : `Bilhete premiado — ${m!.nome} ${rec.concurso_alvo}`,
        `${jackpotCarteira ? "Um bilhete indicado acertou o prêmio principal! " : ""}Prêmios: ${brl(premioAviso)} (melhor bilhete: ${melhores} acertos). Custo da parte indicada: ${brl(Number(rec.custo_carteira ?? rec.custo))}.`,
        jackpotCarteira ? ["rotating_light", "moneybag"] : ["tada"], 5);
    }
  }
  return n;
}

// Horário do sorteio (Brasília) e prazo de congelamento da indicação: 12h antes.
const HORA_SORTEIO = 20;
const ANTECEDENCIA_H = 12;
// Virada sorteada em 1º/01: as apostas fecham às 22h de 31/12, então o prazo conta a partir da véspera.
export const prazoDe = (data: string, slug = "") => {
  const base = new Date(`${data}T${String(HORA_SORTEIO).padStart(2, "0")}:00:00-03:00`).getTime();
  const vespera = ehVirada(slug, data) && data.endsWith("-01-01") ? 86400e3 : 0;
  return new Date(base - vespera - ANTECEDENCIA_H * 3600e3);
};
const horaPrazo = (d: Date) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.hour}h de ${p.day}/${p.month}`;
};

export async function recomendar(sb: SupabaseClient, cfg: Record<string, string>) {
  const avaliadas = await avaliar(sb, cfg);
  const orcamento = Number(cfg.pref_orcamento ?? 100);
  // Limiar de retorno: só indica aposta (e só avisa) quando o retorno esperado conservador por R$ 1 for >= limiar.
  const minimo = Number(cfg.pref_alerta_minimo ?? 1);
  // Padrão: maior retorno esperado. Os outros objetivos trocam retorno por frequência de prêmios pequenos.
  const objetivo = (["ev", "prob", "jackpot", "equilibrado"].includes(cfg.pref_objetivo) ? cfg.pref_objetivo : "ev") as Objetivo;
  const piso = Math.min(0.99, Math.max(0.5, Number(cfg.pref_piso ?? 0.85)));

  const [{ data: mods }, { data: prox }, { data: modelos }, { data: pops }] = await Promise.all([
    sb.from("modalidades").select("*"),
    sb.from("v_proximos").select("*"),
    sb.from("popularidade_modelo").select("modalidade,usar"),
    sb.from("popularidade").select("modalidade,dezena,escore"),
  ]);
  const escoreDe = (slug: string): number[] | null => {
    if (!modelos?.find((x: any) => x.modalidade === slug)?.usar) return null;
    const rows = (pops ?? []).filter((r: any) => r.modalidade === slug);
    if (!rows.length) return null;
    const a = new Array(Math.max(...rows.map((r: any) => r.dezena)) + 1).fill(0);
    for (const r of rows) a[r.dezena] = Number(r.escore);
    return a;
  };

  const agora = Date.now();
  // Dados velhos: loterias cujo resultado já deveria estar na base. Ficam fora de qualquer indicação.
  const atras = new Set(atrasadas((prox ?? []) as Proximo[], agora).map((p) => p.modalidade));
  const candidatas: { m: any; p: any; evReal: number; evCons: number; prazo: Date }[] = [];
  const congeladas: string[] = [];
  for (const p of prox ?? []) {
    if (!p.data_proximo || atras.has(p.modalidade)) continue;
    const prazo = prazoDe(p.data_proximo, p.modalidade);
    if (agora >= prazo.getTime()) { congeladas.push(`${p.modalidade}/${p.proximo_concurso}`); continue; }
    const m = mods!.find((x: any) => x.slug === p.modalidade);
    const { data: ev } = await sb.from("ev_snapshots").select("*")
      .eq("modalidade", p.modalidade).eq("concurso_alvo", p.proximo_concurso).maybeSingle();
    if (!ev || !m) continue;
    const evReal = Number(ev.detalhes?.ev_total_por_real ?? 0);
    candidatas.push({ m, p, evReal, evCons: Number(ev.ev_conservador ?? evReal), prazo });
  }

  // Teto da rodada: o que já congelou como "apostar" na semana do sorteio é descontado do orçamento.
  const semanas = [...new Set(candidatas.map((c) => semanaDe(c.p.data_proximo)))];
  const comprometido: Record<string, number> = {};
  if (semanas.length) {
    const ini = semanas.reduce((a, b) => (a < b ? a : b));
    const { data: feitas } = await sb.from("recomendacoes").select("data_sorteio,custo_carteira,n_carteira,prazo,ativa")
      .gte("data_sorteio", ini).gt("n_carteira", 0).lte("prazo", new Date(agora).toISOString());
    for (const r of feitas ?? []) {
      if (r.ativa === false) continue;
      const s = semanaDe(String(r.data_sorteio).slice(0, 10));
      comprometido[s] = (comprometido[s] ?? 0) + Number(r.custo_carteira ?? 0);
    }
  }
  const opcoes: Candidata[] = candidatas.map((c) => ({
    slug: c.m.slug, preco: Number(c.m.preco), p_premio: Number(c.m.p_premio), p_jackpot: Number(c.m.p_jackpot), ev: c.evCons,
    data_sorteio: c.p.data_proximo,
  }));
  const plano = planejar(opcoes, orcamento, comprometido, objetivo, piso, minimo);
  const elegiveis = opcoes.filter((o) => plano.elegiveis.includes(o.slug));
  const comparativo = (Object.keys(OBJETIVOS) as Objetivo[]).map((ob) => {
    const a = ob === objetivo ? { n: plano.n, viavel: plano.viavel } : planejar(opcoes, orcamento, comprometido, ob, piso, minimo);
    let custo = 0, ev = 0, jack = 0, naoPremio = 1;
    for (const o of elegiveis) {
      const n = a.n[o.slug] ?? 0;
      custo += n * o.preco; ev += n * o.preco * o.ev; jack += n * o.p_jackpot; naoPremio *= Math.pow(1 - o.p_premio, n);
    }
    return { objetivo: ob, rotulo: OBJETIVOS[ob], custo, retorno_esperado: ev, p_algum: 1 - naoPremio, p_jackpot: jack, viavel: a.viavel };
  });

  const abertas: any[] = [];
  const linhasPlano: any[] = [];
  for (const { m, p, evReal, evCons, prazo } of candidatas) {
    const n = plano.n[m.slug] ?? 0;
    const nGen = Math.max(n, Math.min(Math.max(1, Math.floor(orcamento / Number(m.preco))), 60));
    const semente = `${m.slug}|${p.proximo_concurso}|${orcamento}`;
    const escore = escoreDe(m.slug);
    const bilhetes = gerarBilhetes(m as Mod, nGen, semente, escore);
    const nc = Math.min(n, bilhetes.length);
    const kBil = m.tipo === "colunas" ? 7 : Number(m.k_aposta);
    const R = Math.max(300, Math.min(2000, Math.floor(1.5e6 / Math.max(1, nc * kBil))));
    const pMC = nc > 0 ? simularCobertura(m as Mod, bilhetes.slice(0, nc), `${semente}|mc`, R) : 0;
    const pForm = pAlgumFormula(Number(m.p_premio), nc);
    const custoCart = nc * Number(m.preco);
    const metricas = {
      p_algum_espalhado: pMC, p_algum_aleatorio: pForm, p_jackpot: nc * Number(m.p_jackpot),
      retorno_esperado: custoCart * evCons, popularidade_usada: !!escore,
    };
    const jogar = nc > 0;
    const { data: rec, error } = await sb.from("recomendacoes").upsert({
      modalidade: m.slug, concurso_alvo: p.proximo_concurso, data_sorteio: p.data_proximo, prazo: prazo.toISOString(),
      orcamento, preco: m.preco, n_apostas: bilhetes.length, custo: bilhetes.length * Number(m.preco),
      n_carteira: nc, custo_carteira: custoCart, objetivo, metricas,
      ev_por_real: evReal, ev_conservador: evCons, jogar, bilhetes, ativa: true,
      motivo: jogar ? `indicada: retorno ≥ R$ ${minimo.toFixed(2)} por R$ 1 (${OBJETIVOS[objetivo].toLowerCase()})`
        : evCons < minimo ? `não apostar: retorno R$ ${evCons.toFixed(2)} por R$ 1, abaixo do limiar` : "fora da carteira: orçamento da rodada",
      atualizado_em: new Date().toISOString(),
    }, { onConflict: "modalidade,concurso_alvo" }).select("*").single();
    if (error) throw error;
    abertas.push({ rec, m, p, evCons, nc, custoCart, prazo });
    if (nc > 0) {
      linhasPlano.push({
        slug: m.slug, nome: m.nome, concurso: p.proximo_concurso, data_sorteio: p.data_proximo, n: nc, custo: custoCart,
        preco: Number(m.preco), ev_por_real: evCons, retorno_esperado: custoCart * evCons,
        p_algum: pMC, p_algum_aleatorio: pForm, p_jackpot: nc * Number(m.p_jackpot), popularidade_usada: !!escore,
      });
    }
  }

  const custoTotal = linhasPlano.reduce((a, l) => a + l.custo, 0);
  const retornoTotal = linhasPlano.reduce((a, l) => a + l.retorno_esperado, 0);
  await sb.from("carteira_plano").upsert({
    id: 1, objetivo, piso, orcamento, alocacao: linhasPlano,
    resumo: {
      custo: custoTotal, retorno_esperado: retornoTotal, ev_por_real: custoTotal > 0 ? retornoTotal / custoTotal : null,
      p_algum: pAlgumCarteira(linhasPlano.map((l) => l.p_algum)), p_algum_aleatorio: pAlgumCarteira(linhasPlano.map((l) => l.p_algum_aleatorio)),
      p_jackpot: linhasPlano.reduce((a, l) => a + l.p_jackpot, 0), viavel: plano.viavel, nota: plano.nota, comparativo,
      limiar: minimo, rodadas: plano.rodadas, melhor: plano.melhor, atrasadas: [...atras],
    },
    atualizado_em: new Date().toISOString(),
  }, { onConflict: "id" });

  // Destaque: a de maior retorno entre as indicações ainda abertas
  abertas.sort((a, b) => b.evCons - a.evCons);
  for (const [i, a] of abertas.entries()) {
    await sb.from("recomendacoes").update({ melhor: i === 0 }).eq("id", a.rec.id);
  }

  // Aviso de oportunidade: uma vez por loteria indicada (só existe indicação com retorno >= limiar).
  // "Oportunidade" não é "aposta segura": a chance de acertar é a mesma de sempre; o que mudou é o valor em jogo.
  const avisos: string[] = [], falhasAviso: string[] = [];
  for (const { rec, m, p, evCons, nc, custoCart, prazo } of abertas) {
    if (!(nc > 0) || evCons < minimo || rec.notificado_em) continue;
    const ok = await avisar(cfg, `Oportunidade: ${m.nome} ${p.proximo_concurso}`,
      `Sorteio ${dataBR(p.data_proximo)}. Prêmio estimado ${brl(Number(p.valor_estimado_proximo))}. ` +
      `Retorno esperado conservador: R$ ${evCons.toFixed(2).replace(".", ",")} por R$ 1 (seu limiar: R$ ${minimo.toFixed(2).replace(".", ",")}). ` +
      `Indicação: ${nc} bilhetes, ${brl(custoCart)}. A chance de ganhar continua mínima (1 em ${Math.round(1 / Number(m.p_jackpot)).toLocaleString("pt-BR")} por bilhete); ` +
      `o que mudou é que o prêmio acumulado faz cada R$ 1 valer mais em média. Fecha às ${horaPrazo(prazo)}.`,
      ["dart", "moneybag"], 5);
    if (ok) { await sb.from("recomendacoes").update({ notificado_em: new Date().toISOString() }).eq("id", rec.id); avisos.push(m.slug); }
    else falhasAviso.push(m.slug);
  }

  // Resumo semanal (segunda, a partir das 9h): prova de vida do canal de avisos, mesmo quando não há o que apostar.
  const { data: hojeD, hora } = agoraBRT(agora);
  let resumoSemanal: string | null = null;
  if (new Date(`${hojeD}T12:00:00Z`).getUTCDay() === 1 && hora >= 9 && temCanal(cfg)) {
    const top = [...abertas].sort((a, b) => b.evCons - a.evCons).slice(0, 3)
      .map((a) => `${a.m.nome} R$ ${a.evCons.toFixed(2).replace(".", ",")}`).join(" · ");
    const indicadas = linhasPlano.map((l) => l.nome).join(", ");
    resumoSemanal = await avisarUmaVez(sb, "resumo_semanal", 24 * 6, () => avisar(cfg, "Loto Quant: resumo da semana",
      (indicadas ? `Indicadas (retorno ≥ R$ ${minimo.toFixed(2).replace(".", ",")} por R$ 1): ${indicadas}. ` : `Nenhuma aposta acima do seu limiar de R$ ${minimo.toFixed(2).replace(".", ",")} por R$ 1: recomendação é não apostar. `) +
      `Melhores retornos abertos: ${top || "nenhum"}. ` + (atras.size ? `ATENÇÃO: resultados atrasados em ${[...atras].join(", ")}.` : "Coleta de resultados em dia."),
      ["calendar"], 3));
  }

  return {
    avaliadas, objetivo, piso, viavel: plano.viavel,
    carteira: linhasPlano.map((l) => `${l.slug}:${l.n}`),
    abertas: abertas.map((a) => `${a.m.slug}/${a.p.proximo_concurso}:${a.evCons.toFixed(3)}${a.nc > 0 ? "*" : ""}`),
    congeladas, avisos, falhas_aviso: falhasAviso, resumo_semanal: resumoSemanal, atrasadas: [...atras], nota: plano.nota,
    _ok: falhasAviso.length === 0,
  };
}
