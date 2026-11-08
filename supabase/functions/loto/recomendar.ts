// Otimizador de carteira + avisos + conferência das apostas indicadas.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { gerarBilhetes, type Mod } from "./motor.ts";
import { conferir } from "./premios.ts";

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const dataBR = (s: string | null) => (s ? s.split("-").reverse().join("/") : "—");

export async function avisar(cfg: Record<string, string>, titulo: string, mensagem: string, tags: string[], prioridade = 4) {
  const topico = cfg.pref_ntfy_topico;
  if (!topico) return false;
  const r = await fetch("https://ntfy.sh", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ topic: topico, title: titulo, message: mensagem, tags, priority: prioridade, click: cfg.site_url }),
  });
  return r.ok;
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
    await sb.from("recomendacoes").update({ resultado, premio_total: premio, jackpot, avaliado_em: new Date().toISOString() }).eq("id", rec.id);
    n++;
    if (rec.ativa && (premio > 0 || jackpot)) {
      const melhores = Math.max(...resultado.map((r) => r.acertos));
      await avisar(cfg, jackpot ? `PRÊMIO MÁXIMO! ${m!.nome} ${rec.concurso_alvo}` : `Bilhete premiado — ${m!.nome} ${rec.concurso_alvo}`,
        `${jackpot ? "Um bilhete indicado acertou o prêmio principal! " : ""}Prêmios: ${brl(premio)} (melhor bilhete: ${melhores} acertos). Custo da carteira: ${brl(Number(rec.custo))}.`,
        jackpot ? ["rotating_light", "moneybag"] : ["tada"], 5);
    }
  }
  return n;
}

export async function recomendar(sb: SupabaseClient, cfg: Record<string, string>) {
  const avaliadas = await avaliar(sb, cfg);
  const orcamento = Number(cfg.pref_orcamento ?? 50);
  const minimo = Number(cfg.pref_alerta_minimo ?? 1);

  const [{ data: mods }, { data: prox }] = await Promise.all([
    sb.from("modalidades").select("*"),
    sb.from("v_proximos").select("*"),
  ]);
  const agora = Date.now();
  const candidatos: any[] = [];
  for (const p of prox ?? []) {
    if (!p.data_proximo || new Date(`${p.data_proximo}T19:00:00-03:00`).getTime() <= agora) continue; // 1h de margem antes do sorteio
    const { data: ev } = await sb.from("ev_snapshots").select("*")
      .eq("modalidade", p.modalidade).eq("concurso_alvo", p.proximo_concurso).maybeSingle();
    const m = mods!.find((x: any) => x.slug === p.modalidade);
    if (!ev || !m) continue;
    const evReal = Number(ev.detalhes?.ev_total_por_real ?? 0);
    const evCons = Number(ev.ev_conservador ?? evReal);
    candidatos.push({ p, m, evReal, evCons });
  }
  if (!candidatos.length) return { avaliadas, aviso: "nenhum sorteio futuro com dados" };

  // Retorno por real é constante dentro da modalidade → o máximo é concentrar na melhor.
  candidatos.sort((a, b) => b.evCons - a.evCons || b.evReal - a.evReal);
  const melhor = candidatos.find((c) => Math.floor(orcamento / Number(c.m.preco)) >= 1);
  if (!melhor) return { avaliadas, aviso: "orçamento menor que a aposta mais barata" };
  const { p, m, evReal, evCons } = melhor;
  const n = Math.floor(orcamento / Number(m.preco));
  const bilhetes = gerarBilhetes(m as Mod, n, `${m.slug}|${p.proximo_concurso}|${orcamento}`);
  const jogar = evCons >= minimo;
  const motivo = jogar
    ? `Retorno conservador de R$ ${evCons.toFixed(2)} por R$ 1 — acima do mínimo de R$ ${minimo.toFixed(2)}.`
    : `Nenhuma modalidade acima de R$ ${minimo.toFixed(2)}. Esta é a opção que menos perde (R$ ${evCons.toFixed(2)} por R$ 1). Recomendação: não apostar.`;

  const { data: rec, error } = await sb.from("recomendacoes").upsert({
    modalidade: m.slug, concurso_alvo: p.proximo_concurso, data_sorteio: p.data_proximo,
    orcamento, preco: m.preco, n_apostas: bilhetes.length, custo: bilhetes.length * Number(m.preco),
    ev_por_real: evReal, ev_conservador: evCons, jogar, bilhetes, ativa: true, motivo,
    atualizado_em: new Date().toISOString(),
  }, { onConflict: "modalidade,concurso_alvo" }).select("*").single();
  if (error) throw error;

  // Indicações pendentes que deixaram de ser a melhor saem de cena (exceto as já avisadas para jogar)
  await sb.from("recomendacoes").update({ ativa: false })
    .is("avaliado_em", null).is("notificado_em", null).neq("id", rec.id);

  let avisado = false;
  if (jogar && !rec.notificado_em) {
    avisado = await avisar(cfg, `Aposta indicada: ${m.nome} ${p.proximo_concurso}`,
      `Sorteio ${dataBR(p.data_proximo)}. ${bilhetes.length} bilhetes (${brl(bilhetes.length * Number(m.preco))}). ` +
      `Retorno esperado conservador: R$ ${evCons.toFixed(2)} por R$ 1. Prêmio estimado: ${brl(Number(p.valor_estimado_proximo))}. Abra o painel para ver os números.`,
      ["dart", "moneybag"], 5);
    if (avisado) await sb.from("recomendacoes").update({ notificado_em: new Date().toISOString() }).eq("id", rec.id);
  }
  return { avaliadas, indicada: `${m.slug}/${p.proximo_concurso}`, jogar, ev_conservador: evCons, bilhetes: bilhetes.length, avisado };
}
