import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { filtrosIniciais, selecionarProdutos, linkWhatsApp, linkInstagram, numeroWhatsApp, buscaDosFiltros, lerFiltros } from '../apps/vitrine/src/catalogo.ts';
import { mensagemCompraWhatsApp, mensagemEncomendaWhatsApp } from '../apps/vitrine/src/compraWhatsApp.ts';
import { recursosDeHomologacao } from '../apps/vitrine/src/ambiente.ts';
import { createServer } from 'vite';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
test('telas renderizadas permitem cotação informativa e ocultam sacola, fases futuras e promessas',async()=>{
  const promoAgora=Date.now()>=Date.parse('2026-12-03T00:00:00-03:00')&&Date.now()<Date.parse('2026-12-26T00:00:00-03:00');
 const server=await createServer({configFile:'apps/vitrine/vite.config.ts',mode:'homologation',server:{middlewareMode:true},appType:'custom'});
 const anteriorWindow=globalThis.window, anteriorStorage=globalThis.localStorage;
 try {
  const {Loja}=await server.ssrLoadModule('/src/Loja.tsx');
  const {PaginaProduto}=await server.ssrLoadModule('/src/Produto.tsx');
  globalThis.window={location:{hash:'#/loja',search:''}};globalThis.localStorage={getItem:()=>null};
  const p={id:'peca-1',nome:'Peça fictícia de teste',codigo:'RM-TESTE',slug:'peca-teste',preco:120,preco_promocional:null,selo:null,categoria_id:'cat',descricao:'Peça de teste',midias:[],variacoes:[{sku:'RM-TESTE-48',cor:'Preto',tamanho:'48'}]};
  const catalogo={produtos:[p],categorias:[{id:'cat',nome:'Vestidos'}],colecoes:[],medidas:[],saldos:[{produto_id:p.id,cor:'Preto',tamanho:'48',disponivel:1}]};
  for(const homologacao of [true,false]){
   const loja=renderToStaticMarkup(createElement(Loja,{homologacao}));
   assert.equal(loja.includes('aria-label="Sacola"'),true);
   assert.equal(loja.includes('id="homolog"'),homologacao);
   assert.equal(loja.includes('00.000.000/0001-00'),false);
   assert.equal(loja.includes('Frete grátis'),promoAgora);
   const produto=renderToStaticMarkup(createElement(PaginaProduto,{produto:p,catalogo,aviso:()=>{},whatsapp:()=>{},aviseMe:()=>{},relacionados:null,homologacao}));
   assert.ok(produto.includes('Comprar pelo WhatsApp'));assert.ok(produto.includes('Comprar no site'));
   assert.ok(!produto.includes('Adicionar à sacola'));
   assert.equal(produto.includes('Calcular frete'),true);
   assert.equal(produto.includes('5% off no Pix'),false);
   for(const texto of ['ou 3x de','Avise-me quando chegar','Aprovado pela Rose'])assert.ok(!produto.includes(texto));
   assert.ok(!loja.includes('Live quinta'));assert.ok(loja.includes('do P ao Plus Size'));assert.ok(!loja.includes('Todos os tamanhos'));
   const sem={...p,variacoes:[{sku:'SEM',cor:'',tamanho:''}]};const semCat={...catalogo,saldos:[{produto_id:p.id,cor:'',tamanho:'',disponivel:1}]};
   const minimo=renderToStaticMarkup(createElement(PaginaProduto,{produto:sem,catalogo:semCat,aviso:()=>{},whatsapp:()=>{},relacionados:null,homologacao}));for(const txt of ['<h5>Cor','<h5>Tamanho','Medidas ainda','4,9','12 avaliações'])assert.ok(!minimo.includes(txt));assert.ok(minimo.includes('Frete e prazo: consulte pelo WhatsApp'));
   globalThis.window.location.hash='#/loja/sacola';
   const rotaFutura=renderToStaticMarkup(createElement(Loja,{homologacao}));
   assert.equal(rotaFutura.includes('Próxima fase'),false);
   globalThis.window.location.hash='#/loja';
  }
  const agora=Date.now;try{Date.now=()=>Date.parse('2026-10-09T21:00:00Z');const fechada=renderToStaticMarkup(createElement(Loja,{homologacao:true}));for(const texto of ['CNPJ 00.000'])assert.ok(!fechada.includes(texto));}finally{Date.now=agora;}
 }finally{globalThis.window=anteriorWindow;globalThis.localStorage=anteriorStorage;await server.close();}
});
test('compra pelo WhatsApp exige a combinação disponível e leva peça, código e link sem filtros',()=>{
 const p={id:'peca-1',nome:'Vestido Íris & Rosa',codigo:'RM-C001',slug:'vestido-iris'};
 const saldos=[{produto_id:'peca-1',cor:'Preto',tamanho:'48',disponivel:1},{produto_id:'peca-1',cor:'Nude',tamanho:'48',disponivel:0},{produto_id:'outra',cor:'Nude',tamanho:'48',disponivel:2}];
 assert.match(mensagemCompraWhatsApp(p,saldos,'','48','https://homolog.rosemenezesmodas.com.br/'),/Cor: Preto/);
 assert.match(mensagemCompraWhatsApp(p,saldos,'Preto','','https://homolog.rosemenezesmodas.com.br/'),/Tamanho: 48/);
 assert.throws(()=>mensagemCompraWhatsApp(p,[...saldos,{produto_id:p.id,cor:'Preto',tamanho:'M',disponivel:1}],'Preto','','https://homolog.rosemenezesmodas.com.br/'),/Escolha o tamanho/);
 assert.throws(()=>mensagemCompraWhatsApp(p,saldos,'Nude','48','https://homolog.rosemenezesmodas.com.br/'),/esgotado nessa cor/);
 const msg=mensagemCompraWhatsApp(p,saldos,'Preto','48','https://homolog.rosemenezesmodas.com.br/?categoria=vestidos#/loja');
 for(const trecho of ['Peça: Vestido Íris & Rosa','Código: RM-C001','Cor: Preto','Tamanho: 48','Link: https://homolog.rosemenezesmodas.com.br/#/loja/produto/vestido-iris'])assert.ok(msg.includes(trecho));
 const url=new URL(linkWhatsApp('5531975417483',msg));
 assert.equal(url.pathname,'/5531975417483');assert.equal(url.searchParams.get('text'),msg);
 assert.equal(recursosDeHomologacao('homologation'),true);
 for(const env of ['development','production',undefined,''])assert.equal(recursosDeHomologacao(env),false);
});
test('busca por nome com acentos ou código preserva isolamento dos filtros e a sequência da coleção', () => {
 const c={categorias:[],colecoes:[],produtos:[{id:'1',codigo:'HOM-RM01',nome:'Vestido Íris',selo:null},{id:'2',codigo:'HOM-RM02',nome:'Blusa',selo:null},{id:'3',codigo:'HOM-RM03',nome:'Conjunto',selo:'novidade'}],saldos:[]};
 assert.deepEqual(selecionarProdutos(c,filtrosIniciais).map(p=>p.codigo),['HOM-RM03','HOM-RM01','HOM-RM02']);
 assert.deepEqual(selecionarProdutos(c,{...filtrosIniciais,busca:'iris'}).map(p=>p.id),['1']);
 assert.deepEqual(selecionarProdutos(c,{...filtrosIniciais,busca:'rm02'}).map(p=>p.id),['2']);
 const f={...filtrosIniciais,busca:'Íris'};assert.deepEqual(lerFiltros(buscaDosFiltros(f)),f);
});
test('contatos públicos validam destino e codificam a mensagem sem aceitar URLs arbitrárias', () => {
 assert.equal(numeroWhatsApp('número pendente'),null);assert.equal(linkWhatsApp(null,'oi'),null);
 const u=new URL(linkWhatsApp('+55 (31) 99999-9999','Peça Íris & tamanho 48?'));
 assert.equal(u.origin,'https://wa.me');assert.equal(u.searchParams.get('text'),'Peça Íris & tamanho 48?');
 assert.equal(linkInstagram('javascript:alert(1)'),null);assert.equal(linkInstagram('https://instagram.com.example.org/rose'),null);
 assert.equal(linkInstagram('https://www.instagram.com/rose/'),'https://www.instagram.com/rose/');
});
test('catálogo fiel ao mockup tem 12 modelos, cores, medidas e seed idempotente protegido por ambiente', async () => {
 const db=new PGlite({extensions:{pg_trgm}});
 try {
 await db.exec(await readFile('tests/database/platform-fixture.sql','utf8'));
 for(const n of (await readdir('supabase/migrations')).filter(n=>n.endsWith('.sql')).sort())await db.exec(await readFile(`supabase/migrations/${n}`,'utf8'));
 const seed=await readFile('supabase/seeds/homologacao-mockup.sql','utf8');
 await assert.rejects(db.exec(seed),/projeto não é a homologação autorizada/);await db.exec('rollback');
 await db.exec(`insert into public.configuracoes(chave,valor) values('ambiente_homologacao','{"project_ref":"kernpudxhwkpoadahgqj","uso":"homologacao"}');`);
 await db.exec(await readFile('supabase/seeds/homologacao-catalogo.sql','utf8'));await db.exec(seed);
 const resumo=async()=> (await db.query(`select (select count(*) from public.produtos)::int produtos,(select count(*) from public.variacoes)::int variacoes,(select count(*) from public.medidas_tamanho)::int medidas,(select sum(estoque_fisico) from public.variacoes)::int estoque,(select count(*) from public.movimentos_estoque)::int movimentos,(select count(*) from public.audit_log)::int auditoria`)).rows[0];
 const antes=await resumo();assert.equal(antes.produtos,12);assert.equal(antes.variacoes,96);assert.equal(antes.medidas,216);assert.equal(antes.estoque,181);
 await db.exec(seed);assert.deepEqual(await resumo(),antes,'Reaplicação não deve recriar movimentos nem alterar cadastros');
 assert.equal((await db.query(`select count(*)::int n from public.variacoes where cor='Demonstrativa'`)).rows[0].n,0);
 await db.exec(`insert into public.configuracoes(chave,valor) values('whatsapp_numero','"5531999999999"'),('instagram_url','"https://instagram.com/rose/"'),('segredo_interno','"não publicar"');set role anon;`);
 assert.deepEqual((await db.query('select chave from public.configuracoes order by chave')).rows.map(r=>r.chave),['cadastro_cliente_liberado','cnpj_loja','instagram_url','whatsapp_numero']);
 assert.equal((await db.query('select produto_id,tamanho,rotulo,valor_cm from public.medidas_tamanho')).rows.length,216);
 assert.equal((await db.query('select produto_id,tamanho,cor,disponivel from public.v_estoque_disponivel')).rows.length,96);
 await assert.rejects(db.query('select custo_medio from public.variacoes'),e=>e.code==='42501');
 await assert.rejects(db.query('select * from public.audit_log'),e=>e.code==='42501');
 await db.exec('reset role');
 assert.equal((await db.query(`select count(*)::int n from pg_tables where schemaname='public' and tablename in ('categorias','colecoes','produtos','variacoes','medidas_tamanho','midias','movimentos_estoque','configuracoes','audit_log')`)).rows[0].n,9);
 } finally {await db.close();}
});

