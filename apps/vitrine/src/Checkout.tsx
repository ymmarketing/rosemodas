import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { moeda } from './Visual';
import { mascaraCep } from './frete';
import { evento, registrarMetrica, ufDoCep } from './metricas';
import { chamarCheckout, cpfValido, lerSacola, limparSacola, ouvirSacola, removerSacola, resumoParcelas, simularParcelas, soDigitos } from './sacola';
import type { Cotacao, ItemSacola, PedidoCriado, StatusPedido } from './sacola';
import { validarAmbiente } from './ambiente';

export function useSacola() {
  const [itens, setItens] = useState<ItemSacola[]>(lerSacola);
  useEffect(() => ouvirSacola(() => setItens(lerSacola())), []);
  return itens;
}

const mascaraCpf = (v: string) => soDigitos(v).slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
const mascaraFone = (v: string) => { const d = soDigitos(v).slice(0, 11); return d.length > 10 ? d.replace(/(\d{2})(\d{5})(\d{0,4})/, '($1) $2-$3') : d.replace(/(\d{2})(\d{0,4})(\d{0,4})/, '($1) $2-$3').replace(/-$/, ''); };

function Campo({ id, rotulo, children, dica }: { id: string; rotulo: string; children: React.ReactNode; dica?: string }) {
  return <div className="field"><label htmlFor={id}>{rotulo}</label>{children}{dica && <span className="xs muted">{dica}</span>}</div>;
}

