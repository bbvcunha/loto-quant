// Função única "loto": coleta, importação, previsões e EV.
// Chamada pelo pg_cron (cabeçalho x-loto-key) — ver migration de agendamento.
import { createClient } from "npm:@supabase/supabase-js@2";
import { relay, deApi, deLinhaPlanilha, buscarCaixa, type Concurso } from "./caixa.ts";
import { atrasadas, avisarUmaVez, devidas, type Proximo } from "./saude.ts";
import { caminhar, VERSAO, type Mod, type Draw } from "./motor.ts";
import { calcularEV, ehVirada } from "./ev.ts";
import { recomendar, avisar } from "./recomendar.ts";
import { calibrar } from "./calibracao.ts";
import { retornoExato } from "./retorno.ts";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

async function cfg(): Promise<Record<string, string>> {
  const { data, error } = await sb.rpc("loto_config");
  if (error) throw error;
  return data as Record<string, string>;
}

async function upsertConcursos(rows: Concurso[], sobrescrever: boolean) {
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500).map((r) => ({ ...r, atualizado_em: new Date().toISOString() }));
    const { error } = await sb.from("concursos").upsert(chunk, {
      onConflict: "modalidade,concurso",
      ignoreDuplicates: !sobrescrever,
    });
    if (error) throw error;
  }
}

async function todos<T>(q: () => any, page = 1000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await q().range(from, from + page - 1);
    if (error) throw error;
    out.push(...data);
    if (data.length < page) break;
  }
  return out;
}

// ---------- SYNC: últimos resultados + preenchimento de lacunas ----------
// Retorna `_ok=false` quando alguma fonte falhou, para a execução não aparecer como sucesso.
async function sync() {
  const t0 = Date.now();
  const c = await cfg();
  // Limite de tempo da coleta: a Edge Function tem 150 s de relógio; sobra folga para gravar e avisar.
  const prazo = t0 + Math.max(10_000, Number(c.sync_orcamento_ms ?? 110_000));
  const { data: mods } = await sb.from("modalidades").select("slug").order("ordem");
  const slugs = mods!.map((m: any) => m.slug);
  const { data: prox } = await sb.from("v_proximos").select("modalidade,proximo_concurso,data_proximo");
  const devidasAgora = new Set(devidas((prox ?? []) as Proximo[]).map((p) => p.modalidade));
  const atrasadasAgora = new Set(atrasadas((prox ?? []) as Proximo[]).map((p) => p.modalidade));
  // Os espelhos têm limite por rajada: quem está atrasado ou com resultado devido vai primeiro (antes, a Super Sete,
  // última na ordem, nunca chegava a ser consultada).
  const peso = (s: string) => (atrasadasAgora.has(s) ? 0 : devidasAgora.has(s) ? 1 : 2);
  const fila = [...slugs].sort((a: string, b: string) => peso(a) - peso(b));
  // A ponte (gratuita) consulta as 9; a reserva paga (Firecrawl) só as que têm resultado devido.
  const r = await buscarCaixa(c, fila, fila.filter((s: string) => devidasAgora.has(s)), prazo);
  const novos: Concurso[] = [];
  const resumo: Record<string, unknown> = {};
  const falhas: string[] = [];
  const faltantes: string[] = [];
  for (const s of slugs) {
    const res = r[s];
    if (res?.status !== 200) { resumo[s] = { erro: res?.status ?? "sem resposta", detalhe: res?.erro }; falhas.push(s); continue; }
    const cc = deApi(s, res.data, `caixa:api/${s}${res.fonte && res.fonte !== "ponte" ? "+" + res.fonte : ""}`);
    novos.push(cc);
    resumo[s] = res.fonte === "ponte" ? cc.concurso : { concurso: cc.concurso, fonte: res.fonte };
    const { data: falt } = await sb.rpc("concursos_faltantes", { p_mod: s, p_ate: cc.concurso, p_limite: 25 });
    for (const n of (falt ?? []) as number[]) if (n !== cc.concurso) faltantes.push(`${s}/${n}`);
  }
  await upsertConcursos(novos, true);
  let preenchidos = 0;
  for (let i = 0; i < Math.min(faltantes.length, 120); i += 40) {
    if (Date.now() > prazo - 5000) break;
    const lote = faltantes.slice(i, i + 40);
    const rr = await buscarCaixa(c, lote, lote.slice(0, 6), prazo);
    const linhas: Concurso[] = [];
    for (const p of lote) {
      const x = rr[p];
      if (x?.status === 200) linhas.push(deApi(p.split("/")[0], x.data, `caixa:api/${p}${x.fonte && x.fonte !== "ponte" ? "+" + x.fonte : ""}`));
    }
    await upsertConcursos(linhas, true);
    preenchidos += linhas.length;
  }
  // Alarme: resultado que já deveria estar na base e não está (consulta depois da gravação acima).
  const { data: prox2 } = await sb.from("v_proximos").select("modalidade,proximo_concurso,data_proximo");
  const atras = atrasadas((prox2 ?? []) as Proximo[]);
  let alarme: string | null = null;
  if (atras.length) {
    const lista = atras.map((a) => `${a.modalidade} ${a.proximo_concurso} (${a.data_proximo})`).join(", ");
    alarme = await avisarUmaVez(sb, "coleta_parada", 24, () => avisar(c, "Loto Quant parado: resultados atrasados",
      `Não consegui buscar os resultados de: ${lista}. Fontes: ${falhas.length ? "falharam (" + falhas.join(", ") + ")" : "responderam sem o concurso novo"}. ` +
      `As indicações ficam suspensas até a coleta voltar. Veja a página Sistema.`, ["warning"], 4));
  }
  return {
    _ok: falhas.length === 0 && atras.length === 0,
    ultimos: resumo, falhas, atrasadas: atras.map((a) => a.modalidade), alarme,
    lacunas_preenchidas: preenchidos, lacunas_pendentes: Math.max(0, faltantes.length - preenchidos),
    sem_tempo: Date.now() >= prazo - 2000,
  };
}

