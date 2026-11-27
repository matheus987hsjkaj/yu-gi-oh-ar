# 07 — Plano de desenvolvimento ordenado por dependências

> Fase 1 · Status: **PROPOSTA** · 2026-11-26
> Regra: **nenhum marco começa antes de o anterior ter o critério de aceite verificado e registrado.**

## Grafo de dependências

```
F1 Planejamento (aprovado?)
 │
 ├─► M2.1 Tapete v0 + field_layout.json ──► M2.2 Coleta de vídeos de teste
 │                                              │
 │                     ┌────────────────────────┘
 │                     ▼
 │        M2.3 Protótipo Python: pose do tapete + zonas + orientação
 │                     ▼
 │        M2.4 Protótipo Python: identificação (embedding + deck) + métricas
 │                     ▼
 │        M2.5 Rastreamento e eventos (histerese)  ──► Relatório de precisão
 │                     ▼
 │        M2.6 Porte para núcleo C++ (libygoar_core) + testes iguais ao Python
 │
 ├─► M3.1 Pipeline de conteúdo (Blender bpy) ──► M3.2 Teste de 3–4 geradores em 5 monstros
 │                     ▼                                      ▼
 │        M3.3 Esqueletos-modelo de 2 famílias   M3.4 Animação procedural (4 categorias)
 │                     ▼                                      ▼
 │        M3.5 Carregamento .glb + cache + LOD na Unity (PC) ◄┘
 │
 ├─► M4 (precisa de M2.6 + M3.5): app Android, AR Foundation, render sobre o tapete
 │
 ├─► M5 (precisa de M4): LAN, host, fusão, eventos, intenções
 │
 ├─► M6 (precisa de M2.6 + M3.5; idealmente M5): Quest 3/3S
 │
 └─► M7 Expansão contínua
```

As trilhas **M2 (visão)** e **M3.1–M3.4 (conteúdo)** são **independentes** e podem andar em paralelo. Uma boa divisão: Claude na visão computacional; ChatGPT e você nas referências visuais e nas fichas dos monstros.

## Fase 2 — Protótipo de reconhecimento

| Marco | Entregável | Critério de aceite (a confirmar) |
|---|---|---|
| M2.1 | `field_layout.json` + PDF do tapete com marcadores, gerado por script | Impresso; medidas conferidas com régua (erro < 2 mm) |
| M2.2 | ≥ 20 vídeos rotulados (luz, ângulos, sleeves, mãos) | Rótulos verificados por você |
| M2.3 | Script Python: pose + zonas + ATK/DEF + face para baixo | ≥ 99% de acerto de ocupação e posição nos vídeos de teste |
| M2.4 | Identificação + relatório de precisão | Top-1 ≥ 98% com deck registrado; casos de erro listados |
| M2.5 | Eventos com histerese | Nenhum evento falso em 10 minutos de mão passando sobre as cartas |
| M2.6 | `libygoar_core` (C++) + bindings | Mesmas métricas do Python ± 0,5%; latência medida em PC e em celular |

## Fase 3 — Primeiros modelos 3D

| Marco | Entregável | Critério de aceite |
|---|---|---|
| M3.1 | Scripts Blender: limpeza → LOD → .glb + validação | Rodam sem intervenção em 5 modelos |
| M3.2 | Comparativo de geradores (mesmas 5 cartas) | Tabela com tempo, custo, triângulos, notas visuais |
| M3.3 | Esqueletos `humanoid` + `dragon_winged` + 4 clips cada | Clips tocam em 2 modelos diferentes da mesma família |
| M3.4 | Animações procedurais das 4 categorias | Funcionam em modelo sem rig |
| M3.5 | Carregador .glb + cache LRU + LOD (Unity, PC) | Memória medida; troca de 10 monstros sem vazamento |

## Fase 4 — Modo celular
Integração do núcleo C++ via P/Invoke, AR Foundation, render sobre as zonas, oclusão básica, UI de intenção (ataque). **Aceite:** duelo de 15 minutos com 1 celular, ≥ 30 fps, temperatura e consumo de bateria registrados.

## Fase 5 — Multiplayer
Lobby LAN, host autoritativo, fusão, sincronização de relógio, snapshot e reconexão. **Aceite:** 2 celulares em lados opostos mostram o mesmo monstro na mesma zona (erro visual < 1 cm) e as animações começam com < 100 ms de diferença.

## Fase 6 — Modo óculos
`ICameraFrameSource` do Quest, âncora a partir do tapete, mistura Quest + celular na mesma sessão. **Aceite:** monstros estáveis ao mover a cabeça; precisão de identificação medida.

## Fase 7 — Expansão
Novos pacotes, VFX de magias de campo, otimizações, ferramenta de curadoria de `card_visual`.

## Próximos passos imediatos (depois da sua aprovação)

1. Você responde as perguntas abertas (seção abaixo).
2. Claude: gerador do tapete (M2.1) + estrutura do protótipo Python (M2.3).
3. Você: imprimir o tapete e gravar os vídeos de teste seguindo um roteiro que eu vou escrever.
4. ChatGPT + você: revisar a lista de cartas (doc 08) e a experiência de "declarar ataque".

## Perguntas abertas para o responsável

1. Qual é o seu PC (CPU, GPU/VRAM, RAM, sistema)?
2. Quais celulares Android vocês têm (modelos exatos)? Algum Quest 3/3S disponível agora?
3. O projeto continuará pessoal e não comercial? (Isso define as escolhas de licença.)
4. Aceita usar um tapete impresso próprio, com marcadores?
5. Orçamento mensal para ferramentas pagas (pode ser zero)?
