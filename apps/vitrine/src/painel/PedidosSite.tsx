import { useEffect, useState } from 'react';
import { clienteInterno } from './catalogoInterno';
import { moeda } from '../Visual';
import { validarAmbiente } from '../ambiente';

type PedidoSite = { id: string; numero: string; criado_em: string; status_pedido: string; status_pagamento: string; total: number; forma: string | null;
  cliente: string; cidade: string | null; uf: string | null; itens: { nome: string; sku: string; tamanho: string; quantidade: number }[] | null;
  envio: { servico: string; etiqueta_status: string; etiqueta_url: string | null; rastreio: string | null; erro: string | null } | null;
  pagamento: { parcelas: number; valor_total: number; status: string; link: string | null } | null };

const pagamento: Record<string, string> = { pendente: 'Aguardando pagamento', confirmado: 'Pago', recebido: 'Pago (recebido)', estornado: 'Estornado' };
const etiqueta: Record<string, string> = { pendente: 'Etiqueta pendente', gerando: 'Gerando etiqueta…', gerada: 'Etiqueta pronta', erro: 'Erro na etiqueta', manual: 'Etiqueta manual' };

/** Pedidos feitos no site (checkout Asaas): pagamento, peças e etiqueta Melhor Envio. */
export function PedidosSite() {
  const [lista, setLista] = useState<PedidoSite[] | null>(null), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState('');
  async function carregar() {
    const { data, error } = await clienteInterno().rpc('pedidos_painel', { p_acao: 'listar', p_dados: {} });
    if (error) setErro('Não foi possível carregar os pedidos.'); else { setErro(''); setLista(data as PedidoSite[]); }
  }
  useEffect(() => { void carregar(); const t = setInterval(() => void carregar(), 30000); return () => clearInterval(t); }, []);
  async function gerar(id: string) {
    setOcupado(id);
    try {
      const amb = validarAmbiente(import.meta.env, true)!;
      const { data } = await clienteInterno().auth.getSession();
      const r = await fetch(`${amb.url}/functions/v1/checkout`, { method: 'POST', headers: { apikey: amb.chave, Authorization: `Bearer ${data.session?.access_token ?? ''}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ acao: 'etiqueta', pedido_id: id }) });
      const d = await r.json().catch(() => null);
      if (!d?.ok) setErro(`Etiqueta não gerada: ${d?.erro ?? d?.motivo ?? 'tente de novo'}. Confira o saldo no Melhor Envio.`);
    } finally { setOcupado(''); void carregar(); }
  }
  if (!lista) return <section className="painel-sec"><h1>Pedidos do site</h1><p className="muted">{erro || 'Carregando…'}</p></section>;
  return <section className="painel-sec"><h1>Pedidos do site</h1>
    <p className="small muted">Pagos pelo Asaas. A etiqueta é comprada no Melhor Envio com o saldo da carteira assim que o pagamento é confirmado.</p>
    {erro && <p className="frete-erro" role="alert">{erro}</p>}
    {!lista.length && <p className="muted">Nenhum pedido pelo site ainda.</p>}
    <div className="pedidos-site">{lista.map(p => <article key={p.id} className="pedido-card">
      <header><b>{p.numero}</b><span className="xs muted">{new Date(p.criado_em).toLocaleString('pt-BR')}</span></header>
      <p><b>{p.cliente}</b>{p.cidade && ` · ${p.cidade}/${p.uf}`}</p>
      <ul>{(p.itens ?? []).map(i => <li key={i.sku}>{i.quantidade}× {i.nome}{i.tamanho && ` · ${i.tamanho}`} <span className="xs muted">({i.sku})</span></li>)}</ul>
      <p>{moeda(p.pagamento?.valor_total ?? p.total)} · {p.forma === 'pix' ? 'Pix' : `Cartão ${p.pagamento?.parcelas ?? 1}x`} · <b>{p.status_pedido === 'cancelado' ? 'Cancelado' : pagamento[p.status_pagamento] ?? p.status_pagamento}</b></p>
      {p.envio && ['confirmado', 'recebido'].includes(p.status_pagamento) && <p>{p.envio.servico.toUpperCase()} · {etiqueta[p.envio.etiqueta_status] ?? p.envio.etiqueta_status}
        {p.envio.rastreio && <> · Rastreio <b>{p.envio.rastreio}</b></>}
        {p.envio.etiqueta_url && <> · <a href={p.envio.etiqueta_url} target="_blank" rel="noreferrer">Imprimir etiqueta</a></>}
        {p.envio.erro && <span className="frete-erro" style={{ display: 'block' }}>{p.envio.erro}</span>}
        {['erro', 'pendente'].includes(p.envio.etiqueta_status) && <button className="btn btn-s btn-sm" disabled={ocupado === p.id} onClick={() => void gerar(p.id)}>{ocupado === p.id ? 'Gerando…' : 'Gerar etiqueta'}</button>}</p>}
    </article>)}</div>
  </section>;
}
