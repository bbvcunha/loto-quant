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
  const [placar, serie] = await Promise.all([
    q(`v_placar?select=*&modalidade=eq.${m}&order=z_score.desc`, 300),
    rpc("evolucao", { p_mod: m, p_origem: "backtest", p_pontos: 160 }),
  ]);
  const bt = placar.filter((p: any) => p.origem === "backtest");
  const av = placar.filter((p: any) => p.origem === "ao_vivo");
  const banda = mod ? 2 * Math.sqrt(mod.var_acertos / 50) : 0.2;

  return (
    <>
      <h1>Placar & Aprendizado</h1>
      <p className="sub">Toda estratégia é comparada com o acaso. Uma ideia só vira "sinal" se superar o aleatório com folga estatística (z ≥ 3) num volume grande de concursos.</p>
      <Tabs items={mods.map((x) => ({ k: x.slug, label: x.nome }))} current={m} base="/placar" param="m" />

      <h2>Registro real (previsões gravadas antes do sorteio)</h2>
      <TabelaPlacar rows={av} />

      <h2>Backtest walk-forward (todo o histórico)</h2>
      <TabelaPlacar rows={bt} />

      <h2>Evolução: desvio médio móvel (50 concursos) em relação ao acaso</h2>
      <Grafico serie={serie} banda={banda} />

      <div className="note">
        <b>Como interpretar.</b> "Vantagem" = acertos médios acima do acaso. O <b>z</b> mede se essa diferença é real ou flutuação: |z| &lt; 2 é ruído comum; com dezenas de estratégias × 9 modalidades, alguns |z| entre 2 e 3 aparecem só por sorte. Por isso o veredito exige z ≥ 3. No gráfico, linhas que oscilam dentro da faixa cinza estão se comportando exatamente como o acaso.
      </div>
      <div className="note warn">
        <b>O que "aprendizado" significa aqui.</b> A estratégia <i>Adaptativo</i> troca, a cada concurso, para quem teve a melhor média recente. Se houver qualquer padrão explorável, ela tende a capturá-lo e o placar mostra. Se ela ficar colada ao aleatório, é a evidência de que não há padrão: o sorteio não tem memória.
      </div>
    </>
  );
}
