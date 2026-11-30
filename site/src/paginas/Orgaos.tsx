// Diretório de Órgãos Públicos (1.1.3 F3, #411): leitura da campanha —
// busca por nome/sigla, filtro por tipo e território; detalhe com
// cargos ocupados e histórico lazy (só mestre/integro ativo — o
// servidor projeta e revalida; UI nunca exibe JSON bruto nem ids
// internos). Escrita continua exclusiva do Mestre em outras fatias.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  api,
  type CivilEvento, type MembroOrgao, type OrgaoDetalhe, type OrgaoInput, type OrgaoResumo, type Territorio,
} from "../api";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";
import EstadoVazio from "../EstadoVazio";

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

export default function Orgaos({ campaignId, souMestre }: Props) {
  const [territorios, setTerritorios] = useState<Territorio[]>([]);
  const [orgaos, setOrgaos] = useState<OrgaoResumo[] | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [busca, setBusca] = useState("");
  const [tipo, setTipo] = useState("");
  const [territoryId, setTerritoryId] = useState("");
  const [status, setStatus] = useState("");
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [formAberto, setFormAberto] = useState(false);
  const [editandoId, setEditandoId] = useState<string | null>(null);
  const [formOrgao, setFormOrgao] = useState<OrgaoInput>({
    nome: "", tipo: "outro", sigla: "", territoryId: null,
  });
  const [salvando, setSalvando] = useState(false);
  const [erroForm, setErroForm] = useState<string | null>(null);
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

  const abrirNovo = () => {
    setEditandoId(null);
    setFormOrgao({ nome: "", tipo: "outro", sigla: "", territoryId: null });
    setErroForm(null);
    setFormAberto(true);
  };

  const abrirEdicao = (orgao: OrgaoResumo) => {
    setEditandoId(orgao.id);
    setFormOrgao({
      nome: orgao.nome,
      tipo: orgao.tipo as OrgaoInput["tipo"],
      sigla: orgao.sigla ?? "",
      territoryId: orgao.territoryId,
    });
    setErroForm(null);
    setFormAberto(true);
  };

  const salvarOrgao = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (salvando) return;
    const nome = formOrgao.nome.trim();
    if (!nome) {
      setErroForm("Informe o nome do órgão.");
      return;
    }
    setSalvando(true);
    setErroForm(null);
    try {
      const dados: OrgaoInput = {
        nome,
        tipo: formOrgao.tipo,
        sigla: formOrgao.sigla?.trim() || null,
        territoryId: formOrgao.territoryId || null,
      };
      if (editandoId) {
        await api.atualizarOrgao(campaignId, editandoId, dados);
      } else {
        const criado = await api.criarOrgao(campaignId, dados);
        setSelecionado(criado.orgao.id);
      }
      const idAtual = editandoId;
      setFormAberto(false);
      setEditandoId(null);
      await carregar();
      if (idAtual) setSelecionado(idAtual);
    } catch (e2) {
      setErroForm(e2 instanceof Error ? e2.message : "Não foi possível salvar o órgão.");
    } finally {
      setSalvando(false);
    }
  };

  return (
    <section className="cartao">
      <h2>Órgãos públicos</h2>
      <p className="meta">
        Diretório institucional da campanha — leitura para todos os participantes.
        {souMestre ? " Você vê a configuração completa (inclui dados internos)." : ""}
      </p>

      {souMestre && (
        <div className="linha">
          <button type="button" onClick={abrirNovo}>Novo órgão público</button>
        </div>
      )}

      {formAberto && souMestre && (
        <form className="formulario cartao" onSubmit={(e) => void salvarOrgao(e)}>
          <div className="linha-entre">
            <h3>{editandoId ? "Editar órgão público" : "Novo órgão público"}</h3>
            <button
              type="button"
              className="secundario"
              disabled={salvando}
              onClick={() => { setFormAberto(false); setErroForm(null); }}
            >Cancelar</button>
          </div>
          <div className="grade-2">
            <label>
              Nome
              <input
                value={formOrgao.nome}
                onChange={(e) => setFormOrgao((v) => ({ ...v, nome: e.target.value }))}
                maxLength={200}
                required
                autoFocus
              />
            </label>
            <label>
              Tipo
              <select
                value={formOrgao.tipo}
                onChange={(e) => setFormOrgao((v) => ({ ...v, tipo: e.target.value as OrgaoInput["tipo"] }))}
              >
                {TIPOS_ORGAO.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label>
              Sigla (opcional)
              <input
                value={formOrgao.sigla ?? ""}
                onChange={(e) => setFormOrgao((v) => ({ ...v, sigla: e.target.value }))}
                maxLength={20}
              />
            </label>
            <label>
              Sede territorial
              <select
                value={formOrgao.territoryId ?? ""}
                onChange={(e) => setFormOrgao((v) => ({ ...v, territoryId: e.target.value || null }))}
              >
                <option value="">Sem sede territorial</option>
                {territorios
                  .slice()
                  .sort((a, b) => caminhoTerritorio(a.id).localeCompare(caminhoTerritorio(b.id), "pt-BR"))
                  .map((t) => (
                    <option key={t.id} value={t.id}>{caminhoTerritorio(t.id)}</option>
                  ))}
              </select>
              <span className="meta">A sede é um vínculo com território existente; o órgão não vira um território.</span>
            </label>
          </div>
          {erroForm && <p className="erro" role="alert">{erroForm}</p>}
          <div className="linha">
            <button type="submit" disabled={salvando}>
              {salvando ? "Salvando…" : editandoId ? "Salvar alterações" : "Criar órgão"}
            </button>
            <button
              type="button"
              className="secundario"
              disabled={salvando}
              onClick={() => { setFormAberto(false); setErroForm(null); }}
            >Cancelar</button>
          </div>
        </form>
      )}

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
              <div className="linha-entre">
                <button
                  type="button"
                  className={`orgao-item ${selecionado === o.id ? "ativo" : ""}`}
                  aria-pressed={selecionado === o.id}
                  onClick={() => setSelecionado(selecionado === o.id ? null : o.id)}
                >
                  <strong>{o.nome}</strong>
                  {o.sigla && <span className="meta"> ({o.sigla})</span>}
                  <span className="meta"> · {rotuloTipo(o.tipo)} · {caminhoTerritorio(o.territoryId)}</span>
                  {o.status !== "ativo" && <span className="meta"> · {o.status}</span>}
                </button>
                {souMestre && (
                  <button type="button" className="mini secundario" onClick={() => abrirEdicao(o)}>
                    Editar
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {selecionado && (
        <DetalheOrgao
          key={selecionado}
          campaignId={campaignId}
          orgaoId={selecionado}
          caminhoTerritorio={caminhoTerritorio}
          aoFechar={() => setSelecionado(null)}
        />
      )}
    </section>
  );
}

function DetalheOrgao({ campaignId, orgaoId, caminhoTerritorio, aoFechar }: {
  campaignId: string;
  orgaoId: string;
  caminhoTerritorio: (id: string | null) => string;
  aoFechar: () => void;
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
  }, [campaignId, orgaoId]);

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
        <button type="button" className="secundario" onClick={aoFechar}>Fechar</button>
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
