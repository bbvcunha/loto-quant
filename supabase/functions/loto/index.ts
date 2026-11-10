// Função única "loto": coleta, importação, previsões e EV.
// Chamada pelo pg_cron (cabeçalho x-loto-key) — ver migration de agendamento.
import { createClient } from "npm:@supabase/supabase-js@2";
import { relay, deApi, deLinhaPlanilha, type Concurso } from "./caixa.ts";
import { caminhar, VERSAO, type Mod, type Draw } from "./motor.ts";
import { calcularEV } from "./ev.ts";
import { recomendar, avisar } from "./recomendar.ts";
import { calibrar } from "./calibracao.ts";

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
async function sync() {
  const c = await cfg();
  const { data: mods } = await sb.from("modalidades").select("slug").order("ordem");
  const slugs = mods!.map((m: any) => m.slug);
  const r = await relay(c.relay_url, c.relay_token, { action: "caixa", paths: slugs.join(",") });
  const novos: Concurso[] = [];
  const resumo: Record<string, unknown> = {};
  const faltantes: string[] = [];
  for (const s of slugs) {
    const res = r.results[s];
    if (res?.status !== 200) { resumo[s] = { erro: res?.status ?? "sem resposta" }; continue; }
    const cc = deApi(s, res.data, `caixa:api/${s}`);
    novos.push(cc);
    resumo[s] = cc.concurso;
    const { data: falt } = await sb.rpc("concursos_faltantes", { p_mod: s, p_ate: cc.concurso, p_limite: 25 });
    for (const n of (falt ?? []) as number[]) if (n !== cc.concurso) faltantes.push(`${s}/${n}`);
  }
  await upsertConcursos(novos, true);
  let preenchidos = 0;
  for (let i = 0; i < Math.min(faltantes.length, 120); i += 40) {
    const lote = faltantes.slice(i, i + 40);
    const rr = await relay(c.relay_url, c.relay_token, { action: "caixa", paths: lote.join(",") });
    const linhas: Concurso[] = [];
    for (const p of lote) {
      const x = rr.results[p];
      if (x?.status === 200) linhas.push(deApi(p.split("/")[0], x.data, `caixa:api/${p}`));
    }
    await upsertConcursos(linhas, true);
    preenchidos += linhas.length;
  }
  return { ultimos: resumo, lacunas_preenchidas: preenchidos, lacunas_pendentes: Math.max(0, faltantes.length - preenchidos) };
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
  const { data: ult2 } = await sb.from("concursos").select("rateio,valor_estimado_proximo")
    .eq("modalidade", slug).order("concurso", { ascending: false }).limit(2);
  const ultimo = ult2?.[0];
  // Prêmio em jogo no último sorteio = estimativa publicada no concurso anterior a ele
  const premioUltimoSorteio = Number(ult2?.[1]?.valor_estimado_proximo ?? 0);
  const premioAlvo = Number(ultimo?.valor_estimado_proximo ?? 0);
  // Elasticidade das vendas ao prêmio, estimada em calibracao.ts (só vale se significativa; senão, proporcional = 1)
  const { data: cal } = await sb.from("popularidade_modelo").select("elasticidade,elasticidade_ok").eq("modalidade", slug).maybeSingle();
  const elast = cal?.elasticidade_ok ? Number(cal.elasticidade) : 1;
  const fatorVendas = premioUltimoSorteio > 0 && premioAlvo > 0 ? Math.min(10, Math.max(1, Math.pow(premioAlvo / premioUltimoSorteio, elast))) : 1;
  const ev = calcularEV(mod as any, ultimo?.valor_estimado_proximo ?? null, ultimo?.rateio ?? null, fatorVendas);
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
    else if (acao === "aviso_teste") resumo = { enviado: await avisar(c, "Loto Quant: teste de aviso", "Se você recebeu isto, os avisos de aposta indicada estão funcionando.", ["white_check_mark"], 3) };
    else if (acao === "ping") resumo = await relay(c.relay_url, c.relay_token, { action: "ping" });
    else throw new Error("ação desconhecida");
    await sb.from("execucoes").insert({ acao: `${acao}${mod ? ":" + mod : ""}`, ok: true, resumo, duracao_ms: Date.now() - t0 });
    return Response.json({ ok: true, resumo });
  } catch (e) {
    const msg = e instanceof Error ? e.message : JSON.stringify(e);
    await sb.from("execucoes").insert({ acao, ok: false, resumo: { erro: msg }, duracao_ms: Date.now() - t0 });
    return Response.json({ ok: false, erro: msg }, { status: 500 });
  }
});
