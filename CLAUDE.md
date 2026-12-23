# Loto Quant — notas de operação

## Infra
- Supabase: projeto `loto-quant` (ref `aykwddmxbfjrlakswvyj`, sa-east-1). Edge function única: `loto`.
- Vercel: projeto `loto-quant` (team `team_lpjTn5LRrzDMvfqAindzriPB`), root `web/`, deploy automático a cada push em `main`.
- A Caixa bloqueia IPs de nuvem (Azion 403). Toda chamada à Caixa passa pela ponte Apps Script (`relay/Relay.gs`)
  instalada na planilha Loto. URL e token ficam em `private.config` — nunca no repositório.
- Desde 28/11/2026 a Caixa também bloqueia o Apps Script (403). Cascata em `caixa.ts#buscarCaixa`: ponte → espelho
  gratuito api.guidi.dev.br (repassa o JSON da Caixa; só IP do Brasil; desliga com `guidi_desligado`) → Firecrawl com saída
  no Brasil (`firecrawl_key`, pago, só resultados devidos e lacunas).
- 22/12/2026: a API da própria Caixa devolve 500 para a Super Sete desde 30/11 (último e concurso específico), e o guidi
  responde 429 depois de ~5 consultas seguidas. Entrou um segundo espelho grátis, loteriascaixa-api.herokuapp.com
  (formato próprio, convertido em `caixa.ts#espelho2ParaCaixa`; desliga com `espelho2_desligado`), entre o guidi e o
  Firecrawl. Depois de um 429 o guidi fica fora por 60 s. O `sync` consulta primeiro as loterias atrasadas e devidas.
  O `sync` tem limite de tempo (`sync_orcamento_ms`, padrão 110 s): nenhuma consulta começa depois do prazo e o
  tempo de espera de cada uma é cortado para caber nos 150 s da Edge Function.
- Avisos: canal principal Telegram (`telegram_token` + `telegram_chat_id` em `private.config`). O ntfy.sh grátis conta por IP
  (compartilhado no Supabase) e devolve 429 mesmo com conta/token; só serve com plano pago. `avisar` tenta todos os canais.
- Migrações versionadas em `supabase/migrations/` (as anteriores a 11/12/2026 só existem no banco: falta um dump).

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

## Rodada, limiar e avisos (11/12/2026)
- Orçamento vale por rodada = semana do sorteio (seg–dom); o custo das indicações já congeladas na semana é descontado
  (`portfolio.ts#planejar`). Só recebe dinheiro loteria com `ev_conservador >= pref_alerta_minimo` (padrão 1,00).
  Objetivo padrão `ev`. Abaixo do limiar a recomendação é "não apostar".
- Avisos ntfy: oportunidade (indicação nova), prêmio, resumo semanal (segunda 9h, prova de vida), alarme de coleta parada
  (`saude.ts`, no máximo 1 a cada 24 h; registrados em `execucoes` como `aviso:<tipo>`). Execução com falha parcial
  grava `ok=false` (`_ok` no resumo).
- Mega da Virada (`ev.ts#ehVirada`, 31/12): prêmio não acumula; volume pela razão prêmio/arrecadação de 2025 (0,357).
- Placar em R$ com régua exata: ação `retorno` → `retorno_exato` (Σ P(faixa)×valor por concurso, sem bilhete de controle).
- Anti-multidão liga com t_oos ≥ 3; só desliga se o teste de bolso der z ≤ −2. GAMMA = 1,5.

## Rotinas (pg_cron)
- `loto-sync` :05 — últimos resultados + lacunas.  `loto-prever-<slug>` :17–:33 escalonado.
- `loto-retorno-exato-<slug>` diário 06:05+ UTC.  `loto-backfill` (hora em hora após a migração de 11/12) — completa backtest em lotes de 1200 (no-op quando em dia).  `loto-placar` :45.

## Regras do motor
- Edge function tem ~2 s de CPU: nunca disparar as 9 modalidades em paralelo; backtest sempre em lotes.
- Toda estratégia nova entra em `motor.ts` (`escolher` + `estrategiasDe`) e é julgada contra `aleatorio`.
- Mudou a lógica de uma estratégia existente? Suba `VERSAO`, apague as linhas `origem='backtest'`
  da modalidade e deixe o `loto-backfill` recalcular. Previsões ao vivo antigas permanecem como registro histórico.
- Testes: `deno test -A tests/correcoes_test.ts` e `deno run -A tests/novo_test.ts` (CI em `.github/workflows/testes.yml`).
- Veredito exige z ≥ 3 (comparações múltiplas: 9 modalidades × 7 estratégias).