// ---------- IMPORTAR: histórico da planilha (aba inteira) ----------
async function importar(slug: string) {
  const c = await cfg();
  const { data: m } = await sb.from("modalidades").select("aba_planilha").eq("slug", slug).single();
  let offset = 0, total = 0, inseridos = 0;
  do {
    const r = await relay(c.relay_url, c.relay_token, { action: "sheet", name: m!.aba_planilha, offset: String(offset), limit: "4000" });
    total = r.total;
    const rows = (r.rows as string[][]).map((row) => deLinhaPlanilha(slug, r.header, row)).filter(Boolean) as Concurso[];
    await upsertConcursos(rows, false);
    inseridos += rows.length;
    offset += 4000;
  } while (offset < total);
  return { slug, linhas_planilha: total, processadas: inseridos };
}

// ---------- PREVER: previsão ao vivo + backtest incremental + EV ----------
async function prever(slug: string, refazerBacktest = false) {
  const { data: mod } = await sb.from("modalidades").select("*").eq("slug", slug).single();
  const draws = await todos<Draw>(() =>
    sb.from("concursos").select("concurso,dezenas,trevos").eq("modalidade", slug).order("concurso"));
  const { data: prox } = await sb.from("v_proximos").select("*").eq("modalidade", slug).maybeSingle();
  if (!prox || draws.length === 0) return { slug, aviso: "sem dados" };

  let emitirDesde = Infinity;
  if (refazerBacktest) emitirDesde = 0;
  else {
    const { data: ult } = await sb.from("previsoes").select("concurso_alvo").eq("modalidade", slug)
      .eq("origem", "backtest").order("concurso_alvo", { ascending: false }).limit(1);
    emitirDesde = ult?.length ? ult[0].concurso_alvo + 1 : 0;
  }

  // Só grava "ao vivo" se ainda estivermos antes do sorteio alvo (20h de Brasília)
  const alvo = prox.proximo_concurso as number;
  const corte = prox.data_proximo ? new Date(`${prox.data_proximo}T20:00:00-03:00`) : null;
  const antesDoSorteio = !corte || Date.now() < corte.getTime();

  const LOTE = 1200;
  const emitirAte = emitirDesde + LOTE - 1;
  const ultimoConc = draws[draws.length - 1].concurso;
  const loteFinal = emitirAte >= ultimoConc;
  // A previsão ao vivo só é gerada quando o backtest já está em dia (estado completo).
  const { backtest, aoVivo } = caminhar(mod as Mod, draws, emitirDesde, antesDoSorteio && loteFinal ? alvo : null, emitirAte);

  for (let i = 0; i < backtest.length; i += 1000) {
    const chunk = backtest.slice(i, i + 1000).map((p) => ({ ...p, origem: "backtest", versao_motor: VERSAO }));
    const { error } = await sb.from("previsoes").upsert(chunk, { onConflict: "modalidade,concurso_alvo,estrategia,origem" });
    if (error) throw error;
  }
  let gravadasAoVivo = 0;
  if (aoVivo.length) {
    // Registro congelado: nunca sobrescreve uma previsão ao vivo já gravada.
    const { data, error } = await sb.from("previsoes")
      .upsert(aoVivo.map((p) => ({ ...p, origem: "ao_vivo", versao_motor: VERSAO })), {
        onConflict: "modalidade,concurso_alvo,estrategia,origem", ignoreDuplicates: true,
      }).select("id");
    if (error) throw error;
    gravadasAoVivo = data?.length ?? 0;
  }

  // EV do próximo concurso
  const { data: recentes } = await sb.from("concursos").select("rateio,valor_estimado_proximo,valor_arrecadado")
    .eq("modalidade", slug).order("concurso", { ascending: false }).limit(50);
  const ultimo = recentes?.[0];
  // Prêmio em jogo no último sorteio = estimativa publicada no concurso anterior a ele
  const premioUltimoSorteio = Number(recentes?.[1]?.valor_estimado_proximo ?? 0);
  const premioAlvo = Number(ultimo?.valor_estimado_proximo ?? 0);
  // Elasticidade das vendas ao prêmio, estimada em calibracao.ts (só vale se significativa; senão, proporcional = 1)
  const { data: cal } = await sb.from("popularidade_modelo").select("elasticidade,elasticidade_ok").eq("modalidade", slug).maybeSingle();
  const elast = cal?.elasticidade_ok ? Number(cal.elasticidade) : 1;
  const fatorVendas = premioUltimoSorteio > 0 && premioAlvo > 0 ? Math.min(10, Math.max(1, Math.pow(premioAlvo / premioUltimoSorteio, elast))) : 1;
  // Mega da Virada (31/12): o prêmio principal não acumula; o volume de apostas é de outra escala.
  const virada = ehVirada(slug, prox.data_proximo);
  const ev = calcularEV(mod as any, ultimo?.valor_estimado_proximo ?? null, ultimo?.rateio ?? null, {
    fatorVendas, arrecadado: virada ? null : Number(ultimo?.valor_arrecadado ?? 0) || null,
    historico: (recentes ?? []).map((r: any) => r.rateio), virada,
  });
  await sb.from("ev_snapshots").upsert({
    modalidade: slug, concurso_alvo: alvo, data_sorteio: prox.data_proximo,
    premio_estimado: ultimo?.valor_estimado_proximo ?? null, ...ev, calculado_em: new Date().toISOString(),
  }, { onConflict: "modalidade,concurso_alvo" });

  return { slug, alvo, antes_do_sorteio: antesDoSorteio, ao_vivo_novas: gravadasAoVivo, backtest_gravadas: backtest.length, backtest_completo: loteFinal };
}

