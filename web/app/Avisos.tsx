import { atrasadas, dataBR } from "@/lib/db";

// Faixa vermelha quando a coleta de resultados está parada. Sem ela o painel mostra dados velhos como se valessem.
export function AvisoColeta({ prox }: { prox: any[] }) {
  const atr = atrasadas(prox);
  if (!atr.length) return null;
  const mais = atr.reduce((a: any, b: any) => (a.data_proximo < b.data_proximo ? a : b));
  const dias = Math.max(1, Math.round((Date.now() - new Date(`${mais.data_proximo}T23:00:00-03:00`).getTime()) / 86400e3));
  return (
    <div className="note bad" style={{ marginBottom: 16 }}>
      <b>Coleta de resultados parada.</b> {atr.length === prox.length ? "Nenhuma das loterias" : `${atr.length} de ${prox.length} loterias`} recebeu o resultado do último sorteio
      (o mais antigo pendente é de {dataBR(mais.data_proximo)}, há {dias} {dias === 1 ? "dia" : "dias"}). Indicações dessas loterias estão suspensas. Veja a página <a href="/sistema">Sistema</a>.
    </div>
  );
}

// O fato central, sempre visível
export function Honestidade() {
  return (
    <div className="note" style={{ marginBottom: 16 }}>
      <b>Leia antes.</b> Cada sorteio é independente: nenhuma estratégia de números aumenta a chance de acertar, e o backtest
      de mais de 25 mil concursos confirma isso. Aqui não existe aposta "segura". O que dá para melhorar é o <b>valor</b>:
      evitar números populares (para dividir menos se ganhar) e só apostar quando o prêmio acumulado faz cada R$ 1 devolver
      mais em média. Quase sempre esse retorno fica abaixo de R$ 1, ou seja, é perda esperada, e a recomendação é não apostar.
    </div>
  );
}
