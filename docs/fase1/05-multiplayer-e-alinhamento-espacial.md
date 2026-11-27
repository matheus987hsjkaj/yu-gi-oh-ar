# 05 — Multiplayer e alinhamento espacial

> Fase 1 · Status: **PROPOSTA** · 2026-11-26

## 1. Os dois problemas são diferentes

| Problema | Pergunta | Solução proposta |
|---|---|---|
| **Alinhamento espacial** | "Onde fica a zona M3 do Jogador B no MEU espaço 3D?" | Tapete com marcadores fiduciais = sistema de coordenadas comum |
| **Sincronização de estado** | "Qual carta está em M3, em qual posição, e o que aconteceu agora?" | Host autoritativo em rede local, com fusão das observações |

## 2. Alinhamento espacial

### 2.1 Opções avaliadas

| Opção | Funciona offline? | Celular ↔ Quest? | Precisão | Veredito |
|---|---|---|---|---|
| **Marcadores ArUco/AprilTag no tapete** | ✅ | ✅ (os dois só precisam ver o tapete) | Alta (milímetros, se o marcador for bem impresso e a câmera calibrada) | **Escolhida** |
| ARCore Cloud Anchors | ❌ (servidor Google) | ❌ (o Quest não usa) | Média | Descartada |
| Meta Shared Spatial Anchors / Colocation | Depende de serviços da Meta | ❌ (o celular não participa; a documentação da Unity marca ARCore como "N/A" para shared anchors) | Alta entre Quests | Opcional só para sessões de dois Quests, **depois** |
| Imagem natural (detectar o próprio tapete oficial sem marcadores) | ✅ | ✅ | Média; falha com cartas cobrindo o tapete | Plano B |

### 2.2 Desenho do tapete (proposta v0)

- Arena única para os dois jogadores (ex.: folha A1 ou lona de 84 × 59 cm, a confirmar com as medidas das zonas).
- **8 marcadores** (4 cantos + 4 meios das bordas), IDs únicos. Assim continua funcionando mesmo quando mãos, cartas ou o deck cobrem alguns deles: bastam 2 ou 3 visíveis para estimar a pose; com mais, fica mais estável.
- Coordenadas de todas as zonas em milímetros num arquivo `field_layout.json` versionado: Monster ×5, Spell/Trap ×5, Extra Monster ×2, Field, GY, Deck, Extra Deck, Banished e as zonas de Pêndulo (que, nas regras atuais, são as extremidades das zonas de Spell/Trap).
- Origem do sistema de coordenadas: **centro do tapete**; eixo Y para cima; eixo Z apontando para o Jogador A.

### 2.3 Pose por dispositivo

- **Celular parado no suporte:** pose da câmera = `solvePnP(marcadores)`. O ARCore é opcional (ajuda se o celular for esbarrado). Precisa dos intrínsecos da câmera, que o ARCore fornece; sem ARCore, usar uma calibração única com tabuleiro de xadrez.
- **Quest:** a cabeça se move o tempo todo, mas **o tapete não se move**. Detectamos o tapete na imagem da câmera passthrough (com a pose da câmera no mundo, fornecida pela API) → criamos **uma âncora espacial local** → o rastreamento do óculos mantém o resto. Refinamos a âncora de vez em quando. Assim a latência da câmera não causa "tremor" nos monstros.
- **Suavização:** filtro (ex.: One Euro) sobre a pose do tapete, mais rejeição de outliers.

## 3. Sincronização de estado

### 3.1 Topologia

- **Rede local (LAN):** Wi-Fi do roteador ou hotspot de um dos celulares. **Sem internet.**
- **Host autoritativo:** um aparelho é o host (escolhido no lobby, normalmente o primeiro a criar a sala). Os outros são clientes.
- **Descoberta:** broadcast UDP na LAN + QR code na tela do host como alternativa.
- **Biblioteca:** Unity Netcode for GameObjects + Unity Transport (grátis, sem relay obrigatório). O **esquema das mensagens** é definido por nós (documentado e versionado), para que um cliente não-Unity seja possível no futuro.

