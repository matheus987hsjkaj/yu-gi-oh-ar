"""Rastreamento no tempo + eventos do duelo (Fase 2, M2.5).

Recebe quadros da câmera (fixa no suporte) e mantém o ESTADO CONFIRMADO de cada zona.
Princípios:
  * Só confirma uma mudança depois de vê-la em N leituras seguidas (histerese).
  * Mão/braço sobre a zona: a leitura vira "ocupada, mas não identificável" → o estado é MANTIDO
    (não gera "saiu do campo" nem "trocou de carta").
  * Economia: se a imagem da zona quase não mudou desde a última leitura, reaproveita o resultado
    (no celular, isso evita rodar a identificação o tempo todo).

Eventos emitidos: SUMMONED, LEFT_FIELD, POSITION_CHANGED, FLIPPED_UP, FLIPPED_DOWN, REPLACED
"""
import cv2
import numpy as np

N_CONFIRM = 3          # leituras iguais seguidas para confirmar uma mudança
N_EMPTY = 4            # leituras "vazia" seguidas para confirmar saída (um pouco mais conservador)


class ZoneTrack:
    def __init__(self):
        self.state = None            # None = vazia; ou dict(card, position, face)
        self.pending = None          # observação candidata a virar estado
        self.count = 0
        self.last_img = None
        self.last_obs = None


def _key(o):
    """Resumo comparável de uma observação; None = vazia; 'OCC' = ocupada não identificável."""
    if not o["occupied"]:
        return None
    if o["face"] == "DOWN":
        return ("DOWN", o["position"])
    if o.get("confident"):
        return (o["card"], o["position"])
    return "OCC"


class DuelTracker:
    def __init__(self, reader, change_thresh=6.0):
        self.r = reader
        self.z = {k: ZoneTrack() for k in reader.cells}
        self.change_thresh = change_thresh
        self.frame = 0
        self.stats = {"zone_reads": 0, "zone_reuses": 0}

    def _observe(self, img, k):
        t = self.z[k]
        cur = cv2.resize(self.r._rectify(img, self.r.cells[k]), (48, 64)).astype(np.float32)
        if t.last_img is not None and np.mean(np.abs(cur - t.last_img)) < self.change_thresh:
            self.stats["zone_reuses"] += 1
            return t.last_obs
        self.stats["zone_reads"] += 1
        o = self.r.read_zone(img, k)
        t.last_img, t.last_obs = cur, o
        return o

    def step(self, img):
        """Processa um quadro; devolve a lista de eventos confirmados neste quadro."""
        self.frame += 1
        events = []
        for k, t in self.z.items():
            ob = _key(self._observe(img, k))
            cur = None if t.state is None else ((t.state["card"] if t.state["face"] == "UP" else "DOWN"), t.state["position"])
            if ob == "OCC":
                # ocupada mas não identificável: mão passando, carta sendo ajeitada, reflexo forte...
                # se já há carta confirmada, mantém; se estava vazia, ainda não decide nada.
                t.pending, t.count = None, 0
                continue
            if ob == cur:
                t.pending, t.count = None, 0
                continue
            if ob == t.pending:
                t.count += 1
            else:
                t.pending, t.count = ob, 1
            need = N_EMPTY if ob is None else N_CONFIRM
            if t.count < need:
                continue
            # --- confirmar mudança e gerar evento ---
            old = t.state
            if ob is None:
                t.state = None
                events.append({"frame": self.frame, "zone": k, "type": "LEFT_FIELD", "card": old["card"] if old else None})
            else:
                face = "DOWN" if ob[0] == "DOWN" else "UP"
                card = None if face == "DOWN" else ob[0]
                new = {"card": card, "position": ob[1], "face": face}
                if old is None:
                    typ = "SUMMONED"
                elif old["face"] == "DOWN" and face == "UP":
                    typ = "FLIPPED_UP"
                elif old["face"] == "UP" and face == "DOWN":
                    typ = "FLIPPED_DOWN"; new["card"] = old["card"]       # lembra quem era
                elif face == "UP" and old["card"] != card:
                    typ = "REPLACED"
                else:
                    typ = "POSITION_CHANGED"
                if face == "DOWN" and old is not None and old.get("card"):
                    new["card"] = old["card"]
                t.state = new
                events.append({"frame": self.frame, "zone": k, "type": typ, **new})
            t.pending, t.count = None, 0
        return events