Deno.serve(async (req) => {
  const t0 = Date.now();
  let acao = "?";
  try {
    const c = await cfg();
    if (req.headers.get("x-loto-key") !== c.cron_key) return new Response("unauthorized", { status: 401 });
    const body = req.method === "POST" ? await req.json().catch(() => ({})) : {};
    const u = new URL(req.url);
    acao = body.acao ?? u.searchParams.get("acao") ?? "sync";
    const mod = body.modalidade ?? u.searchParams.get("modalidade");
    let resumo: unknown;
    if (acao === "sync") resumo = await sync();
    else if (acao === "importar") resumo = await importar(mod);
    else if (acao === "prever") resumo = await prever(mod, !!body.refazer);
    else if (acao === "recomendar") resumo = await recomendar(sb, c);
    else if (acao === "calibrar") resumo = await calibrar(sb, mod);
    else if (acao === "aviso_teste") {
      const enviado = await avisar(c, "Loto Quant: teste de aviso", "Se você recebeu isto, os avisos estão funcionando: oportunidades, resumo semanal e alarmes do sistema.", ["white_check_mark"], 3);
      resumo = { enviado, telegram: !!(c.telegram_token && c.telegram_chat_id), ntfy: !!c.pref_ntfy_topico, _ok: enviado };
    }
    else if (acao === "retorno") resumo = await retornoExato(sb, mod);
    else if (acao === "ping") resumo = await relay(c.relay_url, c.relay_token, { action: "ping" });
    else throw new Error("ação desconhecida");
    // Uma rotina pode terminar sem exceção e ainda assim ter falhado em parte (`_ok: false`).
    const ok = (resumo as any)?._ok !== false;
    await sb.from("execucoes").insert({ acao: `${acao}${mod ? ":" + mod : ""}`, ok, resumo, duracao_ms: Date.now() - t0 });
    return Response.json({ ok, resumo }, { status: ok ? 200 : 207 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : JSON.stringify(e);
    await sb.from("execucoes").insert({ acao, ok: false, resumo: { erro: msg }, duracao_ms: Date.now() - t0 });
    return Response.json({ ok: false, erro: msg }, { status: 500 });
  }
});
