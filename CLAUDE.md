# Loto Quant — notas de operação

## Infra
- Supabase: projeto `loto-quant` (ref `aykwddmxbfjrlakswvyj`, sa-east-1). Edge function única: `loto`.
- Vercel: projeto `loto-quant` (team `team_lpjTn5LRrzDMvfqAindzriPB`), root `web/`, deploy automático a cada push em `main`.
- A Caixa bloqueia IPs de nuvem (Azion 403). Toda chamada à Caixa passa pela ponte Apps Script (`relay/Relay.gs`)
  instalada na planilha Loto. URL e token ficam em `private.config` — nunca no repositório.

## Banco (schema `public`, leitura anônima; escrita só service_role)
- `modalidades` — config + probabilidades exatas (acertos_esperados, var_acertos, p_premio, p_jackpot).
- `concursos` — resultados oficiais (PK modalidade+concurso). Super Sete: `dezenas` em ordem de coluna.
- `previsoes` — `origem` = `ao_vivo` (congelada, gravada antes do sorteio, NUNCA sobrescrever) | `backtest`.
- `ev_snapshots` — valor esperado por concurso futuro.  `execucoes` — log das rotinas.
- `v_avaliacoes` → `mv_avaliacoes` (materializada, refresh `private.atualizar_placar()`), `v_placar`, `v_evolucao`,
  `evolucao(mod, origem, pontos)`, `v_proximos`.
- `private.config`, `private.chamar_loto(body)`, `private.backfill_um()`, `private.prever_todas()`.

## Carteira e avisos
- Preferências do usuário em `private.config` (`pref_orcamento`, `pref_alerta_minimo`, `pref_ntfy_topico`), lidas/gravadas
  pelas RPCs `ler_preferencias` / `salvar_preferencia` / `testar_aviso`, que exigem `admin_token` (env `LOTO_ADMIN_TOKEN` na Vercel).
- `recomendacoes` — uma linha por (modalidade, concurso), as 9 loterias. Ação `recomendar` (:40 e ao salvar preferências):
  confere as pendentes, aloca o orçamento entre as loterias abertas (`portfolio.ts#alocar`, objetivo `pref_objetivo` ∈
  ev|prob|jackpot|equilibrado, piso `pref_piso`=0,85 de P(algum prêmio)), gera até 60 bilhetes de referência por loteria
  (`motor.ts#gerarBilhetes`: espalhados + anti-multidão se validado). Carteira indicada = os `n_carteira` primeiros bilhetes
  (`jogar` = n_carteira>0). Congela no `prazo` (8h do dia do sorteio). Plano agregado em `carteira_plano` (id=1).
  Retorno por R$ é constante dentro da modalidade: misturar nunca passa da melhor loteria; só troca retorno por chance.
- Calibração semanal (domingo, `loto-calibrar-<slug>`): ação `calibrar` → `popularidade_modelo` / `popularidade`
  (ridge do valor por ganhador; `usar` só com t_oos≥3 e ganho no teste de bolso z≥1,64) e elasticidade das vendas
  (usada em `prever` só se t≥3). `mv_retorno` (R$ por método vs aleatório pareado, refresh diário `loto-retorno`).
  `hipoteses`/`v_hipoteses`: hipóteses pré-registradas testadas só no futuro. RPC `salvar_preferencias(p_token,p_valores)`.
- `ev_conservador`: λ de divisão × `fator_vendas` (prêmio alvo / prêmio do último sorteio, limitado a [1,10]).

## Rotinas (pg_cron)
- `loto-sync` :05 — últimos resultados + lacunas.  `loto-prever-<slug>` :17–:33 escalonado.
- `loto-backfill` */2 min — completa backtest em lotes de 1200 (no-op quando em dia).  `loto-placar` :45.

## Regras do motor
- Edge function tem ~2 s de CPU: nunca disparar as 9 modalidades em paralelo; backtest sempre em lotes.
- Toda estratégia nova entra em `motor.ts` (`escolher` + `estrategiasDe`) e é julgada contra `aleatorio`.
- Mudou a lógica de uma estratégia existente? Suba `VERSAO`, apague as linhas `origem='backtest'`
  da modalidade e deixe o `loto-backfill` recalcular. Previsões ao vivo antigas permanecem como registro histórico.
- Teste local: `deno run tests/motor_test.ts`.
- Veredito exige z ≥ 3 (comparações múltiplas: 9 modalidades × 7 estratégias).
