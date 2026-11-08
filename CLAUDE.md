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
- `recomendacoes` — uma carteira por (modalidade, concurso), as 9 loterias. Ação `recomendar` (:40 e ao salvar orçamento):
  confere as pendentes, monta/atualiza a carteira de cada loteria até o `prazo` (8h do dia do sorteio = 12h antes das 20h;
  depois disso a linha é congelada), marca `melhor` (maior `ev_conservador` entre as abertas), avisa via ntfy cada `jogar`.
  Retorno por R$ é constante dentro da modalidade → para apostar, concentrar o orçamento na `melhor`.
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
