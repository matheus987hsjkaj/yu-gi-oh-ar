# Pontos de Vida na visão de realidade aumentada (proposta)

> 2026-11-26 · Status: PROPOSTA · Relacionado: ADR 0019, `apps/calculadora-pv/`

## Princípio
O campo (e os monstros) é o centro da tela. O LP fica **compacto e nas bordas** na maior parte do tempo e só **cresce por ~1,5 s** quando muda (contagem animada + som), depois volta ao tamanho compacto.

## Celular no suporte (Modo A)
```
┌───────────────────────────────────┐
│ OPONENTE  4300                 ⚙  │  ← faixa fina no TOPO (lado do oponente na imagem)
│                                   │
│        [ campo + monstros ]       │  ← nada sobrepõe as zonas
│                                   │
│ VOCÊ  8000   [−][½][+] [🎤]       │  ← faixa fina EMBAIXO (seu lado), botões só ao tocar
└───────────────────────────────────┘
```
- A câmera inclinada já deixa o topo e a base da imagem fora do tapete (mesa/borda), o que dá espaço natural para as faixas.
- Faixas semitransparentes; tocar na faixa abre o teclado da calculadora (mesma da página atual).
- Na mudança: o número cresce no centro da faixa, conta até o valor novo, e o "−2100" flutua por cima do **monstro atingido**, se houver um evento de ataque declarado.
- O sistema conhece a posição das zonas (cadastro do tapete): a faixa **nunca é desenhada sobre uma zona ocupada**; se o enquadramento deixar pouca margem, a faixa encolhe para um selo no canto.

## Óculos Quest (Modo B)
- **Holograma no próprio tapete:** número flutuando em pé ao lado da zona do Deck de cada jogador (como um disco de duelo), voltado para cada jogador. Não cobre monstros porque fica fora da área das zonas.
- **No pulso:** olhar para o pulso mostra o seu LP (estilo disco de duelo), para consulta sem ocupar a visão.
- Mudanças: o número do tapete pisca e conta; o dano também aparece flutuando sobre o monstro atingido.

## A validar
Legibilidade a 50–70 cm, tamanho mínimo no celular, conflito com a interface de voz e com os avisos de identificação incerta.
