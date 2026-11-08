# Loto Quant

Coleta, previsão, auditoria e aprendizado automáticos para as 9 loterias da Caixa.

- `relay/Relay.gs`: ponte no Apps Script da planilha (a Caixa bloqueia servidores de nuvem).
- `supabase/functions/loto/`: sync, importar, prever (ao vivo + backtest walk-forward + valor esperado).
- `web/`: painel Next.js na Vercel.
- `tests/`: teste do motor (`deno run tests/motor_test.ts`).

Toda estratégia é medida contra um grupo de controle aleatório. Previsões ao vivo são gravadas antes do sorteio e nunca sobrescritas.
