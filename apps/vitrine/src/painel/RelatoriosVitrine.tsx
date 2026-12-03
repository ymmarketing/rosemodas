import { useEffect, useState } from 'react';
import { clienteInterno } from './catalogoInterno';

type Linha = { termo?: string; codigo?: string; nome?: string | null; total: number; sem_resultado?: number; posicao_media?: number; faixa?: string; com_filtro?: number; profundidade?: number };
type Relatorio = { desde: string; buscas: Linha[]; buscas_sem_resultado: Linha[]; pecas_vistas: Linha[]; pecas_clicadas: Linha[]; posicao_cliques: Linha[]; rolagem: Linha[]; funil: { pecas_vistas: number; sacola: number; checkout: number } };

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '–');

function Tabela({ titulo, ajuda, linhas, colunas }: { titulo: string; ajuda: string; linhas: Linha[]; colunas: [string, (l: Linha) => string | number][] }) {
  return <div className="relatorio-bloco"><h2>{titulo}</h2><p className="small">{ajuda}</p>
    {linhas.length ? <table className="relatorio-tabela"><thead><tr>{colunas.map(([n]) => <th key={n}>{n}</th>)}</tr></thead>
      <tbody>{linhas.map((l, i) => <tr key={i}>{colunas.map(([n, f]) => <td key={n}>{f(l)}</td>)}</tr>)}</tbody></table>
      : <p className="muted">Ainda sem dados neste período.</p>}</div>;
}

/** Relatórios da vitrine: o que se procura, o que não se acha, onde se clica e até onde se rola. Sem dado pessoal. */
export function RelatoriosVitrine() {
  const [dias, setDias] = useState(30), [r, setR] = useState<Relatorio | null>(null), [erro, setErro] = useState('');
  useEffect(() => {
    let vivo = true; setR(null); setErro('');
    clienteInterno().rpc('relatorio_vitrine', { p_dias: dias }).then(x => {
      if (!vivo) return; if (x.error) setErro(x.error.message); else setR(x.data as Relatorio);
    });
    return () => { vivo = false; };
  }, [dias]);
  const totalCliques = r?.posicao_cliques.reduce((s, l) => s + l.total, 0) ?? 0;
  const visitasInicio = r?.rolagem.find(l => l.profundidade === 25)?.total ?? 0;
  return <section className="relatorios"><div className="painel-cabecalho"><div><span className="eyebrow">VITRINE</span><h1>Relatórios</h1>
    <p>Buscas, peças mais vistas, posição dos cliques e rolagem. Sem nome, telefone ou e-mail de ninguém.</p></div>
    <label className="field"><span>Período</span><select className="input" value={dias} onChange={e => setDias(Number(e.target.value))}>
      <option value={7}>Últimos 7 dias</option><option value={30}>Últimos 30 dias</option><option value={90}>Últimos 90 dias</option></select></label></div>
    {erro && <p className="painel-erro" role="alert">{erro}</p>}
    {!r ? !erro && <p role="status">Carregando relatórios…</p> : <>
      <div className="relatorio-funil">
        <div><strong>{r.funil.pecas_vistas}</strong><span>peças abertas</span></div>
        <div><strong>{r.funil.sacola}</strong><span>colocadas na sacola ({pct(r.funil.sacola, r.funil.pecas_vistas)})</span></div>
        <div><strong>{r.funil.checkout}</strong><span>foram ao pagamento ({pct(r.funil.checkout, r.funil.sacola)})</span></div>
      </div>
      <Tabela titulo="Buscas sem resultado" ajuda="O que as clientes procuraram e a loja não tinha (ou não achou). Bom para nomes de peças e compras."
        linhas={r.buscas_sem_resultado} colunas={[['Termo', l => l.termo ?? ''], ['Vezes', l => l.total]]} />
      <Tabela titulo="Mais buscados" ajuda="Termos digitados na lupa da vitrine."
        linhas={r.buscas} colunas={[['Termo', l => l.termo ?? ''], ['Vezes', l => l.total], ['Sem resultado', l => l.sem_resultado ?? 0]]} />
      <Tabela titulo="Peças mais vistas" ajuda="Quantas vezes cada peça foi aberta."
        linhas={r.pecas_vistas} colunas={[['Código', l => l.codigo ?? ''], ['Peça', l => l.nome ?? ''], ['Aberturas', l => l.total]]} />
      <Tabela titulo="Posição dos cliques na vitrine" ajuda="Se quase tudo vem da 1ª fileira, as clientes não estão rolando: vale trocar a ordem das peças."
        linhas={r.posicao_cliques} colunas={[['Onde estava a peça', l => l.faixa ?? ''], ['Cliques', l => l.total], ['% do total', l => pct(l.total, totalCliques)], ['Com filtro ou busca', l => l.com_filtro ?? 0]]} />
      <Tabela titulo="Até onde rolam a página inicial" ajuda="Cada visita conta uma vez em cada marco que alcança."
        linhas={r.rolagem} colunas={[['Chegou a', l => `${l.profundidade}% da página`], ['Visitas', l => l.total], ['Das que começaram a rolar', l => pct(l.total, visitasInicio)]]} />
      <Tabela titulo="Peças mais clicadas" ajuda="Posição média: em que lugar da vitrine a peça estava quando foi clicada."
        linhas={r.pecas_clicadas} colunas={[['Código', l => l.codigo ?? ''], ['Peça', l => l.nome ?? ''], ['Cliques', l => l.total], ['Posição média', l => l.posicao_media ?? '–']]} />
    </>}
  </section>;
}
