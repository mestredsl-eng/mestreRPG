import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type NpcLote } from "./api";

const PERFIS = [
  { valor: "cidadao", rotulo: "Cidadão comum" },
  { valor: "profissional", rotulo: "Profissional liberal" },
];

const STATUS_ROTULO: Record<string, string> = {
  preparando: "Preparando", rascunho: "Rascunho", confirmado: "Confirmado",
  processando: "Processando", pausado: "Pausado", concluido: "Concluído",
  cancelado: "Cancelado", falhou: "Falhou",
};

const COMMITAVEIS = new Set(["rascunho", "confirmado", "pausado", "falhou"]);
const CANCELAVEIS = new Set(["rascunho", "confirmado", "processando", "pausado", "falhou"]);

/** Painel operacional dos lotes de NPCs (#411) — somente mestre.
 *  Cria lote idempotente (requestId), comita blocos do cursor e cancela.
 *  Cada ação recarrega a lista; erros do servidor aparecem inline. */
export default function LotesNpc({ campaignId }: { campaignId: string }) {
  const [lotes, setLotes] = useState<NpcLote[] | null>(null);
  const [aberto, setAberto] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);

  // formulário de criação
  const [quantidade, setQuantidade] = useState("10");
  const [perfil, setPerfil] = useState("cidadao");
  const [blocoTamanho, setBlocoTamanho] = useState("500");
  const [diretorioPadrao, setDiretorioPadrao] = useState("catalogo");
  // requestId estável por tentativa de criação: retry (falha de rede,
  // duplo clique, timeout) com os mesmos parâmetros repete o MESMO id →
  // o backend devolve o lote original em vez de duplicar NPCs.
  const reqRef = useRef<{ id: string; fp: string } | null>(null);

  const carregar = useCallback(async () => {
    try {
      const { lotes: ls } = await api.listarLotesNpc(campaignId);
      setLotes(ls);
      setErro(null);
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : "Falha ao carregar lotes");
      setLotes([]);
    }
  }, [campaignId]);

  useEffect(() => { void carregar(); }, [carregar]);

  const criar = async () => {
    setOcupado("criar"); setErro(null);
    const dados = {
      quantidade: Number(quantidade),
      perfil,
      blocoTamanho: Number(blocoTamanho) || undefined,
      diretorioPadrao: diretorioPadrao as "catalogo" | "todos_publicos" | "todos_privados",
    };
    const fp = JSON.stringify(dados);
    if (!reqRef.current || reqRef.current.fp !== fp) {
      reqRef.current = { id: crypto.randomUUID(), fp };
    }
    try {
      await api.criarLoteNpc(campaignId, { ...dados, requestId: reqRef.current.id });
      reqRef.current = null;
      setAberto(false);
      await carregar();
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : "Falha ao criar lote");
    } finally { setOcupado(null); }
  };

  const commitar = async (l: NpcLote) => {
    setOcupado(l.id); setErro(null);
    try {
      await api.commitarLoteNpc(campaignId, l.id);
      await carregar();
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : "Falha ao processar lote");
      await carregar();
    } finally { setOcupado(null); }
  };

  const cancelar = async (l: NpcLote) => {
    setOcupado(l.id); setErro(null);
    try {
      await api.cancelarLoteNpc(campaignId, l.id);
      await carregar();
    } catch (e) {
      setErro(e instanceof ApiError ? e.message : "Falha ao cancelar lote");
      await carregar();
    } finally { setOcupado(null); }
  };

  return (
    <section className="cartao" aria-label="Lotes de NPCs">
      <div className="linha-entre">
        <h3>Lotes de NPCs{lotes ? ` (${lotes.length})` : ""}</h3>
        <div className="linha">
          <button className="secundario" onClick={() => setAberto((v) => !v)}>
            {aberto ? "Fechar" : "Novo lote"}
          </button>
          <button className="secundario" onClick={() => void carregar()}>Atualizar</button>
        </div>
      </div>

      {erro && <p className="erro" role="alert">{erro}</p>}

      {aberto && (
        <div className="cartao" style={{ marginTop: "0.75rem" }}>
          <div className="linha" style={{ flexWrap: "wrap", gap: "0.75rem" }}>
            <label>Quantidade
              <input type="number" min={1} max={5000} aria-label="Quantidade de NPCs" value={quantidade}
                onChange={(e) => setQuantidade(e.target.value)} style={{ marginLeft: "0.4rem", width: "6rem" }} />
            </label>
            <label>Perfil
              <select aria-label="Perfil do lote" value={perfil} onChange={(e) => setPerfil(e.target.value)} style={{ marginLeft: "0.4rem" }}>
                {PERFIS.map((p) => <option key={p.valor} value={p.valor}>{p.rotulo}</option>)}
              </select>
            </label>
            <label>Tamanho do bloco
              <input type="number" min={10} max={1000} aria-label="Tamanho do bloco" value={blocoTamanho}
                onChange={(e) => setBlocoTamanho(e.target.value)} style={{ marginLeft: "0.4rem", width: "6rem" }} />
            </label>
            <label>Diretório público
              <select aria-label="Diretório público do lote" value={diretorioPadrao} onChange={(e) => setDiretorioPadrao(e.target.value)} style={{ marginLeft: "0.4rem" }}>
                <option value="catalogo">Catálogo do perfil</option>
                <option value="todos_publicos">Todos públicos</option>
                <option value="todos_privados">Todos privados</option>
              </select>
            </label>
            <button onClick={() => void criar()} disabled={ocupado === "criar"}>
              {ocupado === "criar" ? "Criando…" : "Criar lote"}
            </button>
          </div>
          <p className="meta" style={{ marginTop: "0.5rem" }}>
            O lote nasce confirmado; use “Processar” para materializar os NPCs em blocos.
            “Diretório público” controla a listagem no diretório de habitantes — a ficha continua sempre privada até liberação manual.
          </p>
        </div>
      )}

      {lotes === null ? (
        <p className="meta">Carregando lotes…</p>
      ) : lotes.length === 0 ? (
        <p className="meta">Nenhum lote criado nesta campanha.</p>
      ) : (
        <ul className="lista" style={{ marginTop: "0.75rem" }}>
          {lotes.map((l) => (
            <li key={l.id} className="cartao" style={{ padding: "0.6rem 0.8rem", marginBottom: "0.5rem" }}>
              <div className="linha-entre">
                <div>
                  <strong>{PERFIS.find((p) => p.valor === l.perfil)?.rotulo ?? l.perfil}</strong>
                  {" — "}{STATUS_ROTULO[l.status] ?? l.status}
                  <span className="meta"> · {l.processados}/{l.totalPlanejado} NPCs · bloco {l.blocoTamanho}</span>
                  {l.falhas > 0 && <span className="meta"> · {l.falhas} falhas</span>}
                </div>
                <div className="linha">
                  {COMMITAVEIS.has(l.status) && l.processados < l.totalPlanejado && (
                    <button className="secundario" disabled={ocupado === l.id}
                      onClick={() => void commitar(l)}>
                      {ocupado === l.id ? "Processando…" : l.status === "pausado" ? "Retomar" : "Processar"}
                    </button>
                  )}
                  {CANCELAVEIS.has(l.status) && (
                    <button className="secundario" disabled={ocupado === l.id}
                      onClick={() => void cancelar(l)}>
                      Cancelar
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
