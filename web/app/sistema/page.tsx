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
