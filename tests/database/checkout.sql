begin;
create function pg_temp.ok_ck(ok boolean,msg text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception 'FAIL checkout: %',msg;end if;end$$;
insert into public.categorias(id,nome,slug,ordem) values('81000000-0000-4000-8000-000000000001','Vestidos CK','vestidos-ck',90),('81000000-0000-4000-8000-000000000002','Coleção de Natal','colecao-de-natal',91)
 on conflict (slug) do nothing;
insert into public.produtos(id,codigo,nome,slug,preco,ativo,status_catalogo,categoria_id) values
 ('82000000-0000-4000-8000-000000000001','RM-CK-01','Vestido CK','vestido-ck',300,true,'publicado','81000000-0000-4000-8000-000000000001'),
 ('82000000-0000-4000-8000-000000000002','RM-CK-02','Vestido Natal CK','vestido-natal-ck',390,true,'publicado',(select id from public.categorias where slug='colecao-de-natal'));
insert into public.variacoes(id,produto_id,sku,tamanho,cor) values
 ('83000000-0000-4000-8000-000000000001','82000000-0000-4000-8000-000000000001','CK-01','G (44)','Azul'),
 ('83000000-0000-4000-8000-000000000002','82000000-0000-4000-8000-000000000002','CK-02','G (44)','Off-white');
set local role service_role;
select public.ajustar_estoque('83000000-0000-4000-8000-000000000001',1,'carga CI');
select public.ajustar_estoque('83000000-0000-4000-8000-000000000002',1,'carga CI');
reset role;
update public.configuracoes set valor=jsonb_set(jsonb_set(valor,'{inicio}',to_jsonb((now()-interval '1 day')::text)),'{fim}',to_jsonb((now()+interval '1 day')::text)) where chave='promocao_vigente';

-- 1. Preço do servidor: 20% só fora da Coleção de Natal; frete grátis a partir de R$ 500; anon sem acesso.
set local role anon;
do $$begin begin perform public.checkout_servidor('preparar','{}');raise exception 'anon entrou';exception when insufficient_privilege then null;end;end$$;
reset role;
set local role service_role;
do $$declare r jsonb;begin
 r:=public.checkout_servidor('preparar','{"itens":[{"variacao_id":"83000000-0000-4000-8000-000000000001","quantidade":1}]}');
 perform pg_temp.ok_ck((r->'itens'->0->>'preco')::numeric=240,'20% na peça antiga');
 perform pg_temp.ok_ck((r->>'frete_gratis')::boolean=false,'240 sem frete grátis');
 r:=public.checkout_servidor('preparar','{"itens":[{"variacao_id":"83000000-0000-4000-8000-000000000001","quantidade":1},{"variacao_id":"83000000-0000-4000-8000-000000000002","quantidade":1}]}');
 perform pg_temp.ok_ck((r->'itens'->1->>'preco')::numeric=390,'coleção de Natal pelo preço cheio');
 perform pg_temp.ok_ck((r->>'subtotal')::numeric=630 and (r->>'frete_gratis')::boolean,'630 com frete grátis');
 begin perform public.checkout_servidor('preparar','{"itens":[{"variacao_id":"83000000-0000-4000-8000-000000000001","quantidade":2}]}');raise exception 'vendeu sem saldo';exception when raise_exception then null;end;
end$$;
reset role;
do $$begin raise notice 'PASS: checkout 1 preço, desconto por categoria e frete grátis decididos no banco';end$$;

-- 2. Pedido reserva a peça única; segundo pedido falha; parcelamento com acréscimo só acima de 3x.
set local role service_role;
create temp table ck(pedido uuid,token text,pagamento uuid) on commit drop;
do $$declare r jsonb;begin
 r:=public.checkout_servidor('criar','{"itens":[{"variacao_id":"83000000-0000-4000-8000-000000000001","quantidade":1}],"cliente":{"nome":"Maria Teste CI","email":"maria.ci@example.test","cpf":"52998224725","whatsapp":"31999998888"},"endereco":{"cep":"01310100","rua":"Av Paulista","numero":"1000","bairro":"Bela Vista","cidade":"São Paulo","uf":"SP"},"frete":{"servico":"pac","valor":22.08,"prazo_dias":9,"servico_id":1},"pagamento":{"forma":"cartao","parcelas":5}}');
 perform pg_temp.ok_ck((r->>'total')::numeric=round((240+22.08)/(1-0.0249),2),'gross-up de 5x');
 perform pg_temp.ok_ck((select disponivel from public.v_estoque_disponivel where variacao_id='83000000-0000-4000-8000-000000000001')=0,'reservada some da vitrine');
 insert into ck values((r->>'pedido_id')::uuid,r->>'token',(r->>'pagamento_id')::uuid);
 begin perform public.checkout_servidor('criar','{"itens":[{"variacao_id":"83000000-0000-4000-8000-000000000001","quantidade":1}],"cliente":{"nome":"Ana Outra CI","email":"ana.ci@example.test","cpf":"11144477735","whatsapp":"31988887777"},"endereco":{"cep":"01310100","rua":"Av Paulista","numero":"1","bairro":"Bela Vista","cidade":"São Paulo","uf":"SP"},"frete":{"servico":"pac","valor":20,"servico_id":1},"pagamento":{"forma":"pix","parcelas":1}}');raise exception 'vendeu duas vezes';exception when raise_exception then null;end;
 begin perform public.checkout_servidor('criar','{"itens":[{"variacao_id":"83000000-0000-4000-8000-000000000002","quantidade":1}],"cliente":{"nome":"Ana","email":"x","cpf":"1","whatsapp":"1"},"endereco":{},"frete":{"servico":"pac","valor":20},"pagamento":{"forma":"pix","parcelas":1}}');raise exception 'aceitou dados inválidos';exception when invalid_parameter_value then null;end;
 perform public.checkout_servidor('pagamento_registrar',jsonb_build_object('pagamento_id',(select pagamento from ck),'status','pendente','asaas_cobranca_id','pay_ci_1','link_pagamento','https://example.test/i/1'));
 perform pg_temp.ok_ck(public.checkout_servidor('status',jsonb_build_object('pedido_id',(select pedido from ck),'token','errado')) is null,'status exige token');
 perform pg_temp.ok_ck(public.checkout_servidor('status',jsonb_build_object('pedido_id',(select pedido from ck),'token',(select token from ck)))->>'status_pagamento'='pendente','status com token');
end$$;
reset role;
do $$begin raise notice 'PASS: checkout 2 reserva de peça única, validação e parcelamento';end$$;

-- 3. Webhook confirma uma vez, baixa o estoque e pede etiqueta; evento repetido é ignorado.
set local role service_role;
do $$declare r jsonb;begin
 r:=public.checkout_servidor('pagamento_evento','{"evento_id":"evt_ci_1","evento":"PAYMENT_CONFIRMED","cobranca_id":"pay_ci_1","payload":{}}');
 perform pg_temp.ok_ck((r->>'gerar_etiqueta')::boolean,'pago pede etiqueta');
 r:=public.checkout_servidor('pagamento_evento','{"evento_id":"evt_ci_1","evento":"PAYMENT_CONFIRMED","cobranca_id":"pay_ci_1","payload":{}}');
 perform pg_temp.ok_ck((r->>'repetido')::boolean,'evento repetido ignorado');
 r:=public.checkout_servidor('envio_dados',jsonb_build_object('pedido_id',(select pedido from ck)));
 perform pg_temp.ok_ck(r->'cliente'->>'cpf'='52998224725' and (r->'embalagem'->>'peso_g')::numeric>0 and r->'remetente'->>'documento_empresa'='69969164000128','dados de envio');
 r:=public.checkout_servidor('envio_registrar',jsonb_build_object('pedido_id',(select pedido from ck),'etiqueta_status','gerando'));
 perform pg_temp.ok_ck((r->>'ok')::boolean,'trava de geração');
 r:=public.checkout_servidor('envio_registrar',jsonb_build_object('pedido_id',(select pedido from ck),'etiqueta_status','gerando'));
 perform pg_temp.ok_ck(not (r->>'ok')::boolean,'não gera etiqueta duas vezes');
end$$;
reset role;
do $$begin
 perform pg_temp.ok_ck((select estoque_fisico=0 and estoque_reservado=0 from public.variacoes where id='83000000-0000-4000-8000-000000000001'),'venda baixou o físico e liberou o reservado');
 perform pg_temp.ok_ck((select status_pagamento from public.pedidos where id=(select pedido from ck))='confirmado','pedido pago');
end$$;
do $$begin raise notice 'PASS: checkout 3 webhook idempotente, baixa de estoque e trava de etiqueta';end$$;

-- 4. Pedido não pago expira e devolve a peça; tabelas fechadas a anon/authenticated.
set local role service_role;
do $$declare r jsonb;begin
 r:=public.checkout_servidor('criar','{"itens":[{"variacao_id":"83000000-0000-4000-8000-000000000002","quantidade":1}],"cliente":{"nome":"Maria Teste CI","email":"maria.ci@example.test","cpf":"52998224725","whatsapp":"31999998888"},"endereco":{"cep":"01310100","rua":"Av Paulista","numero":"1000","bairro":"Bela Vista","cidade":"São Paulo","uf":"SP"},"frete":{"servico":"sedex","valor":31.7,"servico_id":2},"pagamento":{"forma":"pix","parcelas":1}}');
 perform pg_temp.ok_ck((r->>'acrescimo')::numeric=0,'pix sem acréscimo');
 perform pg_temp.ok_ck((select count(*) from public.clientes where cpf='52998224725')=1,'cliente reaproveitada');
end$$;
reset role;
update public.reservas_estoque set expira_em=now()-interval '1 minute' where variacao_id='83000000-0000-4000-8000-000000000002';
set local role service_role;
do $$begin perform public.checkout_servidor('expirar','{}');end$$;
reset role;
do $$begin
 perform pg_temp.ok_ck((select estoque_reservado=0 and estoque_fisico=1 from public.variacoes where id='83000000-0000-4000-8000-000000000002'),'peça voltou para a vitrine');
end$$;
set local role anon;
do $$begin begin perform count(*) from public.pagamentos;raise exception 'anon leu pagamentos';exception when insufficient_privilege then null;end;end$$;
reset role;
do $$begin raise notice 'PASS: checkout 4 expiração devolve peça e tabelas fechadas';end$$;
rollback;