export function PaginaSacola({ irPedido }: { irPedido: (id: string, token: string) => void }) {
  const itens = useSacola();
  const [cep, setCep] = useState(''), [end, setEnd] = useState({ rua: '', numero: '', complemento: '', bairro: '', cidade: '', uf: '' });
  const [cli, setCli] = useState({ nome: '', email: '', cpf: '', whatsapp: '' });
  const [cot, setCot] = useState<Cotacao | null>(null), [servico, setServico] = useState<'pac' | 'sedex' | ''>('');
  const [forma, setForma] = useState<'pix' | 'cartao'>('pix'), [parcelas, setParcelas] = useState(0); // 0 = maior parcelamento sem juros
  const [erro, setErro] = useState(''), [ocupado, setOcupado] = useState<'' | 'cotando' | 'enviando'>('');
  const [aceite, setAceite] = useState(false);
  const pedidoCot = useRef(0);
  const chave = itens.map(i => i.variacao_id).join(',');

  useEffect(() => { if (itens.length) evento('checkout_iniciado', { itens: itens.length }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function cotar(c = cep) {
    const d = soDigitos(c); setCot(null); setServico(''); setErro('');
    if (d.length !== 8 || !itens.length) return;
    const id = ++pedidoCot.current; setOcupado('cotando');
    try {
      const [r, via] = await Promise.all([
        chamarCheckout<Cotacao>({ acao: 'cotar', cep: d, itens: itens.map(i => ({ variacao_id: i.variacao_id, quantidade: 1 })) }),
        fetch(`https://viacep.com.br/ws/${d}/json/`, { signal: AbortSignal.timeout(6000) }).then(x => x.json()).catch(() => null),
      ]);
      if (id !== pedidoCot.current) return;
      setCot(r); setServico(r.opcoes[0]?.servico ?? '');
      if (via && !via.erro) setEnd(e => ({ ...e, rua: e.rua || via.logradouro || '', bairro: e.bairro || via.bairro || '', cidade: via.localidade || e.cidade, uf: via.uf || e.uf }));
      evento('frete_calculado', { peca: 'sacola', uf: ufDoCep(d) || null, opcoes: r.opcoes.length });
    } catch (e) { if (id === pedidoCot.current) setErro(e instanceof Error ? e.message : 'Não conseguimos calcular o frete.'); }
    finally { if (id === pedidoCot.current) setOcupado(''); }
  }
  useEffect(() => { if (soDigitos(cep).length === 8) void cotar(); }, [chave]); // eslint-disable-line react-hooks/exhaustive-deps

  const opcao = cot?.opcoes.find(o => o.servico === servico);
  const subtotal = cot?.subtotal ?? itens.reduce((s, i) => s + i.preco, 0);
  const frete = opcao ? opcao.valor_cobrado : 0;
  const total = Math.round((subtotal + frete) * 100) / 100;
  const opcoesParcela = useMemo(() => simularParcelas(total, cot?.parcelamento), [total, cot]);
  const resumo = resumoParcelas(opcoesParcela);
  const escolhida = forma === 'pix' ? { n: 1, total, parcela: total, juros: false } : opcoesParcela.find(o => o.n === parcelas) ?? resumo.semJuros;

  async function finalizar(e: FormEvent) {
    e.preventDefault(); setErro('');
    if (!cot || !opcao) { setErro('Informe o CEP e escolha o frete.'); return; }
    if (cli.nome.trim().split(/\s+/).length < 2) { setErro('Informe seu nome completo.'); return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(cli.email.trim())) { setErro('Confira seu e-mail.'); return; }
    if (!cpfValido(cli.cpf)) { setErro('Confira seu CPF (necessário para a nota de envio e o pagamento).'); return; }
    if (soDigitos(cli.whatsapp).length < 10) { setErro('Confira seu WhatsApp com DDD.'); return; }
    if (!end.rua.trim() || !end.numero.trim() || !end.bairro.trim() || !end.cidade.trim() || !/^[A-Za-z]{2}$/.test(end.uf)) { setErro('Confira o endereço de entrega.'); return; }
    if (!aceite) { setErro('Confirme que leu a política de trocas.'); return; }
    setOcupado('enviando');
    try {
      const q = new URLSearchParams(window.location.search);
      const r = await chamarCheckout<PedidoCriado>({ acao: 'criar', itens: itens.map(i => ({ variacao_id: i.variacao_id, quantidade: 1 })),
        cliente: { nome: cli.nome.trim(), email: cli.email.trim(), cpf: soDigitos(cli.cpf), whatsapp: soDigitos(cli.whatsapp) },
        endereco: { cep: soDigitos(cep), ...end, uf: end.uf.toUpperCase() }, frete: { servico }, pagamento: { forma, parcelas: forma === 'pix' ? 1 : escolhida.n },
        origem: { utm_source: q.get('utm_source'), utm_medium: q.get('utm_medium'), utm_campaign: q.get('utm_campaign') } });
      registrarMetrica('checkout');
      evento('pedido_criado', { forma, parcelas: forma === 'pix' ? 1 : escolhida.n, itens: itens.length, uf: end.uf.toUpperCase() });
      try { sessionStorage.setItem(`rosemodas:pedido:${r.pedido_id}`, JSON.stringify(r)); } catch { /* ok */ }
      limparSacola();
      if (forma === 'cartao' && r.link_pagamento) window.open(r.link_pagamento, '_blank', 'noopener');
      irPedido(r.pedido_id, r.token);
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não conseguimos concluir agora.'); if (cot) void cotar(); }
    finally { setOcupado(''); }
  }

  if (!itens.length) return <section className="s-wrap estado"><h1>Sua sacola está vazia</h1><p className="muted">Escolha suas peças na coleção.</p><a className="btn btn-p" href="#/loja">Ver a coleção</a></section>;
  return <section className="s-wrap checkout">
    <h1>Finalizar compra</h1>
    <div className="ck-grid">
      <form className="ck-form" onSubmit={finalizar} noValidate>
        <fieldset><legend>1. Entrega</legend>
          <Campo id="ck-cep" rotulo="CEP"><div className="frete-entrada"><input id="ck-cep" className="input" inputMode="numeric" autoComplete="postal-code" placeholder="00000-000" value={cep}
            onChange={e => { const v = mascaraCep(e.target.value); setCep(v); if (soDigitos(v).length === 8) void cotar(v); else setCot(null); }} />
            {ocupado === 'cotando' && <span className="small muted">Calculando…</span>}</div></Campo>
          <div className="ck-duas"><Campo id="ck-rua" rotulo="Rua"><input id="ck-rua" className="input" autoComplete="address-line1" value={end.rua} onChange={e => setEnd({ ...end, rua: e.target.value })} /></Campo>
            <Campo id="ck-num" rotulo="Número"><input id="ck-num" className="input" value={end.numero} onChange={e => setEnd({ ...end, numero: e.target.value })} /></Campo></div>
          <Campo id="ck-comp" rotulo="Complemento (opcional)"><input id="ck-comp" className="input" autoComplete="address-line2" value={end.complemento} onChange={e => setEnd({ ...end, complemento: e.target.value })} /></Campo>
          <div className="ck-duas"><Campo id="ck-bairro" rotulo="Bairro"><input id="ck-bairro" className="input" value={end.bairro} onChange={e => setEnd({ ...end, bairro: e.target.value })} /></Campo>
            <Campo id="ck-cidade" rotulo="Cidade / UF"><div className="frete-entrada"><input id="ck-cidade" className="input" value={end.cidade} onChange={e => setEnd({ ...end, cidade: e.target.value })} />
              <input aria-label="UF" className="input ck-uf" maxLength={2} value={end.uf} onChange={e => setEnd({ ...end, uf: e.target.value.toUpperCase() })} /></div></Campo></div>
          {cot && <div className="frete-opcoes" role="radiogroup" aria-label="Frete">{cot.opcoes.map(o => <label key={o.servico} className={servico === o.servico ? 'selecionado' : ''}>
            <input type="radio" name="ck-frete" checked={servico === o.servico} onChange={() => setServico(o.servico)} />
            <span><b>{o.nome}</b> · até {o.prazo_dias} dias úteis · {o.valor_cobrado === 0 ? <b className="ck-gratis">Grátis</b> : moeda(o.valor_cobrado)}</span></label>)}
            {!cot.opcoes.length && <p className="frete-erro">Não encontramos frete para este CEP. Fale com a Rose pelo WhatsApp.</p>}</div>}
          {cot?.frete_gratis_acima && !cot.frete_gratis && <p className="small ck-dica">Faltam {moeda(cot.frete_gratis_acima - cot.subtotal)} para o frete grátis.</p>}
        </fieldset>
        <fieldset><legend>2. Seus dados</legend>
          <Campo id="ck-nome" rotulo="Nome completo"><input id="ck-nome" className="input" autoComplete="name" value={cli.nome} onChange={e => setCli({ ...cli, nome: e.target.value })} /></Campo>
          <div className="ck-duas"><Campo id="ck-email" rotulo="E-mail"><input id="ck-email" className="input" type="email" autoComplete="email" value={cli.email} onChange={e => setCli({ ...cli, email: e.target.value })} /></Campo>
            <Campo id="ck-fone" rotulo="WhatsApp"><input id="ck-fone" className="input" inputMode="tel" autoComplete="tel" value={cli.whatsapp} onChange={e => setCli({ ...cli, whatsapp: mascaraFone(e.target.value) })} /></Campo></div>
          <Campo id="ck-cpf" rotulo="CPF" dica="Usado no pagamento e na declaração de conteúdo do envio."><input id="ck-cpf" className="input" inputMode="numeric" value={cli.cpf} onChange={e => setCli({ ...cli, cpf: mascaraCpf(e.target.value) })} /></Campo>
        </fieldset>
        <fieldset><legend>3. Pagamento</legend>
          <div className="frete-opcoes">
            <label className={forma === 'pix' ? 'selecionado' : ''}><input type="radio" name="ck-forma" checked={forma === 'pix'} onChange={() => setForma('pix')} /><span><b>Pix</b> · {moeda(total)} · aprovação na hora</span></label>
            <label className={forma === 'cartao' ? 'selecionado' : ''}><input type="radio" name="ck-forma" checked={forma === 'cartao'} onChange={() => setForma('cartao')} /><span><b>Cartão de crédito</b> · {resumo.semJuros.n}x de {moeda(resumo.semJuros.parcela)} sem juros{resumo.maximo.n > resumo.semJuros.n ? ` ou até ${resumo.maximo.n}x de ${moeda(resumo.maximo.parcela)}` : ''}</span></label>
          </div>
          {forma === 'cartao' && <div className="ck-parcelas" role="radiogroup" aria-label="Em quantas vezes">
            <p className="small"><b>Em quantas vezes?</b>{!opcao && <span className="muted"> Valores sem o frete; atualizam ao informar o CEP.</span>}</p>
            {opcoesParcela.map(o => <label key={o.n} className={escolhida.n === o.n ? 'selecionado' : ''}>
              <input type="radio" name="ck-parc" checked={escolhida.n === o.n} onChange={() => setParcelas(o.n)} />
              <span className="ck-parc-n"><b>{o.n}x</b> de {moeda(o.parcela)}</span>
              <span className={o.juros ? 'ck-parc-info muted' : 'ck-parc-info ck-sem-juros'}>{o.juros ? `total ${moeda(o.total)}` : 'sem juros'}</span></label>)}
          </div>}
          {forma === 'cartao' && <p className="xs muted">O pagamento com cartão abre numa página segura do Asaas. A loja não vê nem guarda os dados do seu cartão.</p>}
        </fieldset>
        <label className="small ck-aceite"><input type="checkbox" checked={aceite} onChange={e => setAceite(e.target.checked)} /> Li a <a href="#/loja/trocas" target="_blank" rel="noreferrer">política de trocas e cancelamentos</a>.</label>
        <p className="small muted ck-lembrete">Se o pagamento não for concluído, podemos te mandar um lembrete por e-mail ou WhatsApp. Dá para sair com um clique, quando quiser.</p>
        {erro && <p className="frete-erro" role="alert">{erro}</p>}
        <button className="btn btn-p btn-block" disabled={!!ocupado || !opcao}>{ocupado === 'enviando' ? 'Gerando pagamento…' : forma === 'pix' ? `Pagar ${moeda(escolhida.total)} com Pix` : `Pagar ${escolhida.n}x de ${moeda(escolhida.parcela)}`}</button>
      </form>
      <aside className="ck-resumo"><h2>Sua sacola</h2>
        {itens.map(i => { const c = cot?.itens.find(x => x.variacao_id === i.variacao_id); return <div className="ck-item" key={i.variacao_id}>
          {i.foto ? <img src={i.foto} alt="" width="64" height="80" /> : <span className="ck-sem-foto" />}
          <div><a href={`#/loja/produto/${i.slug}`}>{i.nome}</a><span className="xs muted">{[i.tamanho, i.cor].filter(Boolean).join(' · ')}</span>
            <b>{c && c.preco_cheio > c.preco && <s>{moeda(c.preco_cheio)}</s>} {moeda(c?.preco ?? i.preco)}</b></div>
          <button type="button" className="lnk" onClick={() => removerSacola(i.variacao_id)} aria-label={`Remover ${i.nome}`}>Remover</button></div>; })}
        <div className="sum"><div><span>Subtotal</span><span>{moeda(subtotal)}</span></div><div><span>Frete</span><span>{opcao ? (frete === 0 ? 'Grátis' : moeda(frete)) : '—'}</span></div>
          {forma === 'cartao' && escolhida.juros && <div><span>Juros do parcelamento</span><span>{moeda(escolhida.total - total)}</span></div>}
          <div className="tot"><span>Total</span><span>{moeda(escolhida.total)}</span></div></div>
        <p className="xs muted">Peças únicas: ficam reservadas para você por 1 hora enquanto o pagamento é concluído.</p>
      </aside>
    </div>
  </section>;
}

export function PaginaPedido({ id, token, whatsapp }: { id: string; token: string; whatsapp: (m: string) => void }) {
  const inicial = (() => { try { return JSON.parse(sessionStorage.getItem(`rosemodas:pedido:${id}`) ?? 'null'); } catch { return null; } })();
  const [s, setS] = useState<StatusPedido | null>(null), [erro, setErro] = useState(''), [copiado, setCopiado] = useState(false);
  useEffect(() => {
    let ativo = true;
    async function ler() {
      try { const r = await chamarCheckout<StatusPedido>({ acao: 'status', pedido_id: id, token }); if (ativo) { setS(r); setErro(''); } }
      catch (e) { if (ativo && !s) setErro(e instanceof Error ? e.message : 'Pedido não encontrado.'); }
    }
    void ler(); const t = setInterval(() => { if (document.visibilityState !== 'hidden') void ler(); }, 5000);
    return () => { ativo = false; clearInterval(t); };
  }, [id, token]); // eslint-disable-line react-hooks/exhaustive-deps
  const pago = s && ['confirmado', 'recebido'].includes(s.status_pagamento);
  const cancelado = s?.status_pedido === 'cancelado';
  const pix = s?.pix_copia_cola ?? inicial?.pix_copia_cola, qr = s?.pix_qr_base64 ?? inicial?.pix_qr_base64, link = s?.link_pagamento ?? inicial?.link_pagamento;
  if (erro && !s && !inicial) return <section className="s-wrap estado"><h1>Pedido não encontrado</h1><p className="muted">{erro}</p><a className="btn btn-p" href="#/loja">Voltar à coleção</a></section>;
  return <section className="s-wrap checkout ck-pedido">
    <span className="eyebrow">Pedido {s?.numero ?? inicial?.numero}</span>
    {pago ? <><h1>Pagamento confirmado!</h1><p>Obrigada pela compra! A Rose já vai separar suas peças. Você recebe o código de rastreio assim que o pacote for postado.</p>
      {s?.rastreio && <p>Rastreio: <b>{s.rastreio}</b></p>}<a className="btn btn-p" href="#/loja">Continuar na loja</a></>
    : cancelado ? <><h1>Pedido cancelado</h1><p>O prazo de pagamento terminou e as peças voltaram para a vitrine. Se ainda quiser, faça um novo pedido ou fale com a Rose.</p><a className="btn btn-p" href="#/loja">Voltar à coleção</a></>
    : (s?.forma ?? inicial?.forma) === 'pix' ? <><h1>Pague com Pix para garantir suas peças</h1><p>Total: <b>{moeda(s?.total ?? inicial?.total ?? 0)}</b>. Abra o app do seu banco e escaneie o QR Code ou use o Pix copia e cola. A confirmação aparece aqui sozinha.</p>
      {qr && <img className="ck-qr" src={`data:image/png;base64,${qr}`} alt="QR Code Pix" width="240" height="240" />}
      {pix && <div className="ck-copia"><input className="input" readOnly value={pix} aria-label="Pix copia e cola" onFocus={e => e.target.select()} />
        <button type="button" className="btn btn-p" onClick={() => { void navigator.clipboard?.writeText(pix).then(() => setCopiado(true)); }}>{copiado ? 'Copiado!' : 'Copiar código Pix'}</button></div>}</>
    : <><h1>Conclua o pagamento no cartão</h1><p>Abrimos a página segura do Asaas numa nova aba. Se ela não abriu, use o botão abaixo. Esta página atualiza sozinha quando o pagamento for aprovado.</p>
      {link && <a className="btn btn-p" href={link} target="_blank" rel="noopener noreferrer">Pagar com cartão</a>}</>}
    {!pago && !cancelado && <p className="xs muted" style={{ marginTop: 16 }}>Aguardando pagamento… As peças ficam reservadas por 1 hora.</p>}
    <button type="button" className="btn btn-g" style={{ marginTop: 18 }} onClick={() => whatsapp(`Oi Rose! Tenho uma dúvida sobre o pedido ${s?.numero ?? inicial?.numero ?? ''}.`)}>Falar com a Rose pelo WhatsApp</button>
  </section>;
}

/** "Não quero mais receber lembretes": link do e-mail da régua de carrinho. */
export function SairLembretes({ codigo }: { codigo: string }) {
  const [estado, setEstado] = useState<'enviando' | 'ok' | 'erro'>('enviando');
  useEffect(() => {
    if (!/^[0-9a-f-]{36}\.[0-9a-f]{32,80}$/.test(codigo)) { setEstado('erro'); return; }
    const amb = validarAmbiente(import.meta.env, true);
    if (!amb) { setEstado('erro'); return; }
    fetch(`${amb.url}/functions/v1/regua-carrinho?sair=${encodeURIComponent(codigo)}`, { method: 'POST' })
      .then(r => r.json()).then(r => setEstado(r?.ok ? 'ok' : 'erro')).catch(() => setEstado('erro'));
  }, [codigo]);
  return <section className="s-wrap estado" role="status">
    {estado === 'enviando' ? <p className="muted">Um momento…</p>
      : estado === 'ok' ? <><h1>Pronto</h1><p>Você não vai mais receber lembretes de compra da Rose Menezes Modas.</p><a className="btn btn-p" href="#/loja">Voltar à loja</a></>
      : <><h1>Não conseguimos confirmar</h1><p>O link pode estar incompleto. Fale com a Rose pelo WhatsApp que ela tira você da lista.</p><a className="btn btn-p" href="https://wa.me/5531975417483" target="_blank" rel="noreferrer">Falar com a Rose</a></>}
  </section>;
}
