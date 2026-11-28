# Experimento 15 — Campo virtual (sem tapete) — v1.0

**Data:** 2026-11-28 · **Pedido:** "não quero tocar nas partes do campo; faça como no vídeo, um campo já do tamanho certo para colocar quando não houver tapete, e uma opção para analisar o tapete por enquanto".

## O que mudou
- A marcação por 4 toques foi **removida**. No lugar dela há o **Menu → "Campo virtual (sem tapete)"**.
- O campo virtual tem as medidas padrão: zona de 62 × 89 mm e passo de 72 × 102 mm. Ele mostra:
  - a fileira de monstros (laranja);
  - a fileira de magias/armadilhas (verde-água), com a Zona de Campo, o Cemitério, o Deck Adicional (Extra Deck) e o Deck Principal;
  - as 2 Zonas de Monstro Extra (azul), que ainda são só visuais e não são lidas.
- Ajustes: deslizar o dedo move o campo; os controles são **Distância** (25–100 cm), **Girar** (±60°) e **Inclinação** (25–85°). Depois, **Fixar campo**.
- Ao fixar, o campo passa pelo mesmo processo do cadastro automático:
  - leitura das zonas vazias;
  - rastreamento ORB com quadros-chave;
  - grade 3D por raio-plano;
  - identificação da arte.
- O botão principal agora se chama **"Analisar tapete"** (o cadastro automático do tapete impresso, como antes).

## Testes (Chromium headless, câmera falsa com o vídeo sc2)
| Verificação | Resultado |
|---|---|
| Botão abre o painel e desenha a prévia | ok |
| Arrastar 60×50 px move o campo | deslocamento de 2,7 × 2,2 cm |
| Controles mudam distância e giro | 70 cm / 15° |
| Prévia × campo fixado (sobreposição das imagens) | coincidem (depois da correção abaixo) |
| Distância estimada pelo 3D após fixar | 68 cm (ajustado: 70 cm, com o arrasto) |
| Rastreamento por 8 s após fixar | zona MONSTER_3 parada (±1 px), sem perda |
| Erros de página | nenhum |

**Bug encontrado e corrigido:** a prévia era calculada antes de o quadro de processamento ter o tamanho real (300×150 padrão do canvas), então o campo fixado ficava diferente do desenhado. Agora o tamanho do quadro é definido ao abrir o modo.

## Limites (honestos)
- **Não testado** com uma carta real colocada num campo virtual. O caminho de leitura é o mesmo do tapete, mas a mesa lisa tem menos textura do que o tapete impresso.
- O campo fica no lugar **enquanto a mesa estiver à vista e tiver textura** (madeira, toalha, desenhos). Em mesa lisa e uniforme o rastreamento pode se perder.
- Fixar no "mundo" como no vídeo do Quest (mesmo olhando para outro lado) exige SLAM: o Quest 3 ou um celular com ARCore. O Poco X6 Pro não oferece isso ao navegador.
