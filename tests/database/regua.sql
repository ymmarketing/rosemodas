begin;
create function pg_temp.ok_rg(ok boolean,msg text) returns void language plpgsql as $$begin if ok is distinct from true then raise exception 'FAIL regua: %',msg;end if;end$$;
insert into public.categorias(id,nome,slug,ordem) values('91000000-0000-4000-8000-000000000001','Vestidos RG','vestidos-rg',95) on conflict (slug) do nothing;
insert into public.produtos(id,codigo,nome,slug,preco,ativo,status_catalogo,categoria_id) values
 ('92000000-0000-4000-8000-000000000001','RM-RG-01','Vestido RG','vestido-rg',300,true,'publicado','91000000-0000-4000-8000-000000000001'),
 ('92000000-0000-4000-8000-000000000002','RM-RG-02','Macacão RG','macacao-rg',280,true,'publicado','91000000-0000-4000-8000-000000000001');
insert into public.variacoes(id,produto_id,sku,tamanho,cor) values
 ('93000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','RG-01','G (44)','Azul'),
 ('93000000-0000-4000-8000-000000000002','92000000-0000-4000-8000-000000000002','RG-02','G (44)','Branco');
set local role service_role;
select public.ajustar_estoque('93000000-0000-4000-8000-000000000001',1,'carga CI');
select public.ajustar_estoque('93000000-0000-4000-8000-000000000002',1,'carga CI');
create temp table rg(pedido uuid,sair text) on commit drop;
do $$declare r jsonb;begin
 r:=public.checkout_servidor('criar','{"itens":[{"variacao_id":"93000000-0000-4000-8000-000000000001","quantidade":1}],"cliente":{"nome":"Joana Régua CI","email":"joana.ci@example.test","cpf":"39053344705","whatsapp":"31977776666"},"endereco":{"cep":"01310100","rua":"Av Paulista","numero":"1000","bairro":"Bela Vista","cidade":"São Paulo","uf":"SP"},"frete":{"servico":"sedex","valor":31.7,"servico_id":2},"pagamento":{"forma":"pix","parcelas":1}}');
 insert into rg(pedido) values((r->>'pedido_id')::uuid);
 perform pg_temp.ok_rg(jsonb_array_length(public.regua_servidor('pendentes'))=0,'pedido recente não entra na régua');
end$$;
reset role;
-- Passou 1 h e o Pix venceu: a peça volta e o e-mail de 1 h fica devido, uma vez só.
update public.reservas_estoque set expira_em=now()-interval '1 minute' where pedido_id=(select pedido from rg);
update public.pedidos set criado_em=now()-interval '2 hours' where id=(select pedido from rg);
set local role service_role;
do $$declare r jsonb;begin
 perform public.checkout_servidor('expirar','{}');
 r:=public.regua_servidor('pendentes');
 perform pg_temp.ok_rg(jsonb_array_length(r)=1 and r->0->>'etapa'='email_1h','e-mail de 1 h devido');
 perform pg_temp.ok_rg(r->0->>'primeiro_nome'='Joana' and r->0->>'email'='joana.ci@example.test','só primeiro nome e e-mail');
 perform pg_temp.ok_rg(r->0->'itens'->0->>'codigo'='RM-RG-01' and (r->0->'itens'->0->>'disponivel')::boolean,'peça disponível no e-mail');
 perform pg_temp.ok_rg(r->0->'sugestoes'->0->>'codigo'='RM-RG-02','sugestão da mesma categoria');
 perform pg_temp.ok_rg(r->0 ? 'cpf' = false and r->0 ? 'whatsapp' = false,'e-mail não leva CPF nem telefone');
 update rg set sair=r->0->>'sair';
 perform public.regua_servidor('registrar',jsonb_build_object('lembrete_id',r->0->>'lembrete_id','ok',true));
 perform pg_temp.ok_rg(jsonb_array_length(public.regua_servidor('pendentes'))=0,'não repete o e-mail de 1 h');
end$$;
reset role;
update public.pedidos set criado_em=now()-interval '25 hours' where id=(select pedido from rg);
set local role service_role;
do $$declare r jsonb;begin
 r:=public.regua_servidor('pendentes');
 perform pg_temp.ok_rg(jsonb_array_length(r)=1 and r->0->>'etapa'='email_24h','e-mail de 24 h devido');
 perform pg_temp.ok_rg(not (public.regua_servidor('sair',jsonb_build_object('codigo',split_part((select sair from rg),'.',1)||'.errado'))->>'ok')::boolean,'sair exige o código certo');
 perform pg_temp.ok_rg((public.regua_servidor('sair',jsonb_build_object('codigo',(select sair from rg)))->>'ok')::boolean,'cliente sai da régua');
end$$;
reset role;
update public.pedidos set criado_em=now()-interval '30 hours' where id=(select pedido from rg);
delete from public.lembretes_carrinho where etapa='email_24h' and pedido_id=(select pedido from rg);
set local role service_role;
do $$begin perform pg_temp.ok_rg(jsonb_array_length(public.regua_servidor('pendentes'))=0,'quem saiu não recebe mais');end$$;
reset role;
do $$begin raise notice 'PASS: régua 1 e-mails de 1 h e 24 h, uma vez cada, sem dado sensível e com saída';end$$;

-- Painel: só a admin vê a lista e registra o WhatsApp; anon e cliente não chegam.
update public.clientes set lembretes_recusados_em=null where email_normalizado='joana.ci@example.test';
insert into auth.users(id,email) values('19000000-0000-4000-8000-000000000001','rg-admin@example.test'),('19000000-0000-4000-8000-000000000002','rg-cliente@example.test');
insert into public.usuarios_internos(user_id,nome,email,papel) values('19000000-0000-4000-8000-000000000001','Admin Régua CI','rg-admin@example.test','admin');
select set_config('request.jwt.claims','{"sub":"19000000-0000-4000-8000-000000000001","amr":[{"method":"password"}]}',true);
set local role authenticated;
do $$declare r jsonb;begin
 r:=public.regua_painel('listar');
 perform pg_temp.ok_rg(jsonb_array_length(r)=1 and r->0->>'whatsapp'='+5531977776666','admin vê o WhatsApp para o lembrete');
 perform pg_temp.ok_rg((public.regua_painel('whatsapp_enviado',jsonb_build_object('pedido_id',r->0->>'pedido_id'))->>'ok')::boolean,'registra o WhatsApp enviado');
 perform pg_temp.ok_rg(public.regua_painel('listar')->0->'lembretes' ? 'whatsapp','lista mostra o que já foi enviado');
end$$;
reset role;
select set_config('request.jwt.claims','{"sub":"19000000-0000-4000-8000-000000000002","amr":[{"method":"password"}]}',true);
set local role authenticated;
do $$begin
 begin perform public.regua_painel('listar');raise exception 'cliente viu a régua';exception when insufficient_privilege then null;end;
 begin perform public.regua_servidor('pendentes');raise exception 'cliente chamou o servidor';exception when insufficient_privilege then null;end;
 begin perform count(*) from public.lembretes_carrinho;raise exception 'cliente leu lembretes';exception when insufficient_privilege then null;end;
end$$;
reset role;
set local role anon;
do $$begin begin perform public.regua_painel('listar');raise exception 'anon viu a régua';exception when insufficient_privilege then null;end;end$$;
reset role;
do $$begin raise notice 'PASS: régua 2 painel só da admin, com registro do lembrete por WhatsApp';end$$;
rollback;
