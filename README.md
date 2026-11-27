# Yu-Gi-Oh! AR — duelos com cartas físicas e monstros 3D

Fan project pessoal e **não comercial**. Yu-Gi-Oh! é marca e propriedade da Konami; este projeto não tem afiliação com ela.

## Estado atual
**Fase 1 — Pesquisa e planejamento: entregue para revisão.** Nada foi programado além das ferramentas de dados das cartas.

## Como navegar

| Documento | Conteúdo |
|---|---|
| [docs/fase1/01-arquitetura-e-tecnologias.md](docs/fase1/01-arquitetura-e-tecnologias.md) | Arquitetura, Unity × Unreal × Godot, tecnologias |
| [docs/fase1/02-reconhecimento-de-cartas.md](docs/fase1/02-reconhecimento-de-cartas.md) | Pipeline de visão computacional |
| [docs/fase1/03-modelos-3d-ia-e-animacao.md](docs/fase1/03-modelos-3d-ia-e-animacao.md) | Questão jurídica, IA 3D, rigging, animação, magias e armadilhas |
| [docs/fase1/04-banco-de-dados-e-armazenamento.md](docs/fase1/04-banco-de-dados-e-armazenamento.md) | Esquema SQLite, pacotes, cache, estimativa de armazenamento |
| [docs/fase1/05-multiplayer-e-alinhamento-espacial.md](docs/fase1/05-multiplayer-e-alinhamento-espacial.md) | Referência espacial e sincronização |
| [docs/fase1/06-hardware-riscos-e-complexidade.md](docs/fase1/06-hardware-riscos-e-complexidade.md) | Hardware mínimo, riscos, complexidade |
| [docs/fase1/07-plano-de-desenvolvimento.md](docs/fase1/07-plano-de-desenvolvimento.md) | Plano por dependências + perguntas abertas |
| [docs/fase1/08-conjunto-inicial-de-cartas.md](docs/fase1/08-conjunto-inicial-de-cartas.md) | 61 cartas de teste (dados verificados) |
| [docs/fase1/09-revisao-requisitos-v2.md](docs/fase1/09-revisao-requisitos-v2.md) | Requisitos v2: Quest 3 × 3S, sistema de regras, interação natural |
| [docs/fase1/10-respostas-do-responsavel-e-impactos.md](docs/fase1/10-respostas-do-responsavel-e-impactos.md) | Suas respostas e o que mudou (PC, celular, venda futura, tapetes comuns) |
| [docs/decisoes/README.md](docs/decisoes/README.md) | Registro de decisões |
| [docs/para-chatgpt/](docs/para-chatgpt/) | Relatórios e prompts para o colaborador ChatGPT |

## Estrutura de pastas (planejada)

```
yugioh-ar/
├── docs/                    # Toda a documentação (fases, decisões, relatórios)
│   ├── fase1/ … faseN/
│   ├── decisoes/            # ADRs
│   └── para-chatgpt/        # Resumos datados + prompts prontos
├── data/
│   ├── cards/               # Metadados curados (versionados)
│   ├── layouts/             # field_layout.json do tapete            (Fase 2)
│   ├── raw/                 # Respostas brutas das APIs  (git-ignored)
│   └── cache/               # Imagens baixadas           (git-ignored)
├── tools/
│   ├── card-data/           # Scripts YGOPRODeck → JSON/SQLite       ✅ existe
│   ├── mat-generator/       # Gera o PDF do tapete com marcadores    (Fase 2)
│   ├── content-pipeline/    # Scripts Blender (bpy)                  (Fase 3)
│   └── ai-bridges/          # Clientes de API de IA (chaves via variável de ambiente)
├── vision/
│   ├── prototype-py/        # Protótipo Python + avaliação de precisão (Fase 2)
│   └── core-cpp/            # libygoar_core (OpenCV)                 (Fase 2b)
├── unity/YugiohAR/          # Projeto Unity 6                        (Fase 3+)
├── content/                 # Fontes dos assets (.blend, referências) — grandes, provavelmente via Git LFS
└── tests/datasets/          # Vídeos rotulados (fora do git; manifesto versionado)
```

## Regras do projeto
1. Não avançar de fase sem o critério de aceite verificado.
2. Não afirmar que algo funciona sem teste registrado.
3. Nenhuma chave de API no repositório (usar variáveis de ambiente / `.env` ignorado).
4. Todo asset 3D com origem e licença registradas.
