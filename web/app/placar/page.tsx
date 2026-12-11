import { q, rpc, num, NOMES_ESTRATEGIA, DESCRICOES, type Modalidade } from "@/lib/db";
import { Tabs } from "../Tabs";

export const revalidate = 300;

const CORES: Record<string, string> = {
  aleatorio: "#8b98a9", quentes_100: "#f2555a", atrasadas: "#58a6ff", ciclo: "#c792ea",
  motor_legado: "#f0b429", anti_divisao: "#2bd4c5", adaptativo: "#4cc38a",
};

function veredito(z: number | null, n: number) {
  if (z == null || n < 30) return <span className="pill">poucos dados</span>;
  if (z >= 3) return <span className="pill good">sinal acima do acaso</span>;
  if (z <= -3) return <span className="pill bad">pior que o acaso</span>;
  if (Math.abs(z) >= 2) return <span className="pill mid">flutuação (não confirmado)</span>;
  return <span className="pill">igual ao acaso</span>;
}


// Cauda normal bilateral (Abramowitz-Stegun) e correção de Benjamini–Hochberg (FDR)
function pBilateral(z: number) {
  const a = Math.abs(z), t = 1 / (1 + 0.2316419 * a);
  const d = 0.3989423 * Math.exp((-a * a) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return Math.min(1, 2 * p);
}
function qValores(ps: number[]) {
  const m = ps.length, ord = ps.map((p, i) => [p, i] as [number, number]).sort((a, b) => a[0] - b[0]);
  const q = new Array(m).fill(1);
  let min = 1;
  for (let k = m - 1; k >= 0; k--) { min = Math.min(min, (ord[k][0] * m) / (k + 1)); q[ord[k][1]] = min; }
  return q;
}

function TabelaRetorno({ rows, qmap, exata }: { rows: any[]; qmap: Map<string, number>; exata: boolean }) {
  if (!rows.length) return <div className="note">Sem dados ainda.</div>;
  return (
    <div className="card scroll">
      <table>
        <thead><tr><th>Estratégia</th><th className="n">Jogos</th><th className="n">Retorno por R$ 1 (faixas abaixo do prêmio máximo)</th>{exata && <th className="n">Acaso (exato)</th>}<th className="n">{exata ? "Diferença vs. acaso exato" : "Diferença vs. aleatório"}</th><th className="n">z</th><th className="n">q (FDR)</th><th>Veredito</th></tr></thead>
        <tbody>{rows.map((r) => {
          const qv = qmap.get(`${r.modalidade}|${r.estrategia}`);
          return (
            <tr key={r.estrategia}>
              <td>{NOMES_ESTRATEGIA[r.estrategia] ?? r.estrategia}</td>
              <td className="n">{num(r.n, 0)}</td>
              <td className="n">R$ {num(r.retorno_por_real, 3)}</td>
              {exata && <td className="n">R$ {num(r.esperado, 3)}</td>}
              <td className="n" style={{ color: r.estrategia === "aleatorio" && !exata ? undefined : r.dif_medio > 0 ? "var(--accent)" : "var(--bad)" }}>{r.estrategia === "aleatorio" && !exata ? "—" : `${r.dif_medio > 0 ? "+" : ""}${num(r.dif_medio, 4)}`}</td>
              <td className="n">{r.z_vs_aleatorio == null ? "—" : num(r.z_vs_aleatorio, 2)}</td>
              <td className="n">{qv == null ? "—" : num(qv, 3)}</td>
              <td>{r.estrategia === "aleatorio" ? <span className="pill" title="Teste de sanidade: com a régua exata, o aleatório deve ficar perto de zero.">{exata ? (Math.abs(Number(r.z_vs_aleatorio)) < 3 ? "controle ok" : "controle fora: verificar") : "régua"}</span> : qv != null && qv < 0.05 && r.dif_medio > 0 ? <span className="pill good">ganho real</span> : <span className="pill">sem evidência</span>}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

function Grafico({ serie, banda }: { serie: any[]; banda: number }) {
  if (!serie.length) return <div className="note">Sem dados de evolução ainda.</div>;
  const W = 1100, H = 260, P = 34;
  const concs = serie.map((s) => s.concurso_alvo);
  const x0 = Math.min(...concs), x1 = Math.max(...concs);
  const ymax = Math.max(banda * 1.6, ...serie.map((s) => Math.abs(Number(s.desvio_mm50)))) * 1.1;
  const X = (c: number) => P + ((c - x0) / Math.max(1, x1 - x0)) * (W - 2 * P);
  const Y = (v: number) => H / 2 - (v / ymax) * (H / 2 - 14);
  const porE = new Map<string, any[]>();
  for (const s of serie) { if (!porE.has(s.estrategia)) porE.set(s.estrategia, []); porE.get(s.estrategia)!.push(s); }
  return (
    <div className="card scroll">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ minWidth: 640 }} role="img" aria-label="Desvio móvel de acertos versus acaso">
        <rect x={P} y={Y(banda)} width={W - 2 * P} height={Y(-banda) - Y(banda)} fill="rgba(139,152,169,.10)" />
        <line x1={P} x2={W - P} y1={Y(0)} y2={Y(0)} stroke="#8b98a9" strokeDasharray="4 4" />
        <text x={W - P} y={Y(banda) - 4} fill="#8b98a9" fontSize="11" textAnchor="end">faixa normal do acaso (±2σ)</text>
        <text x={P} y={H - 6} fill="#8b98a9" fontSize="11">concurso {x0}</text>
        <text x={W - P} y={H - 6} fill="#8b98a9" fontSize="11" textAnchor="end">concurso {x1}</text>
        {[...porE.entries()].map(([e, pts]) => (
          <polyline key={e} fill="none" stroke={CORES[e] ?? "#fff"} strokeWidth={e === "adaptativo" ? 2.2 : 1.3} opacity={e === "aleatorio" ? 0.6 : 0.95}
            points={pts.map((p) => `${X(p.concurso_alvo).toFixed(1)},${Y(Number(p.desvio_mm50)).toFixed(1)}`).join(" ")} />
        ))}
      </svg>
      <div className="row" style={{ fontSize: 12 }}>
        {[...porE.keys()].map((e) => <span key={e}><span style={{ color: CORES[e] }}>━</span> {NOMES_ESTRATEGIA[e]}</span>)}
      </div>
    </div>
  );
}

function TabelaPlacar({ rows }: { rows: any[] }) {
  if (!rows.length) return <div className="note">Sem dados ainda.</div>;
  return (
    <div className="card scroll">
      <table>
        <thead><tr><th>Estratégia</th><th className="n">Jogos</th><th className="n">Média de acertos</th><th className="n">Acaso</th><th className="n">Vantagem</th><th className="n">z</th><th className="n">% premiado</th><th className="n">% acaso</th><th>Veredito</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.estrategia} className={r.estrategia === "adaptativo" ? "hl" : ""}>
              <td title={DESCRICOES[r.estrategia]}>{NOMES_ESTRATEGIA[r.estrategia] ?? r.estrategia}</td>
              <td className="n">{num(r.n, 0)}</td>
              <td className="n">{num(r.media_acertos, 3)}</td>
              <td className="n">{num(r.esperado_acaso, 3)}</td>
              <td className="n" style={{ color: r.vantagem > 0 ? "var(--accent)" : r.vantagem < 0 ? "var(--bad)" : undefined }}>{r.vantagem > 0 ? "+" : ""}{num(r.vantagem, 3)}</td>
              <td className="n">{num(r.z_score, 2)}</td>
              <td className="n">{num(r.taxa_premio * 100, 2)}%</td>
              <td className="n">{num(r.taxa_premio_acaso * 100, 2)}%</td>
              <td>{veredito(r.z_score, r.n)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function Placar({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const mods = await q<Modalidade>("modalidades?select=*&order=ordem");
  const m = sp.m ?? "megasena";
  const mod = mods.find((x) => x.slug === m);
  const [placar, serie, retAntigo, retExato, hipoteses, modelos] = await Promise.all([
    q(`v_placar?select=*&modalidade=eq.${m}&order=z_score.desc`, 300),
    rpc("evolucao", { p_mod: m, p_origem: "backtest", p_pontos: 160 }),
    q("mv_retorno?select=*&origem=eq.backtest", 300),
    q("retorno_exato?select=*&origem=eq.backtest", 300),
    q("v_hipoteses?select=*", 300),
    q("popularidade_modelo?select=modalidade,faixa,r_oos,t_oos,ganho_oos,z_ganho,usar,elasticidade,elasticidade_ok,detalhes,atualizado_em", 300),
  ]);
  // Régua exata (retorno_exato) quando disponível; senão o placar antigo contra um bilhete aleatório.
  const exata = retExato.length > 0;
  const retTodos: any[] = exata
    ? retExato.map((r: any) => ({ ...r, z_vs_aleatorio: r.z, esperado: r.esperado_por_real }))
    : retAntigo;
  // FDR de Benjamini–Hochberg sobre TODAS as comparações do backtest (9 modalidades × estratégias, exceto o aleatório)
  const comps = retTodos.filter((r: any) => r.estrategia !== "aleatorio" && r.z_vs_aleatorio != null);
  const qs = qValores(comps.map((r: any) => pBilateral(Number(r.z_vs_aleatorio))));
  const qmap = new Map<string, number>(comps.map((r: any, i: number) => [`${r.modalidade}|${r.estrategia}`, qs[i]]));
  const retMod = retTodos.filter((r: any) => r.modalidade === m).sort((a: any, b: any) => Number(b.retorno_por_real) - Number(a.retorno_por_real));
  const nomeMod = (slug: string) => mods.find((x) => x.slug === slug)?.nome ?? slug;
  const modeloAtual = modelos.find((x: any) => x.modalidade === m);
  const bt = placar.filter((p: any) => p.origem === "backtest");
  const av = placar.filter((p: any) => p.origem === "ao_vivo");
  const banda = mod ? 2 * Math.sqrt(mod.var_acertos / 50) : 0.2;

  return (
    <>
      <h1>Placar & Aprendizado</h1>
      <p className="sub">Aqui o sistema testa, sem parar, se existe alguma forma de escolher números que acerte mais do que o puro acaso.</p>

      <div className="card" style={{ marginBottom: 18 }}>
        <h3 style={{ margin: "0 0 8px" }}>Como o aprendizado funciona</h3>
        <ol className="passos">
          <li><b>Antes de cada sorteio</b>, 7 estratégias escolhem números, cada uma com uma lógica diferente (quentes, atrasadas, ciclo, o score da planilha antiga, anti-divisão, aleatório e adaptativo). As escolhas ficam gravadas e não podem ser alteradas.</li>
          <li><b>Depois do sorteio</b>, cada escolha é conferida e entra na conta da sua estratégia.</li>
          <li><b>O aleatório é a régua.</b> Ele escolhe números ao acaso; qualquer estratégia que não o supere com folga não tem poder de previsão, por mais lógica que pareça.</li>
          <li><b>O adaptativo aprende.</b> Antes de cada concurso ele olha o desempenho dos últimos 100 concursos de cada estratégia e copia a líder. Se surgir um padrão real, ele o captura sozinho; se ficar colado ao aleatório, é sinal de que não há padrão a capturar.</li>
          <li><b>O veredito é estatístico.</b> O índice <b>z</b> mede se a diferença para o acaso é real ou sorte. Só z ≥ 3 conta como sinal na tabela de acertos, porque com 7 estratégias × 9 modalidades alguns z entre 2 e 3 aparecem por pura sorte. Na tabela de R$ usamos a correção de falsas descobertas (FDR).</li>
        </ol>
        <div className="row" style={{ gap: 12, marginTop: 6 }}>
          <div className="stat"><b>Automático</b><span>nenhuma ação sua é necessária</span></div>
          <div className="stat"><b>De hora em hora</b><span>resultados, previsões e conferência</span></div>
          <div className="stat"><b>:45 de cada hora</b><span>este placar é recalculado</span></div>
        </div>
        <p className="muted" style={{ fontSize: 13, margin: "12px 0 0" }}>Duas tabelas: o <b>registro real</b> (previsões gravadas antes do sorteio, a partir de 08/11/2026, que cresce a cada concurso) e o <b>backtest</b> (a mesma regra aplicada a todo o histórico, usando só os dados anteriores a cada concurso). Se uma estratégia brilhar no backtest mas não no registro real, foi sorte.</p>
      </div>

      <Tabs items={mods.map((x) => ({ k: x.slug, label: x.nome }))} current={m} base="/placar" param="m" />

      <h2>Registro real (previsões gravadas antes do sorteio)</h2>
      <TabelaPlacar rows={av} />

      <h2>Backtest walk-forward (todo o histórico)</h2>
      <TabelaPlacar rows={bt} />

      <h2>Retorno em R$ por método (backtest)</h2>
      <p className="muted" style={{ fontSize: 13, marginTop: -4 }}>Acertar mais números não é o mesmo que ganhar mais dinheiro. Aqui cada método é medido pelo que teria pago por R$ 1 apostado nas faixas abaixo do prêmio máximo (o prêmio máximo é raro demais para medir). A comparação com o aleatório é pareada, concurso a concurso. O q é a probabilidade ajustada por comparações múltiplas ({comps.length} testes); só q &lt; 0,05 com diferença positiva conta como ganho real.</p>
      {exata
        ? <p className="muted" style={{ fontSize: 12.5, marginTop: -4 }}>Régua exata: em cada concurso, o retorno de um bilhete ao acaso é calculado pelo rateio (Σ probabilidade × valor pago), sem sorteio de controle. O aleatório aparece só como teste de sanidade.</p>
        : <p className="muted" style={{ fontSize: 12.5, marginTop: -4 }}>Atenção: comparação contra um único bilhete aleatório por concurso (ruidosa). A régua exata aparece aqui depois da próxima atualização diária.</p>}
      <TabelaRetorno rows={retMod} qmap={qmap} exata={exata} />

      <h2>Hipóteses pré-registradas (teste adiante, sem olhar o passado)</h2>
      <p className="muted" style={{ fontSize: 13, marginTop: -4 }}>Fixadas antes dos próximos sorteios: se as dezenas mais frequentes até hoje continuam acertando acima do acaso. Só vale o que acontece depois da data de registro.</p>
      <div className="card scroll">
        {hipoteses.length === 0 ? <div className="note">Ainda sem sorteios posteriores ao registro.</div> : (
          <table>
            <thead><tr><th>Loteria</th><th>Hipótese</th><th className="n">Sorteios</th><th className="n">Média de acertos</th><th className="n">Esperado pelo acaso</th><th className="n">z</th></tr></thead>
            <tbody>{hipoteses.map((h: any, i: number) => (
              <tr key={i}><td>{nomeMod(h.modalidade)}</td><td>{h.descricao ?? h.hipotese ?? "dezenas mais frequentes"}</td><td className="n">{num(h.n, 0)}</td><td className="n">{num(h.media, 3)}</td><td className="n">{num(h.esperado, 3)}</td><td className="n">{Number(h.n) < 30 ? <span className="pill" title="Com menos de 30 sorteios a aproximação normal do z não vale; resultados extremos são comuns.">poucos dados</span> : h.z == null ? "—" : num(h.z, 2)}</td></tr>
            ))}</tbody>
          </table>
        )}
      </div>

      <h2>Modelo de popularidade (o que a multidão joga)</h2>
      <p className="muted" style={{ fontSize: 13, marginTop: -4 }}>Estimado do valor pago por ganhador: quando saem números muito jogados há mais ganhadores e o prêmio por cabeça cai. Entra nos bilhetes sempre que prevê o valor pago fora da amostra (t ≥ 3), porque evitar números populares não custa nada em chance de acerto; só é desligado se os bilhetes impopulares renderem significativamente menos no teste (z ≤ −2). Isso não aumenta a chance de acertar; só reduz a divisão do prêmio.</p>
      <div className="card scroll">
        <table>
          <thead><tr><th>Loteria</th><th>Faixa usada</th><th className="n">Correlação fora da amostra</th><th className="n">Ganho no teste</th><th className="n">z</th><th className="n">Elasticidade das vendas</th><th>Usado nos bilhetes?</th></tr></thead>
          <tbody>{modelos.map((x: any) => (
            <tr key={x.modalidade} className={x.modalidade === m ? "hl" : ""}>
              <td>{nomeMod(x.modalidade)}</td><td>{x.faixa ?? "—"}</td>
              <td className="n">{x.r_oos == null ? "—" : num(x.r_oos, 2)}</td>
              <td className="n">{x.ganho_oos == null ? "—" : `${num(x.ganho_oos * 100, 1)}%`}</td>
              <td className="n">{x.z_ganho == null ? "—" : num(x.z_ganho, 2)}</td>
              <td className="n">{x.elasticidade_ok ? num(x.elasticidade, 2) : "proporcional (1,0)"}</td>
              <td>{x.usar ? <span className="pill good">sim</span> : <span className="pill" title={x.detalhes?.motivo}>não</span>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {modeloAtual && !modeloAtual.usar && <p className="muted" style={{ fontSize: 12.5 }}>{nomeMod(m)}: {modeloAtual.detalhes?.motivo}.</p>}

      <h2>Evolução: desvio médio móvel (50 concursos) em relação ao acaso</h2>
      <p className="muted" style={{ fontSize: 13, marginTop: -4 }}>Linha acima de zero = acertando mais que o acaso naquele período. Dentro da faixa cinza = flutuação normal. Uma estratégia com poder real ficaria consistentemente acima da faixa.</p>
      <Grafico serie={serie} banda={banda} />

    </>
  );
}
