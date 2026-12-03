// Páginas indexáveis da vitrine: /peca/<nome>-<codigo>, /categoria/<nome>, /looks-reveillon, /plus-size.
// Devolve o mesmo app da vitrine, com título, descrição, endereço canônico, dados estruturados e um
// resumo em HTML para o Google. O app assume a página assim que carrega.
import { carregarCatalogo, modeloHtml, producao } from './_catalogo.mjs';
import {
  SITE, LOJA, DESCRICAO_LOJA, SELECOES, caminhoPeca, caminhoCategoria, codigoDoCaminho, slugTexto,
  tituloPeca, descricaoPeca, jsonLdPeca, escapar, jsonSeguro,
} from '../shared/seo.mjs';

const moeda = (v) => Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataISO = (ms) => new Date(ms - 1).toISOString().slice(0, 10);

function montar(modelo, { titulo, descricao, caminho, imagem, jsonLd = [], corpo, indexar = true, tipoOg = 'website' }) {
  const url = `${SITE}${caminho}`;
  const cabeca = [
    `<title>${escapar(titulo)}</title>`,
    `<meta name="description" content="${escapar(descricao)}" />`,
    `<meta name="robots" content="${indexar && producao ? 'index,follow,max-image-preview:large' : 'noindex,nofollow'}" />`,
    `<link rel="canonical" href="${escapar(url)}" />`,
    `<meta property="og:type" content="${tipoOg}" />`,
    `<meta property="og:site_name" content="${escapar(LOJA)}" />`,
    `<meta property="og:locale" content="pt_BR" />`,
    `<meta property="og:title" content="${escapar(titulo)}" />`,
    `<meta property="og:description" content="${escapar(descricao)}" />`,
    `<meta property="og:url" content="${escapar(url)}" />`,
    imagem ? `<meta property="og:image" content="${escapar(imagem)}" />` : '',
    `<meta name="twitter:card" content="${imagem ? 'summary_large_image' : 'summary'}" />`,
    ...jsonLd.map(j => `<script type="application/ld+json">${jsonSeguro(j)}</script>`),
  ].filter(Boolean).join('\n    ');
  return modelo
    .replace(/<title>[\s\S]*?<\/title>/, '')
    .replace(/<meta name="(description|robots)"[^>]*>\s*/g, '')
    .replace(/<link rel="canonical"[^>]*>\s*/g, '')
    .replace(/<meta property="og:[^>]*>\s*/g, '')
    .replace(/<meta name="twitter:[^>]*>\s*/g, '')
    .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>\s*/g, '')
    .replace('</head>', `    ${cabeca}\n  </head>`)
    .replace('<div id="root"></div>', `<div id="root"><div class="seo-estatico">${corpo}</div></div>`);
}

const migalhas = (itens) => ({
  '@context': 'https://schema.org', '@type': 'BreadcrumbList',
  itemListElement: itens.map(([nome, caminho], i) => ({ '@type': 'ListItem', position: i + 1, name: nome, item: `${SITE}${caminho}` })),
});

function listaHtml(pecas) {
  return `<ul>${pecas.map(p => `<li><a href="${caminhoPeca(p)}">${escapar(p.nome)}</a> · ${moeda(p.precoVenda)}${p.disponivel ? '' : ' · esgotada, sob encomenda'}</li>`).join('')}</ul>`;
}
const listaJsonLd = (titulo, pecas) => ({
  '@context': 'https://schema.org', '@type': 'ItemList', name: titulo,
  itemListElement: pecas.slice(0, 50).map((p, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE}${caminhoPeca(p)}`, name: p.nome })),
});
/** "Vestidos" → "Vestidos femininos"; "Blusas" → "Blusas femininas"; coleções ficam como estão. */
function tituloCategoria(nome) {
  if (/^cole[cç][aã]o/i.test(nome)) return nome;
  return /(as|saias)$/i.test(nome.trim()) ? `${nome} femininas` : `${nome} femininos`;
}
const ordenar = (pecas) => [...pecas].sort((a, b) => Number(b.disponivel) - Number(a.disponivel) || b.precoVenda - a.precoVenda);

function resposta(html, status = 200) {
  return new Response(html, { status, headers: {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': status === 200 ? 'public, max-age=0, s-maxage=600, stale-while-revalidate=86400' : 'public, max-age=0, s-maxage=60',
    'X-Robots-Tag': producao && status === 200 ? 'index, follow' : 'noindex, nofollow',
  } });
}

export async function GET(request) {
  const url = new URL(request.url);
  const tipo = url.searchParams.get('tipo') ?? '';
  const valor = (url.searchParams.get('v') ?? '').toLowerCase().slice(0, 120);
  const modelo = await modeloHtml();
  let cat;
  try { cat = await carregarCatalogo(); }
  catch { return resposta(modelo, 200); } // sem catálogo: entrega o app puro, que tenta sozinho
  const { produtos, categorias, promocao } = cat;

  if (tipo === 'peca') {
    const codigo = codigoDoCaminho(valor);
    const p = codigo && produtos.find(x => x.codigo.toUpperCase() === codigo);
    if (!p) return resposta(montar(modelo, { titulo: `Peça não encontrada | ${LOJA}`, descricao: DESCRICAO_LOJA, caminho: '/', indexar: false,
      corpo: `<h1>Peça não encontrada</h1><p><a href="/">Ver a coleção</a></p>` }), 404);
    const canonico = caminhoPeca(p);
    if (`/peca/${valor}` !== canonico) return Response.redirect(new URL(canonico, url.origin).href, 301);
    const promoAtiva = p.precoVenda < p.preco;
    const corpo = `<nav><a href="/">${escapar(LOJA)}</a>${p.categoria ? ` › <a href="${caminhoCategoria(p.categoria)}">${escapar(p.categoria.nome)}</a>` : ''}</nav>
      <h1>${escapar(p.nome)}</h1>
      ${p.imagens[0] ? `<img src="${escapar(p.imagens[0])}" alt="${escapar(p.nome)}" width="600" />` : ''}
      <p>${promoAtiva ? `<s>${moeda(p.preco)}</s> ` : ''}<strong>${moeda(p.precoVenda)}</strong> · Pix ou cartão · envio para todo o Brasil</p>
      ${p.tamanhos.length ? `<p>Tamanho: ${escapar(p.tamanhos.join(', '))}</p>` : ''}
      ${p.cores.length ? `<p>Cor: ${escapar(p.cores.join(', '))}</p>` : ''}
      <p>${escapar(p.descricao || descricaoPeca(p))}</p>
      <p>${p.disponivel ? 'Disponível' : 'Esgotada · encomende pelo WhatsApp'} · código ${escapar(p.codigo)}</p>`;
    const ld = jsonLdPeca(p, { preco: p.precoVenda, disponivel: p.disponivel, imagens: p.imagens.slice(0, 6), categoria: p.categoria?.nome,
      validoAte: promoAtiva ? dataISO(promocao.fim) : undefined });
    const trilha = [[LOJA, '/'], ...(p.categoria ? [[p.categoria.nome, caminhoCategoria(p.categoria)]] : []), [p.nome, canonico]];
    return resposta(montar(modelo, { titulo: tituloPeca(p), descricao: descricaoPeca(p), caminho: canonico, imagem: p.imagens[0], tipoOg: 'product',
      jsonLd: [ld, migalhas(trilha)], corpo }));
  }

  if (tipo === 'categoria') {
    const c = categorias.find(x => slugTexto(x.nome) === valor || x.slug === valor);
    const pecas = c ? ordenar(produtos.filter(p => p.categoria_id === c.id)) : [];
    if (!c || !pecas.length) return resposta(montar(modelo, { titulo: `Categoria não encontrada | ${LOJA}`, descricao: DESCRICAO_LOJA, caminho: '/', indexar: false,
      corpo: `<h1>Categoria não encontrada</h1><p><a href="/">Ver a coleção</a></p>` }), 404);
    const canonico = caminhoCategoria(c);
    if (`/categoria/${valor}` !== canonico) return Response.redirect(new URL(canonico, url.origin).href, 301);
    const titulo = `${tituloCategoria(c.nome)} | ${LOJA}`;
    const descricao = `${c.nome} da ${LOJA}, moda feminina de Belo Horizonte: ${pecas.filter(p => p.disponivel).length} peças disponíveis, Pix ou cartão e envio para todo o Brasil.`;
    return resposta(montar(modelo, { titulo, descricao, caminho: canonico, imagem: pecas.find(p => p.imagens[0])?.imagens[0],
      jsonLd: [listaJsonLd(c.nome, pecas), migalhas([[LOJA, '/'], [c.nome, canonico]])],
      corpo: `<nav><a href="/">${escapar(LOJA)}</a></nav><h1>${escapar(c.nome)}</h1><p>${escapar(descricao)}</p>${listaHtml(pecas)}` }));
  }

  if (tipo === 'selecao' && SELECOES[valor]) {
    const s = SELECOES[valor];
    const pecas = ordenar(produtos.filter(p => s.filtro(p)));
    const canonico = `/${valor}`;
    return resposta(montar(modelo, { titulo: `${s.tituloPagina} | ${LOJA}`, descricao: s.descricao, caminho: canonico,
      imagem: pecas.find(p => p.imagens[0])?.imagens[0],
      jsonLd: [listaJsonLd(s.titulo, pecas), migalhas([[LOJA, '/'], [s.titulo, canonico]])],
      corpo: `<nav><a href="/">${escapar(LOJA)}</a></nav><h1>${escapar(s.titulo)}</h1><p>${escapar(s.texto)}</p>${listaHtml(pecas)}` }));
  }

  return resposta(montar(modelo, { titulo: `Página não encontrada | ${LOJA}`, descricao: DESCRICAO_LOJA, caminho: '/', indexar: false,
    corpo: `<h1>Página não encontrada</h1><p><a href="/">Ver a coleção</a></p>` }), 404);
}
