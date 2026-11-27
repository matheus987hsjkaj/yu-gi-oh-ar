# 04 — Banco de dados, biblioteca de conteúdo e armazenamento

> Fase 1 · Status: **PROPOSTA** · 2026-11-26

## 1. Números reais do catálogo (medidos hoje na YGOPRODeck)

| Item | Quantidade |
|---|---|
| Cartas no total | 14.709 |
| Monstros | 9.453 |
| Magias | 2.921 |
| Armadilhas | 2.105 |
| Tokens / Skills | 230 |
| Artes distintas (incluindo alternativas) | 14.881 |

Tipos de monstro mais comuns: Warrior (1.174), Machine (1.065), Fiend (925), Dragon (834), Spellcaster (828). Esses tipos servem como **sugestão inicial** de família de esqueleto, mas a anatomia real varia; quem decide é o registro manual.

## 2. Separação entre dados e conteúdo

```
CAMADA            ONDE MORA                          QUEM GERA
cards.db          SQLite no aparelho (~10–20 MB)     Script a partir da YGOPRODeck (sem texto de efeito no repositório)
art_index.bin     Embeddings float16 (~11 MB)        Script no PC (modelo de embedding)
packs/<pack>/     .glb + KTX2 + manifest.json        Pipeline Blender
cache/            Modelos carregados recentemente    App (LRU)
```

## 3. Esquema SQLite (proposta v0)

```sql
-- Dados oficiais (somente leitura, regenerados por script)
CREATE TABLE card (
  passcode       INTEGER PRIMARY KEY,   -- ID oficial de 8 dígitos
  name_en        TEXT NOT NULL,
  name_pt        TEXT,                  -- opcional, se houver fonte confiável
  card_kind      TEXT NOT NULL,         -- monster | spell | trap
  frame_type     TEXT,                  -- normal, effect, fusion, synchro, xyz, link, *_pendulum...
  subtype        TEXT,                  -- race da API (Dragon, Quick-Play, Continuous...)
  attribute      TEXT,
  level          INTEGER, rank INTEGER, link_rating INTEGER, pendulum_scale INTEGER,
  atk INTEGER, def INTEGER,
  archetype      TEXT,
  data_version   TEXT NOT NULL          -- data/hash da extração
);

CREATE TABLE card_art (
  art_id     INTEGER PRIMARY KEY,       -- card_images[].id da API
  passcode   INTEGER NOT NULL REFERENCES card(passcode),
  is_primary INTEGER NOT NULL DEFAULT 0
);
-- Os embeddings ficam em art_index.bin, indexados por art_id (mais rápido que BLOB no SQLite)

-- Conteúdo visual (curado por nós)
CREATE TABLE asset (
  asset_id      TEXT PRIMARY KEY,       -- ex.: "mon/odd_eyes_pendulum_dragon"
  pack_id       TEXT NOT NULL,
  version       INTEGER NOT NULL,
  lod0_path TEXT, lod1_path TEXT, lod2_path TEXT,
  size_bytes    INTEGER, sha256 TEXT,
  source        TEXT NOT NULL,          -- "trellis2-local", "meshy-free", "manual"...
  license_note  TEXT NOT NULL           -- origem/licença: OBRIGATÓRIO
);

CREATE TABLE card_visual (
  passcode         INTEGER PRIMARY KEY REFERENCES card(passcode),
  asset_id         TEXT REFERENCES asset(asset_id),   -- NULL → usa holograma da carta
  rig_family       TEXT NOT NULL DEFAULT 'floating_rigid',
  scale_m          REAL NOT NULL DEFAULT 0.15,        -- altura alvo em metros
  offset_x REAL DEFAULT 0, offset_y REAL DEFAULT 0, offset_z REAL DEFAULT 0,
  yaw_deg          REAL DEFAULT 0,
  movement_mode    TEXT DEFAULT 'ground',             -- ground|hover|flying|swimming
  hover_height_m   REAL DEFAULT 0,
  anim_overrides   TEXT,                              -- JSON: {"attack":"clip_x",...}
  vfx_profile      TEXT                               -- magias/armadilhas e auras
);

CREATE TABLE anim_family (
  family     TEXT PRIMARY KEY,
  clips_pack TEXT NOT NULL,               -- pacote com os clips compartilhados
  skeleton_version INTEGER NOT NULL
);

-- Do usuário
CREATE TABLE deck (deck_id INTEGER PRIMARY KEY, name TEXT, created_at TEXT);
CREATE TABLE deck_card (deck_id INTEGER, passcode INTEGER, zone TEXT, qty INTEGER);
CREATE TABLE installed_pack (pack_id TEXT PRIMARY KEY, version INTEGER, installed_at TEXT);
```

**Regra de ouro:** nenhum asset entra na biblioteca sem `source` e `license_note`. Isso protege o projeto juridicamente e mantém o rastro do que foi gerado como.

## 4. Pacotes de conteúdo

- Um **pacote = um deck ou arquétipo** (ex.: `pack_yuya_pendulum`, `pack_shark_nash`, `pack_staples`).
- `manifest.json` com a versão, a lista de assets, os tamanhos e os hashes.
- Instalado uma vez (por cabo, Wi-Fi ou cartão) e **usado offline** depois.
- O app abre um duelo **somente** se todos os pacotes necessários aos decks registrados estiverem instalados; senão, mostra o holograma da carta como alternativa.

## 5. Carregamento em tempo de execução

1. Na hora do duelo, carregar antecipadamente os modelos das **cartas dos dois decks registrados** (não da biblioteca inteira).
2. Cache LRU com limite de memória (ex.: 300 MB em celular de 6 GB, a calibrar).
3. LOD pela distância da câmera e pelo número de monstros em campo.
4. Descarregar modelos que saíram do campo há mais de X minutos ou quando houver pressão de memória.
5. Texturas KTX2 (Basis Universal) transcodificadas para ASTC no aparelho, o mesmo formato no Android e no Quest.

## 6. Estimativa de armazenamento

**Por monstro**, considerando o orçamento do documento 03 (valores estimados, **a medir na Fase 3**):

| Item | Tamanho estimado |
|---|---|
| Malha LOD0+1+2 (meshopt) | 0,4 – 1,0 MB |
| Texturas 1024² ×3 (KTX2/UASTC compactado) | 1,0 – 2,0 MB |
| **Total por monstro** | **≈ 1,5 – 3 MB** |

| Cenário | Tamanho estimado |
|---|---|
| Base: app + banco + índice de artes + animações compartilhadas + VFX | 150 – 250 MB |
| Conjunto inicial (≈ 45 monstros) | + 70 – 135 MB |
| 1.000 monstros | + 1,5 – 3 GB |
| Todos os 9.453 monstros | + 14 – 28 GB → **inviável instalar tudo; por isso os pacotes** |
| Animações por família (~10 clips × 7 famílias) | 10 – 30 MB no total |
| Imagens das cartas (opcional, só para exibir) | ~30–60 KB cada em resolução reduzida → 14.881 × 45 KB ≈ 670 MB se todas. Recomendado: só as dos pacotes instalados |

**Conclusão:** um jogador típico, com 2 a 6 pacotes, usa **0,3 a 0,8 GB**. É aceitável em celular intermediário.

## 7. Fonte dos dados

- **YGOPRODeck API v7** (`db.ygoprodeck.com/api/v7/cardinfo.php`): gratuita, com limite de requisições (verificar o valor atual na documentação). Baixamos uma vez e geramos o `cards.db` localmente. O app **não** consulta a API durante o duelo.
- Script atual: `tools/card-data/` (ver o README da pasta).
