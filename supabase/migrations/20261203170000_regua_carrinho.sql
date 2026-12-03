-- Régua de carrinho abandonado (decisão da Yasmin, 03/12/2026): caminho mais simples e sem esforço para a cliente.
-- Usa só o e-mail e o WhatsApp que a cliente já digitou no checkout (com aviso de transparência na tela).
--   · E-mail automático 1 h depois: "sua peça ainda está aqui, pode esgotar".
--   · E-mail automático 24 h depois: "combina com…" + não perca.
--   · WhatsApp: a Rose envia pelo painel, com um clique (sem API da Meta).
-- Toda mensagem tem "não quero mais receber"; a recusa vale para todos os lembretes futuros da cliente.
begin;

alter table public.clientes add column lembretes_recusados_em timestamptz;

create table public.lembretes_carrinho (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references public.pedidos(id) on delete restrict,
  etapa text not null check (etapa in ('email_1h','email_24h','whatsapp')),
  status text not null default 'enviando' check (status in ('enviando','enviado','erro')),
  sair_hash text check (sair_hash is null or sair_hash ~ '^[0-9a-f]{64}$'),
  erro text check (erro is null or char_length(erro) <= 400),
  criado_em timestamptz not null default now(),
  enviado_em timestamptz,
  enviado_por uuid references auth.users(id) on delete restrict,
  unique (pedido_id, etapa)
);
alter table public.lembretes_carrinho enable row level security;
revoke all on public.lembretes_carrinho from anon, authenticated;

-- Pedidos do site que não foram pagos, de clientes que não recusaram lembretes e sem compra paga depois,
-- com pelo menos uma peça ainda disponível. Um por cliente (o mais recente), até 7 dias.
create function private.carrinhos_abandonados() returns table (pedido_id uuid, cliente_id uuid, criado_em timestamptz)
language sql stable security definer set search_path = '' as $$
  select distinct on (p.cliente_id) p.id, p.cliente_id, p.criado_em
  from public.pedidos p join public.clientes c on c.id = p.cliente_id
  where p.canal = 'site' and p.status_pagamento = 'pendente' and p.status_pedido in ('aberto','cancelado')
    and p.criado_em < now() - interval '1 hour' and p.criado_em > now() - interval '7 days'
    and c.lembretes_recusados_em is null and c.mesclado_em_cliente_id is null
    and not exists (select 1 from public.pedidos q where q.cliente_id = p.cliente_id
      and q.status_pagamento in ('confirmado','recebido') and q.criado_em >= p.criado_em - interval '1 hour')
    and not exists (select 1 from public.pedidos q where q.cliente_id = p.cliente_id and q.canal = 'site'
      and q.status_pagamento = 'pendente' and q.status_pedido = 'aberto' and q.criado_em > p.criado_em)
    and exists (select 1 from public.itens_pedido i where i.pedido_id = p.id and private.saldo_publico(i.variacao_id) > 0)
  order by p.cliente_id, p.criado_em desc;
$$;

-- Itens do pedido (com disponibilidade) e até 3 sugestões disponíveis da mesma categoria.
create function private.regua_conteudo(p_pedido uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'itens', coalesce((select jsonb_agg(jsonb_build_object('codigo', pr.codigo, 'nome', pr.nome, 'foto', (select m.caminho_storage from public.midias m where m.produto_id = pr.id and m.tipo = 'foto' order by m.principal desc, m.ordem limit 1),
        'disponivel', private.saldo_publico(i.variacao_id) > 0) order by i.criado_em)
      from public.itens_pedido i join public.produtos pr on pr.id = i.produto_id where i.pedido_id = p_pedido), '[]'::jsonb),
    'sugestoes', coalesce((select jsonb_agg(jsonb_build_object('codigo', s.codigo, 'nome', s.nome, 'preco', private.preco_venda(s.id), 'foto', s.foto))
      from (select * from (select distinct on (pr.id) pr.id, pr.codigo, pr.nome, pr.ordem_vitrine, (select m.caminho_storage from public.midias m where m.produto_id = pr.id and m.tipo = 'foto' order by m.principal desc, m.ordem limit 1) as foto
            from public.produtos pr join public.variacoes v on v.produto_id = pr.id
            where pr.ativo and pr.arquivado_em is null and pr.status_catalogo = 'publicado' and not coalesce(pr.dado_teste, false)
              and private.saldo_publico(v.id) > 0
              and pr.categoria_id in (select p2.categoria_id from public.itens_pedido i2 join public.produtos p2 on p2.id = i2.produto_id where i2.pedido_id = p_pedido)
              and pr.id not in (select i3.produto_id from public.itens_pedido i3 where i3.pedido_id = p_pedido)
            order by pr.id) d order by d.ordem_vitrine nulls last, d.codigo limit 3) s), '[]'::jsonb));
$$;

