import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../../api";

type TipoEmergencia = "medica" | "incendio" | "seguranca" | "desastre";
type StatusChamada = "aberto" | "despachado" | "em_campo" | "resolvido" | "cancelado" | string;

interface ChamadaEmergencia {
  id: string;
  tipo: TipoEmergencia;
  status: StatusChamada;
  placeId: string;
  characterId?: string;
  despachadoParaTipo?: string | null;
  descricao?: string | null;
  abertoMundoMs: number;
  fimMundoMs: number | null;
  createdAt: string;
  updatedAt: string;
}

interface PayloadChamada {
  tipo: TipoEmergencia;
  characterId: string;
  descricao?: string;
  origem: "telefone";
  requestId: string;
}

const TIPOS: { value: TipoEmergencia; label: string }[] = [
  { value: "medica", label: "Saúde — ambulância" },
  { value: "incendio", label: "Incêndio — bombeiros" },
  { value: "seguranca", label: "Segurança — polícia" },
  { value: "desastre", label: "Desastre — defesa civil" },
];

const STATUS: Record<string, string> = {
  aberto: "Chamado registrado — aguardando despacho",
  despachado: "Equipe despachada",
  em_campo: "Equipe em atendimento",
  resolvido: "Atendimento encerrado",
  cancelado: "Chamado cancelado",
};

const ERROS: Record<string, string> = {
  celular_ausente: "Este personagem não possui um celular válido no patrimônio.",
  local_nao_fixado: "O personagem não tem um local atual definido. Peça ao Mestre para atualizar a localização.",
  lugar_inexistente: "O local atual não está mais disponível. Atualize a localização com o Mestre.",
  personagem_invalido: "Este personagem não está autorizado a realizar a chamada.",
  chamada_encerrada: "Este chamado já foi encerrado.",
  sem_papel_chamador: "Somente quem abriu o chamado ou o Mestre pode cancelá-lo.",
};

async function requisicao<T>(url: string, opcoes: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(opcoes.headers ?? {}) },
    ...opcoes,
  });
  const corpo = await res.json().catch(() => ({}));
  if (!res.ok) {
    const c = corpo as { erro?: string; mensagem?: string };
    throw new ApiError(c.mensagem ?? c.erro ?? `HTTP ${res.status}`, corpo, res.status);
  }
  return corpo as T;
}

function mensagemErro(e: unknown, padrao: string): string {
  const codigo = e instanceof ApiError ? e.message : "";
  return ERROS[codigo] ?? (codigo && codigo !== "Error" ? codigo : padrao);
}

function statusAtivo(status: string): boolean {
  return status === "aberto" || status === "despachado" || status === "em_campo";
}

