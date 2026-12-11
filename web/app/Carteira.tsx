import { q, brl, num, dataBR, type Modalidade } from "@/lib/db";
import { lerPreferencias } from "@/lib/admin";
import { salvarOrcamento, testarAviso } from "./actions";
import { Balls } from "./Balls";

const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${num(v * 100, d)}%`);
const um = (p: number | null | undefined) => (!p ? "—" : `1 em ${num(1 / p, 0)}`);

export async function Carteira({ mods }: { mods: Modalidade[] }) {
  const [prefs, recs, planoL] = await Promise.all([
    lerPreferencias(),
    q("recomendacoes?select=*&avaliado_em=is.null&order=ev_conservador.desc", 0),
    q("carteira_plano?select=*&id=eq.1", 0),
  ]);
  const plano = planoL[0];
  const res = plano?.resumo;
  const linhas: any[] = plano?.alocacao ?? [];
  const abertas = recs.filter((r: any) => new Date(r.prazo).getTime() > Date.now());
  const orc = prefs?.orcamento ?? "100";
  const minimo = prefs?.alerta_minimo ?? "1";
  const objetivo = prefs?.objetivo ?? "ev";
  const piso = Math.round(Number(prefs?.piso ?? 0.85) * 100);
  const comp: any[] = res?.comparativo ?? [];

  return (
    <div className="card" style={{ marginBottom: 18, borderColor: linhas.length ? "var(--accent)" : undefined }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <div>
          <h3 style={{ margin: 0 }}>Sua carteira</h3>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>O orçamento vale por <b>rodada</b> (a semana do sorteio, de segunda a domingo): o que já foi indicado e congelou na semana é descontado. Só entra na carteira a loteria cujo retorno esperado por R$ 1 alcança o seu limiar; abaixo dele, a recomendação é não apostar. Cada indicação congela às 8h do dia do sorteio.</p>
        </div>
        <form action={salvarOrcamento} className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <label className="muted" style={{ fontSize: 12 }}>Orçamento por rodada (R$)
            <input name="orcamento" defaultValue={num(Number(orc), 2)} inputMode="decimal" className="inp" />
          </label>
          <label className="muted" style={{ fontSize: 12 }}>Objetivo
            <select name="objetivo" defaultValue={objetivo} className="inp" style={{ width: 230 }}>
              <option value="ev">Maior retorno esperado (recomendado)</option>
              <option value="jackpot">Maior chance do prêmio principal</option>
              <option value="equilibrado">Retorno com piso de chance de prêmio (reduz o retorno)</option>
              <option value="prob">Mais prêmios pequenos (reduz o retorno)</option>
            </select>
          </label>
          <label className="muted" style={{ fontSize: 12 }}>Piso de chance (%)
            <input name="piso" defaultValue={String(piso)} inputMode="numeric" className="inp" style={{ width: 70 }} />
          </label>
          <label className="muted" style={{ fontSize: 12 }} title="R$ 1,00 = só indica quando, em média, a aposta devolve o que custa. Abaixo disso é perda esperada.">Só indicar com retorno ≥ (R$ por R$ 1)
            <input name="alerta_minimo" defaultValue={num(Number(minimo), 2)} inputMode="decimal" className="inp" style={{ width: 90 }} />
          </label>
          <button className="btn" type="submit">Salvar</button>
        </form>
      </div>

      {linhas.length > 0 ? (
        <>
          <div className="row" style={{ gap: 12, margin: "14px 0 8px" }}>
            <div className="stat"><b>{brl(res.custo, 2)}</b><span>custo total{res.rodadas?.[0] ? ` · já comprometido na rodada: ${brl(res.rodadas[0].comprometido, 2)} de ${brl(res.rodadas[0].orcamento, 2)}` : ""}</span></div>
            <div className="stat"><b>{brl(res.retorno_esperado, 2)}</b><span>retorno esperado (R$ {num(res.ev_por_real, 2)} por R$ 1)</span></div>
            <div className="stat"><b>{pct(res.p_algum)}</b><span>chance de algum prêmio ({pct(res.p_algum_aleatorio)} com bilhetes ao acaso)</span></div>
            <div className="stat"><b>{um(res.p_jackpot)}</b><span>chance de um prêmio máximo</span></div>
          </div>
          {res.nota && <div className="note warn">{res.nota}</div>}
          {objetivo !== "ev" && objetivo !== "jackpot" && <div className="note warn">O objetivo escolhido troca retorno por prêmios pequenos mais frequentes. Para o melhor valor, use "Maior retorno esperado".</div>}
          <div className="scroll">
            <table className="mini">
              <thead><tr><th>Loteria</th><th className="n">Concurso</th><th>Sorteio</th><th className="n">Bilhetes</th><th className="n">Custo</th><th className="n">Retorno esperado</th><th className="n">Chance de prêmio</th><th className="n">Prêmio máximo</th></tr></thead>
              <tbody>
                {linhas.map((l: any) => (
                  <tr key={l.slug}>
                    <td>{l.nome}{l.popularidade_usada ? <span className="pill mid" style={{ marginLeft: 6 }}>anti-multidão</span> : null}</td>
                    <td className="n">{l.concurso}</td><td>{dataBR(l.data_sorteio)}</td>
                    <td className="n">{l.n}</td><td className="n">{brl(l.custo, 2)}</td>
                    <td className="n">{brl(l.retorno_esperado, 2)}</td>
                    <td className="n">{pct(l.p_algum)}</td><td className="n">{um(l.p_jackpot)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {linhas.map((l: any) => {
            const rec = abertas.find((r: any) => r.modalidade === l.slug);
            const m = mods.find((x) => x.slug === l.slug);
            if (!rec || !m) return null;
            return (
              <details key={l.slug} style={{ marginTop: 8 }}>
                <summary className="muted" style={{ cursor: "pointer", fontSize: 13 }}>Bilhetes de {m.nome} ({l.n} para apostar)</summary>
                <div className="bilhetes">
                  {(rec.bilhetes as any[]).slice(0, l.n).map((b, i) => (
                    <div key={i} className="row" style={{ gap: 8 }}><span className="muted mono" style={{ width: 26, fontSize: 12 }}>{String(i + 1).padStart(2, "0")}</span><Balls nums={b.dezenas} slug={m.slug} trevos={b.trevos} /></div>
                  ))}
                </div>
              </details>
            );
          })}
        </>
      ) : (
        <div className="note" style={{ margin: "14px 0" }}>
          <b>Recomendação agora: não apostar.</b>{" "}
          {res?.nota ? res.nota.charAt(0).toUpperCase() + res.nota.slice(1) + "." : recs.length ? "Nenhuma loteria aberta alcança o seu limiar de retorno." : "Calculando a primeira carteira…"}
          {" "}Você recebe um aviso no celular quando alguma alcançar.
        </div>
      )}

      {comp.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary className="muted" style={{ cursor: "pointer", fontSize: 13 }}>Comparar os quatro objetivos com o mesmo orçamento</summary>
          <div className="scroll" style={{ marginTop: 8 }}>
            <table className="mini">
              <thead><tr><th>Objetivo</th><th className="n">Custo</th><th className="n">Retorno esperado</th><th className="n">Chance de algum prêmio</th><th className="n">Prêmio máximo</th></tr></thead>
              <tbody>{comp.map((c: any) => (
                <tr key={c.objetivo} className={c.objetivo === plano.objetivo ? "hl" : ""}>
                  <td>{c.rotulo}</td><td className="n">{brl(c.custo, 2)}</td><td className="n">{brl(c.retorno_esperado, 2)}</td>
                  <td className="n">{pct(c.p_algum)}</td><td className="n">{um(c.p_jackpot)}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <p className="muted" style={{ fontSize: 12.5 }}>Honestidade: misturar loterias não eleva o retorno esperado acima do da melhor loteria. A mistura só troca retorno por chance de ganhar algo. As probabilidades são calculadas para bilhetes independentes (a do plano usa simulação com os bilhetes espalhados, um pouco maior).</p>
        </details>
      )}

      {recs.length > 0 && (
        <details style={{ marginTop: 12 }}>
          <summary className="muted" style={{ cursor: "pointer", fontSize: 13 }}>As 9 loterias (referência e acompanhamento)</summary>
          <div className="scroll" style={{ marginTop: 8 }}>
            <table className="mini">
              <thead><tr><th>Loteria</th><th className="n">Concurso</th><th>Sorteio</th><th>Indicação fecha</th><th className="n">Na carteira</th><th className="n">Retorno conservador</th><th>Situação</th></tr></thead>
              <tbody>
                {recs.map((r: any) => {
                  const mm = mods.find((x) => x.slug === r.modalidade);
                  const fechada = new Date(r.prazo).getTime() <= Date.now();
                  const nc = Number(r.n_carteira ?? 0);
                  return (
                    <tr key={r.id}>
                      <td>{mm?.nome}</td><td className="n">{r.concurso_alvo}</td><td>{dataBR(r.data_sorteio)}</td>
                      <td className="muted">{new Date(r.prazo).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}{fechada ? " · congelada" : ""}</td>
                      <td className="n">{nc > 0 ? `${nc} · ${brl(Number(r.custo_carteira), 2)}` : "—"}</td>
                      <td className="n" style={{ color: nc > 0 ? "var(--accent)" : undefined }}>R$ {num(r.ev_conservador, 2)}</td>
                      <td>{nc > 0 ? <span className="pill mid">indicada</span> : <span className="pill">{Number(r.ev_conservador) < Number(minimo) ? "não apostar" : "acompanhamento"}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}

      <details style={{ marginTop: 12 }}>
        <summary className="muted" style={{ cursor: "pointer", fontSize: 13 }}>Como receber o aviso no celular</summary>
        <ol style={{ fontSize: 13.5, lineHeight: 1.7, margin: "8px 0" }}>
          <li>Instale o app gratuito <b>ntfy</b> (App Store ou Google Play). Não precisa criar conta.</li>
          <li>Toque em <b>+</b> e assine o tópico: <code className="mono" style={{ background: "var(--panel2)", padding: "2px 6px", borderRadius: 4 }}>{prefs?.ntfy_topico ?? "—"}</code></li>
          <li>Pronto. Você recebe: um aviso quando alguma loteria alcançar o seu limiar de retorno; outro se um bilhete indicado for premiado; um resumo toda segunda às 9h (mesmo sem aposta, para você saber que o canal funciona); e um alarme se a coleta de resultados parar.</li>
          <li>Toque em <b>Enviar aviso de teste</b> abaixo. Se nada chegar em 1 minuto, confira se o tópico assinado é exatamente o mostrado acima.</li>
        </ol>
        <form action={testarAviso}><button className="btn ghost" type="submit">Enviar aviso de teste</button></form>
      </details>
    </div>
  );
}
