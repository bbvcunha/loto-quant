import { q, dataBR } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function Sistema() {
  const [exe, prox] = await Promise.all([
    q("execucoes?select=*&order=iniciado_em.desc&limit=60", 30),
    q("v_proximos?select=modalidade,nome,ultimo_concurso,ultima_data,atualizado_em&order=ordem", 30),
  ]);
  return (
    <>
      <h1>Sistema</h1>
      <p className="sub">Saúde da automação: coleta de resultados (a cada hora), geração de previsões e conferência.</p>
      <h2>Metodologia da carteira</h2>
      <div className="card">
        <ol className="passos">
          <li><b>A chance de um bilhete é fixa.</b> Nenhum método muda a probabilidade de acertar de um bilhete; o backtest mede se algum padrão do passado a altera (até agora, não).</li>
          <li><b>Retorno por R$ 1 é constante dentro de uma loteria.</b> Misturar loterias dá a média ponderada, nunca mais que a melhor; o que muda é a distribuição: chance de algum prêmio e chance do prêmio máximo.</li>
          <li><b>Bilhetes espalhados.</b> Os bilhetes de uma carteira são montados para repetir o mínimo de combinações de acertos entre si, elevando a chance de algum prêmio com o mesmo custo (por exemplo, Dia de Sorte com 40 bilhetes: de 69,6% para cerca de 77%).</li>
          <li><b>Anti-multidão, só se validado.</b> A popularidade de cada número é estimada pelo valor pago por ganhador (regressão ridge, sem tendência) e só é aplicada se passar em teste fora da amostra (z ≥ 1,64). Calibração semanal, aos domingos.</li>
          <li><b>Divisão do orçamento</b> por objetivo: maior retorno, maior chance de algum prêmio, maior chance do prêmio máximo, ou equilibrado (máximo retorno com piso de chance, padrão 85%).</li>
          <li><b>Validação:</b> correção de comparações múltiplas (FDR) no placar em R$ e hipóteses pré-registradas testadas só em sorteios futuros.</li>
        </ol>
      </div>
      <h2>Base de resultados</h2>
      <div className="card scroll">
        <table>
          <thead><tr><th>Modalidade</th><th className="n">Último concurso</th><th>Data</th><th>Atualizado em</th></tr></thead>
          <tbody>{prox.map((p: any) => (
            <tr key={p.modalidade}><td>{p.nome}</td><td className="n">{p.ultimo_concurso}</td><td>{dataBR(p.ultima_data)}</td>
              <td className="muted">{new Date(p.atualizado_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</td></tr>
          ))}</tbody>
        </table>
      </div>
      <h2>Execuções recentes</h2>
      <div className="card scroll">
        <table>
          <thead><tr><th>Quando</th><th>Ação</th><th>Status</th><th className="n">Duração</th><th>Resumo</th></tr></thead>
          <tbody>{exe.map((e: any) => (
            <tr key={e.id}>
              <td className="muted">{new Date(e.iniciado_em).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}</td>
              <td className="mono">{e.acao}</td>
              <td>{e.ok ? <span className="pill good">ok</span> : <span className="pill bad">erro</span>}</td>
              <td className="n">{e.duracao_ms != null ? `${(e.duracao_ms / 1000).toFixed(1)}s` : "—"}</td>
              <td className="mono" style={{ fontSize: 11.5, maxWidth: 520, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={JSON.stringify(e.resumo)}>{JSON.stringify(e.resumo)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
