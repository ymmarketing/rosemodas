-- Checkout no site: sacola, reserva de estoque, pagamento Asaas (Pix e cartão) e etiqueta Melhor Envio.
-- Toda regra de preço, desconto, frete grátis e disponibilidade é decidida no banco; o navegador nunca define valores.
-- As RPCs de servidor só são executáveis pela service_role (Edge Functions). Nenhuma exclusão física.
begin;

-- Reserva de estoque passa a existir (prevista na Fase 0).
alter table public.variacoes drop constraint if exists variacoes_sem_reservas_fase_0;

alter table public.pedidos add column if not exists acesso_hash text check (acesso_hash is null or acesso_hash ~ '^[0-9a-f]{64}$');
alter table public.pedidos add column if not exists expira_em timestamptz;
alter table public.pedidos add column if not exists forma_pagamento text check (forma_pagamento is null or forma_pagamento in ('pix','cartao'));

alter table public.envios add column if not exists melhor_envio_ordem_id text;
alter table public.envios add column if not exists etiqueta_url text;
alter table public.envios add column if not exists etiqueta_status text not null default 'pendente'
  check (etiqueta_status in ('pendente','gerando','gerada','erro','manual'));
alter table public.envios add column if not exists etiqueta_erro text;
alter table public.envios add column if not exists servico_externo_id integer;

create sequence if not exists private.pedido_numero_seq;

create table public.reservas_estoque (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references public.pedidos(id) on delete restrict,
  variacao_id uuid not null references public.variacoes(id) on delete restrict,
  quantidade integer not null check (quantidade > 0),
  status text not null default 'ativa' check (status in ('ativa','convertida','liberada')),
  expira_em timestamptz not null,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  unique (pedido_id, variacao_id)
);
create index reservas_estoque_ativas_idx on public.reservas_estoque(status, expira_em) where status = 'ativa';
create index reservas_estoque_variacao_idx on public.reservas_estoque(variacao_id);

