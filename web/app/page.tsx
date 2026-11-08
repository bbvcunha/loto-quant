import { q, brl, num, dataBR, NOMES_ESTRATEGIA, type Modalidade } from "@/lib/db";
import { Balls } from "./Balls";
import Link from "next/link";
import { Carteira } from "./Carteira";

export const dynamic = "force-dynamic";

function evPill(v: number | null | undefined) {
  if (v == null) return <span className="pill">sem dado</span>;
  const cls = v >= 1 ? "good" : v >= 0.6 ? "mid" : "bad";
  return <span className={`pill ${cls}`}>R$ {num(v, 2)} por R$ 1</span>;
}

export default async function Painel() {
  const [mods, prox, evs, vivo, aval, ults] = await Promise.all([
    q<Modalidade>("modalidades?select=*&order=ordem"),
    q("v_proximos?select=*"),
    q("ev_snapshots?select=*&order=calculado_em.desc&limit=60"),
    q("previsoes?select=modalidade,concurso_alvo,estrategia,dezenas,trevos,detalhes,gerado_em&origem=eq.ao_vivo&order=concurso_alvo.desc&limit=300"),
    q("mv_avaliacoes?select=modalidade,concurso_alvo,estrategia,acertos,acertos_2,acertos_trevos,premiado,esperado&origem=eq.ao_vivo&order=concurso_alvo.desc&limit=300"),
    q("concursos?select=modalidade,concurso,data,dezenas,dezenas_2,trevos,extra&order=data.desc&limit=60"),
  ]);
  const ultimo = new Map<string, any>();
  for (const c of ults) if (!ultimo.has(c.modalidade) || ultimo.get(c.modalidade).concurso < c.concurso) ultimo.set(c.modalidade, c);

  const semDados = prox.length === 0;

  return (
    <>
      <h1>Painel</h1>
      <p className="sub">Previsões são gravadas automaticamente antes de cada sorteio e conferidas quando o resultado sai. Nada aqui depende de você abrir o sistema.</p>
      <Carteira mods={mods} />
      <h2>Todas as modalidades</h2>
      {semDados && <div className="note warn">Aguardando a primeira importação de resultados. Assim que a ponte com a Caixa estiver ativa, este painel se preenche sozinho.</div>}
      <div className="grid">
        {mods.map((m) => {
          const p = prox.find((x: any) => x.modalidade === m.slug);
          if (!p) return null;
          const ev = evs.find((e: any) => e.modalidade === m.slug && e.concurso_alvo === p.proximo_concurso);
          const preds = vivo.filter((v: any) => v.modalidade === m.slug && v.concurso_alvo === p.proximo_concurso)
            .sort((a: any, b: any) => (a.estrategia === "adaptativo" ? -1 : b.estrategia === "adaptativo" ? 1 : a.estrategia.localeCompare(b.estrategia)));
          const ult = ultimo.get(m.slug);
          const ultAvalConc = aval.filter((a: any) => a.modalidade === m.slug).map((a: any) => a.concurso_alvo)[0];
          const ultAval = aval.filter((a: any) => a.modalidade === m.slug && a.concurso_alvo === ultAvalConc);
          const adapt = preds.find((x: any) => x.estrategia === "adaptativo");
          return (
            <div className="card" key={m.slug}>
              <h3>{m.nome} <small>concurso {p.proximo_concurso} · {dataBR(p.data_proximo)}</small></h3>
              <dl className="kv">
                <dt>Prêmio estimado</dt><dd>{brl(p.valor_estimado_proximo)}</dd>
                <dt>Retorno esperado (valor justo)</dt><dd>{evPill(ev?.detalhes?.ev_total_por_real)}</dd>
                <dt>Chance do prêmio máximo</dt><dd>1 em {num(1 / m.p_jackpot, 0)}</dd>
                <dt>Se ganhar, fatia esperada</dt><dd>{ev?.fatia_esperada != null ? `${num(ev.fatia_esperada * 100, 0)}%` : "—"}</dd>
                <dt>Último resultado ({ult?.concurso})</dt>
                <dd><span style={{ display: "inline-flex" }}><Balls nums={ult?.dezenas} slug={m.slug} trevos={ult?.trevos} res /></span></dd>
              </dl>
              <div className="muted" style={{ fontSize: 12, marginBottom: 6 }}>
                {preds.length ? <>Previsões gravadas em {new Date(preds[0].gerado_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</> : "Previsões deste concurso ainda não geradas"}
              </div>
              <table className="mini">
                <tbody>
                  {preds.map((x: any) => (
                    <tr key={x.estrategia} className={x.estrategia === "adaptativo" ? "hl" : ""}>
                      <td className="strat">{NOMES_ESTRATEGIA[x.estrategia] ?? x.estrategia}{x.estrategia === "adaptativo" && x.detalhes?.seguindo ? <div style={{ fontSize: 11 }}>seguindo: {NOMES_ESTRATEGIA[x.detalhes.seguindo]}</div> : null}</td>
                      <td><Balls nums={x.dezenas} slug={m.slug} trevos={x.trevos} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {ultAval.length > 0 && (
                <div style={{ marginTop: 10, fontSize: 12.5 }}>
                  <span className="muted">Conferência do concurso {ultAvalConc}: </span>
                  {ultAval.map((a: any) => (
                    <span key={a.estrategia} style={{ marginRight: 8 }} className={a.premiado ? "pill good" : ""}>
                      {(NOMES_ESTRATEGIA[a.estrategia] ?? a.estrategia).split(" ")[0]} {a.acertos}{a.acertos_2 != null ? `/${a.acertos_2}` : ""}
                    </span>
                  ))}
                  <span className="muted"> (acaso: {num(ultAval[0].esperado, 2)})</span>
                </div>
              )}
              <div style={{ marginTop: 10, fontSize: 12.5 }}>
                <Link href={`/historico?m=${m.slug}`}>histórico</Link> · <Link href={`/placar?m=${m.slug}`}>placar</Link>
              </div>
              {!adapt && preds.length === 0 ? null : null}
            </div>
          );
        })}
      </div>
      <div className="note" style={{ marginTop: 22 }}>
        <b>Como ler.</b> "Retorno esperado" é quanto, em média, cada R$ 1 apostado devolve: prêmio principal (após 30% de IR e o risco de dividir) + faixas menores. Abaixo de R$ 1 é perda esperada, o que é o normal da loteria. A tabela de previsões mostra o que cada estratégia apostaria; o <Link href="/placar">placar</Link> diz se alguma delas acerta mais que o acaso.
      </div>
    </>
  );
}
