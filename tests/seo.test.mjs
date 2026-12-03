import test from 'node:test';
import assert from 'node:assert/strict';
import { caminhoPeca, codigoDoCaminho, ehPlusSize, ehReveillon, rotaInternaDoCaminho, tituloPeca, descricaoPeca, precoVenda, jsonLdPeca, jsonSeguro, escapar } from '../shared/seo.mjs';
import { PROMOCAO } from '../shared/promocao.mjs';

const peca = { nome: 'Vestido Longo Branco com Barra em Laise', codigo: 'RM-0082', preco: 390, preco_promocional: null, tamanhos: ['G (44)'], cores: ['Branco'] };

test('endereço da peça é legível e o código volta do endereço', () => {
  assert.equal(caminhoPeca(peca), '/peca/vestido-longo-branco-com-barra-em-laise-rm-0082');
  assert.equal(codigoDoCaminho('vestido-longo-branco-com-barra-em-laise-rm-0082'), 'RM-0082');
  assert.equal(codigoDoCaminho('qualquer-coisa'), null);
  assert.equal(rotaInternaDoCaminho('/peca/vestido-x-rm-0082'), '/#/loja/produto/RM-0082');
  assert.equal(rotaInternaDoCaminho('/categoria/vestidos'), '/?categoria=vestidos#/loja');
  assert.equal(rotaInternaDoCaminho('/plus-size'), '/#/loja/selecao/plus-size');
  assert.equal(rotaInternaDoCaminho('/painel'), null);
  assert.equal(rotaInternaDoCaminho('/'), null);
});

test('plus size e réveillon só pelo que está cadastrado', () => {
  assert.equal(ehPlusSize(['Tamanho único Plus Size (veste 46 a 48)']), true);
  assert.equal(ehPlusSize(['GG (46)']), true);
  assert.equal(ehPlusSize(['G (44)', 'M']), false);
  assert.equal(ehReveillon(peca), true);
  assert.equal(ehReveillon({ nome: 'Macacão Crepe Laranja', cores: ['Laranja'] }), false);
  assert.equal(ehReveillon({ nome: 'Vestido Chemise', cores: ['Off-white'] }), true);
  assert.equal(ehReveillon({ nome: 'Conjunto Short de Poá Marrom', cores: ['Marrom com poá branco'] }), false);
});

test('título e descrição cabem no Google e não inventam dados', () => {
  assert.ok(tituloPeca(peca).endsWith('| Rose Menezes Modas'));
  assert.ok(tituloPeca({ ...peca, tamanhos: ['GG (46)'] }).includes('Plus Size'));
  const d = descricaoPeca({ ...peca, descricao: '' });
  assert.ok(d.length <= 158 && d.includes('G (44)'));
});

test('preço de venda segue a promoção: Coleção de Natal sem desconto', () => {
  const durante = PROMOCAO.inicio + 1000, depois = PROMOCAO.fim + 1000;
  assert.equal(precoVenda({ preco: 100, preco_promocional: null }, PROMOCAO, durante), 80);
  assert.equal(precoVenda({ preco: 100, preco_promocional: null, colecaoNova: true }, PROMOCAO, durante), 100);
  assert.equal(precoVenda({ preco: 100, preco_promocional: null }, PROMOCAO, depois), 100);
});

test('dados estruturados de produto e escape seguro', () => {
  const j = jsonLdPeca(peca, { preco: 390, disponivel: true, imagens: ['https://x/y.webp'] });
  assert.equal(j['@type'], 'Product');
  assert.equal(j.offers.price, '390.00');
  assert.equal(j.offers.availability, 'https://schema.org/InStock');
  assert.ok(!jsonSeguro({ a: '</script><script>' }).includes('</script>'));
  assert.equal(escapar('"<a>'), '&quot;&lt;a&gt;');
});
