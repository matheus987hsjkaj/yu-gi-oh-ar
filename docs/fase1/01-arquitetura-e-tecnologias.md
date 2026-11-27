# 01 — Arquitetura recomendada e escolha de tecnologias

> Fase 1 · Pesquisa e planejamento · Documento vivo · Última revisão: 2026-11-26
> Status: **PROPOSTA** — aguardando aprovação do responsável pelo projeto.

## 1. Resumo em uma página

| Camada | Decisão recomendada | Alternativa descartada (motivo curto) |
|---|---|---|
| Motor 3D / app | **Unity 6 LTS** | Unreal (pesado em celular intermediário), Godot (no Quest não dá acesso aos pixels da câmera) |
| AR no celular | **AR Foundation + ARCore** (via Unity) | ARCore nativo em Kotlin (duplicaria todo o renderizador) |
| MR no Quest | **Meta XR SDK / MRUK `PassthroughCameraAccess`** + OpenXR | WebXR (não dá acesso à câmera para visão computacional) |
| Referência espacial | **Tapete impresso com marcadores fiduciais ArUco/AprilTag** | Âncoras em nuvem (dependem de internet e não funcionam entre Quest e celular) |
| Visão computacional | **OpenCV (Apache-2.0)** num núcleo nativo C++ compartilhado | OpenCV for Unity (pago), tudo em C# (lento e reinventa a roda) |
| Identificação de cartas | **Embedding visual da ilustração + busca restrita ao deck registrado**, com desempate por OCR | Só OCR (frágil em resolução de celular), só hash perceptual (falha com brilho e cartas holográficas) |
| Inferência de ML | ONNX Runtime **ou** Unity Inference Engine — decidir por benchmark na Fase 2 | Rodar modelos pesados continuamente |
| Formato de modelos 3D | **glTF 2.0 (.glb) + texturas KTX2/Basis + meshopt**, carregado em tempo de execução (glTFast) | FBX (proprietário), AssetBundles como formato-fonte (preso a uma versão da Unity) |
| Banco de cartas | **SQLite** no aparelho, gerado a partir de dados públicos | Firebase e similares (exigem internet) |
| Multiplayer | **Rede local (LAN), host autoritativo**, Unity Netcode for GameObjects + Unity Transport | Photon e outros serviços pagos em nuvem (exigem internet e cobram por usuário simultâneo) |
| Pipeline de conteúdo | **Blender (bpy) + scripts Python** + geradores de IA (local ou nuvem) | Modelagem manual de cada carta (não escala) |

**A sua hipótese inicial (usar Unity) foi confirmada**, mas por motivos específicos, que estão na seção 3, e não por popularidade.

## 2. Arquitetura em camadas

