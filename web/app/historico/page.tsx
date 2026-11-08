import { q, brl, num, dataBR, type Modalidade } from "@/lib/db";
import { Balls } from "../Balls";
import { Tabs } from "../Tabs";

export const dynamic = "force-dynamic";

export default async function Historico({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const filtro = sp.f === "todas" ? "todas" : "jogar";
  const [mods, recs] = await Promise.all([
    q<Modalidade>("modalidades?select=*&order=ordem"),
    q(`recomendacoes?select=*&ativa=eq.true${filtro === "jogar" ? "&jogar=eq.true" : ""}&order=data_sorteio.desc,concurso_alvo.desc&limit=100`, 0),
  ]);
  // Resultado oficial de cada concurso indicado
  const chaves = recs.map((r: any) => `and(modalidade.eq.${r.modalidade},concurso.eq.${r.concurso_alvo})`);
  const res = chaves.length ? await q(`concursos?select=modalidade,concurso,dezenas,dezenas_2,trevos&or=(${chaves.join(",")})`, 0) : [];
  const resultado = (r: any) => res.find((c: any) => c.modalidade === r.modalidade && c.concurso === r.concurso_alvo);

  const avaliadas = recs.filter((r: any) => r.avaliado_em);
  const gasto = avaliadas.reduce((a: number, r: any) => a + Number(r.custo), 0);
  const ganho = avaliadas.reduce((a: number, r: any) => a + Number(r.premio_total ?? 0), 0);

  return (
    <>
      <h1>Previsto × Saiu</h1>
      <p className="sub">Somente as carteiras que o sistema indicou para o seu valor de aposta, conferidas automaticamente quando o resultado sai. O registro é feito antes do sorteio.</p>
      <Tabs items={[{ k: "jogar", label: "Indicadas para apostar (retorno ≥ mínimo)" }, { k: "todas", label: "Todas as indicações do dia (inclui \"não apostar\")" }]} current={filtro} base="/historico" param="f" />

      <div className="row" style={{ gap: 12, marginBottom: 18 }}>
        <div className="stat"><b>{avaliadas.length}</b><span>carteiras conferidas</span></div>
        <div className="stat"><b>{brl(gasto, 2)}</b><span>teria apostado</span></div>
        <div className="stat"><b>{brl(ganho, 2)}</b><span>teria recebido em prêmios</span></div>
        <div className="stat"><b style={{ color: ganho - gasto >= 0 ? "var(--accent)" : "var(--bad)" }}>{brl(ganho - gasto, 2)}</b><span>saldo acumulado</span></div>
      </div>

      {recs.length === 0 && (
        <div className="note">
          {filtro === "jogar"
            ? <>Nenhuma carteira foi indicada para apostar até agora: nenhuma modalidade passou do seu retorno mínimo. Isso é o esperado na maior parte do tempo. Veja a aba <b>Todas as indicações</b> para acompanhar o que seria jogado mesmo assim.</>
            : "Ainda não há indicações registradas."}
        </div>
      )}

      {recs.map((r: any) => {
        const m = mods.find((x) => x.slug === r.modalidade)!;
        const c = resultado(r);
        const melhor = r.resultado ? Math.max(...r.resultado.map((x: any) => x.acertos)) : null;
        return (
          <div className="card scroll" key={r.id} style={{ marginBottom: 12, borderColor: r.jogar ? "var(--accent)" : undefined }}>
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
              <div className="row" style={{ gap: 10 }}>
                {r.jogar ? <span className="pill good">APOSTAR</span> : <span className="pill">acompanhamento</span>}
                <b>{m.nome} · concurso {r.concurso_alvo}</b><span className="muted">{dataBR(r.data_sorteio)}</span>
              </div>
              <div className="row muted" style={{ gap: 14, fontSize: 13 }}>
                <span>{r.n_apostas} bilhetes · {brl(Number(r.custo), 2)}</span>
                <span>retorno indicado R$ {num(r.ev_conservador, 2)}</span>
                {r.avaliado_em
                  ? <span style={{ color: Number(r.premio_total) > 0 ? "var(--accent)" : undefined }}>prêmios {brl(Number(r.premio_total), 2)} · melhor bilhete {melhor} acertos</span>
                  : <span className="pill mid">aguardando sorteio</span>}
              </div>
            </div>
            {c && <div className="row" style={{ marginBottom: 8 }}><span className="muted" style={{ fontSize: 12 }}>Saiu:</span><Balls nums={c.dezenas} slug={m.slug} trevos={c.trevos} res />{c.dezenas_2 && <><span className="muted" style={{ fontSize: 12 }}>2º sorteio:</span><Balls nums={c.dezenas_2} slug={m.slug} res /></>}</div>}
            <details open={!!r.avaliado_em && Number(r.premio_total) > 0}>
              <summary className="muted" style={{ cursor: "pointer", fontSize: 13 }}>Bilhetes</summary>
              <table className="mini"><tbody>
                {(r.bilhetes as any[]).map((b, i) => {
                  const x = r.resultado?.[i];
                  return (
                    <tr key={i}>
                      <td className="mono muted" style={{ width: 30 }}>{String(i + 1).padStart(2, "0")}</td>
                      <td><Balls nums={b.dezenas} slug={m.slug} hits={c ? c.dezenas : null} trevos={b.trevos} trevosHits={c?.trevos} /></td>
                      <td className="n">{x ? `${x.acertos}${x.acertos_2 != null ? ` / ${x.acertos_2}` : ""} acertos` : ""}</td>
                      <td className="n">{x && x.premio > 0 ? <span className="pill good">{brl(x.premio, 2)}</span> : ""}</td>
                    </tr>
                  );
                })}
              </tbody></table>
            </details>
          </div>
        );
      })}
      <footer>Quando o sistema troca de indicação antes do sorteio (porque outra modalidade ficou melhor), a indicação anterior sai desta lista, a não ser que você já tenha sido avisado para apostar nela.</footer>
    </>
  );
}