-- Servidor (edge function regua-carrinho, service_role): separa os e-mails devidos, registra resultado e a recusa.
create function public.regua_servidor(p_acao text, p_dados jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r record; v_token text; v_saida jsonb := '[]'::jsonb; v_id uuid; v_hash text; v_etapa text;
begin
  if p_acao = 'pendentes' then
    for r in
      select a.pedido_id, a.criado_em, c.nome, c.email_normalizado as email, p.numero
      from private.carrinhos_abandonados() a join public.clientes c on c.id = a.cliente_id join public.pedidos p on p.id = a.pedido_id
      where c.email_normalizado is not null
      limit 30
    loop
      v_etapa := case
        when r.criado_em < now() - interval '24 hours' and r.criado_em > now() - interval '72 hours'
             and not exists (select 1 from public.lembretes_carrinho l where l.pedido_id = r.pedido_id and l.etapa = 'email_24h') then 'email_24h'
        when r.criado_em > now() - interval '24 hours'
             and not exists (select 1 from public.lembretes_carrinho l where l.pedido_id = r.pedido_id and l.etapa = 'email_1h') then 'email_1h'
        end;
      continue when v_etapa is null;
      v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
      insert into public.lembretes_carrinho (pedido_id, etapa, sair_hash)
        values (r.pedido_id, v_etapa, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'))
        on conflict (pedido_id, etapa) do nothing returning id into v_id;
      continue when v_id is null;
      v_saida := v_saida || jsonb_build_array(jsonb_build_object('lembrete_id', v_id, 'etapa', v_etapa, 'email', r.email, 'numero', r.numero,
        'primeiro_nome', split_part(btrim(r.nome), ' ', 1), 'sair', v_id::text || '.' || v_token) || private.regua_conteudo(r.pedido_id));
    end loop;
    return v_saida;
  elsif p_acao = 'registrar' then
    update public.lembretes_carrinho set
      status = case when coalesce((p_dados->>'ok')::boolean, false) then 'enviado' else 'erro' end,
      enviado_em = case when coalesce((p_dados->>'ok')::boolean, false) then now() end,
      erro = left(p_dados->>'erro', 400)
    where id = (p_dados->>'lembrete_id')::uuid and status = 'enviando';
    return jsonb_build_object('ok', found);
  elsif p_acao = 'validar' then
    -- Chave do agendamento (pg_cron) guardada no Vault; a função só existe onde há Vault (produção).
    begin
      execute 'select private.regua_chave_ok($1)' into v_token using coalesce(p_dados->>'chave', '');
    exception when undefined_function then return jsonb_build_object('ok', false);
    end;
    return jsonb_build_object('ok', coalesce(v_token::boolean, false));
  elsif p_acao = 'sair' then
    v_hash := encode(sha256(convert_to(coalesce(split_part(p_dados->>'codigo', '.', 2), ''), 'UTF8')), 'hex');
    begin v_id := split_part(p_dados->>'codigo', '.', 1)::uuid; exception when invalid_text_representation then return jsonb_build_object('ok', false); end;
    update public.clientes c set lembretes_recusados_em = coalesce(c.lembretes_recusados_em, now())
      from public.lembretes_carrinho l join public.pedidos p on p.id = l.pedido_id
      where l.id = v_id and l.sair_hash = v_hash and c.id = p.cliente_id;
    return jsonb_build_object('ok', found);
  end if;
  raise exception 'Ação inválida.' using errcode = '22023';
end $$;
revoke all on function public.regua_servidor(text, jsonb) from public, anon, authenticated;
grant execute on function public.regua_servidor(text, jsonb) to service_role;

-- Painel (admin por senha): lista de carrinhos abandonados para o lembrete por WhatsApp e registro do envio.
create function public.regua_painel(p_acao text default 'listar', p_dados jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.frete_admin_permitido() then raise exception 'Acesso permitido somente à admin.' using errcode = '42501'; end if;
  if p_acao = 'listar' then
    return coalesce((select jsonb_agg(x order by x->>'criado_em' desc) from (
      select jsonb_build_object('pedido_id', p.id, 'numero', p.numero, 'criado_em', p.criado_em, 'total', p.total,
        'primeiro_nome', split_part(btrim(c.nome), ' ', 1), 'whatsapp', c.whatsapp_normalizado,
        'lembretes', coalesce((select jsonb_object_agg(l.etapa, jsonb_build_object('status', l.status, 'em', coalesce(l.enviado_em, l.criado_em)))
            from public.lembretes_carrinho l where l.pedido_id = p.id), '{}'::jsonb)) || private.regua_conteudo(p.id) as x
      from private.carrinhos_abandonados() a join public.pedidos p on p.id = a.pedido_id join public.clientes c on c.id = a.cliente_id) t), '[]'::jsonb);
  elsif p_acao = 'whatsapp_enviado' then
    insert into public.lembretes_carrinho (pedido_id, etapa, status, enviado_em, enviado_por)
      select a.pedido_id, 'whatsapp', 'enviado', now(), auth.uid() from private.carrinhos_abandonados() a
      where a.pedido_id = (p_dados->>'pedido_id')::uuid
      on conflict (pedido_id, etapa) do update set enviado_em = now(), enviado_por = auth.uid(), status = 'enviado';
    return jsonb_build_object('ok', found);
  elsif p_acao = 'recusou' then
    update public.clientes c set lembretes_recusados_em = coalesce(c.lembretes_recusados_em, now())
      from public.pedidos p where p.id = (p_dados->>'pedido_id')::uuid and c.id = p.cliente_id;
    return jsonb_build_object('ok', found);
  end if;
  raise exception 'Ação inválida.' using errcode = '22023';
end $$;
revoke all on function public.regua_painel(text, jsonb) from public, anon;
grant execute on function public.regua_painel(text, jsonb) to authenticated;

revoke all on function private.carrinhos_abandonados() from public, anon, authenticated, service_role;
revoke all on function private.regua_conteudo(uuid) from public, anon, authenticated, service_role;

commit;
