// Leitura pública do catálogo para as páginas indexáveis (mesma chave pública da vitrine).
// Arquivo com "_" na frente: a Vercel não o publica como rota.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PROMOCAO, ehCategoriaNatal } from '../shared/promocao.mjs';
import { precoVenda } from '../shared/seo.mjs';

const URL_SB = (process.env.VITE_SUPABASE_URL ?? '').replace(/\/$/, '');
const CHAVE = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '';
export const producao = process.env.VERCEL_ENV === 'production';

async function ler(caminho) {
  const r = await fetch(`${URL_SB}/rest/v1/${caminho}`, { headers: { apikey: CHAVE, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`catalogo ${r.status}`);
  return r.json();
}

let cache = null;
/** Catálogo publicado, com preço de venda, tamanhos, cores e disponibilidade por peça. Guarda por 60 s. */
export async function carregarCatalogo() {
  if (cache && Date.now() - cache.em < 60_000) return cache.dados;
  const [categorias, produtos, saldos] = await Promise.all([
    ler('categorias?select=id,nome,slug,ordem&order=ordem'),
    ler('produtos?select=id,codigo,nome,slug,descricao,categoria_id,preco,preco_promocional,dado_teste,ordem_vitrine,midias(caminho_storage,alt_texto,tipo,principal,ordem)&order=codigo'),
    ler('v_estoque_disponivel?select=produto_id,tamanho,cor,disponivel'),
  ]);
  const natal = new Set(categorias.filter(ehCategoriaNatal).map(c => c.id));
  const porProduto = new Map();
  for (const s of saldos) { const l = porProduto.get(s.produto_id) ?? []; l.push(s); porProduto.set(s.produto_id, l); }
  const lista = produtos.filter(p => !p.dado_teste).map(p => {
    const sp = porProduto.get(p.id) ?? [];
    const unicos = (k) => [...new Set(sp.map(s => String(s[k] ?? '').trim()).filter(Boolean))];
    const peca = {
      ...p, preco: Number(p.preco), preco_promocional: p.preco_promocional === null ? null : Number(p.preco_promocional),
      tamanhos: unicos('tamanho'), cores: unicos('cor'), disponivel: sp.some(s => s.disponivel > 0),
      colecaoNova: natal.has(p.categoria_id), categoria: categorias.find(c => c.id === p.categoria_id) ?? null,
      imagens: (p.midias ?? []).filter(m => m.tipo === 'foto' && m.caminho_storage && !m.caminho_storage.includes('..'))
        .sort((a, b) => Number(b.principal) - Number(a.principal) || a.ordem - b.ordem)
        .map(m => `${URL_SB}/storage/v1/object/public/produtos-publico/${m.caminho_storage.split('/').map(encodeURIComponent).join('/')}`),
    };
    peca.precoVenda = precoVenda(peca, PROMOCAO);
    return peca;
  });
  const dados = { categorias, produtos: lista, promocao: PROMOCAO };
  cache = { em: Date.now(), dados };
  return dados;
}

let modelo = null;
/** index.html do build da vitrine (incluído na função por vercel.json → includeFiles). */
export async function modeloHtml() {
  if (modelo) return modelo;
  for (const c of [join(process.cwd(), 'dist/vitrine/index.html'), new URL('../dist/vitrine/index.html', import.meta.url)]) {
    try { modelo = await readFile(c, 'utf8'); return modelo; } catch { /* tenta o próximo */ }
  }
  throw new Error('index.html do build não encontrado');
}