test('variação sem cor e tamanho compra direto e omite linhas vazias',()=>{const p={id:'sem',nome:'Peça única',codigo:'RM-UNICA',slug:'unica'};const msg=mensagemCompraWhatsApp(p,[{produto_id:'sem',cor:'',tamanho:'',disponivel:1}],'','','https://example.test/');assert.ok(msg.includes('RM-UNICA'));assert.ok(!msg.includes('Cor:'));assert.ok(!msg.includes('Tamanho:'));});

test('encomenda inclui nome, código, tamanho e link direto sem prometer reposição',()=>{const p={nome:'Vestido Azul',codigo:'RM-0019',slug:'peca-rm-0019'};assert.equal(mensagemEncomendaWhatsApp(p,'GG','https://example.test/?categoria=vestidos#/loja'),'Oi Rose! Vi que a peça Vestido Azul (RM-0019) está esgotada. Gostaria de encomendar ou saber se volta. Tamanho: GG. Link: https://example.test/#/loja/produto/peca-rm-0019');assert.ok(!mensagemEncomendaWhatsApp(p,'','https://example.test/').includes('Tamanho:'));assert.throws(()=>mensagemEncomendaWhatsApp(p,'','javascript:alert(1)'));});

test('especial de Natal: 20% sobre o preço cheio de 03/12 a 25/12, frete grátis acima de R$ 500, oferta menor mantida e prévia fora da produção',async()=>{
 const server=await createServer({configFile:'apps/vitrine/vite.config.ts',mode:'homologation',server:{middlewareMode:true},appType:'custom'});
 try {
  const {aplicarPromocao,promocaoAtiva,PROMOCAO,textoFreteGratis}=await server.ssrLoadModule('/src/promocao.ts');
  const dom='rosemenezesmodas.com.br';
  assert.equal(promocaoAtiva(Date.parse('2026-12-02T23:59:00-03:00'),dom),false);
  assert.equal(promocaoAtiva(Date.parse('2026-12-03T00:00:00-03:00'),dom),true);
  assert.equal(promocaoAtiva(Date.parse('2026-12-25T23:59:00-03:00'),dom),true);
  assert.equal(promocaoAtiva(Date.parse('2026-12-26T00:00:00-03:00'),dom),false);
  assert.equal(promocaoAtiva(Date.parse('2026-12-01T12:00:00-03:00'),'rosemodas.vercel.app'),false);
  assert.equal(promocaoAtiva(Date.parse('2026-12-01T12:00:00-03:00'),'rosemodas-git-x-ym.vercel.app'),true);
  for(const h of ['rosemodas-psi.vercel.app','rosemodas-git-main-ym-marketing-negocios.vercel.app','rosemodas-pzd8ol2qa-ym-marketing-negocios.vercel.app','www.rosemenezesmodas.com.br'])assert.equal(promocaoAtiva(Date.parse('2026-12-01T12:00:00-03:00'),h),false,h);
  assert.equal(PROMOCAO.percentual,20);assert.equal(PROMOCAO.freteGratisAcima,500);assert.equal(textoFreteGratis(),'Frete grátis acima de R$ 500');
  const [a,b,c]=aplicarPromocao([{preco:149.9,preco_promocional:null},{preco:100,preco_promocional:50},{preco:100,preco_promocional:90}],true);
  assert.equal(a.preco_promocional,119.92);assert.equal(b.preco_promocional,50);assert.equal(c.preco_promocional,80);
  assert.deepEqual(aplicarPromocao([{preco:100,preco_promocional:null}],false),[{preco:100,preco_promocional:null}]);
  const {idsCategoriaNatal}=await server.ssrLoadModule('/src/promocao.ts');
  const natal=idsCategoriaNatal([{id:'n',nome:'Coleção de Natal',slug:'colecao-de-natal'},{id:'v',nome:'Vestidos',slug:'vestidos'}]);
  assert.deepEqual([...natal],['n']);
  const [nova,antiga]=aplicarPromocao([{preco:390,preco_promocional:null,categoria_id:'n'},{preco:100,preco_promocional:null,categoria_id:'v'}],true,natal);
  assert.equal(nova.preco_promocional,null);assert.equal(antiga.preco_promocional,80);
 } finally { await server.close(); }
});
