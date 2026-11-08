import { q, brl, num, dataBR, type Modalidade } from "@/lib/db";
import { Balls } from "../Balls";
import { Tabs } from "../Tabs";

export const dynamic = "force-dynamic";

export default async function Historico({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const filtro = sp.f === "jogar" ? "jogar" : "todas";
  const lot = sp.m ?? "todas";
  const [mods, recs] = await Promise.all([
    q<Modalidade>("modalidades?select=*&order=ordem"),
    q(`recomendacoes?select=*&ativa=eq.true${filtro === "jogar" ? "&jogar=eq.true" : ""}${lot !== "todas" ? `&modalidade=eq.${lot}` : ""}&order=data_sorteio.desc,ev_conservador.desc&limit=200`, 0),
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
      <p className="sub">As carteiras que o sistema montou com o seu valor de aposta, conferidas automaticamente depois do sorteio.</p>
      <div className="note">
        <b>Como funciona.</b> Para <b>cada uma das 9 loterias</b>, a cada concurso, o sistema monta uma carteira: o seu valor de aposta inteiro aplicado naquela loteria, em bilhetes diferentes. A carteira fica <b>congelada às 8h do dia do sorteio</b> (12h antes) e é conferida quando o resultado sai. Ela recebe o selo <span className="pill good">APOSTAR</span> se o retorno esperado conservador estava acima do seu mínimo; caso contrário fica como <span className="pill">acompanhamento</span>, registrada só para medir o que teria acontecido. A primeira rodada é a de 09/11/2026; as loterias aparecem à medida que seus sorteios acontecem.
      </div>
      <Tabs items={[{ k: "todas", label: "Todas as loterias" }, ...mods.map((x) => ({ k: x.slug, label: x.nome }))]} current={lot} base="/historico" param="m" extra={{ f: filtro }} />
      <Tabs items={[{ k: "todas", label: "Todas as carteiras" }, { k: "jogar", label: "Só as indicadas para apostar" }]} current={filtro} base="/historico" param="f" extra={{ m: lot }} />

      <div className="row" style={{ gap: 12, marginBottom: 18 }}>
        <div className="stat"><b>{avaliadas.length}</b><span>carteiras conferidas</span></div>
        <div className="stat"><b>{brl(gasto, 2)}</b><span>teria apostado</span></div>
        <div className="stat"><b>{brl(ganho, 2)}</b><span>teria recebido em prêmios</span></div>
        <div className="stat"><b style={{ color: ganho - gasto >= 0 ? "var(--accent)" : "var(--bad)" }}>{brl(ganho - gasto, 2)}</b><span>saldo acumulado</span></div>
      </div>

      {recs.length === 0 && (
        <div className="note">
          {filtro === "jogar"
            ? <>Nenhuma carteira foi indicada para apostar até agora: nenhuma loteria passou do seu retorno mínimo. Isso é o esperado na maior parte do tempo.</>
            : "Ainda não há carteiras registradas para este filtro."}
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
                {r.melhor && <span className="pill mid">melhor opção</span>}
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
      <footer>"Melhor opção" marca a loteria de maior retorno entre as carteiras abertas no momento do congelamento. Se você mudar o valor de aposta, só as carteiras ainda não congeladas são refeitas.</footer>
    </>
  );
}