O princípio central: **a lógica (visão computacional, estado do duelo, rede, biblioteca de conteúdo) não depende do dispositivo.** Só a captura de câmera e a apresentação mudam entre o celular e o óculos.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ CAMADA DE DISPOSITIVO (única parte que muda entre celular e Quest)       │
│  ┌──────────────────────────┐   ┌──────────────────────────────────────┐ │
│  │ Android + ARCore         │   │ Quest 3/3S + Passthrough Camera API  │ │
│  │ (AR Foundation)          │   │ (MRUK PassthroughCameraAccess)       │ │
│  └────────────┬─────────────┘   └──────────────────┬───────────────────┘ │
│        ICameraFrameSource  +  ICameraPoseProvider  (interfaces comuns)   │
└───────────────┼────────────────────────────────────┼─────────────────────┘
                ▼                                    ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ NÚCLEO DE PERCEPÇÃO (C++ nativo + OpenCV; o mesmo binário arm64 no      │
│ celular e no Quest, que também é Android)                                │
│  1. Detecção dos marcadores do tapete → pose do tapete (homografia/PnP) │
│  2. Retificação: imagem "vista de cima" do tapete                        │
│  3. Análise por zona: ocupada? retrato/paisagem? face para baixo?        │
│  4. Recorte da ilustração → embedding → candidatos (restritos ao deck)   │
│  5. Desempate por OCR (nome) quando necessário                           │
│  Saída: Observações {zona, carta, posição, confiança, timestamp}        │
└───────────────────────────────┬──────────────────────────────────────────┘
                                ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ ESTADO DO DUELO (C#, independente da Unity sempre que possível)          │
│  • Filtro temporal (histerese): só confirma depois de N quadros          │
│  • Gera eventos: CardEntered, CardLeft, PositionChanged, Flipped...      │
│  • Ações declaradas pelo jogador: ataque, ativação (pela interface)      │
└───────────────┬──────────────────────────────────────┬───────────────────┘
                ▼                                      ▼
┌──────────────────────────────┐   ┌───────────────────────────────────────┐
│ REDE (LAN, host autoritativo)│   │ APRESENTAÇÃO (Unity)                  │
│  • Funde observações dos     │◄─►│  • Biblioteca de conteúdo (SQLite +   │
│    dois aparelhos            │   │    .glb sob demanda + cache LRU)      │
│  • Publica estado + eventos  │   │  • Animação por família de esqueleto  │
│    com tempo sincronizado    │   │  • VFX de magias e armadilhas         │
└──────────────────────────────┘   └───────────────────────────────────────┘
```

### 2.1 Por que o tapete com marcadores é a peça-chave

Cartas de Yu-Gi-Oh! ficam **sobre um plano conhecido** (a mesa) e **em lugares conhecidos** (as zonas). Por isso, não precisamos resolver o problema geral de "encontrar cartas em qualquer lugar do mundo". Precisamos de um problema muito mais fácil:

1. Achar o tapete (com 4 ou mais marcadores impressos, isso é rápido e preciso; o OpenCV faz em milissegundos).
2. "Desentortar" a imagem do tapete (homografia), deixando-o como se a foto fosse tirada de cima.
3. Recortar cada zona, que tem posição fixa e conhecida em milímetros.

Isso resolve de uma vez vários requisitos:

- **Zona da carta:** sai de graça, porque a zona é definida no tapete.
- **Ataque × defesa:** carta em retrato × paisagem dentro do retângulo da zona.
- **Sistema de referência compartilhado:** todos os aparelhos, celulares ou Quest, enxergam **os mesmos marcadores físicos** e por isso calculam **o mesmo sistema de coordenadas**. Não precisamos de âncoras na nuvem nem de internet (detalhes no documento 05).
- **Escala dos monstros:** o tapete tem tamanho real conhecido, então 1 unidade do mundo = 1 metro de verdade.

**Custo:** o jogador precisa usar o nosso tapete impresso (ou colar adesivos de marcadores em um tapete existente). Considero isso uma troca muito boa: é barato, é físico e elimina a maior fonte de instabilidade de sistemas de AR.

### 2.2 Por que um núcleo nativo em C++

- O Quest 3/3S roda **Android arm64**, assim como os celulares. Um único `libygoar_core.so` atende os dois modos B e A.
- O OpenCV é gratuito (Apache-2.0) e maduro em C++. Em C# na Unity, as opções são reescrever tudo ou pagar por "OpenCV for Unity".
- O mesmo núcleo pode ser compilado para Windows/Linux e chamado do **Python** para testes automatizados com vídeos gravados. Assim conseguimos medir a precisão de forma objetiva, sem "achismo".
- **Custo:** exige toolchain C++/NDK e pontes P/Invoke. Para reduzir o risco, a Fase 2 começa com um protótipo em Python (ver documento 07).

## 3. Comparação: Unity × Unreal × Godot

Critérios em ordem de peso para **este** projeto:

| Critério (peso) | Unity 6 | Unreal 5 | Godot 4 |
|---|---|---|---|
| Acesso aos **pixels da câmera no Quest 3/3S** (crítico) | ✅ Caminho oficial da Meta: MRUK `PassthroughCameraAccess` (Horizon OS v81+; API pública desde v76; amostras oficiais em Unity 6) | ⚠️ A documentação e as amostras da Meta que encontrei são todas para Unity; não confirmei um caminho equivalente e mantido para Unreal | ❌ A documentação oficial diz que o passthrough é exibido **sem acesso à imagem da câmera** |
| Acesso à imagem da câmera do ARCore no celular (crítico) | ✅ AR Foundation (`XRCpuImage`), oficial | ✅ Plugin ARCore, mas o ecossistema mobile é menor | ⚠️ Só via plugin comunitário (fork `godot_arcore` para Godot 4.7, apenas arm64) |
| Desempenho em celular intermediário (alto) | ✅ URP, bom histórico em Android | ⚠️ Possível, mas o motor é mais pesado e o binário é grande | ✅ Leve |
| Um código para celular e Quest (alto) | ✅ AR Foundation + OpenXR + Meta SDK no mesmo projeto | ⚠️ Possível, com menos material de referência | ⚠️ Dá para o Quest, mas sem câmera |
| ML no aparelho (médio) | ✅ Inference Engine (antigo Sentis) ou ONNX Runtime nativo | ✅ NNE / ONNX Runtime | ⚠️ Via extensão nativa |
| Licença e custo (médio) | Gratuito no Unity Personal até US$ 200 mil de receita e financiamento em 12 meses; a Runtime Fee foi **cancelada** em 2024; splash screen opcional no Unity 6 | Gratuito até US$ 1 milhão de receita bruta por produto, depois royalties | MIT, totalmente livre |
| Carregar glTF em tempo de execução (médio) | ✅ glTFast (pacote oficial) | ✅ glTFRuntime (comunidade) | ✅ Nativo |

**Conclusão:** o Godot fica eliminado para o Modo B por um motivo técnico objetivo (não dá acesso à câmera no Quest). O Unreal é viável, mas pior para celulares intermediários e tem menos suporte oficial da Meta para câmera. **A Unity é a escolha recomendada.**

**Mitigação do "lock-in" na Unity:** o conteúdo (glTF), o banco (SQLite), a visão computacional (C++) e o protocolo de rede (mensagens em esquema próprio) ficam **fora** da Unity. Se um dia for preciso trocar de motor, só a camada de apresentação é reescrita.

## 4. Demais tecnologias avaliadas

| Tecnologia | Papel no projeto | Avaliação |
|---|---|---|
| **OpenCV** | Marcadores ArUco (no módulo `objdetect` desde a versão 4.7), homografia, `solvePnP`, retificação, análise de zonas | Essencial. Licença Apache-2.0, gratuito |
| **ARCore** | Imagem da câmera, intrínsecos, rastreamento do celular | Útil, mas **não obrigatório**: como o celular fica parado no suporte, a pose pode vir só dos marcadores. Vamos suportar celulares sem certificação ARCore com um `ICameraPoseProvider` alternativo |
| **OpenXR** | Padrão de XR no Quest | Usado por baixo dos pacotes da Unity e da Meta |
| **Meta XR SDK / MRUK** | Câmera passthrough, permissões (`horizonos.permission.HEADSET_CAMERA`) | Necessário para o Modo B. Testar no aparelho real: o simulador tem suporte limitado à câmera |
| **Blender** | Retopologia, decimação, rigging, animação e exportação glTF, tudo **automatizável por Python (bpy)** | Essencial no pipeline de conteúdo. GPL (a ferramenta), sem efeito sobre os arquivos que produzimos |
| **Python** | Prototipagem de visão computacional, scripts de dados, pipeline do Blender, testes de precisão | Ferramenta de desenvolvimento, **não** roda no aparelho |
| **Unity Netcode for GameObjects + Unity Transport** | Sincronização em LAN | Gratuito e funciona sem relay ou internet. Ver documento 05 |
| **SQLite** | Banco local de cartas e conteúdo | Domínio público, padrão de mercado em mobile |

## 5. Decisões de arquitetura que ficam em aberto (para validação na Fase 2)

1. ONNX Runtime × Unity Inference Engine para o embedding, decidido por benchmark no aparelho.
2. Modelo de embedding: DINOv2-small (Apache-2.0) × um modelo menor (família MobileNet) com fine-tuning, decidido por precisão e latência medidas.
3. Um tapete único (arena com as duas metades) × dois tapetes individuais calibrados entre si. Recomendação inicial: **começar com um tapete único impresso** (por exemplo, A1), porque é mais simples.

## Fontes consultadas

- [Passthrough Camera API Overview (Meta)](https://developers.meta.com/horizon/documentation/unity/unity-pca-overview/)
- [Getting Started with Passthrough Camera API in Unity](https://developers.meta.com/vr/documentation/unity/unity-pca-documentation/)
- [Migration from WebCamTexture to PassthroughCameraAccess](https://developers.meta.com/vr/documentation/unity/unity-pca-migration-from-webcamtexture/)
- [Unity-PassthroughCameraApiSamples](https://github.com/oculus-samples/Unity-PassthroughCameraApiSamples/blob/main/AGENTS.md)
- [Unity OpenXR Meta — Camera (Passthrough)](https://docs.unity3d.com/Packages/com.unity.xr.meta-openxr@2.2/manual/features/camera.html)
- [Godot — AR / Passthrough](https://docs.godotengine.org/en/stable/tutorials/xr/ar_passthrough.html)
- [godot_arcore (fork comunitário)](https://github.com/Hankium/godot_arcore)
- [Unity — Changes to subscription plans and pricing](https://unity.com/products/pricing-updates)
- [Unity — cancelamento da Runtime Fee](https://unity.com/blog/news/open-letter-on-runtime-fee)
- [Unity Editor Software Terms](https://unity.com/legal/editor-terms-of-service/software)
- [AR Foundation 6.x](https://docs.unity3d.com/Packages/com.unity.xr.arfoundation@6.6/manual/index.html)
