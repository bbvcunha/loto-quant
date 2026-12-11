import { q, dataBR } from "@/lib/db";
import { AvisoColeta } from "../Avisos";

export const dynamic = "force-dynamic";

export default async function Sistema() {
  const [exe, prox] = await Promise.all([
    q("execucoes?select=*&order=iniciado_em.desc&limit=60", 30),
    q("v_proximos?select=modalidade,nome,ultimo_concurso,ultima_data,atualizado_em,proximo_concurso,data_proximo&order=ordem", 30),
  ]);
  return (
    <>
      <h1>Sistema</h1>
      <p className="sub">Saúde da automação: coleta de resultados (a cada hora), geração de previsões e conferência. Uma execução com qualquer falha parcial aparece como erro.</p>
      <AvisoColeta prox={prox.map((p: any) => ({ ...p }))} />
      <h2>Metodologia da carteira</h2>
      <div className="card">
        <ol className="passos">
          <li><b>A chance de um bilhete é fixa.</b> Nenhum método muda a probabilidade de acertar de um bilhete; o backtest mede se algum padrão do passado a altera (até agora, não).</li>
          <li><b>Retorno por R$ 1 é constante dentro de uma loteria.</b> Misturar loterias dá a média ponderada, nunca mais que a melhor; o que muda é a distribuição: chance de algum prêmio e chance do prêmio máximo.</li>
          <li><b>Bilhetes espalhados.</b> Os bilhetes de uma carteira são montados para repetir o mínimo de combinações de acertos entre si, elevando a chance de algum prêmio com o mesmo custo (por exemplo, Dia de Sorte com 40 bilhetes: de 69,6% para cerca de 77%).</li>
          <li><b>Anti-multidão.</b> A popularidade de cada número é estimada pelo valor pago por ganhador (regressão ridge, sem tendência) e é aplicada sempre que prevê o valor pago fora da amostra (t ≥ 3); custa nada em chance de acerto. Calibração semanal, aos domingos.</li>
          <li><b>Orçamento por rodada</b> (semana do sorteio): só recebe dinheiro a loteria com retorno esperado conservador por R$ 1 acima do seu limiar; o que já congelou na semana é descontado. Objetivo padrão: maior retorno esperado.</li>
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
