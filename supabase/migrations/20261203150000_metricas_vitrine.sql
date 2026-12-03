-- Métricas próprias da vitrine, sem dado pessoal: o que se procura, onde se clica e até onde se rola.
-- Decisão da Yasmin (03/12/2026): pode guardar o termo buscado, sem nada que identifique a cliente.
-- Nada de IP, nome, e-mail, telefone, CPF ou CEP. Termos que pareçam dado pessoal são descartados.
begin;

create table public.metricas_vitrine (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('busca','peca_vista','peca_click','rolagem','sacola','checkout')),
  codigo text check (codigo is null or codigo ~ '^[A-Z]{2,3}-[0-9]{3,5}$'),
  termo text check (termo is null or char_length(termo) between 2 and 60),
  resultados int check (resultados is null or resultados between 0 and 10000),
  posicao int check (posicao is null or posicao between 1 and 500),
  lista text check (lista is null or lista in ('natal','grade','selecao','carrossel','relacionados','busca')),
  pagina text check (pagina is null or pagina ~ '^[a-z0-9/_-]{1,60}$'),
  profundidade int check (profundidade is null or profundidade in (25,50,75,100)),
  com_filtro boolean,
  criado_em timestamptz not null default now()
);
create index metricas_vitrine_tipo_data on public.metricas_vitrine (tipo, criado_em desc);
create index metricas_vitrine_data on public.metricas_vitrine (criado_em desc);
alter table public.metricas_vitrine enable row level security;
revoke all on public.metricas_vitrine from anon, authenticated;

-- Normaliza o termo e descarta o que puder ser dado pessoal (e-mail, telefone, CPF, CEP, números longos).
create function private.termo_busca_seguro(p_termo text) returns text
language sql immutable set search_path='' as $$
  select case
    when t is null or char_length(t) < 2 then null
    when t ~ '@' or t ~ '[0-9][0-9 .()/-]{6,}[0-9]' then null
    else left(t, 60) end
  from (select nullif(regexp_replace(lower(btrim(coalesce(p_termo,''))), '\s+', ' ', 'g'), '') as t) x;
$$;

-- Entrada pública (anon): só grava campos validados; ignora o resto. Nunca devolve dados.
create function public.registrar_metrica(p_tipo text, p_dados jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path='' as $$
declare v_termo text;
begin
  if p_tipo not in ('busca','peca_vista','peca_click','rolagem','sacola','checkout') then return; end if;
  -- Freio contra enxurrada: acima de 1.000 registros no último minuto, descarta.
  if (select count(*) from public.metricas_vitrine where criado_em > now() - interval '1 minute') > 1000 then return; end if;
  if p_tipo = 'busca' then
    v_termo := private.termo_busca_seguro(p_dados->>'termo');
    if v_termo is null then return; end if;
  end if;
  begin
    insert into public.metricas_vitrine (tipo, codigo, termo, resultados, posicao, lista, pagina, profundidade, com_filtro)
    values (p_tipo,
      nullif(upper(left(p_dados->>'codigo', 12)), ''),
      v_termo,
      nullif(p_dados->>'resultados', '')::int,
      nullif(p_dados->>'posicao', '')::int,
      nullif(p_dados->>'lista', ''),
      nullif(left(p_dados->>'pagina', 60), ''),
      nullif(p_dados->>'profundidade', '')::int,
      case when jsonb_typeof(p_dados->'com_filtro') = 'boolean' then (p_dados->>'com_filtro')::boolean end);
  exception when check_violation or invalid_text_representation or numeric_value_out_of_range then
    return; -- dado fora do formato: descarta em silêncio, a vitrine nunca quebra por métrica
  end;
end $$;
revoke all on function public.registrar_metrica(text, jsonb) from public;
grant execute on function public.registrar_metrica(text, jsonb) to anon, authenticated;

-- Relatório do painel (só administradora): buscas, buscas sem resultado, peças mais vistas e clicadas,
-- posição dos cliques e profundidade de rolagem. Período em dias (1 a 365).
create function public.relatorio_vitrine(p_dias int default 30) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_desde timestamptz; v jsonb;
begin
  if not private.e_admin() then raise exception 'Acesso restrito.' using errcode = '42501'; end if;
  v_desde := now() - make_interval(days => greatest(1, least(coalesce(p_dias, 30), 365)));
  with m as (select * from public.metricas_vitrine where criado_em >= v_desde),
  nomes as (select codigo, nome from public.produtos)
  select jsonb_build_object(
    'desde', v_desde,
    'buscas', coalesce((select jsonb_agg(x order by x.total desc, x.termo) from (
        select termo, count(*) total, min(resultados) filter (where resultados is not null) menor_resultado,
               count(*) filter (where resultados = 0) sem_resultado
        from m where tipo = 'busca' group by termo order by count(*) desc limit 40) x), '[]'::jsonb),
    'buscas_sem_resultado', coalesce((select jsonb_agg(x order by x.total desc) from (
        select termo, count(*) total from m where tipo = 'busca' and resultados = 0
        group by termo order by count(*) desc limit 30) x), '[]'::jsonb),
    'pecas_vistas', coalesce((select jsonb_agg(x order by x.total desc) from (
        select m.codigo, n.nome, count(*) total from m left join nomes n using (codigo)
        where tipo = 'peca_vista' and m.codigo is not null group by m.codigo, n.nome order by count(*) desc limit 30) x), '[]'::jsonb),
    'pecas_clicadas', coalesce((select jsonb_agg(x order by x.total desc) from (
        select m.codigo, n.nome, count(*) total, round(avg(posicao), 1) posicao_media
        from m left join nomes n using (codigo)
        where tipo = 'peca_click' and m.codigo is not null group by m.codigo, n.nome order by count(*) desc limit 30) x), '[]'::jsonb),
    'posicao_cliques', coalesce((select jsonb_agg(x order by x.ordem) from (
        select case when posicao <= 4 then 1 when posicao <= 8 then 2 when posicao <= 16 then 3 else 4 end ordem,
               case when posicao <= 4 then '1ª fileira (1 a 4)' when posicao <= 8 then '2ª fileira (5 a 8)'
                    when posicao <= 16 then '3ª e 4ª fileiras (9 a 16)' else 'Mais abaixo (17+)' end faixa,
               count(*) total, count(*) filter (where com_filtro) com_filtro
        from m where tipo = 'peca_click' and lista in ('grade','natal') and posicao is not null group by 1, 2) x), '[]'::jsonb),
    'rolagem', coalesce((select jsonb_agg(x order by x.profundidade) from (
        select profundidade, count(*) total from m where tipo = 'rolagem' and pagina = 'inicio' group by profundidade) x), '[]'::jsonb),
    'funil', jsonb_build_object(
        'pecas_vistas', (select count(*) from m where tipo = 'peca_vista'),
        'sacola', (select count(*) from m where tipo = 'sacola'),
        'checkout', (select count(*) from m where tipo = 'checkout'))
  ) into v;
  return v;
end $$;
revoke all on function public.relatorio_vitrine(int) from public, anon;
grant execute on function public.relatorio_vitrine(int) to authenticated;

commit;
