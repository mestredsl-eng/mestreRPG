// Diretório de Órgãos Públicos (1.1.3 F3+CRUD, #411): leitura da
// campanha — busca por nome/sigla, filtro por tipo e território;
// detalhe com cargos ocupados e histórico lazy (só mestre/integro
// ativo — o servidor projeta e revalida; UI nunca exibe JSON bruto
// nem ids internos). Criação/edição só mestre (Dono 7269375695) —
// UI esconde controles; o servidor é a barreira real.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  api, ApiError,
  type CivilEvento, type MembroOrgao, type OrgaoDetalhe, type OrgaoInput, type OrgaoResumo, type Territorio,
} from "../api";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";
import EstadoVazio from "../EstadoVazio";
import { Modal } from "../Modal";

const TIPOS_ORGAO: [string, string][] = [
  ["prefeitura", "Prefeitura"],
  ["policia", "Polícia"],
  ["justica", "Justiça"],
  ["saude", "Saúde"],
  ["educacao", "Educação"],
  ["banco", "Banco"],
  ["outro", "Outro"],
];

const ROTULO_ACAO: Record<string, string> = {
  "orgao.criar": "Órgão criado",
  "orgao.alterar": "Órgão alterado",
  "orgao.nomear": "Nomeação",
  "orgao.exonerar": "Exoneração",
  "orgao.sucessao": "Sucessão",
};

