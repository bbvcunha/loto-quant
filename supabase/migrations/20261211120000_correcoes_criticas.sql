-- Correções críticas (revisão de 11/12/2026). Aplicar ANTES de publicar a nova versão da edge function `loto`.
-- Tudo aqui é aditivo: não apaga nem altera dados existentes.

-- 1) Campos da API da Caixa que eram descartados
alter table public.concursos add column if not exists valor_arrecadado numeric;          -- volume real de apostas (R$)
alter table public.concursos add column if not exists valor_acumulado_especial numeric;  -- reserva da Mega da Virada
alter table public.concursos add column if not exists concurso_especial boolean;         -- Virada, São João etc.

-- 2) Placar em R$ com régua exata (ação `retorno` da edge function)
create table if not exists public.retorno_exato (
  modalidade text not null,
  estrategia text not null,
  origem text not null,                 -- backtest | ao_vivo
  n integer not null,
  retorno_por_real double precision,    -- média do que a estratégia teria recebido por R$ 1 (faixas abaixo do principal)
  esperado_por_real double precision,   -- média do retorno exato de um bilhete ao acaso nos mesmos concursos
  dif_medio double precision,           -- diferença pareada média
  ep double precision,                  -- erro-padrão da diferença
  z double precision,
  atualizado_em timestamptz not null default now(),
  primary key (modalidade, estrategia, origem)
);
alter table public.retorno_exato enable row level security;
drop policy if exists "leitura publica" on public.retorno_exato;
create policy "leitura publica" on public.retorno_exato for select to anon, authenticated using (true);
grant select on public.retorno_exato to anon, authenticated;

-- 3) Rotina diária do placar exato (escalonada: a função tem ~2 s de CPU)
do $$
declare m text; i int := 0;
begin
  for m in select slug from public.modalidades order by ordem loop
    perform cron.schedule('loto-retorno-exato-' || m, (5 + i * 2)::text || ' 6 * * *',
      format($f$select private.chamar_loto('{"acao":"retorno","modalidade":"%s"}')$f$, m));
    i := i + 1;
  end loop;
end $$;

-- 4) O backfill roda a cada 2 min mesmo quando está em dia (720 execuções/dia sem efeito). Uma vez por hora basta.
select cron.alter_job((select jobid from cron.job where jobname = 'loto-backfill'), schedule := '50 * * * *')
where exists (select 1 from cron.job where jobname = 'loto-backfill');

-- 5) Novo padrão aprovado em 11/12/2026: objetivo "maior retorno esperado"
update private.config set valor = 'ev', atualizado_em = now() where chave = 'pref_objetivo';

-- 6) Configuração opcional (preencher à mão em private.config, sem commitar valores):
--    firecrawl_key               chave da API do Firecrawl: fonte reserva quando a ponte Apps Script recebe 403
--    firecrawl_max_por_execucao  limite de consultas pagas por execução (padrão 12)
--    ntfy_token                  token do ntfy, se o tópico for protegido
