import { q, brl, num, dataBR, type Modalidade } from "@/lib/db";
import { lerPreferencias } from "@/lib/admin";
import { salvarOrcamento, testarAviso } from "./actions";
import { Balls } from "./Balls";

export async function Carteira({ mods }: { mods: Modalidade[] }) {
  const [prefs, recs] = await Promise.all([
    lerPreferencias(),
    q("recomendacoes?select=*&avaliado_em=is.null&order=ev_conservador.desc", 0),
  ]);
  const abertas = recs.filter((r: any) => new Date(r.prazo).getTime() > Date.now());
  const rec = abertas.find((r: any) => r.melhor) ?? abertas[0];
  const m = rec ? mods.find((x) => x.slug === rec.modalidade) : null;
  const orc = prefs?.orcamento ?? "50";
  const minimo = prefs?.alerta_minimo ?? "1";
  return (
    <div className="card" style={{ marginBottom: 18, borderColor: rec?.jogar ? "var(--accent)" : undefined }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <h3 style={{ margin: 0 }}>Sua carteira</h3>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>Para cada uma das 9 loterias o sistema monta, de hora em hora, a carteira que você faria com este valor. A indicação congela às 8h do dia do sorteio (12h antes). Você é avisado quando alguma passar do mínimo.</p>
        </div>
        <form action={salvarOrcamento} className="row" style={{ gap: 8 }}>
          <label className="muted" style={{ fontSize: 12 }}>Valor por aposta (R$)
            <input name="orcamento" defaultValue={num(Number(orc), 2)} inputMode="decimal" className="inp" />
          </label>
          <label className="muted" style={{ fontSize: 12 }}>Avisar a partir de (R$ por R$ 1)
            <input name="alerta_minimo" defaultValue={num(Number(minimo), 2)} inputMode="decimal" className="inp" style={{ width: 90 }} />
          </label>
          <button className="btn" type="submit">Salvar</button>
        </form>
      </div>

      {rec && m ? (
        <>
          <div className="row" style={{ margin: "14px 0 8px", gap: 14 }}>
            {rec.jogar ? <span className="pill good" style={{ fontSize: 13 }}>APOSTAR</span> : <span className="pill bad" style={{ fontSize: 13 }}>NÃO APOSTAR</span>}
            <span className="pill">melhor opção agora</span><b>{m.nome} · concurso {rec.concurso_alvo} · {dataBR(rec.data_sorteio)}</b>
            <span className="muted">{rec.n_apostas} bilhetes de {brl(Number(rec.preco), 2)} = {brl(Number(rec.custo), 2)}</span>
            <span className="muted">Retorno conservador: <b style={{ color: rec.jogar ? "var(--accent)" : "var(--bad)" }}>R$ {num(rec.ev_conservador, 2)}</b> por R$ 1</span>
          </div>
          <p style={{ margin: "0 0 10px", fontSize: 13.5 }}>
            {rec.jogar
              ? <>Retorno conservador de R$ {num(rec.ev_conservador, 2)} por R$ 1, acima do seu mínimo de R$ {num(Number(minimo), 2)}. Você foi avisado no celular.</>
              : <>Nenhuma modalidade está acima do seu mínimo de R$ {num(Number(minimo), 2)} por R$ 1. Esta é a opção que menos perde, mas a recomendação é <b>não apostar</b>. Os bilhetes abaixo ficam registrados só para acompanhamento.</>}
          </p>
          <details>
            <summary className="muted" style={{ cursor: "pointer", fontSize: 13 }}>{rec.jogar ? "Ver os bilhetes para apostar" : "Ver os bilhetes que seriam jogados (acompanhamento)"}</summary>
            <div className="bilhetes">
              {(rec.bilhetes as any[]).map((b, i) => (
                <div key={i} className="row" style={{ gap: 8 }}><span className="muted mono" style={{ width: 26, fontSize: 12 }}>{String(i + 1).padStart(2, "0")}</span><Balls nums={b.dezenas} slug={m.slug} trevos={b.trevos} /></div>
              ))}
            </div>
          </details>
        </>
      ) : (
        <p className="muted">Calculando a primeira carteira…</p>
      )}

      {recs.length > 0 && (
        <div className="scroll" style={{ marginTop: 12 }}>
          <table className="mini">
            <thead><tr><th>Loteria</th><th className="n">Concurso</th><th>Sorteio</th><th>Indicação fecha</th><th className="n">Bilhetes</th><th className="n">Retorno conservador</th><th>Situação</th></tr></thead>
            <tbody>
              {recs.map((r: any) => {
                const mm = mods.find((x) => x.slug === r.modalidade);
                const fechada = new Date(r.prazo).getTime() <= Date.now();
                return (
                  <tr key={r.id} className={r.id === rec?.id ? "hl" : ""}>
                    <td>{mm?.nome}</td><td className="n">{r.concurso_alvo}</td><td>{dataBR(r.data_sorteio)}</td>
                    <td className="muted">{new Date(r.prazo).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}{fechada ? " · congelada" : ""}</td>
                    <td className="n">{r.n_apostas} · {brl(Number(r.custo), 2)}</td>
                    <td className="n" style={{ color: r.jogar ? "var(--accent)" : undefined }}>R$ {num(r.ev_conservador, 2)}</td>
                    <td>{r.jogar ? <span className="pill good">apostar</span> : <span className="pill">não apostar</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <details style={{ marginTop: 12 }}>
        <summary className="muted" style={{ cursor: "pointer", fontSize: 13 }}>Como receber o aviso no celular</summary>
        <ol style={{ fontSize: 13.5, lineHeight: 1.7, margin: "8px 0" }}>
          <li>Instale o app gratuito <b>ntfy</b> (App Store ou Google Play). Não precisa criar conta.</li>
          <li>Toque em <b>+</b> e assine o tópico: <code className="mono" style={{ background: "var(--panel2)", padding: "2px 6px", borderRadius: 4 }}>{prefs?.ntfy_topico ?? "—"}</code></li>
          <li>Pronto. Você recebe um aviso quando houver uma carteira acima do seu mínimo, e outro se um bilhete indicado for premiado.</li>
        </ol>
        <form action={testarAviso}><button className="btn ghost" type="submit">Enviar aviso de teste</button></form>
      </details>
    </div>
  );
}
