import { painelUrl } from './painel/catalogoInterno';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { buscaDosFiltros, carregarCatalogo, categoriasDisponiveis, filtrosIniciais, lerFiltros, linkWhatsApp, precoAtual, selecionarProdutos, tamanhosDoProduto } from './catalogo';
import type { Catalogo, Filtros, Produto } from './catalogo';
import { Arte, classeSelo, Icone, Marca, moeda, selos } from './Visual';
import { PaginaProduto } from './Produto';
import { useNavegacaoLoja } from './navegacaoLoja';
import { QuemSomos, Trocas } from './Institucional';
import { recursosDeHomologacao } from './ambiente';
import { evento, iniciarMetricas, registrarVisita, registrarMetrica, medirRolagem } from './metricas';
import { caminhoPeca, SELECOES, LOJA, tituloPeca } from '../../../shared/seo.mjs';
import { Carrossel, pecasDoCarrossel, pecasPremium, SeloOff } from './Destaques';
import { PaginaPedido, PaginaSacola, SairLembretes, useSacola } from './Checkout';
import { idsCategoriaNatal, PROMOCAO, promocaoAtiva, textoFreteGratis } from './promocao';

type Janela = 'menu' | 'busca' | 'guia' | 'privacidade' | 'whatsapp' | 'fase1' | 'fase2' | null;
const lerRota = () => window.location.hash.replace(/^#\/?/,'').split('?')[0] || 'loja';
const lerBusca = () => window.location.hash.includes('?') ? window.location.hash.split('?')[1] : window.location.search;
function carregarFavoritos() {try {const p:unknown=JSON.parse(localStorage.getItem('rose-favoritos') ?? '[]');return new Set(Array.isArray(p)?p.filter((s):s is string=>typeof s==='string'):[]);}catch{return new Set<string>();}}
function Dialogo({titulo,fechar,children,drawer=false}:{titulo:string;fechar:()=>void;children:ReactNode;drawer?:boolean}) {
 const caixa=useRef<HTMLDivElement>(null);
 useEffect(() => {const anterior=document.activeElement as HTMLElement|null;caixa.current?.querySelector<HTMLElement>('button,input,select,a')?.focus();
 const tecla=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.preventDefault();fechar();}if(e.key==='Tab'){
 const itens=Array.from(caixa.current?.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],input,select,textarea,[tabindex="0"]')??[]);const a=itens[0],b=itens.at(-1);if(e.shiftKey&&document.activeElement===a){e.preventDefault();b?.focus();}else if(!e.shiftKey&&document.activeElement===b){e.preventDefault();a?.focus();}}};
 const overflow=document.body.style.overflow;document.body.style.overflow='hidden';document.addEventListener('keydown',tecla);return()=>{document.removeEventListener('keydown',tecla);document.body.style.overflow=overflow;anterior?.focus();};},[fechar]);
 return <div className={drawer?'drawer-bg':'mbg'} style={drawer?{justifyContent:'flex-start'}:undefined} onClick={e=>{if(e.target===e.currentTarget)fechar();}}>
 <div ref={caixa} className={drawer?'drawer':'modal'} role="dialog" aria-modal="true" aria-label={titulo}><div className="mh"><h3>{titulo}</h3><button type="button" onClick={fechar} aria-label="Fechar" style={{fontSize:22,color:'var(--taupe)'}}>×</button></div><div className="mb">{children}</div></div></div>;
}
export function Loja({homologacao=recursosDeHomologacao(import.meta.env?.VITE_APP_ENV)}:{homologacao?:boolean}={}) {
 const [catalogo,setCatalogo]=useState<Catalogo|null>(null),[estado,setEstado]=useState<'carregando'|'pronto'|'erro'>('carregando'),[tentativa,setTentativa]=useState(0);
 const [agora,setAgora]=useState(Date.now);
 const demonstracao=false;
 useEffect(()=>{const timer=setTimeout(()=>setAgora(Date.now()),Math.max(0,Date.parse('2026-10-09T21:00:00Z')-Date.now()));return()=>clearTimeout(timer);},[]);
 const [rota,setRota]=useState(lerRota),[filtros,setFiltros]=useState(()=>lerFiltros(lerBusca()));
 useEffect(()=>{iniciarMetricas();},[]);
 useEffect(()=>{registrarVisita();},[rota]);
 useEffect(()=>{if(rota!=='loja'&&rota!=='loja/inicio')return;return medirRolagem('inicio');},[rota]);
 useEffect(()=>{if(new URLSearchParams(lerBusca()).get('colecao')==='hom-lancamento'){const q=new URLSearchParams(lerBusca());q.set('colecao','lancamento');const hash=window.location.hash.split('?')[0]||'#/loja';window.history.replaceState(null,'',`${window.location.pathname}?${q}${hash}`);}},[rota]);
 const [janela,setJanela]=useState<Janela>(null),[favoritos,setFavoritos]=useState(carregarFavoritos),[textoBusca,setTextoBusca]=useState('');
 const sacola=useSacola();
 const [toast,setToast]=useState(''),toastTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 useEffect(()=>{let ativo=true,ocupado=false;const controles=new Set<AbortController>();
 async function renovar(){if(ocupado)return;ocupado=true;const controle=new AbortController();controles.add(controle);const timer=setTimeout(()=>controle.abort(),15000);
 try{const c=await carregarCatalogo(controle.signal);if(ativo){setCatalogo(c);setAgora(Date.now());setEstado('pronto');}}
 catch{if(ativo)setEstado(anterior=>anterior==='pronto'?'pronto':'erro');}
 finally{ocupado=false;clearTimeout(timer);controles.delete(controle);}}
 void renovar();const intervalo=setInterval(()=>{if(document.visibilityState!=='hidden')void renovar();},30000);
 const foco=()=>void renovar();window.addEventListener('focus',foco);
 return()=>{ativo=false;clearInterval(intervalo);window.removeEventListener('focus',foco);for(const c of controles)c.abort();};},[tentativa]);
 const navegacao=useNavegacaoLoja(estado==='pronto',()=>{setRota(lerRota());setFiltros(lerFiltros(lerBusca()));setJanela(null);});
 useEffect(()=>()=>{if(toastTimer.current)clearTimeout(toastTimer.current);},[]);
 useEffect(()=>{try{localStorage.setItem('rose-favoritos',JSON.stringify([...favoritos]));}catch{}},[favoritos]);
 const fechar=useCallback(()=>setJanela(null),[]);
 function aviso(s:string){setToast(s);if(toastTimer.current)clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setToast(''),4000);}
 function whatsapp(mensagem='Oi Rose! Quero conhecer a coleção.') {const url=linkWhatsApp('5531975417483',mensagem);if(!url){setJanela('whatsapp');return false;}window.open(url,'_blank','noopener,noreferrer');return true;}
 function whatsappGeral(origem:string,mensagem?:string){if(whatsapp(mensagem))evento('whatsapp_geral',{origem});}
 function instagram(origem:string){evento('instagram_click',{origem});window.open('https://www.instagram.com/rosemenezes_modas/','_blank','noopener,noreferrer');}
 function ir(e:React.MouseEvent<HTMLAnchorElement>,destino:string){if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey||e.button!==0)return;e.preventDefault();navegacao.navegar(`${window.location.pathname}${destino}`);}
 function atualizar(p:Partial<Filtros>){const f={...filtros,...p};const b=buscaDosFiltros(f);navegacao.navegar(`${window.location.pathname}${b?'?'+b:''}#/loja`,true);}
 function limpar(){setTextoBusca('');atualizar(filtrosIniciais);}
 function navegarConteudo(e:React.MouseEvent<HTMLElement>){const a=(e.target as Element).closest<HTMLAnchorElement>('a[href]');const h=a?.dataset.rota??a?.getAttribute('href');const card=a?.closest<HTMLElement>('[data-produto][data-lista]');if(card&&a&&!a.closest('.fav'))registrarMetrica('peca_click',{codigo:card.dataset.produto,posicao:Number(card.dataset.posicao)||undefined,lista:card.dataset.lista,com_filtro:temFiltros});if(a&&h?.startsWith('#/loja')&&!a.target&&!e.defaultPrevented&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey)ir(e as React.MouseEvent<HTMLAnchorElement>,h);}
 function favoritar(p:Produto){const novo=new Set(favoritos);if(novo.has(p.codigo)){novo.delete(p.codigo);aviso('Removida dos favoritos');}else{novo.add(p.codigo);aviso('Salva nos favoritos');}setFavoritos(novo);}
 const catalogoVisivel=catalogo?{...catalogo,produtos:catalogo.produtos.filter(p=>!p.dado_teste||agora<Date.parse('2026-10-09T21:00:00Z'))}:null;
 const categoriasVisiveis=catalogoVisivel?categoriasDisponiveis(catalogoVisivel):[];
 const promo=promocaoAtiva(agora);
 const premium=promo&&PROMOCAO.tema==='natal';
 const natalIds=catalogoVisivel?idsCategoriaNatal(catalogoVisivel.categorias):new Set<string>();
 const catNatal=catalogoVisivel?.categorias.find(c=>natalIds.has(c.id));
 const pecasNatal=catalogoVisivel?selecionarProdutos(catalogoVisivel,{...filtrosIniciais,categoria:catNatal?.slug??'__nenhuma__'}).filter(p=>natalIds.has(p.categoria_id)):[];
 const capaNatal=catNatal&&pecasNatal.length?{produto:pecasNatal.find(p=>p.midias.some(m=>m.tipo==='foto'))??pecasNatal[0],total:pecasNatal.length,href:`#/loja?categoria=${catNatal.slug}`}:undefined;
 const destaques=catalogoVisivel?(premium?pecasPremium(catalogoVisivel,6,natalIds):pecasDoCarrossel(catalogoVisivel.produtos)):[];
 const acessoCliente=false;
 const listaCompleta=catalogoVisivel?selecionarProdutos(catalogoVisivel,{...filtros,tamanho:''}):[];
 const temFiltros=!!(filtros.categoria||filtros.tamanho||filtros.disponiveis||filtros.busca||filtros.ordem!=='novidades'||filtros.colecao!==null);
 const pRota=rota.startsWith('loja/produto/')?catalogoVisivel?.produtos.find(p=>p.slug===rota.split('/')[2]||p.codigo===rota.split('/')[2]):undefined;
 const tituloBase=useRef(typeof document==='undefined'?'':document.title);
 useEffect(()=>{const sel=rota.startsWith('loja/selecao/')?SELECOES[rota.split('/')[2]]:undefined;
  document.title=pRota?tituloPeca({...pRota,...(catalogoVisivel?{tamanhos:[...new Set(catalogoVisivel.saldos.filter(v=>v.produto_id===pRota.id).map(v=>v.tamanho))]}:{})}):sel?`${sel.tituloPagina} | ${LOJA}`:tituloBase.current;
  if(pRota)registrarMetrica('peca_vista',{codigo:pRota.codigo});},[rota,pRota?.id]);
 const separarNatal=pecasNatal.length>0&&!filtros.categoria&&!filtros.busca&&filtros.colecao===null;
 const lista=separarNatal?listaCompleta.filter(p=>!natalIds.has(p.categoria_id)):listaCompleta;
 function cartao(p:Produto,indice=0,origem:'grade'|'natal'|'selecao'|'relacionados'='grade'){if(!catalogo)return null;const tamanhos=tamanhosDoProduto(catalogo.saldos,p.id),esg=!tamanhos.some(t=>t.disponivel>0);return <div className="card" key={p.id} data-produto={p.codigo} data-posicao={indice+1} data-lista={origem}>
 <a href={caminhoPeca(p)} data-rota={`#/loja/produto/${p.slug}`} className={`im ${esg?'foto-esgotada':''}`} aria-label={`Ver ${p.nome}`}><Arte produto={p}/>{promo&&!natalIds.has(p.categoria_id)&&<SeloOff/>}{natalIds.has(p.categoria_id)&&!esg&&<span className="pill selo-natal sel">Novidade</span>}{!promo&&!natalIds.has(p.categoria_id)&&p.selo&&p.selo!=='aprovado_rose'&&!esg&&<span className={`pill ${classeSelo(p)} sel`}>{selos[p.selo]}</span>}
 {esg&&<div className="esg"><span className="pill t-neu">Esgotado · Encomende</span></div>}</a>
 <button className={`fav ${favoritos.has(p.codigo)?'on':''}`} onClick={()=>favoritar(p)} title="Favoritar" aria-label={`Favoritar ${p.nome}`} aria-pressed={favoritos.has(p.codigo)}><Icone nome="heart"/></button>
 <a href={caminhoPeca(p)} data-rota={`#/loja/produto/${p.slug}`}><div className="nm">{p.nome}</div><div className="pr">{p.preco_promocional!==null&&<s>{moeda(p.preco)}</s>}{moeda(precoAtual(p))}</div></a></div>;}
 const carregando=<div className="estado" role={estado==='erro'?'alert':'status'}>{estado==='erro'?<><h2>Não conseguimos carregar a coleção</h2><p className="muted">Confira sua conexão e tente novamente.</p><button className="btn btn-p" onClick={()=>setTentativa(t=>t+1)}>Tentar novamente</button></>:<p className="muted">Carregando a coleção…</p>}</div>;
 function home(){if(estado==='pronto'&&!catalogoVisivel?.produtos.length)return <section className="s-wrap estado"><span className="eyebrow">Rose Menezes</span><h1>Coleção chegando em breve</h1><p>Fale com a Rose pelo WhatsApp para conhecer as peças.</p><a className="btn btn-p" href="https://wa.me/5531975417483" target="_blank" rel="noreferrer" onClick={()=>evento('whatsapp_geral',{origem:'colecao_vazia'})}>Falar com a Rose pelo WhatsApp</a></section>;return <div className="s-wrap"><section className={`s-destaque ${promo?`com-promo tema-${PROMOCAO.tema}`:''}`}>{catalogoVisivel&&destaques.length?<Carrossel produtos={destaques} catalogo={catalogoVisivel} promo={promo} premium={premium} capaNatal={capaNatal}/>:<div className="carrossel carrossel-vazio" aria-hidden="true"/>}</section>
 {estado!=='pronto'?carregando:<>{separarNatal&&<section className="colecao-natal" aria-labelledby="titulo-natal"><span className="eyebrow">Coleção nova</span><h2 id="titulo-natal">Coleção de Natal</h2><p>Peças selecionadas pela Rose para a ceia e o Réveillon. Únicas: quando acaba, acabou.</p><div className="s-grid">{pecasNatal.map((p,i)=>cartao(p,i,'natal'))}</div></section>}{promo&&<div className="colecao-promo"><h2>{separarNatal?`${PROMOCAO.percentual}% off nas demais peças`:`Natal com ${PROMOCAO.percentual}% off`}</h2><span>{textoFreteGratis()} · Peças únicas: quando acaba, acabou.</span></div>}<div id="colecao" className="s-cats" role="group" aria-label="Categorias"><button className={`chip ${!filtros.categoria?'on':''}`} aria-pressed={!filtros.categoria} onClick={()=>{evento('filtro_categoria',{categoria:'todas',origem:'vitrine'});atualizar({categoria:''});}}>Todas</button>{categoriasVisiveis.map(c=><button key={c.id} className={`chip ${filtros.categoria===c.slug?'on':''}`} aria-pressed={filtros.categoria===c.slug} onClick={()=>{evento('filtro_categoria',{categoria:c.slug,origem:'vitrine'});atualizar({categoria:c.slug});}}>{c.nome}</button>)}</div>
 <div className="s-bar"><span className="cnt" role="status" aria-live="polite">{lista.length} {lista.length===1?'peça':'peças'}</span>
 <label className="sr-only" htmlFor="ordem">Ordenar peças</label><select id="ordem" value={filtros.ordem} onChange={e=>atualizar({ordem:e.target.value as Filtros['ordem']})}><option value="novidades">Novidades</option><option value="menor">Menor preço</option><option value="maior">Maior preço</option></select>
 <label className="small" style={{display:'flex',gap:6,alignItems:'center'}}><input type="checkbox" checked={filtros.disponiveis} onChange={e=>atualizar({disponiveis:e.target.checked})}/> Só disponíveis</label>{temFiltros&&<button className="limpar" onClick={limpar}>Limpar filtros</button>}</div>
 {filtros.busca&&<p className="resultado-busca">Resultado da busca por “{filtros.busca}”</p>}{lista.length?<div className="s-grid">{lista.map((p,i)=>cartao(p,i,'grade'))}</div>:<div className="empty"><span className="script">Ops</span>{catalogo?.produtos.length?'Nenhuma peça com esse filtro.':'Coleção chegando em breve'} {!catalogo?.produtos.length&&<a className="btn btn-p" href="https://wa.me/5531975417483" target="_blank" rel="noreferrer" onClick={()=>evento('whatsapp_geral',{origem:'colecao_vazia'})}>Falar com a Rose pelo WhatsApp</a>}{temFiltros&&<button className="lnk" style={{color:'var(--vinho)',fontWeight:600}} onClick={limpar}>Limpar filtros</button>}</div>}</>}
 </div>;}
 function pecaSeo(p:Produto){const sp=(catalogoVisivel?.saldos??[]).filter(v=>v.produto_id===p.id);return{nome:p.nome,codigo:p.codigo,cores:[...new Set(sp.map(v=>v.cor).filter(Boolean))],tamanhos:[...new Set(sp.map(v=>v.tamanho).filter(Boolean))]};}
 function paginaSelecao(chave:string){const sel=SELECOES[chave];const pecas=(catalogoVisivel?.produtos??[]).filter(p=>sel.filtro(pecaSeo(p))).sort((a,b)=>Number(tamanhosDoProduto(catalogoVisivel!.saldos,b.id).some(t=>t.disponivel>0))-Number(tamanhosDoProduto(catalogoVisivel!.saldos,a.id).some(t=>t.disponivel>0)));return <section className="s-wrap selecao-seo"><span className="eyebrow">Seleção da Rose</span><h1>{sel.titulo}</h1><p className="muted">{sel.texto}</p><div className="s-grid">{pecas.map((p,i)=>cartao(p,i,'selecao'))}</div></section>;}
 let conteudo:ReactNode;
 if(rota==='loja'||rota==='loja/inicio')conteudo=home();
 else if(rota==='loja/sacola')conteudo=<PaginaSacola irPedido={(id,token)=>navegacao.navegar(`${window.location.pathname}#/loja/pedido/${id}?t=${token}`)}/>;
 else if(rota==='loja/lembretes')conteudo=<SairLembretes codigo={new URLSearchParams(lerBusca()).get('sair')??''}/>;
 else if(rota.startsWith('loja/pedido/'))conteudo=<PaginaPedido key={rota} id={rota.split('/')[2]} token={new URLSearchParams(lerBusca()).get('t')??''} whatsapp={m=>{whatsapp(m);}}/>;
 else if(rota==='loja/quem-somos')conteudo=<QuemSomos catalogo={catalogo} homologacao={demonstracao} whatsapp={()=>whatsappGeral('quem_somos')}/>;
 else if(rota==='loja/privacidade')conteudo=<section className="s-wrap"><h1>Política de privacidade</h1><p>A Rose Menezes usa as informações que você fornece no site ou pelo WhatsApp para atender compras, pagamentos e entregas.</p><p>Na compra pelo site, nome, CPF, e-mail, WhatsApp e endereço vão para o pagamento (Asaas) e para a etiqueta de envio (Correios, pelo Melhor Envio). Se o pagamento não for concluído, podemos enviar até dois lembretes por e-mail e um pelo WhatsApp; todo lembrete tem como sair. Favoritos e sacola ficam neste navegador.</p><p>Para melhorar a loja, guardamos de forma anônima o que é buscado e clicado na vitrine, sem nome, e-mail ou telefone.</p><p>Dados de pedidos são mantidos para atendimento e obrigações aplicáveis. Para consultar, corrigir ou solicitar exclusão de seus dados, fale com a Rose pelo WhatsApp. O pedido será analisado considerando os registros que precisam ser preservados.</p><p>O atendimento não autoriza mensagens de marketing automaticamente.</p><a className="btn btn-p" href="https://wa.me/5531975417483" target="_blank" rel="noreferrer" onClick={()=>evento('whatsapp_geral',{origem:'privacidade'})}>Falar sobre meus dados</a><p className="small muted">Versão de 03/12/2026.</p></section>;
 else if(rota==='loja/trocas')conteudo=<Trocas homologacao={demonstracao} aviso={()=>demonstracao?setJanela('fase1'):whatsappGeral('trocas','Oi Rose! Quero orientações sobre troca ou cancelamento.')}/>;
 else if(rota.startsWith('loja/produto/'))conteudo=estado!=='pronto'?carregando:pRota&&catalogo?<PaginaProduto key={pRota.id} produto={pRota} catalogo={catalogo} homologacao={demonstracao} aviso={aviso} whatsapp={whatsapp} navegacao={navegacao} relacionados={(catalogoVisivel?.produtos??[]).filter(p=>p.id!==pRota.id&&tamanhosDoProduto(catalogo.saldos,p.id).some(t=>t.disponivel)).slice(0,4).map((p,i)=>cartao(p,i,'relacionados'))}/>:<div className="estado"><h1>Peça não encontrada</h1><a className="btn btn-p" href="#/loja">Voltar à coleção</a></div>;
 else if(rota.startsWith('loja/selecao/')&&SELECOES[rota.split('/')[2]])conteudo=estado!=='pronto'||!catalogoVisivel?carregando:paginaSelecao(rota.split('/')[2]);
 else conteudo=<div className="bloqueio"><h1>Página não encontrada</h1><a className="btn btn-p" href="#/loja">Voltar à coleção</a></div>;
 return <>{homologacao&&<div id="homolog"><b>HOMOLOGAÇÃO</b><a href="#/loja" onClick={e=>ir(e,"#/loja")} className="on">Loja</a>{acessoCliente&&<a href="/#/cliente">Área da cliente</a>}<a href={painelUrl} target="_blank" rel="noreferrer">Painel interno</a><span className="sp"/><span style={{opacity:.6}}>catálogo em revisão · não realiza vendas</span></div>}
 <div className={`s-top ${promo?`s-top-promo tema-${PROMOCAO.tema}`:''}`}>{promo?<>{pecasNatal.length?<>Nova Coleção de Natal · <b>{PROMOCAO.percentual}% OFF</b> nas demais peças</>:<>{PROMOCAO.chamada} · <b>{PROMOCAO.percentual}% OFF</b> em todo o site</>}<span className="s-top-frete"> · {textoFreteGratis()}</span></>:'Atendimento pelo WhatsApp'}</div>
 <header className="s-head"><div className="in"><button className="s-menu-btn" style={{margin:0}} onClick={()=>setJanela('menu')} aria-label="Abrir menu"><span style={{width:40,height:40,display:'flex',alignItems:'center',justifyContent:'center'}}><Icone nome="menu"/></span></button>
 <a className="s-logo" href="#/loja" onClick={e=>ir(e,"#/loja")}><Marca catalogo={catalogo}/></a><nav className="s-nav" aria-label="Principal"><a href="#/loja" onClick={e=>ir(e,"#/loja")} className={rota==='loja'?'on':''}>Coleção</a><a href="#/loja/quem-somos" onClick={e=>ir(e,"#/loja/quem-somos")} className={rota==='loja/quem-somos'?'on':''}>Quem somos</a><a href="#/loja/trocas" onClick={e=>ir(e,"#/loja/trocas")} className={rota==='loja/trocas'?'on':''}>Trocas e cancelamentos</a></nav>
 <div className="s-ic"><a title="Sacola" aria-label={`Sacola${sacola.length?`, ${sacola.length} ${sacola.length===1?'peça':'peças'}`:''}`} href="#/loja/sacola" onClick={e=>ir(e,'#/loja/sacola')} style={{position:'relative'}}><Icone nome="bag"/>{sacola.length>0&&<span className="badge">{sacola.length}</span>}</a><button title="Buscar" aria-label="Buscar" onClick={()=>{setTextoBusca(filtros.busca??'');setJanela('busca');}}><Icone nome="search"/></button>{acessoCliente&&<a title="Área da cliente" aria-label="Área da cliente" href="/#/cliente"><Icone nome="user"/></a>}</div></div></header>
 <main onClick={navegarConteudo}>{conteudo}</main><footer className="s-foot"><div className="in"><div><div className="s-logo"><Marca catalogo={catalogo}/></div><p className="small" style={{marginTop:12,color:'var(--tinta)',maxWidth:320}}>Moda para a mulher real 35+, do P ao Plus Size. Peças escolhidas e vestidas pela própria Rose.</p><p className="script" style={{fontSize:28,marginTop:6}}>Elegância que abraça</p></div>
 <div><h4>Ajuda</h4><a href="#/loja/trocas" onClick={e=>ir(e,"#/loja/trocas")}>Trocas e cancelamentos</a>{acessoCliente&&<a href="/#/cliente">Acompanhar pedido</a>}<a href="#whatsapp" onClick={e=>{e.preventDefault();whatsappGeral('rodape');}}>Falar no WhatsApp</a></div>
 <div><h4>A loja</h4><a href="#/loja/quem-somos" onClick={e=>ir(e,"#/loja/quem-somos")}>Quem somos</a><a href="/looks-reveillon" onClick={e=>ir(e,"#/loja/selecao/looks-reveillon")}>Looks para o Réveillon</a><a href="/plus-size" onClick={e=>ir(e,"#/loja/selecao/plus-size")}>Moda plus size</a><a href="#instagram" onClick={e=>{e.preventDefault();instagram('rodape');}}>Instagram</a><a href="#/loja/privacidade" onClick={e=>ir(e,"#/loja/privacidade")}>Privacidade</a><a href={painelUrl} target="_blank" rel="noreferrer" style={{color:'var(--taupe)',fontSize:12,marginTop:8}}>Acesso interno</a></div></div>
 <div className="bot"><span>Rose Menezes Moda Feminina</span>{catalogo?.cnpj&&<span>CNPJ {catalogo.cnpj}</span>}<span className="credito-ym">Desenvolvido por <a href="https://ymnegocios.com.br/?utm_source=rosemodas&utm_medium=rodape&utm_campaign=credito_ym" target="_blank" rel="noopener" onClick={()=>evento('credito_ym',{origem:'rodape'})}>YM Marketing e Negócios</a></span></div></footer>
 <button className="wa-float" title="WhatsApp" aria-label="WhatsApp" onClick={()=>whatsappGeral('flutuante')}><Icone nome="wa"/></button>
 {janela&&!['fase1','fase2'].includes(String(janela))&&<Dialogo titulo={janela==='menu'?'Menu':janela==='busca'?'Buscar uma peça':janela==='guia'?'Guia de medidas':janela==='privacidade'?'Privacidade':janela==='whatsapp'?'WhatsApp da Rose':'Próxima fase'} fechar={fechar} drawer={janela==='menu'}>
 {janela==='menu'&&<>{[['Coleção','#/loja'],['Quem somos','#/loja/quem-somos'],['Trocas e cancelamentos','#/loja/trocas']].map(([n,h])=><a key={h} href={h} onClick={e=>ir(e,h)} style={{display:'block',padding:'12px 0',borderBottom:'1px solid var(--linha)',fontSize:16}}>{n}</a>)}{acessoCliente&&<a className="btn btn-block" href="/#/cliente" onClick={fechar}>Área da cliente</a>}<p className="small muted" style={{marginTop:18}}>Categorias</p><button style={{display:'block',padding:'8px 0'}} onClick={()=>{evento('filtro_categoria',{categoria:'todas',origem:'menu'});atualizar({categoria:''});fechar();}}>Todas</button>{categoriasVisiveis.map(c=><button key={c.id} style={{display:'block',padding:'8px 0'}} onClick={()=>{evento('filtro_categoria',{categoria:c.slug,origem:'menu'});atualizar({categoria:c.slug});fechar();}}>{c.nome}</button>)}</>}
 {janela==='busca'&&<form onSubmit={e=>{e.preventDefault();const termo=textoBusca.trim();if(termo&&catalogoVisivel)registrarMetrica('busca',{termo,resultados:selecionarProdutos(catalogoVisivel,{...filtrosIniciais,busca:termo}).length});atualizar({...filtrosIniciais,busca:termo});fechar();document.getElementById('colecao')?.scrollIntoView();}}><div className="field"><label htmlFor="buscar">Nome ou código da peça</label><input id="buscar" className="input" value={textoBusca} onChange={e=>setTextoBusca(e.target.value)} placeholder="Ex.: Aurora ou RM01"/></div><button className="btn btn-p btn-block">Buscar</button></form>}
 {janela==='whatsapp'&&<><p className="small">Os botões e mensagens estão preparados. O número comercial da Rose ainda precisa ser configurado para abrir a conversa correta.</p><p className="xs muted" style={{marginTop:12}}>Nenhuma mensagem foi enviada.</p></>}


 </Dialogo>}
 <div id="toast" className={toast?'on':''} role="status" aria-live="polite">{toast}</div></>;
}
