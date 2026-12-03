import { useCallback, useEffect, useRef, useState } from 'react';
import { precoAtual, tamanhosDoProduto } from './catalogo';
import type { Catalogo, Produto } from './catalogo';
import { Arte, moeda } from './Visual';
import { MAIS_VISTAS, PROMOCAO, textoFreteGratis } from './promocao';
import { evento } from './metricas';

const INTERVALO = 4000;

/** As peças mais vistas, na ordem das métricas; completa com as primeiras da vitrine se faltar. */
export function pecasDoCarrossel(produtos: Produto[], limite = 6) {
  const porSlug = new Map(produtos.map(p => [p.slug, p]));
  const escolhidas = MAIS_VISTAS.map(s => porSlug.get(s)).filter((p): p is Produto => !!p);
  for (const p of produtos) {
    if (escolhidas.length >= limite) break;
    if (!escolhidas.includes(p) && p.midias.some(m => m.tipo === 'foto')) escolhidas.push(p);
  }
  return escolhidas.slice(0, limite);
}

/** Seleção premium: as peças mais caras (preço cheio) com foto e disponíveis, da mais cara para a mais barata. */
export function pecasPremium(catalogo: Catalogo, limite = 6, excluirCategorias: Set<string> = new Set()) {
  return catalogo.produtos
    .filter(p => !excluirCategorias.has(p.categoria_id) && p.midias.some(m => m.tipo === 'foto') && tamanhosDoProduto(catalogo.saldos, p.id).some(t => t.disponivel > 0))
    .sort((a, b) => b.preco - a.preco)
    .slice(0, limite);
}

export function Carrossel({ produtos, catalogo, promo, premium = false, capaNatal }: { produtos: Produto[]; catalogo: Catalogo; promo: boolean; premium?: boolean; capaNatal?: { produto: Produto; total: number; href: string } }) {
  const [atual, setAtual] = useState(0);
  const pausado = useRef(false), toque = useRef<number | null>(null);
  const total = produtos.length + (capaNatal ? 1 : 0);
  const ir = useCallback((i: number) => setAtual(((i % total) + total) % total), [total]);

  useEffect(() => {
    if (total < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const t = setInterval(() => { if (!pausado.current && document.visibilityState !== 'hidden') setAtual(a => (a + 1) % total); }, INTERVALO);
    return () => clearInterval(t);
  }, [total]);

  if (!total) return null;
  return <div className="carrossel" aria-roledescription="carrossel" aria-label={promo ? `${PROMOCAO.chamada}: ${PROMOCAO.percentual}% off` : premium ? 'Seleção premium' : 'Peças mais procuradas'}
    onMouseEnter={() => { pausado.current = true; }} onMouseLeave={() => { pausado.current = false; }}
    onTouchStart={e => { pausado.current = true; toque.current = e.touches[0].clientX; }}
    onTouchEnd={e => {
      const inicio = toque.current; toque.current = null; pausado.current = false;
      if (inicio === null) return;
      const dx = e.changedTouches[0].clientX - inicio;
      if (Math.abs(dx) > 40) ir(atual + (dx < 0 ? 1 : -1));
    }}>
    {capaNatal && <a key="capa-natal" href={capaNatal.href} className={`slide slide-natal ${atual === 0 ? 'on' : ''}`}
      aria-hidden={atual !== 0} tabIndex={atual === 0 ? 0 : -1} aria-label="Conhecer a nova Coleção de Natal"
      onClick={() => evento('carrossel_click', { codigo: 'colecao-natal', posicao: 1 })}>
      <div className="slide-foto"><Arte produto={capaNatal.produto} hero /></div>
      <div className="slide-sombra" />
      <div className="slide-over">
        <div className="oferta natal-capa">
          <span className="oferta-tag"><Estrela />Coleção nova</span>
          <h2 className="natal-titulo">Coleção<br />de Natal</h2>
          <span className="oferta-sub">{capaNatal.total} peças selecionadas pela Rose para a ceia e o Réveillon</span>
        </div>
        <div className="peca"><div className="peca-txt"><span className="peca-selo">Acabou de chegar</span><span className="peca-nome">Peças únicas · do P ao Plus Size</span></div><span className="peca-btn">Conhecer</span></div>
      </div>
    </a>}
    {produtos.map((p, j) => {
      const i = j + (capaNatal ? 1 : 0);
      const esgotada = !tamanhosDoProduto(catalogo.saldos, p.id).some(t => t.disponivel > 0);
      return <a key={p.id} href={`#/loja/produto/${p.slug}`} className={`slide ${i === atual ? 'on' : ''} ${promo ? '' : 'slide-sem-promo'}`}
        aria-hidden={i !== atual} tabIndex={i === atual ? 0 : -1}
        aria-label={`Ver ${p.nome}`} onClick={() => evento('carrossel_click', { codigo: p.codigo, posicao: i + 1 })}>
        <div className="slide-foto"><Arte produto={p} hero={i === 0} /></div>
        <div className="slide-sombra" />
        <div className="slide-over">
          {promo && <div className="oferta" aria-hidden="true">
            <span className="oferta-tag"><Estrela />{PROMOCAO.chamada}</span>
            <div className="oferta-num"><b>{PROMOCAO.percentual}</b><span><i>%</i><small>OFF</small></span></div>
            <span className="oferta-sub">{capaNatal ? 'nas demais peças' : 'em todo o site'} · até {PROMOCAO.fimTexto}</span>
            <span className="oferta-frete">{textoFreteGratis()}</span>
          </div>}
          <div className="peca">
            <div className="peca-txt">
              <span className="peca-selo">{esgotada ? 'Esgotada · encomende' : premium ? 'Seleção premium' : i === 0 ? 'A mais procurada' : 'Mais procurada'}</span>
              <span className="peca-nome">{p.nome}</span>
              <span className="peca-preco">{p.preco_promocional !== null && <s>{moeda(p.preco)}</s>}<b>{moeda(precoAtual(p))}</b></span>
            </div>
            <span className="peca-btn">{promo ? 'Comprar' : 'Ver peça'}</span>
          </div>
        </div>
      </a>;
    })}
    {total > 1 && <>
      <button type="button" className="car-seta ant" aria-label="Peça anterior" onClick={() => ir(atual - 1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6" /></svg></button>
      <button type="button" className="car-seta prox" aria-label="Próxima peça" onClick={() => ir(atual + 1)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg></button>
      <div className="car-pontos">{[...(capaNatal ? [{ id: 'capa-natal', nome: 'Coleção de Natal' }] : []), ...produtos].map((p, i) => <button key={p.id} type="button" aria-label={`Ir para ${p.nome}`} aria-current={i === atual} onClick={() => ir(i)}><span className={i === atual ? 'on' : ''} /></button>)}</div>
    </>}
  </div>;
}

/** Selo grande de desconto no canto da foto de cada peça. */
export function SeloOff() {
  return <span className={`selo-off tema-${PROMOCAO.tema}`} aria-label={`${PROMOCAO.percentual}% off`}>−{PROMOCAO.percentual}%<small>OFF</small></span>;
}

/** Estrela dourada de Natal (decorativa). */
export function Estrela() {
  return <svg className="estrela" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2l2.6 6.9L22 9.3l-5.8 4.6L18.2 21 12 17l-6.2 4 2-7.1L2 9.3l7.4-.4z" /></svg>;
}