export default function Emergencia911({ campaignId, characterId, aoVoltar }: {
  campaignId: string;
  characterId: string;
  aoVoltar: () => void;
}) {
  const base = `/api/campaigns/${encodeURIComponent(campaignId)}/emergencias`;
  const [tipo, setTipo] = useState<TipoEmergencia>("medica");
  const [descricao, setDescricao] = useState("");
  const [chamadas, setChamadas] = useState<ChamadaEmergencia[] | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [atualizando, setAtualizando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [payloadIncerto, setPayloadIncerto] = useState<PayloadChamada | null>(null);
  const [confirmarCancelamento, setConfirmarCancelamento] = useState<string | null>(null);
  const [cancelando, setCancelando] = useState(false);

  const carregar = useCallback(async () => {
    setAtualizando(true);
    try {
      const r = await requisicao<{ chamadas: ChamadaEmergencia[] }>(base);
      const minhas = r.chamadas
        .filter((c) => c.characterId === characterId)
        .sort((a, b) => b.abertoMundoMs - a.abertoMundoMs);
      setChamadas(minhas);
      setErro(null);
    } catch (e) {
      setErro(mensagemErro(e, "Não foi possível consultar os chamados deste personagem."));
    } finally {
      setCarregando(false);
      setAtualizando(false);
    }
  }, [base, characterId]);

  useEffect(() => { void carregar(); }, [carregar]);

  const chamadasAtivas = (chamadas ?? []).filter((c) => statusAtivo(c.status));
  const chamadaMaisRecente = chamadas?.[0] ?? null;

  const enviar = async (payload: PayloadChamada) => {
    if (enviando) return;
    setEnviando(true);
    setErro(null);
    setMensagem(null);
    try {
      const r = await requisicao<{ chamada: ChamadaEmergencia; replay?: boolean }>(base, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      setPayloadIncerto(null);
      setMensagem(r.replay ? "Resultado anterior recuperado com segurança." : "Chamado enviado ao serviço de emergência da campanha.");
      setDescricao("");
      await carregar();
    } catch (e) {
      if (e instanceof ApiError && e.status > 0 && e.status < 500) {
        setPayloadIncerto(null);
        setErro(mensagemErro(e, "O chamado não foi aceito."));
      } else {
        // Preserva requestId e payload: repetir é idempotente e não cria
        // dois chamados quando a resposta original se perde na rede.
        setPayloadIncerto(payload);
        setErro("Não foi possível confirmar o resultado da ligação. Verifique o resultado antes de iniciar outro chamado.");
      }
    } finally {
      setEnviando(false);
    }
  };

  const chamar = () => {
    if (chamadasAtivas.length > 0 || enviando) return;
    const payload: PayloadChamada = payloadIncerto ?? {
      tipo,
      characterId,
      ...(descricao.trim() ? { descricao: descricao.trim() } : {}),
      origem: "telefone",
      requestId: crypto.randomUUID(),
    };
    void enviar(payload);
  };

  const cancelar = async (callId: string) => {
    if (cancelando) return;
    setCancelando(true);
    setErro(null);
    try {
      await requisicao<{ chamada: ChamadaEmergencia }>(`${base}/${encodeURIComponent(callId)}/cancelar`, {
        method: "POST",
        body: JSON.stringify({ motivo: "Cancelado pelo personagem no aplicativo 911", requestId: crypto.randomUUID() }),
      });
      setMensagem("Chamado cancelado.");
      setConfirmarCancelamento(null);
      await carregar();
    } catch (e) {
      setErro(mensagemErro(e, "Não foi possível cancelar o chamado."));
      await carregar();
    } finally {
      setCancelando(false);
    }
  };

  return (
    <section className="cartao cartao-campanha" aria-label="911 Emergência">
      <div className="linha-entre">
        <h3>911 — Emergência</h3>
        <button type="button" className="secundario" onClick={aoVoltar}>Voltar aos aplicativos</button>
      </div>
      <p className="meta">Serviço de emergência da campanha. Esta função não liga para serviços de emergência do mundo real.</p>

      <div className="cartao" aria-label="Abrir chamado de emergência">
        <h4>Solicitar socorro</h4>
        {chamadasAtivas.length > 0 ? (
          <p className="meta">Já existe um chamado em andamento para este personagem. Atualize a situação ou cancele se foi um engano.</p>
        ) : (
          <form className="formulario" onSubmit={(e) => { e.preventDefault(); chamar(); }}>
            <label>
              Tipo de emergência
              <select value={tipo} onChange={(e) => setTipo(e.target.value as TipoEmergencia)} disabled={enviando || !!payloadIncerto}>
                {TIPOS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
              </select>
            </label>
            <label>
              O que aconteceu? (opcional)
              <textarea value={descricao} onChange={(e) => setDescricao(e.target.value)} maxLength={1000} rows={3} disabled={enviando || !!payloadIncerto} />
            </label>
            {payloadIncerto ? (
              <button type="button" onClick={chamar} disabled={enviando}>
                {enviando ? "Verificando…" : "Verificar resultado da ligação"}
              </button>
            ) : (
              <button type="submit" disabled={enviando || carregando || chamadas === null}>
                {enviando ? "Chamando…" : "Chamar 911"}
              </button>
            )}
          </form>
        )}
      </div>

      {erro && <p className="erro" role="alert">{erro}</p>}
      {mensagem && <p className="meta" role="status">{mensagem}</p>}

      <div className="cartao" aria-label="Chamados deste personagem">
        <div className="linha-entre">
          <h4>Chamados recentes</h4>
          <button type="button" className="secundario" onClick={() => void carregar()} disabled={atualizando}>
            {atualizando ? "Atualizando…" : "Atualizar situação"}
          </button>
        </div>
        {carregando ? <p className="meta">Carregando chamados…</p> : chamadas === null || chamadas.length === 0 ? (
          <p className="meta">Este personagem ainda não abriu chamados.</p>
        ) : (
          <ul>
            {chamadas.slice(0, 5).map((c) => (
              <li key={c.id} className="cartao cartao-campanha">
                <strong>{TIPOS.find((t) => t.value === c.tipo)?.label ?? c.tipo}</strong>
                <p className="meta" role="status">{STATUS[c.status] ?? c.status}</p>
                {c.descricao && <p>{c.descricao}</p>}
                {confirmarCancelamento === c.id ? (
                  <div className="linha">
                    <button type="button" onClick={() => void cancelar(c.id)} disabled={cancelando}>
                      {cancelando ? "Cancelando…" : "Confirmar cancelamento"}
                    </button>
                    <button type="button" className="secundario" onClick={() => setConfirmarCancelamento(null)} disabled={cancelando}>Manter chamado</button>
                  </div>
                ) : statusAtivo(c.status) ? (
                  <button type="button" className="secundario" onClick={() => setConfirmarCancelamento(c.id)}>Cancelar chamado</button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {chamadaMaisRecente?.status === "aberto" && (
          <p className="meta">O pedido está registrado, mas nenhuma equipe foi despachada ainda. A disponibilidade depende da operadora e das equipes configuradas pelo Mestre.</p>
        )}
      </div>
    </section>
  );
}
