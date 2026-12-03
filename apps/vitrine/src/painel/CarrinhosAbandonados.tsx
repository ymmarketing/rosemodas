import { useCallback, useEffect, useState } from 'react';
import { clienteInterno } from './catalogoInterno';
import { moeda } from '../Visual';
import { caminhoPeca, SITE } from '../../../../shared/seo.mjs';

type Peca = { codigo: string; nome: string; disponivel?: boolean };
type Abandonado = { pedido_id: string; numero: string; criado_em: string; total: number; primeiro_nome: string; whatsapp: string | null;
  lembretes: Record<string, { status: string; em: string }>; itens: Peca[]; sugestoes: Peca[] };

const quando = (d: string) => new Date(d).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Mensagem curta e humana, no tom da Rose. Só o primeiro nome e o link da peça. */
export function mensagemLembrete(a: Pick<Abandonado, 'primeiro_nome' | 'itens'>) {
  const peca = a.itens.find(i => i.disponivel) ?? a.itens[0];
  const link = peca ? `${SITE}${caminhoPeca(peca)}?utm_source=whatsapp&utm_medium=regua&utm_campaign=carrinho` : SITE;
  return `Oi, ${a.primeiro_nome || 'tudo bem'}! Aqui é a Rose 🌹 Vi que você escolheu ${peca ? `o ${peca.nome}` : 'uma peça'} no site e o pagamento não foi concluído. `
    + `Ela ainda está aqui, mas é peça única e pode esgotar. Posso te ajudar com tamanho ou pagamento? ${link}\n\n`
    + 'Se não quiser receber esse tipo de lembrete, é só me avisar.';
}

/** Carrinhos abandonados: pedidos do site não pagos. E-mails saem sozinhos; o WhatsApp a Rose manda daqui, com um clique. */
export function CarrinhosAbandonados() {
  const [lista, setLista] = useState<Abandonado[] | null>(null), [erro, setErro] = useState('');
  const carregar = useCallback(() => {
    clienteInterno().rpc('regua_painel', { p_acao: 'listar', p_dados: {} }).then(r => {
      if (r.error) setErro(r.error.message); else { setErro(''); setLista(r.data as Abandonado[]); }
    });
  }, []);
  useEffect(carregar, [carregar]);
  async function registrar(acao: 'whatsapp_enviado' | 'recusou', id: string) {
    const r = await clienteInterno().rpc('regua_painel', { p_acao: acao, p_dados: { pedido_id: id } });
    if (r.error) setErro(r.error.message); else carregar();
  }
  return <section className="carrinhos-abandonados"><h2>Carrinhos abandonados</h2>
    <p className="small">Pedidos do site que não foram pagos (últimos 7 dias). A cliente recebe e-mail 1 h e 24 h depois. O lembrete pelo WhatsApp é você quem manda: o botão abre a conversa com a mensagem pronta.</p>
    {erro && <p className="painel-erro" role="alert">{erro}</p>}
    {!lista ? !erro && <p role="status">Carregando…</p> : !lista.length ? <p className="muted">Nenhum carrinho abandonado agora.</p> :
      <div className="pedidos-site">{lista.map(a => {
        const numero = (a.whatsapp ?? '').replace(/\D/g, '');
        const enviado = a.lembretes.whatsapp;
        return <article className="pedido-card" key={a.pedido_id}>
          <header><strong>{a.primeiro_nome} · {a.numero}</strong><span>{moeda(a.total)}</span></header>
          <p className="small">Começou em {quando(a.criado_em)}</p>
          <ul>{a.itens.map(i => <li key={i.codigo}>{i.nome} {i.disponivel ? '' : '(já vendida)'}</li>)}</ul>
          <p className="small">E-mail 1 h: {a.lembretes.email_1h ? (a.lembretes.email_1h.status === 'enviado' ? `enviado ${quando(a.lembretes.email_1h.em)}` : a.lembretes.email_1h.status) : 'aguardando'} ·
            {' '}E-mail 24 h: {a.lembretes.email_24h ? (a.lembretes.email_24h.status === 'enviado' ? `enviado ${quando(a.lembretes.email_24h.em)}` : a.lembretes.email_24h.status) : 'aguardando'}</p>
          <div className="acoes-pedido">
            {numero ? <a className="btn btn-p" href={`https://wa.me/${numero}?text=${encodeURIComponent(mensagemLembrete(a))}`} target="_blank" rel="noreferrer"
              onClick={() => void registrar('whatsapp_enviado', a.pedido_id)}>{enviado ? `WhatsApp enviado ${quando(enviado.em)} · mandar de novo` : 'Enviar lembrete no WhatsApp'}</a>
              : <span className="small muted">Sem WhatsApp no pedido.</span>}
            <button className="btn btn-s" onClick={() => { if (window.confirm(`${a.primeiro_nome} pediu para não receber lembretes?`)) void registrar('recusou', a.pedido_id); }}>Cliente pediu para parar</button>
          </div>
        </article>;
      })}</div>}
  </section>;
}
