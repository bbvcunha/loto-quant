import { q, num, dataBR, NOMES_ESTRATEGIA, type Modalidade } from "@/lib/db";
import { Balls } from "../Balls";
import { Tabs } from "../Tabs";

export const revalidate = 60;

export default async function Historico({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const mods = await q<Modalidade>("modalidades?select=*&order=ordem");
  const m = sp.m ?? "megasena";
  const origem = sp.o === "backtest" ? "backtest" : "ao_vivo";
  const mod = mods.find((x) => x.slug === m);

  const [aval, pend] = await Promise.all([
    q(`mv_avaliacoes?select=*&modalidade=eq.${m}&origem=eq.${origem}&order=concurso_alvo.desc,estrategia&limit=${origem === "ao_vivo" ? 400 : 140}`),
    origem === "ao_vivo"
      ? q(`previsoes?select=concurso_alvo,estrategia,dezenas,trevos,gerado_em,detalhes&modalidade=eq.${m}&origem=eq.ao_vivo&order=concurso_alvo.desc&limit=40`)
      : Promise.resolve([]),
  ]);
  const avaliados = new Set(aval.map((a: any) => a.concurso_alvo));
  const pendentes = pend.filter((p: any) => !avaliados.has(p.concurso_alvo));

  const porConc = new Map<number, any[]>();
  for (const a of aval) {
    if (!porConc.has(a.concurso_alvo)) porConc.set(a.concurso_alvo, []);
    porConc.get(a.concurso_alvo)!.push(a);
  }

  return (
    <>
      <h1>Previsto × Saiu</h1>
      <p className="sub">Cada linha é uma previsão. <b>Ao vivo</b> = gravada antes do sorteio, congelada, impossível de editar depois. <b>Backtest</b> = a mesma regra aplicada ao passado, usando só dados anteriores a cada concurso.</p>
      <Tabs items={mods.map((x) => ({ k: x.slug, label: x.nome }))} current={m} base="/historico" param="m" extra={{ o: origem }} />
      <Tabs items={[{ k: "ao_vivo", label: "Ao vivo (registro real)" }, { k: "backtest", label: "Backtest (últimos 20 concursos)" }]} current={origem} base="/historico" param="o" extra={{ m }} />

      {pendentes.length > 0 && (
        <>
          <h2>Aguardando sorteio</h2>
          <div className="card scroll">
            <table>
              <thead><tr><th>Concurso</th><th>Estratégia</th><th>Previsto</th><th>Gravado em</th></tr></thead>
              <tbody>
                {pendentes.map((p: any) => (
                  <tr key={p.concurso_alvo + p.estrategia} className={p.estrategia === "adaptativo" ? "hl" : ""}>
                    <td className="mono">{p.concurso_alvo}</td>
                    <td className="strat">{NOMES_ESTRATEGIA[p.estrategia]}</td>
                    <td><Balls nums={p.dezenas} slug={m} trevos={p.trevos} /></td>
                    <td className="muted">{new Date(p.gerado_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h2>Conferidos</h2>
      {porConc.size === 0 && <div className="note">{origem === "ao_vivo" ? "Ainda não há previsões ao vivo conferidas para esta modalidade. A primeira aparece depois do próximo sorteio." : "Backtest ainda não calculado."}</div>}
      {[...porConc.entries()].map(([conc, rows]) => (
        <div className="card scroll" key={conc} style={{ marginBottom: 12 }}>
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
            <div><b>Concurso {conc}</b> <span className="muted">· {dataBR(rows[0].data_sorteio)}</span></div>
            <div className="row"><span className="muted" style={{ fontSize: 12 }}>Saiu:</span> <Balls nums={rows[0].sorteadas} slug={m} trevos={rows[0].trevos_sorteados} res />
              {rows[0].sorteadas_2 && <><span className="muted" style={{ fontSize: 12 }}>2º:</span><Balls nums={rows[0].sorteadas_2} slug={m} res /></>}
            </div>
          </div>
          <table className="mini">
            <tbody>
              {rows.map((a: any) => (
                <tr key={a.estrategia} className={a.estrategia === "adaptativo" ? "hl" : ""}>
                  <td className="strat">{NOMES_ESTRATEGIA[a.estrategia]}</td>
                  <td><Balls nums={a.previstas} slug={m} hits={a.sorteadas} trevos={a.trevos_previstos} trevosHits={a.trevos_sorteados} /></td>
                  <td className="n">{a.acertos}{a.acertos_2 != null ? ` / ${a.acertos_2}` : ""} acerto{a.acertos === 1 ? "" : "s"}{a.acertos_trevos != null ? ` + ${a.acertos_trevos}♣` : ""}</td>
                  <td className="n">{a.premiado ? <span className="pill good">premiado</span> : <span className="muted">acaso {num(a.esperado, 2)}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      {mod && <footer>Acertos esperados por puro acaso em {mod.nome} (aposta mínima): {num(mod.acertos_esperados, 2)} por jogo.</footer>}
    </>
  );
}