create table public.pagamentos (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid not null references public.pedidos(id) on delete restrict,
  provedor text not null default 'asaas' check (provedor = 'asaas'),
  forma text not null check (forma in ('pix','cartao')),
  parcelas integer not null default 1 check (parcelas between 1 and 10),
  valor_pedido numeric(12,2) not null check (valor_pedido >= 0),
  acrescimo numeric(12,2) not null default 0 check (acrescimo >= 0),
  valor_total numeric(12,2) not null check (valor_total = valor_pedido + acrescimo),
  status text not null default 'criando' check (status in ('criando','pendente','confirmado','recebido','vencido','cancelado','estornado','erro')),
  asaas_cliente_id text, asaas_cobranca_id text unique, asaas_parcelamento_id text,
  link_pagamento text, pix_copia_cola text, pix_qr_base64 text, pix_expira_em timestamptz,
  pago_em timestamptz, erro text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
create index pagamentos_pedido_idx on public.pagamentos(pedido_id);

create table private.eventos_asaas (
  id text primary key check (length(id) between 1 and 120),
  evento text not null,
  cobranca_id text,
  recebido_em timestamptz not null default now(),
  payload jsonb not null
);

do $$ declare t text; begin
  foreach t in array array['reservas_estoque','pagamentos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', t);
    execute format('create trigger impedir_exclusao before delete on public.%I for each row execute function private.bloquear_exclusao()', t);
    execute format('create trigger impedir_truncate before truncate on public.%I for each statement execute function private.bloquear_exclusao()', t);
    execute format('create trigger atualizar_timestamp before update on public.%I for each row execute function private.atualizar_timestamp()', t);
  end loop;
end $$;
alter table private.eventos_asaas enable row level security;
revoke all on private.eventos_asaas from public, anon, authenticated, service_role;
create trigger impedir_exclusao before delete on private.eventos_asaas for each row execute function private.bloquear_exclusao();
create trigger impedir_truncate before truncate on private.eventos_asaas for each statement execute function private.bloquear_exclusao();

-- Projeção do reservado: só muda pelos gatilhos da reserva (profundidade > 1 libera a proteção da Fase 0).
create function private.projetar_reserva() returns trigger
language plpgsql security definer set search_path = '' as $$
declare livre integer;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'ativa' then raise exception 'Reserva nasce ativa.' using errcode = '22023'; end if;
    select estoque_fisico - estoque_reservado into livre from public.variacoes where id = new.variacao_id for update;
    if livre is null or livre < new.quantidade then
      raise exception 'Peça indisponível no momento.' using errcode = 'P0001', detail = new.variacao_id::text;
    end if;
    update public.variacoes set estoque_reservado = estoque_reservado + new.quantidade where id = new.variacao_id;
  elsif tg_op = 'UPDATE' then
    if old.status <> 'ativa' and new.status is distinct from old.status then
      raise exception 'Reserva encerrada não muda de situação.' using errcode = '42501';
    end if;
    if new.quantidade <> old.quantidade or new.variacao_id <> old.variacao_id or new.pedido_id <> old.pedido_id then
      raise exception 'Reserva imutável.' using errcode = '42501';
    end if;
    if old.status = 'ativa' and new.status in ('convertida','liberada') then
      update public.variacoes set estoque_reservado = estoque_reservado - old.quantidade where id = old.variacao_id;
      if new.status = 'convertida' then
        insert into public.movimentos_estoque(variacao_id, tipo, quantidade, quantidade_anterior, quantidade_posterior, motivo, origem, correlation_id)
        values (old.variacao_id, 'venda', -old.quantidade, 0, 0, 'Venda no site, pedido pago', 'checkout',
          coalesce(nullif(current_setting('app.correlation_id', true), '')::uuid, gen_random_uuid()));
      end if;
    end if;
  end if;
  return new;
end $$;
create trigger projetar_reserva_insert after insert on public.reservas_estoque for each row execute function private.projetar_reserva();
create trigger projetar_reserva_update before update on public.reservas_estoque for each row execute function private.projetar_reserva();

-- Campanha vigente (espelha a vitrine): % sobre o preço cheio, categorias fora do desconto e frete grátis.
insert into public.configuracoes(chave, valor, descricao) values
 ('promocao_vigente', '{"nome":"Especial de Natal","percentual":20,"inicio":"2026-12-03T00:00:00-03:00","fim":"2026-12-26T00:00:00-03:00","categorias_sem_desconto":["colecao-de-natal","Coleção de Natal"],"frete_gratis_acima":500}',
  'Campanha aplicada pelo servidor no checkout; deve espelhar apps/vitrine/src/promocao.ts'),
 ('checkout_parcelamento', '{"maximo":10,"sem_juros_ate":3,"acrescimo_percentual":{"4":2.49,"5":2.49,"6":2.49,"7":2.99,"8":2.99,"9":2.99,"10":2.99},"parcela_minima":5}',
  'Cartão: até 3x sem juros; de 4x a 10x a cliente paga a taxa do Asaas (repasse por gross-up)'),
 ('checkout_reserva_minutos', '60', 'Tempo de reserva das peças enquanto o pagamento não é confirmado'),
 ('remetente_etiqueta', '{"nome":"Rose Menezes Modas","documento_empresa":"69969164000128","telefone":"31975417483","cep":"30640140","rua":"Rua Benedito Santos","numero":"554","complemento":"","bairro":"Barreiro","cidade":"Belo Horizonte","uf":"MG"}',
  'Remetente da etiqueta (dado interno, nunca exposto na vitrine)')
on conflict (chave) do nothing;

create function private.preco_venda(p_produto uuid) returns numeric
language plpgsql stable security definer set search_path = '' as $$
declare p public.produtos; cfg jsonb; slug text; nome_cat text; base numeric; promo numeric;
begin
  select * into p from public.produtos where id = p_produto;
  if p.id is null then return null; end if;
  base := coalesce(p.preco_promocional, p.preco);
  select valor into cfg from public.configuracoes where chave = 'promocao_vigente';
  select c.slug, c.nome into slug, nome_cat from public.categorias c where c.id = p.categoria_id;
  -- Fora do desconto: categoria listada por slug ou por nome (a Coleção de Natal tem slug gerado automaticamente).
  if cfg is not null and now() >= (cfg->>'inicio')::timestamptz and now() < (cfg->>'fim')::timestamptz
     and not (coalesce(cfg->'categorias_sem_desconto' ? coalesce(slug, ''), false) or coalesce(cfg->'categorias_sem_desconto' ? coalesce(nome_cat, ''), false)) then
    promo := round(p.preco * (1 - (cfg->>'percentual')::numeric / 100), 2);
    return least(base, promo);
  end if;
  return base;
end $$;

create function private.frete_gratis_acima() returns numeric
language sql stable security definer set search_path = '' as $$
  select case when now() >= (valor->>'inicio')::timestamptz and now() < (valor->>'fim')::timestamptz
    then nullif(valor->>'frete_gratis_acima', '')::numeric end
  from public.configuracoes where chave = 'promocao_vigente';
$$;

create function private.liberar_reservas_vencidas() returns integer
language plpgsql security definer set search_path = '' as $$
declare n integer := 0; r record;
begin
  for r in select pe.id as pedido_id from public.pedidos pe
    where pe.status_pagamento = 'pendente' and pe.status_pedido = 'aberto'
      and exists (select 1 from public.reservas_estoque re where re.pedido_id = pe.id and re.status = 'ativa' and re.expira_em < now())
    for update of pe skip locked loop
    update public.reservas_estoque set status = 'liberada' where pedido_id = r.pedido_id and status = 'ativa';
    update public.pedidos set status_pedido = 'cancelado', cancelado_em = now(), motivo_cancelamento = 'Pagamento não concluído no prazo'
      where id = r.pedido_id and status_pedido = 'aberto';
    update public.pagamentos set status = 'cancelado' where pedido_id = r.pedido_id and status in ('criando','pendente');
    n := n + 1;
  end loop;
  return n;
end $$;

-- Itens validados pelo banco: preço de venda, disponibilidade e embalagem para cotação.
create function private.checkout_itens(p_itens jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare item jsonb; v record; out jsonb := '[]'; cfg jsonb; padrao jsonb; qtd integer; preco numeric; n integer := 0;
begin
  if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) = 0 or jsonb_array_length(p_itens) > 20 then
    raise exception 'Sacola vazia ou grande demais.' using errcode = '22023';
  end if;
  select jsonb_object_agg(chave, valor) into cfg from public.configuracoes where chave in ('frete_padrao_sem_categoria');
  for item in select value from jsonb_array_elements(p_itens) loop
    if coalesce(item->>'variacao_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or coalesce(item->>'quantidade', '') !~ '^[1-9][0-9]?$' then
      raise exception 'Item inválido.' using errcode = '22023';
    end if;
    qtd := (item->>'quantidade')::integer;
    select va.id as variacao_id, va.sku, va.tamanho, va.cor, p.id as produto_id, p.codigo, p.nome, p.slug, p.preco,
           private.saldo_publico(va.id) as disponivel, p.peso_g, p.largura_dobrada_cm, p.altura_dobrada_cm, p.comprimento_dobrado_cm,
           coalesce(c.embalagem_padrao, '{}'::jsonb) as padrao
      into v
      from public.variacoes va join public.produtos p on p.id = va.produto_id left join public.categorias c on c.id = p.categoria_id
      where va.id = (item->>'variacao_id')::uuid and va.ativo and va.arquivado_em is null
        and p.ativo and p.arquivado_em is null and p.status_catalogo = 'publicado' and not p.dado_teste;
    if v.variacao_id is null then raise exception 'Peça indisponível no momento.' using errcode = 'P0001'; end if;
    if coalesce(v.disponivel, 0) < qtd then raise exception 'Peça indisponível no momento.' using errcode = 'P0001', detail = v.codigo; end if;
    preco := private.preco_venda(v.produto_id);
    padrao := v.padrao;
    out := out || jsonb_build_array(jsonb_build_object(
      'variacao_id', v.variacao_id, 'produto_id', v.produto_id, 'sku', v.sku, 'codigo', v.codigo, 'nome', v.nome, 'slug', v.slug,
      'tamanho', v.tamanho, 'cor', v.cor, 'quantidade', qtd, 'preco_cheio', v.preco, 'preco', preco, 'total', round(preco * qtd, 2),
      'peso_g', coalesce(v.peso_g, nullif(padrao->>'peso_g', '')::numeric, (cfg->'frete_padrao_sem_categoria'->>'peso_g')::numeric),
      'largura_cm', coalesce(v.largura_dobrada_cm, nullif(padrao->>'largura_cm', '')::numeric, (cfg->'frete_padrao_sem_categoria'->>'largura_cm')::numeric),
      'altura_cm', coalesce(v.altura_dobrada_cm, nullif(padrao->>'altura_cm', '')::numeric, (cfg->'frete_padrao_sem_categoria'->>'altura_cm')::numeric),
      'comprimento_cm', coalesce(v.comprimento_dobrado_cm, nullif(padrao->>'comprimento_cm', '')::numeric, (cfg->'frete_padrao_sem_categoria'->>'comprimento_cm')::numeric)));
    n := n + 1;
  end loop;
  if (select count(distinct value->>'variacao_id') from jsonb_array_elements(out)) <> n then
    raise exception 'Item repetido na sacola.' using errcode = '22023';
  end if;
  return out;
end $$;

create function private.checkout_servidor(p_acao text, p_dados jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare itens jsonb; v_subtotal numeric; limite numeric; cfg jsonb; v_cliente uuid; v_pedido uuid; v_numero text;
  token text; r jsonb; v_frete numeric; v_parcelas integer; v_acrescimo numeric := 0; pct numeric; reserva_min integer;
  pag public.pagamentos; ped public.pedidos; v_email text; v_cpf text; v_fone text; v_nome text; end_ jsonb;
begin
  if p_acao = 'preparar' then
    perform private.liberar_reservas_vencidas();
    itens := private.checkout_itens(p_dados->'itens');
    v_subtotal := (select sum((value->>'total')::numeric) from jsonb_array_elements(itens));
    limite := private.frete_gratis_acima();
    select jsonb_object_agg(chave, valor) into cfg from public.configuracoes
      where chave in ('frete_cep_origem','frete_dias_postagem','frete_valor_adicional','checkout_parcelamento');
    return jsonb_build_object('itens', itens, 'subtotal', v_subtotal, 'frete_gratis_acima', limite,
      'frete_gratis', limite is not null and v_subtotal >= limite, 'cep_origem', cfg->'frete_cep_origem',
      'dias_postagem', cfg->'frete_dias_postagem', 'valor_adicional', coalesce(cfg->'frete_valor_adicional', '0'::jsonb),
      'parcelamento', cfg->'checkout_parcelamento');

  elsif p_acao = 'criar' then
    perform private.liberar_reservas_vencidas();
    itens := private.checkout_itens(p_dados->'itens');
    v_subtotal := (select sum((value->>'total')::numeric) from jsonb_array_elements(itens));
    limite := private.frete_gratis_acima();
    -- Frete vem da cotação feita no servidor (Edge Function), nunca do navegador.
    v_frete := case when limite is not null and v_subtotal >= limite then 0 else (p_dados->'frete'->>'valor')::numeric end;
    if v_frete is null or v_frete < 0 or (p_dados->'frete'->>'servico') not in ('pac','sedex') then
      raise exception 'Escolha o frete.' using errcode = '22023';
    end if;
    v_nome := btrim(coalesce(p_dados->'cliente'->>'nome', ''));
    v_email := lower(btrim(coalesce(p_dados->'cliente'->>'email', '')));
    v_cpf := regexp_replace(coalesce(p_dados->'cliente'->>'cpf', ''), '\D', '', 'g');
    v_fone := regexp_replace(coalesce(p_dados->'cliente'->>'whatsapp', ''), '\D', '', 'g');
    end_ := p_dados->'endereco';
    if length(v_nome) < 5 or position(' ' in v_nome) = 0 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or v_cpf !~ '^[0-9]{11}$'
       or v_fone !~ '^[1-9][0-9]{9,10}$' or coalesce(end_->>'cep', '') !~ '^[0-9]{8}$' or length(btrim(coalesce(end_->>'rua', ''))) < 2
       or length(btrim(coalesce(end_->>'numero', ''))) < 1 or length(btrim(coalesce(end_->>'bairro', ''))) < 2
       or length(btrim(coalesce(end_->>'cidade', ''))) < 2 or coalesce(end_->>'uf', '') !~ '^[A-Z]{2}$' then
      raise exception 'Confira seus dados e o endereço.' using errcode = '22023';
    end if;
    v_parcelas := coalesce((p_dados->'pagamento'->>'parcelas')::integer, 1);
    select valor into cfg from public.configuracoes where chave = 'checkout_parcelamento';
    if (p_dados->'pagamento'->>'forma') not in ('pix','cartao') or v_parcelas < 1 or v_parcelas > coalesce((cfg->>'maximo')::integer, 10)
       or (p_dados->'pagamento'->>'forma' = 'pix' and v_parcelas <> 1) then
      raise exception 'Forma de pagamento inválida.' using errcode = '22023';
    end if;
    if p_dados->'pagamento'->>'forma' = 'cartao' and v_parcelas > coalesce((cfg->>'sem_juros_ate')::integer, 3) then
      pct := (cfg->'acrescimo_percentual'->>v_parcelas::text)::numeric;
      if pct is null then raise exception 'Parcelamento indisponível.' using errcode = '22023'; end if;
      v_acrescimo := round((v_subtotal + v_frete) / (1 - pct / 100) - (v_subtotal + v_frete), 2);
    end if;
    -- Cliente: reaproveita pelo CPF ou e-mail; não sobrescreve cadastro existente.
    select id into v_cliente from public.clientes where cpf = v_cpf and mesclado_em_cliente_id is null limit 1;
    if v_cliente is null then
      select id into v_cliente from public.clientes where email_normalizado = v_email and mesclado_em_cliente_id is null limit 1;
    end if;
    if v_cliente is null then
      insert into public.clientes(nome, cpf, email_normalizado, whatsapp_normalizado, cidade, uf, lifecycle_status, primeira_origem, ultima_origem)
        values (v_nome, v_cpf, v_email, '+55' || v_fone, btrim(end_->>'cidade'), end_->>'uf', 'lead', 'site', 'site') returning id into v_cliente;
    else
      update public.clientes set ultima_origem = 'site' where id = v_cliente;
    end if;
    v_numero := 'RM' || to_char(now() at time zone 'America/Sao_Paulo', 'YYMM') || '-' || lpad(nextval('private.pedido_numero_seq')::text, 4, '0');
    token := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
    select (valor #>> '{}')::integer into reserva_min from public.configuracoes where chave = 'checkout_reserva_minutos';
    insert into public.pedidos(numero, cliente_id, canal, subtotal, desconto, frete_cobrado, total, observacoes, acesso_hash, expira_em, forma_pagamento,
        utm_source, utm_medium, utm_campaign)
      values (v_numero, v_cliente, 'site', v_subtotal, 0, v_frete, v_subtotal + v_frete, null, encode(sha256(convert_to(token, 'UTF8')), 'hex'),
        now() + make_interval(mins => coalesce(reserva_min, 60)), p_dados->'pagamento'->>'forma',
        left(p_dados->'origem'->>'utm_source', 80), left(p_dados->'origem'->>'utm_medium', 80), left(p_dados->'origem'->>'utm_campaign', 80))
      returning id into v_pedido;
    insert into public.itens_pedido(pedido_id, produto_id, variacao_id, sku_snapshot, nome_snapshot, cor_snapshot, tamanho_snapshot, preco_unitario, quantidade, total_item)
      select v_pedido, (value->>'produto_id')::uuid, (value->>'variacao_id')::uuid, value->>'sku', value->>'nome', coalesce(value->>'cor', ''),
        coalesce(value->>'tamanho', ''), (value->>'preco')::numeric, (value->>'quantidade')::integer, (value->>'total')::numeric
      from jsonb_array_elements(itens);
    insert into public.enderecos_pedido(pedido_id, nome_destinatario, telefone, cep, rua, numero, complemento, bairro, cidade, uf)
      values (v_pedido, v_nome, '+55' || v_fone, end_->>'cep', btrim(end_->>'rua'), btrim(end_->>'numero'), nullif(btrim(coalesce(end_->>'complemento', '')), ''),
        btrim(end_->>'bairro'), btrim(end_->>'cidade'), end_->>'uf');
    insert into public.envios(pedido_id, tipo, servico, valor_cotado, prazo_dias, servico_externo_id)
      values (v_pedido, 'saida', p_dados->'frete'->>'servico', (p_dados->'frete'->>'valor')::numeric,
        nullif(p_dados->'frete'->>'prazo_dias', '')::integer, nullif(p_dados->'frete'->>'servico_id', '')::integer);
    insert into public.reservas_estoque(pedido_id, variacao_id, quantidade, expira_em)
      select v_pedido, (value->>'variacao_id')::uuid, (value->>'quantidade')::integer, now() + make_interval(mins => coalesce(reserva_min, 60))
      from jsonb_array_elements(itens);
    insert into public.pagamentos(pedido_id, forma, parcelas, valor_pedido, acrescimo, valor_total)
      values (v_pedido, p_dados->'pagamento'->>'forma', v_parcelas, v_subtotal + v_frete, v_acrescimo, v_subtotal + v_frete + v_acrescimo)
      returning * into pag;
    return jsonb_build_object('pedido_id', v_pedido, 'numero', v_numero, 'token', token, 'pagamento_id', pag.id,
      'subtotal', v_subtotal, 'frete', v_frete, 'acrescimo', v_acrescimo, 'total', pag.valor_total, 'parcelas', v_parcelas,
      'cliente', jsonb_build_object('nome', v_nome, 'email', v_email, 'cpf', v_cpf, 'telefone', v_fone),
      'endereco', end_, 'itens', itens);

  elsif p_acao = 'pagamento_registrar' then
    update public.pagamentos set status = coalesce(p_dados->>'status', 'pendente'), asaas_cliente_id = p_dados->>'asaas_cliente_id',
      asaas_cobranca_id = p_dados->>'asaas_cobranca_id', asaas_parcelamento_id = p_dados->>'asaas_parcelamento_id',
      link_pagamento = p_dados->>'link_pagamento', pix_copia_cola = p_dados->>'pix_copia_cola', pix_qr_base64 = p_dados->>'pix_qr_base64',
      pix_expira_em = nullif(p_dados->>'pix_expira_em', '')::timestamptz, erro = left(p_dados->>'erro', 500)
      where id = (p_dados->>'pagamento_id')::uuid and status = 'criando' returning * into pag;
    if pag.id is null then raise exception 'Pagamento não encontrado.' using errcode = 'P0002'; end if;
    if pag.status = 'erro' then
      update public.reservas_estoque set status = 'liberada' where pedido_id = pag.pedido_id and status = 'ativa';
      update public.pedidos set status_pedido = 'cancelado', cancelado_em = now(), motivo_cancelamento = 'Falha ao criar cobrança' where id = pag.pedido_id;
    end if;
    return to_jsonb(pag) - 'pix_qr_base64';

  elsif p_acao = 'pagamento_evento' then
    insert into private.eventos_asaas(id, evento, cobranca_id, payload)
      values (p_dados->>'evento_id', p_dados->>'evento', p_dados->>'cobranca_id', p_dados->'payload')
      on conflict (id) do nothing;
    if not found then return jsonb_build_object('repetido', true); end if;
    select * into pag from public.pagamentos where asaas_cobranca_id = p_dados->>'cobranca_id'
      or (asaas_parcelamento_id is not null and asaas_parcelamento_id = p_dados->>'parcelamento_id') order by criado_em limit 1 for update;
    if pag.id is null then return jsonb_build_object('ignorado', true); end if;
    select * into ped from public.pedidos where id = pag.pedido_id for update;
    if p_dados->>'evento' in ('PAYMENT_CONFIRMED','PAYMENT_RECEIVED') then
      if ped.status_pagamento in ('confirmado','recebido') then
        update public.pagamentos set status = case when p_dados->>'evento' = 'PAYMENT_RECEIVED' then 'recebido' else status end where id = pag.id;
        return jsonb_build_object('pedido_id', ped.id, 'gerar_etiqueta', false);
      end if;
      perform set_config('app.correlation_id', ped.correlation_id::text, true);
      if ped.status_pedido = 'cancelado' then
        -- Pago depois de liberar a reserva: tenta reservar de novo; se não houver peça, a admin resolve manualmente.
        begin
          insert into public.reservas_estoque(pedido_id, variacao_id, quantidade, expira_em)
            select ped.id, variacao_id, quantidade, now() + interval '1 hour' from public.itens_pedido where pedido_id = ped.id
            on conflict (pedido_id, variacao_id) do nothing;
        exception when others then
          update public.pedidos set observacoes = concat_ws(' · ', observacoes, 'Pago após expirar e peça já indisponível: resolver com a cliente') where id = ped.id;
        end;
        update public.pedidos set status_pedido = 'aberto', cancelado_em = null, motivo_cancelamento = null where id = ped.id;
      end if;
      update public.reservas_estoque set status = 'convertida' where pedido_id = ped.id and status = 'ativa';
      update public.pedidos set status_pagamento = case when p_dados->>'evento' = 'PAYMENT_RECEIVED' then 'recebido' else 'confirmado' end,
        status_pedido = 'confirmado', confirmado_em = now() where id = ped.id;
      update public.pagamentos set status = case when p_dados->>'evento' = 'PAYMENT_RECEIVED' then 'recebido' else 'confirmado' end, pago_em = now() where id = pag.id;
      update public.clientes set lifecycle_status = 'ativa' where id = ped.cliente_id;
      return jsonb_build_object('pedido_id', ped.id, 'gerar_etiqueta', true);
    elsif p_dados->>'evento' in ('PAYMENT_OVERDUE','PAYMENT_DELETED','PAYMENT_CREDIT_CARD_CAPTURE_REFUSED','PAYMENT_REPROVED_BY_RISK_ANALYSIS') then
      if ped.status_pagamento = 'pendente' then
        update public.reservas_estoque set status = 'liberada' where pedido_id = ped.id and status = 'ativa';
        update public.pedidos set status_pedido = 'cancelado', cancelado_em = now(), motivo_cancelamento = 'Pagamento não concluído' where id = ped.id;
        update public.pagamentos set status = case when p_dados->>'evento' = 'PAYMENT_OVERDUE' then 'vencido' else 'cancelado' end where id = pag.id;
      end if;
      return jsonb_build_object('pedido_id', ped.id, 'gerar_etiqueta', false);
    elsif p_dados->>'evento' in ('PAYMENT_REFUNDED','PAYMENT_CHARGEBACK_REQUESTED') then
      update public.pagamentos set status = 'estornado' where id = pag.id;
      update public.pedidos set status_pagamento = 'estornado', observacoes = concat_ws(' · ', observacoes, 'Estorno/chargeback: conferir peça e etiqueta') where id = ped.id;
      return jsonb_build_object('pedido_id', ped.id, 'gerar_etiqueta', false);
    end if;
    return jsonb_build_object('pedido_id', ped.id, 'gerar_etiqueta', false);

  elsif p_acao = 'status' then
    select * into ped from public.pedidos where id = (p_dados->>'pedido_id')::uuid
      and acesso_hash = encode(sha256(convert_to(coalesce(p_dados->>'token', ''), 'UTF8')), 'hex');
    if ped.id is null then return null; end if;
    select * into pag from public.pagamentos where pedido_id = ped.id order by criado_em desc limit 1;
    return jsonb_build_object('numero', ped.numero, 'status_pedido', ped.status_pedido, 'status_pagamento', ped.status_pagamento,
      'total', pag.valor_total, 'forma', pag.forma, 'parcelas', pag.parcelas, 'link_pagamento', pag.link_pagamento,
      'pix_copia_cola', case when ped.status_pagamento = 'pendente' then pag.pix_copia_cola end,
      'pix_qr_base64', case when ped.status_pagamento = 'pendente' then pag.pix_qr_base64 end,
      'pix_expira_em', pag.pix_expira_em, 'expira_em', ped.expira_em,
      'rastreio', (select codigo_rastreio from public.envios where pedido_id = ped.id and tipo = 'saida' order by criado_em limit 1));

  elsif p_acao = 'envio_dados' then
    select * into ped from public.pedidos where id = (p_dados->>'pedido_id')::uuid;
    if ped.id is null then return null; end if;
    return jsonb_build_object('pedido', jsonb_build_object('id', ped.id, 'numero', ped.numero, 'status_pagamento', ped.status_pagamento, 'subtotal', ped.subtotal),
      'cliente', (select jsonb_build_object('nome', c.nome, 'cpf', c.cpf, 'email', c.email_normalizado) from public.clientes c where c.id = ped.cliente_id),
      'endereco', (select to_jsonb(e) from public.enderecos_pedido e where e.pedido_id = ped.id),
      'envio', (select to_jsonb(e) from public.envios e where e.pedido_id = ped.id and e.tipo = 'saida' order by criado_em limit 1),
      'itens', (select jsonb_agg(jsonb_build_object('nome', i.nome_snapshot, 'sku', i.sku_snapshot, 'quantidade', i.quantidade, 'preco', i.preco_unitario,
          'variacao_id', i.variacao_id)) from public.itens_pedido i where i.pedido_id = ped.id),
      'embalagem', (select private.checkout_embalagem(ped.id)),
      'remetente', (select valor from public.configuracoes where chave = 'remetente_etiqueta'));

  elsif p_acao = 'envio_registrar' then
    update public.envios set melhor_envio_ordem_id = coalesce(p_dados->>'ordem_id', melhor_envio_ordem_id),
      etiqueta_url = coalesce(p_dados->>'etiqueta_url', etiqueta_url), etiqueta_status = coalesce(p_dados->>'etiqueta_status', etiqueta_status),
      etiqueta_erro = left(p_dados->>'erro', 500), codigo_rastreio = coalesce(nullif(p_dados->>'codigo_rastreio', ''), codigo_rastreio),
      valor_pago_correios = coalesce(nullif(p_dados->>'valor_pago', '')::numeric, valor_pago_correios)
      where pedido_id = (p_dados->>'pedido_id')::uuid and tipo = 'saida'
        and (p_dados->>'etiqueta_status' is distinct from 'gerando' or etiqueta_status in ('pendente','erro'))
      returning jsonb_build_object('ok', true, 'etiqueta_status', etiqueta_status) into r;
    if r is null then return jsonb_build_object('ok', false); end if;
    if p_dados->>'etiqueta_status' = 'gerada' then
      update public.pedidos set status_fulfillment = 'aguardando_postagem', status_pedido = 'em_processamento'
        where id = (p_dados->>'pedido_id')::uuid and status_pedido = 'confirmado';
    end if;
    return r;

  elsif p_acao = 'expirar' then
    return jsonb_build_object('liberados', private.liberar_reservas_vencidas());
  end if;
  raise exception 'Ação inválida.' using errcode = '22023';
end $$;

-- Embalagem única somando as peças (altura empilhada, maior base, peso total).
create function private.checkout_embalagem(p_pedido uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  with cfg as (select valor as v from public.configuracoes where chave = 'frete_padrao_sem_categoria'),
  pecas as (
    select i.quantidade,
      coalesce(p.peso_g, nullif(c.embalagem_padrao->>'peso_g', '')::numeric, (cfg.v->>'peso_g')::numeric) as peso,
      coalesce(p.altura_dobrada_cm, nullif(c.embalagem_padrao->>'altura_cm', '')::numeric, (cfg.v->>'altura_cm')::numeric) as altura,
      coalesce(p.largura_dobrada_cm, nullif(c.embalagem_padrao->>'largura_cm', '')::numeric, (cfg.v->>'largura_cm')::numeric) as largura,
      coalesce(p.comprimento_dobrado_cm, nullif(c.embalagem_padrao->>'comprimento_cm', '')::numeric, (cfg.v->>'comprimento_cm')::numeric) as comprimento
    from public.itens_pedido i join public.produtos p on p.id = i.produto_id left join public.categorias c on c.id = p.categoria_id cross join cfg
    where i.pedido_id = p_pedido)
  select jsonb_build_object('peso_g', sum(peso * quantidade), 'altura_cm', least(100, sum(altura * quantidade)),
    'largura_cm', max(largura), 'comprimento_cm', max(comprimento)) from pecas;
$$;

-- Leitura de pedidos para o painel (admin por senha).
create function public.pedidos_painel(p_acao text default 'listar', p_dados jsonb default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.frete_admin_permitido() then raise exception 'Acesso permitido somente à admin.' using errcode = '42501'; end if;
  if p_acao = 'listar' then
    return coalesce((select jsonb_agg(x order by x->>'criado_em' desc) from (
      select jsonb_build_object('id', p.id, 'numero', p.numero, 'criado_em', p.criado_em, 'status_pedido', p.status_pedido,
        'status_pagamento', p.status_pagamento, 'total', p.total, 'forma', p.forma_pagamento,
        'cliente', c.nome, 'cidade', e.cidade, 'uf', e.uf,
        'itens', (select jsonb_agg(jsonb_build_object('nome', i.nome_snapshot, 'sku', i.sku_snapshot, 'tamanho', i.tamanho_snapshot, 'quantidade', i.quantidade)) from public.itens_pedido i where i.pedido_id = p.id),
        'envio', (select jsonb_build_object('servico', en.servico, 'etiqueta_status', en.etiqueta_status, 'etiqueta_url', en.etiqueta_url,
            'rastreio', en.codigo_rastreio, 'erro', en.etiqueta_erro) from public.envios en where en.pedido_id = p.id and en.tipo = 'saida' limit 1),
        'pagamento', (select jsonb_build_object('parcelas', g.parcelas, 'valor_total', g.valor_total, 'status', g.status, 'link', g.link_pagamento)
            from public.pagamentos g where g.pedido_id = p.id order by g.criado_em desc limit 1)) as x
      from public.pedidos p join public.clientes c on c.id = p.cliente_id left join public.enderecos_pedido e on e.pedido_id = p.id
      where p.canal = 'site' order by p.criado_em desc limit 100) t), '[]'::jsonb);
  end if;
  raise exception 'Ação inválida.' using errcode = '22023';
end $$;

create function public.checkout_servidor(p_acao text, p_dados jsonb) returns jsonb
language sql security definer set search_path = '' as $$ select private.checkout_servidor(p_acao, p_dados) $$;

revoke all on function private.projetar_reserva() from public, anon, authenticated, service_role;
revoke all on function private.preco_venda(uuid) from public, anon, authenticated, service_role;
revoke all on function private.frete_gratis_acima() from public, anon, authenticated, service_role;
revoke all on function private.liberar_reservas_vencidas() from public, anon, authenticated, service_role;
revoke all on function private.checkout_itens(jsonb) from public, anon, authenticated, service_role;
revoke all on function private.checkout_embalagem(uuid) from public, anon, authenticated, service_role;
revoke all on function private.checkout_servidor(text, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.checkout_servidor(text, jsonb) from public, anon, authenticated;
grant execute on function public.checkout_servidor(text, jsonb) to service_role;
revoke all on function public.pedidos_painel(text, jsonb) from public, anon;
grant execute on function public.pedidos_painel(text, jsonb) to authenticated;
commit;