function fmtData(ms: number | string) {
  return new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

function rotuloTipo(tipo: string) {
  return TIPOS_ORGAO.find(([v]) => v === tipo)?.[1] ?? tipo;
}

interface Props {
  campaignId: string;
  souMestre: boolean;
}

interface FormOrgao {
  modo: "criar" | "editar";
  alvo: OrgaoResumo | null;
  nome: string;
  tipo: string;
  sigla: string;
  territoryId: string; // "" = sem sede
}

export default function Orgaos({ campaignId, souMestre }: Props) {
  const [territorios, setTerritorios] = useState<Territorio[]>([]);
  const [orgaos, setOrgaos] = useState<OrgaoResumo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [tipo, setTipo] = useState("");
  const [territoryId, setTerritoryId] = useState("");
  const [status, setStatus] = useState("");
  const [selecionado, setSelecionado] = useState<string | null>(null);
  // CRUD mestre (Dono 7269375695): form modal criar/editar + guarda
  // de duplo envio; detalhe recarrega via `versaoDetalhe`.
  const [form, setForm] = useState<FormOrgao | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erroForm, setErroForm] = useState<string | null>(null);
  const [versaoDetalhe, setVersaoDetalhe] = useState(0);
  // Latest-request-wins (Dono 7264205135): só a geração vigente pode
  // gravar estado — resposta antiga não sobrescreve lista/erro nem
  // escreve após unmount/troca de campanha.
  const geracao = useRef(0);
  const montado = useRef(true);
  useEffect(() => () => { montado.current = false; }, []);

  const carregar = useCallback(async () => {
    const minha = ++geracao.current;
    const vigente = () => montado.current && geracao.current === minha;
    setErro(null);
    try {
      const [t, o] = await Promise.all([
        api.territorios(campaignId),
        api.orgaos(campaignId, {
          q: busca.trim() || undefined,
          tipo: tipo || undefined,
          territoryId: territoryId || undefined,
        }),
      ]);
      if (!vigente()) return;
      setTerritorios(t.territorios);
      setOrgaos(o.orgaos);
    } catch (e) {
      if (vigente()) setErro(e instanceof Error ? e.message : "Erro ao carregar órgãos.");
    }
  }, [campaignId, busca, tipo, territoryId]);

  // debounce da busca textual — evita um GET por tecla
  const primeiro = useRef(true);
  useEffect(() => {
    if (primeiro.current) { primeiro.current = false; void carregar(); return; }
    const t = setTimeout(() => void carregar(), 300);
    return () => clearTimeout(t);
  }, [carregar]);

  // ---------- ações mestre (Dono 7269375695) ----------
  const abrirCriar = () => {
    setErroForm(null);
    setForm({ modo: "criar", alvo: null, nome: "", tipo: "", sigla: "", territoryId: "" });
  };
  const abrirEditar = (o: OrgaoResumo) => {
    setErroForm(null);
    setForm({
      modo: "editar", alvo: o, nome: o.nome, tipo: o.tipo,
      sigla: o.sigla ?? "", territoryId: o.territoryId ?? "",
    });
  };

  const salvarOrgao = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!form || ocupado) return;
    setOcupado(true);
    setErroForm(null);
    try {
      const dados: OrgaoInput = {
        nome: form.nome.trim(),
        tipo: form.tipo,
        sigla: form.sigla.trim() || null,
        territoryId: form.territoryId || null,
      };
      if (form.modo === "criar") {
        const r = await api.orgaoCriar(campaignId, dados);
        setForm(null);
        setSelecionado(r.orgao.id); // abre o detalhe do órgão recém-criado
        setVersaoDetalhe((v) => v + 1);
      } else if (form.alvo) {
        await api.orgaoAtualizar(campaignId, form.alvo.id, dados);
        setForm(null);
        setVersaoDetalhe((v) => v + 1); // detalhe aberto recarrega
      }
      await carregar();
    } catch (err) {
      if (err instanceof ApiError && err.status === 400) {
        setErroForm("Dados inválidos — verifique nome, tipo e sede territorial.");
      } else if (err instanceof ApiError && err.status === 404) {
        setErroForm("Território ou órgão não encontrado nesta campanha.");
      } else {
        setErroForm(err instanceof Error ? err.message : "Erro ao salvar órgão.");
      }
    } finally {
      setOcupado(false);
    }
  };

  // Trilha territorial (Dono 7264205135 item 1): cadeia parentId em
  // memória — sem chamada extra; guarda contra parent ausente e ciclo
  // defensivo; fallback para o nome terminal quando a cadeia quebra.
  const caminhoTerritorio = useCallback((id: string | null): string => {
    if (!id) return "—";
    const porId = new Map(territorios.map((t) => [t.id, t]));
    const partes: string[] = [];
    const visitados = new Set<string>();
    let cursor: Territorio | undefined = porId.get(id);
    while (cursor && !visitados.has(cursor.id)) {
      visitados.add(cursor.id);
      partes.unshift(cursor.nome);
      cursor = cursor.parentId ? porId.get(cursor.parentId) : undefined;
    }
    return partes.length ? partes.join(" › ") : porId.get(id)?.nome ?? "—";
  }, [territorios]);

  const orgaosFiltrados = useMemo(
    () => (orgaos ?? []).filter((o) => !status || o.status === status),
    [orgaos, status],
  );

  const nomeTerritorio = (id: string | null) =>
    id ? territorios.find((t) => t.id === id)?.nome ?? "—" : "—";

  // Sede territorial com caminho hierárquico (Dono 7269375695 §2) —
  // homônimos em ramos distintos não se confundem.
  const opcoesSede = useMemo(
    () => territorios.map((t) => ({ id: t.id, rotulo: caminhoTerritorio(t.id) })),
    [territorios, caminhoTerritorio],
  );

  return (
    <section className="cartao">
      <div className="linha-entre">
        <div>
          <h2>Órgãos públicos</h2>
          <p className="meta">
            Diretório institucional da campanha — leitura para todos os participantes.
            {souMestre ? " Você vê a configuração completa e pode cadastrar/editar órgãos." : ""}
          </p>
        </div>
        {souMestre && <button type="button" className="mini" onClick={abrirCriar}>+ Novo órgão público</button>}
      </div>

      <div className="linha filtros-lista">
        <input
          type="search"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por nome ou sigla…"
          aria-label="Buscar órgão por nome ou sigla"
        />
        <select value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label="Filtrar por tipo de órgão">
          <option value="">Todos os tipos</option>
          {TIPOS_ORGAO.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <select value={territoryId} onChange={(e) => setTerritoryId(e.target.value)} aria-label="Filtrar por território">
          <option value="">Todos os territórios</option>
          {territorios.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Filtrar por status do órgão">
          <option value="">Todos os status</option>
          <option value="ativo">Ativos</option>
          <option value="extinto">Extintos</option>
        </select>
      </div>

      {erro && <EstadoErro aoTentarNovamente={() => void carregar()}>{erro}</EstadoErro>}
      {!erro && orgaos === null && <EstadoCarregando>Carregando órgãos…</EstadoCarregando>}
      {!erro && orgaos !== null && orgaosFiltrados.length === 0 && (
        <EstadoVazio icone="vazio-busca">Nenhum órgão encontrado com esses filtros.</EstadoVazio>
      )}

      {!erro && orgaos !== null && orgaosFiltrados.length > 0 && (
        <ul className="lista-orgaos">
          {orgaosFiltrados.map((o) => (
            <li key={o.id}>
              <button
                type="button"
                className={`orgao-item ${selecionado === o.id ? "ativo" : ""}`}
                aria-pressed={selecionado === o.id}
                onClick={() => setSelecionado(selecionado === o.id ? null : o.id)}
              >
                <strong>{o.nome}</strong>
                {o.sigla && <span className="meta"> ({o.sigla})</span>}
                <span className="meta"> · {rotuloTipo(o.tipo)} · {nomeTerritorio(o.territoryId)}</span>
                {o.status !== "ativo" && <span className="meta"> · {o.status}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}

      {selecionado && (
        <DetalheOrgao
          key={selecionado}
          campaignId={campaignId}
          orgaoId={selecionado}
          souMestre={souMestre}
          caminhoTerritorio={caminhoTerritorio}
          aoFechar={() => setSelecionado(null)}
          aoEditar={abrirEditar}
          versao={versaoDetalhe}
        />
      )}

      {/* Formulário criar/editar órgão (só mestre — Dono 7269375695) */}
      {form && (
        <Modal
          titulo={form.modo === "criar" ? "Novo órgão público" : `Editar ${form.alvo?.nome ?? "órgão"}`}
          aoFechar={() => setForm(null)}
          ocupado={ocupado}
          acoes={<>
            <button type="button" className="secundario" onClick={() => setForm(null)} disabled={ocupado}>Cancelar</button>
            <button type="submit" form="form-orgao" className="primario" disabled={ocupado}>
              {ocupado ? "Salvando…" : form.modo === "criar" ? "Criar" : "Salvar"}
            </button>
          </>}
        >
          <form id="form-orgao" className="formulario" onSubmit={salvarOrgao}>
            {erroForm && <p className="erro" role="alert">{erroForm}</p>}
            <label>Nome
              <input
                value={form.nome}
                onChange={(e) => setForm((f) => f ? { ...f, nome: e.target.value } : f)}
                required minLength={1} maxLength={200}
                placeholder="Prefeitura de New York City"
              />
            </label>
            <label>Tipo
              <select
                value={form.tipo}
                onChange={(e) => setForm((f) => f ? { ...f, tipo: e.target.value } : f)}
                required
              >
                <option value="" disabled>Selecione…</option>
                {TIPOS_ORGAO.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label>Sigla
              <input
                value={form.sigla}
                onChange={(e) => setForm((f) => f ? { ...f, sigla: e.target.value } : f)}
                maxLength={20}
                placeholder="Opcional — ex.: PMC, PC"
              />
            </label>
            <label>Sede territorial
              <select
                value={form.territoryId}
                onChange={(e) => setForm((f) => f ? { ...f, territoryId: e.target.value } : f)}
              >
                <option value="">— Sem sede —</option>
                {opcoesSede.map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}
              </select>
            </label>
            <p className="meta">
              A sede é um vínculo territorial existente — o órgão não vira território.
            </p>
          </form>
        </Modal>
      )}
    </section>
  );
}

function DetalheOrgao({ campaignId, orgaoId, souMestre, caminhoTerritorio, aoFechar, aoEditar, versao }: {
  campaignId: string;
  orgaoId: string;
  souMestre: boolean;
  caminhoTerritorio: (id: string | null) => string;
  aoFechar: () => void;
  aoEditar: (o: OrgaoResumo) => void;
  versao: number;
}) {
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const [detalhe, setDetalhe] = useState<OrgaoDetalhe | null>(null);
  const [historicoAberto, setHistoricoAberto] = useState(false);
  const [eventos, setEventos] = useState<CivilEvento[] | null>(null);
  const [eventosErro, setEventosErro] = useState<string | null>(null);
  // Ocupantes paginados (keyset — #411): o detalhe traz a 1ª página;
  // "Carregar mais" acumula as seguintes sem materializar o quadro todo.
  const [extras, setExtras] = useState<MembroOrgao[]>([]);
  const [cursorProx, setCursorProx] = useState<string | null>(null);
  const [carregandoMais, setCarregandoMais] = useState(false);
  const [erroMais, setErroMais] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const d = await api.orgaoDetalhe(campaignId, orgaoId);
      setDetalhe(d);
      setExtras([]);
      setCursorProx(d.membrosCursor ?? null);
      setErroMais(null);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao carregar órgão.");
    } finally {
      setCarregando(false);
    }
  }, [campaignId, orgaoId, versao]);

  useEffect(() => { void carregar(); }, [carregar]);

  const carregarEventos = useCallback(async () => {
    setEventosErro(null);
    try {
      const r = await api.civilEventos(campaignId, { organId: orgaoId });
      setEventos(r.eventos);
    } catch (e) {
      setEventosErro(e instanceof Error ? e.message : "Falha ao carregar histórico.");
    }
  }, [campaignId, orgaoId]);

  useEffect(() => {
    if (historicoAberto && eventos === null && !eventosErro) void carregarEventos();
  }, [historicoAberto, eventos, eventosErro, carregarEventos]);

  const carregarMais = useCallback(async () => {
    if (!cursorProx || carregandoMais) return;
    setCarregandoMais(true);
    setErroMais(null);
    try {
      const r = await api.orgaoMembros(campaignId, orgaoId, { cursor: cursorProx });
      setExtras((prev) => [...prev, ...r.membros]);
      setCursorProx(r.nextCursor);
    } catch (e) {
      setErroMais(e instanceof Error ? e.message : "Falha ao carregar mais ocupantes.");
    } finally {
      setCarregandoMais(false);
    }
  }, [campaignId, orgaoId, cursorProx, carregandoMais]);

  return (
    <section className="cartao cartao-detalhe-orgao" aria-label="Detalhe do órgão">
      <div className="linha-entre">
        <h3>{detalhe?.orgao.nome ?? "Órgão"}</h3>
        <span className="linha">
          {souMestre && detalhe && (
            <button type="button" className="mini secundario" onClick={() => aoEditar(detalhe.orgao)}>Editar</button>
          )}
          <button type="button" className="secundario" onClick={aoFechar}>Fechar</button>
        </span>
      </div>

      {carregando && <EstadoCarregando>Carregando detalhe…</EstadoCarregando>}
      {erro && <EstadoErro aoTentarNovamente={() => void carregar()}>{erro}</EstadoErro>}

      {!carregando && !erro && detalhe && (
        <>
          <dl className="grade-detalhe">
            {detalhe.orgao.sigla && <><dt>Sigla</dt><dd>{detalhe.orgao.sigla}</dd></>}
            <dt>Tipo</dt><dd>{rotuloTipo(detalhe.orgao.tipo)}</dd>
            <dt>Território</dt><dd>{caminhoTerritorio(detalhe.orgao.territoryId)}</dd>
            <dt>Status</dt><dd>{detalhe.orgao.status}</dd>
          </dl>

          <h4>Cargos ocupados</h4>
          {[...detalhe.membros, ...extras].length === 0 ? (
            <EstadoVazio icone="vazio-lista">Nenhum ocupante ativo.</EstadoVazio>
          ) : (
            <>
            <table className="tabela tabela-responsiva">
              <thead>
                <tr><th>Cargo</th><th>Ocupante</th><th>Início</th></tr>
              </thead>
              <tbody>
                {[...detalhe.membros, ...extras].map((m: MembroOrgao, idx: number) => (
                  // characterId pode não existir na projeção pública —
                  // a chave é local/estável, sem expor UUID interno.
                  <tr key={`${idx}-${m.cargo}-${m.nome}-${String(m.inicio)}`}>
                    <td>{m.cargo}</td>
                    <td>
                      {m.nome}
                      {m.isNpc && <span className="meta"> (NPC)</span>}
                    </td>
                    <td>{fmtData(m.inicio)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {cursorProx && (
              <button type="button" className="secundario" disabled={carregandoMais} onClick={() => void carregarMais()}>
                {carregandoMais ? "Carregando…" : "Carregar mais ocupantes"}
              </button>
            )}
            {erroMais && <p className="erro">{erroMais}</p>}
            </>
          )}

          {detalhe.podeVerHistorico && (
            <div>
              <button
                type="button"
                className="secundario"
                aria-expanded={historicoAberto}
                onClick={() => setHistoricoAberto((v) => !v)}
              >
                {historicoAberto ? "Ocultar histórico" : "Ver histórico"}
              </button>
              {historicoAberto && (
                <div>
                  {eventosErro && <EstadoErro aoTentarNovamente={() => void carregarEventos()}>{eventosErro}</EstadoErro>}
                  {!eventosErro && eventos === null && <EstadoCarregando>Carregando histórico…</EstadoCarregando>}
                  {!eventosErro && eventos !== null && eventos.length === 0 && (
                    <EstadoVazio icone="vazio-lista">Nenhum evento registrado.</EstadoVazio>
                  )}
                  {!eventosErro && eventos !== null && eventos.length > 0 && (
                    <ul className="lista-eventos">
                      {eventos.map((ev) => (
                        <li key={ev.id}>
                          <span className="meta">{fmtData(ev.createdAt)}</span>{" "}
                          {ROTULO_ACAO[ev.acao] ?? ev.acao}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}
