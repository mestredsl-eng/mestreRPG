import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "./api";

export interface RelogioMundoEstado {
  mundoAgora: number;
  acumuladoMs: number;
  vivo: boolean;
  revisaoPendente?: number;
  /** FASE-TEMPO (TG #522): fase canônica calculada no servidor. */
  fase?: "diurno" | "noturno";
}

/** Formatação pura do tempo de mundo (spec TG 7279270130 §3):
 *  `mundoAgora` é ms de tempo de mundo acumulado — exibe como DURAÇÃO
 *  legível, nunca data/calendário (não existe "data do mundo"). */
export function formatarDuracaoMundo(ms: number): string {
  const totalMin = Math.max(0, Math.floor(ms / 60_000));
  if (totalMin < 60) return `${totalMin}min`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h < 24) return m ? `${h}h ${m}min` : `${h}h`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh ? `${d}d ${rh}h` : `${d}d`;
}

/** Card "Mundo" — relógio lógico da campanha (spec TG 7279270130).
 *  Somente mestre: GET/POST /relogio são mestre-only. `comandoId` é
 *  gerado por tentativa de avanço e reutilizado apenas em retry da
 *  mesma tentativa (idempotência do servidor). */
export default function RelogioMundo({ campaignId }: { campaignId: string }) {
  const [relogio, setRelogio] = useState<RelogioMundoEstado | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [periodoAberto, setPeriodoAberto] = useState(false);
  const [horas, setHoras] = useState("24");
  const [dias, setDias] = useState("0");
  // comandoId da tentativa em curso — novo por avanço, reutilizado em retry
  const comandoRef = useRef<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const r = await api.obterRelogio(campaignId);
      setRelogio(r);
      setErro(null);
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : "Falha ao carregar o relógio");
    }
  }, [campaignId]);

  useEffect(() => { void carregar(); }, [carregar]);

  // FASE-TEMPO: com o mundo correndo, reconsulta leve para a arte
  // dia/noite acompanhar a virada de fase sem reload (contrato TG
  // #522 — a fase vem do servidor, nunca derivada no cliente).
  useEffect(() => {
    if (!relogio?.vivo) return;
    const id = setInterval(() => { void carregar(); }, 30_000);
    return () => clearInterval(id);
  }, [relogio?.vivo, carregar]);

  const avancar = async (tipo: "proximo_dia" | "periodo", periodo?: { horas: number; dias: number }) => {
    if (ocupado) return;
    if (!comandoRef.current) comandoRef.current = crypto.randomUUID();
    setOcupado(true); setErro(null); setAviso(null);
    try {
      const r = await api.avancarRelogio(campaignId, {
        tipo,
        ...(periodo ? { periodo } : {}),
        comandoId: comandoRef.current,
      });
      comandoRef.current = null; // sucesso — próxima ação é nova tentativa
      setRelogio((ant) => ant ? { ...ant, mundoAgora: r.mundoDepois } : ant);
      setAviso(r.replay ? "Avanço já aplicado anteriormente." : `Tempo de mundo avançado (${formatarDuracaoMundo(r.duracaoMs)}).`);
      await carregar();
      setPeriodoAberto(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setErro("Mundo congelado — o relógio só avança com campanha em andamento e sessão ativa.");
        comandoRef.current = null;
        await carregar();
      } else if (e instanceof ApiError && e.status === 400) {
        setErro("Período inválido — o máximo é 30 dias de mundo por avanço.");
        comandoRef.current = null;
      } else {
        // falha transitória: mantém comandoRef para retry idempotente
        setErro(e instanceof ApiError ? e.message : "Falha ao avançar o tempo");
      }
    } finally {
      setOcupado(false);
    }
  };

  const confirmarPeriodo = () => {
    const h = Math.max(0, Math.floor(Number(horas) || 0));
    const d = Math.max(0, Math.floor(Number(dias) || 0));
    if (h + d * 24 <= 0) { setErro("Informe horas ou dias maiores que zero."); return; }
    void avancar("periodo", { horas: h, dias: d });
  };

  if (!relogio && !erro) return null;

  return (
    <section className="cartao" aria-label="Mundo">
      <h3>Mundo</h3>
      {relogio ? (
        <>
          {relogio.fase && (
            <p className="relogio-fase">
              <img src={`/relogio/relogio-gotico-${relogio.fase}.svg`} alt="" width={48} height={48} />
              <strong>{relogio.fase === "diurno" ? "Dia" : "Noite"}</strong>
            </p>
          )}
          <p>
            <strong>Tempo de mundo:</strong> {formatarDuracaoMundo(relogio.mundoAgora)}
            {" · "}
            <strong>Estado:</strong> {relogio.vivo ? "Correndo" : "Congelado"}
          </p>
          {!relogio.vivo && (
            <p className="meta">Congelado: a campanha está pausada ou sem sessão ativa — sem catch-up ao voltar.</p>
          )}
          {(relogio.revisaoPendente ?? 0) > 0 && (
            <p>
              <span className="badge badge-pausada">
                {relogio.revisaoPendente} acordo(s) data_alvo aguardando revisão do Mestre
              </span>{" "}
              <span className="meta">— nunca liquidam sozinhos.</span>
            </p>
          )}
          <div className="linha-entre">
            <div className="relogio-acoes">
              <button
                onClick={() => void avancar("proximo_dia")}
                disabled={ocupado || !relogio.vivo}
                title={relogio.vivo ? undefined : "Mundo congelado"}
              >Próximo dia</button>
              <button
                className="secundario"
                onClick={() => setPeriodoAberto((v) => !v)}
                disabled={ocupado || !relogio.vivo}
                title={relogio.vivo ? undefined : "Mundo congelado"}
              >Período…</button>
            </div>
          </div>
          {periodoAberto && relogio.vivo && (
            <div className="formulario relogio-periodo">
              <label>Dias<input type="number" min={0} max={30} value={dias} onChange={(e) => setDias(e.target.value)} /></label>
              <label>Horas<input type="number" min={0} max={720} value={horas} onChange={(e) => setHoras(e.target.value)} /></label>
              <button onClick={confirmarPeriodo} disabled={ocupado}>{ocupado ? "Avançando…" : "Avançar período"}</button>
            </div>
          )}
        </>
      ) : (
        <p className="meta">Carregando relógio…</p>
      )}
      {aviso && <p className="ok-msg" role="status">{aviso}</p>}
      {erro && <p className="erro">{erro}</p>}
    </section>
  );
}