### 3.2 Fusão de observações

Cada aparelho observa o campo inteiro, mas com qualidades diferentes (o meu lado aparece maior para mim). O host recebe **observações**, não decisões:

```
Observation { device_id, zone_id, passcode?, face, position(ATK/DEF), confidence, pixel_area, t_capture }
```

Regras do host (v0):
1. Para cada zona, ponderar a confiança pela área em pixels (quem vê maior vê melhor).
2. Um aparelho com confiança alta e consistência temporal "vence".
3. Conflito persistente (ex.: A vê Odd-Eyes, B vê outra carta) → marcar a zona como **INCERTA** e pedir confirmação ao dono da carta no app. Nunca inventar.
4. Toda mudança confirmada vira um **evento** com número de sequência.

### 3.3 Mensagens (rascunho)

```
DuelSnapshot  { seq, zones[]: {zone_id, owner, card_instance_id, passcode, face, position}, lp[2], turn, phase }
DuelEvent     { seq, t_host, type: Summoned|Attacked|Damaged|Destroyed|Activated|Flipped|PositionChanged|LeftField,
                payload }
PlayerIntent  { device_id, type: DeclareAttack|ActivateCard|ConfirmIdentity|..., payload }
```

- **Animações sincronizadas:** cada `DuelEvent` carrega `t_host` mais um atraso de agendamento (~100–150 ms). Os clientes sincronizam o relógio (troca de timestamps no estilo NTP) e iniciam a animação no mesmo instante.
- **Reconexão:** o cliente pede o `DuelSnapshot` atual e retoma.

### 3.4 O que a câmera NÃO consegue saber (decisão de experiência)

| Ação | Observável na mesa? | Proposta |
|---|---|---|
| Invocação | ✅ carta aparece na zona | Automática. O **tipo** de invocação (Normal/Especial/Pêndulo...) pode ser inferido em parte (Xyz/Link/Fusão vêm do Extra Deck), senão usa a animação padrão |
| Mudança de posição | ✅ | Automática |
| Destruição | ⚠️ a carta sai da zona; ir para o Cemitério, ser banida ou voltar à mão parecem iguais | Detectar a carta chegando na zona do GY/Banished; senão, animação genérica de "saída" |
| **Ataque** | ❌ | **Intenção explícita:** tocar no atacante e no alvo (celular), apontar e pinçar (Quest), ou voz. Alternativa física a testar: "empurrar" a carta 2–3 cm para frente |
| Ativação de efeito | ⚠️ magia virada é visível; efeito de monstro não | Magia/armadilha virando = automática; efeito de monstro = intenção explícita |
| Pontos de vida | ❌ | Opcional: o app registra o dano dos ataques declarados; ajuste manual |

**O sistema não vai arbitrar as regras do jogo** (isso seria um projeto enorme e separado). Ele **representa visualmente** o que os jogadores fazem e declaram.

## Fontes

- [Unity AR Foundation — Shared anchors](https://docs.unity3d.com/Packages/com.unity.xr.arfoundation@6.2/manual/features/anchors/shared-anchors.html) · [Anchors platform support](https://docs.unity3d.com/Packages/com.unity.xr.arfoundation@6.2/manual/features/anchors/platform-support.html)
- [Unity-SharedSpatialAnchors (Meta)](https://github.com/oculus-samples/Unity-SharedSpatialAnchors) · [Discussão: co-location no Quest 3 com NGO](https://discussions.unity.com/t/implementing-xr-multiplayer-co-location-on-quest-3-using-ngo-ar-anchors-and-meta-openxr/1522098)
- [Passthrough Camera API Overview](https://developers.meta.com/horizon/documentation/unity/unity-pca-overview/)
