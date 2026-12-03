-- Agendamentos da loja (só onde há pg_cron e Vault, isto é, no Supabase; ignorado nos testes locais):
--   · a cada 10 min devolve à vitrine as peças de pedidos não pagos no prazo;
--   · a cada 20 min chama a função regua-carrinho, que envia os e-mails devidos.
-- A chave do agendamento é gerada aqui e fica só no Vault; ninguém precisa copiá-la.
do $$
begin
  if not exists (select 1 from pg_namespace where nspname = 'cron') or not exists (select 1 from pg_namespace where nspname = 'vault') then
    raise notice 'Agendamentos: pg_cron ou Vault ausentes, nada feito.';
    return;
  end if;
  create extension if not exists pg_net;
  if not exists (select 1 from vault.secrets where name = 'regua_carrinho_chave') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'regua_carrinho_chave',
      'Chave do agendamento da régua de carrinho (pg_cron -> função regua-carrinho)');
  end if;
  execute $f$
    create or replace function private.regua_chave_ok(p text) returns boolean
    language sql stable security definer set search_path = '' as $q$
      select char_length(p) >= 32 and exists (select 1 from vault.decrypted_secrets where name = 'regua_carrinho_chave' and decrypted_secret = p)
    $q$ $f$;
  execute 'revoke all on function private.regua_chave_ok(text) from public, anon, authenticated, service_role';
  perform cron.schedule('checkout-expirar-reservas', '*/10 * * * *', 'select private.liberar_reservas_vencidas()');
  perform cron.schedule('regua-carrinho', '*/20 * * * *', $c$
    select net.http_post(
      url := 'https://kernpudxhwkpoadahgqj.supabase.co/functions/v1/regua-carrinho',
      headers := jsonb_build_object('Content-Type', 'application/json',
        'x-regua-chave', (select decrypted_secret from vault.decrypted_secrets where name = 'regua_carrinho_chave')),
      body := '{}'::jsonb, timeout_milliseconds := 30000)
  $c$);
end $$;
