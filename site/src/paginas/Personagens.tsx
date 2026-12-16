import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, type CampanhaResumo, type ElementoVinculavel, type ItemInventario, type MetadadoPoder, type ModeloResumo, type PersonagemDetalhe, type PersonagemResumo } from "../api";
import { getSocket } from "../socket";
import { useSincronizacaoCampanha, registrarSyncOk } from "../useSincronizacao";
import FichaForm, { useFichaValores } from "../FichaForm";
import EstadoVazio from "../EstadoVazio";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";
import Vida from "../Vida";
import Patrimonio from "./Patrimonio";
import EquipamentoArmazem from "./EquipamentoArmazem";
import Internet from "./Internet";
import Civil from "./Civil";
import ExtratoXp from "../ExtratoXp";
import AvatarRetrato from "../AvatarRetrato";
import ModalRetrato from "../ModalRetrato";
import { ModalConfirmar } from "../Modal";
import XpLote from "../XpLote";
import LotesNpc from "../LotesNpc";

const STATUS_LABEL: Record<string, string> = {
  rascunho: "Rascunho",
  aguardando_aprovacao: "Aguardando aprovação",
  devolvida: "Devolvida",
  reaberta: "Reaberta",
  aprovada: "Aprovada",
  bloqueada: "Bloqueada",
  arquivado: "Arquivado",
};

/** Status em que o jogador pode excluir o próprio personagem. */
const STATUS_EXCLUIVEIS = new Set(["rascunho", "devolvida", "reaberta"]);

interface Props {
  campaignId: string;
  campanha: CampanhaResumo | null;
}

export default function Personagens({ campaignId, campanha }: Props) {
  const [personagens, setPersonagens] = useState<PersonagemResumo[]>([]);
  const [modelos, setModelos] = useState<ModeloResumo[]>([]);
  const [selecionado, setSelecionado] = useState<PersonagemDetalhe | null>(null);
  // Issue #132: personagem recém-criado abre direto em modo edição —
  // um clique em "Novo personagem" já leva à ficha preenchível, sem
  // o "Editar ficha" intermediário. Só a criação liga a flag; abrir
  // personagem existente continua em visualização.
  const [abrirEditando, setAbrirEditando] = useState(false);
  // Identifica a abertura atual; respostas de uma ficha anterior não podem
  // sobrescrever outra seleção, mesmo se o usuário reabrir o mesmo personagem.
  const selecaoEpochRef = useRef(0);
  const [criando, setCriando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  // Issue #239 — loading só na primeira carga; recargas por socket são
  // silenciosas para não piscar a lista a cada evento.
  const [carregando, setCarregando] = useState(true);
  const primeiraCarga = useRef(true);
  const [biblioteca, setBiblioteca] = useState<Record<string, ElementoVinculavel[]> | null>(null);
  const [metadadosPoderes, setMetadadosPoderes] = useState<MetadadoPoder[]>([]);
  const [verArquivados, setVerArquivados] = useState(false);
  const [xpLoteAberto, setXpLoteAberto] = useState(false);
  const [personagensXpLote, setPersonagensXpLote] = useState<PersonagemResumo[]>([]);
  const [carregandoXpLote, setCarregandoXpLote] = useState(false);
  const preparandoXpLoteRef = useRef(false);
  const [busca, setBusca] = useState("");
  const [buscaAplicada, setBuscaAplicada] = useState("");
  const [filtroStatus, setFiltroStatus] = useState("");
  const [filtroTipo, setFiltroTipo] = useState<"" | "jogador" | "npc">("");
  const [cursorPersonagens, setCursorPersonagens] = useState<string | null>(null);
  const [carregandoMaisPersonagens, setCarregandoMaisPersonagens] = useState(false);
  const souMestre = campanha?.meuPapel === "mestre";

  const modelosCache = useRef<ModeloResumo[] | null>(null);
  const bibliotecaCarregada = useRef(false);
  const geracao = useRef(0);

  useEffect(() => {
    // Cache de modelos/vinculáveis pertence à campanha, nunca pode vazar
    // para a próxima campanha quando o componente é reaproveitado.
    modelosCache.current = null;
    bibliotecaCarregada.current = false;
  }, [campaignId]);

  useEffect(() => {
    const temporizador = window.setTimeout(() => setBuscaAplicada(busca.trim()), 300);
    return () => window.clearTimeout(temporizador);
  }, [busca]);

  const carregar = useCallback(async () => {
    const g = ++geracao.current;
    const inicial = primeiraCarga.current;
    if (inicial) setCarregando(true);
    setCursorPersonagens(null);
    setCarregandoMaisPersonagens(false);
    try {
      const [pagina, modelosResposta] = await Promise.all([
        api.listarPersonagens(campaignId, verArquivados, {
          q: buscaAplicada || undefined,
          tipo: filtroTipo || undefined,
          status: filtroStatus || undefined,
          limite: 100,
        }),
        modelosCache.current
          ? Promise.resolve({ modelos: modelosCache.current })
          : api.listarModelos(campaignId),
      ]);
      if (g !== geracao.current) return;
      setPersonagens(pagina.personagens);
      setCursorPersonagens(pagina.nextCursor);
      setModelos(modelosResposta.modelos);
      modelosCache.current = modelosResposta.modelos;
      setErro(null);
      registrarSyncOk(campaignId, "personagens");
    } catch (e) {
      if (g === geracao.current) setErro(e instanceof Error ? e.message : "Erro ao carregar");
    } finally {
      if (g === geracao.current) {
        primeiraCarga.current = false;
        setCarregando(false);
      }
    }

    // Biblioteca de regras é estável durante a sessão da campanha; não
    // repetir esta leitura grande a cada mudança de filtro/página.
    if (!bibliotecaCarregada.current) {
      try {
        const { elementos, metadadosPoderes: poderes } = await api.obterVinculaveis(campaignId);
        if (g !== geracao.current) return;
        setBiblioteca(elementos);
        setMetadadosPoderes(poderes ?? []);
        bibliotecaCarregada.current = true;
      } catch {
        if (g === geracao.current) {
          setBiblioteca(null);
          setMetadadosPoderes([]);
        }
      }
    }
  }, [campaignId, verArquivados, buscaAplicada, filtroTipo, filtroStatus]);

  const carregarMaisPersonagens = useCallback(async () => {
    if (!cursorPersonagens || carregandoMaisPersonagens) return;
    const g = geracao.current;
    const cursor = cursorPersonagens;
    setCarregandoMaisPersonagens(true);
    try {
      const pagina = await api.listarPersonagens(campaignId, verArquivados, {
        q: buscaAplicada || undefined,
        tipo: filtroTipo || undefined,
        status: filtroStatus || undefined,
        limite: 100,
        cursor,
      });
      if (g !== geracao.current) return;
      setPersonagens((atuais) => {
        const ids = new Set(atuais.map((personagem) => personagem.id));
        return [...atuais, ...pagina.personagens.filter((personagem) => !ids.has(personagem.id))];
      });
      setCursorPersonagens(pagina.nextCursor);
    } catch (e) {
      if (g === geracao.current) setErro(e instanceof Error ? e.message : "Erro ao carregar mais personagens");
    } finally {
      if (g === geracao.current) setCarregandoMaisPersonagens(false);
    }
  }, [campaignId, verArquivados, buscaAplicada, filtroTipo, filtroStatus, cursorPersonagens, carregandoMaisPersonagens]);

  const abrirXpLote = async () => {
    // A trava síncrona evita dois pedidos sem desabilitar o botão que
    // originou a abertura: desabilitá-lo faz o navegador perder o foco,
    // impedindo o Modal de restaurá-lo corretamente ao fechar.
    if (preparandoXpLoteRef.current) return;
    preparandoXpLoteRef.current = true;
    setCarregandoXpLote(true);
    setErro(null);
    try {
      const todos: PersonagemResumo[] = [];
      let cursor: string | undefined;
      const cursoresVisitados = new Set<string>();
      while (true) {
        const pagina = await api.listarPersonagens(campaignId, false, {
          limite: 500, ...(cursor ? { cursor } : {}),
        });
        todos.push(...pagina.personagens);
        const proximo = pagina.nextCursor ?? undefined;
        if (!proximo) break;
        if (cursoresVisitados.has(proximo) || proximo === cursor) {
          throw new Error("Paginação de personagens repetiu um cursor.");
        }
        cursoresVisitados.add(proximo);
        cursor = proximo;
      }
      setPersonagensXpLote(todos);
      setXpLoteAberto(true);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao preparar personagens para XP em lote");
    } finally {
      preparandoXpLoteRef.current = false;
      setCarregandoXpLote(false);
    }
  };

  useEffect(() => { void carregar(); }, [carregar]);

  // Invalidação por evento + resync na reconexão via hook único.
  useSincronizacaoCampanha(
    ["personagens:atualizados", "fichas:atualizadas", "regras:atualizadas"],
    (evento) => {
      // A biblioteca é cacheada entre filtros, mas precisa ser renovada
      // quando regras mudam ou após reconexão (eventos podem ter sido perdidos).
      if (evento === "regras:atualizadas" || evento === "reconexao") {
        bibliotecaCarregada.current = false;
      }
      void carregar();
    },
  );

  useEffect(() => {
    const socket = getSocket();
    socket.emit("entrar-campanha", campaignId, () => undefined);
    return () => { socket.emit("sair-campanha", campaignId); };
  }, [campaignId]);

  const abrir = async (id: string) => {
    const epoch = ++selecaoEpochRef.current;
    setAbrirEditando(false);
    try {
      const detalhe = await api.obterPersonagem(id);
      if (selecaoEpochRef.current === epoch) setSelecionado(detalhe);
    } catch (e) {
      if (selecaoEpochRef.current === epoch) {
        setErro(e instanceof Error ? e.message : "Erro ao abrir personagem");
      }
    }
  };

  // Publica um detalhe como seleção corrente participando do protocolo
  // de epoch: invalida GETs/ações de ficha em voo. Usado pela criação —
  // sem isso, um obterPersonagem antigo que resolve depois sobrescreve
  // a ficha recém-criada (e ainda em edição) — corrida #403.
  const selecionarDetalhe = (detalhe: PersonagemDetalhe) => {
    selecaoEpochRef.current += 1;
    setSelecionado(detalhe);
  };

  const modelosPublicados = modelos.filter((m) => m.isActive && m.versaoAtual?.publishedAt);

  // Busca e filtro de status — somente sobre a lista já autorizada
  // (ativos OU arquivados, nunca misturados: o backend já separa).
  const q = busca.trim().toLowerCase();
  const temFiltrosAtivos = Boolean(q || filtroStatus || filtroTipo);
  const visiveis = personagens.filter((p) =>
    (!filtroStatus || p.status === filtroStatus) &&
    (!filtroTipo || (filtroTipo === "npc" ? p.isNpc === true : p.isNpc !== true)) &&
    (!q || p.name.toLowerCase().includes(q) || (p.displayName ?? "").toLowerCase().includes(q) || (p.dono ?? "").toLowerCase().includes(q))
  );

  if (selecionado) {
    return (
      <PersonagemDetalheView
        key={selecionado.personagem.id}
        detalhe={selecionado}
        souMestre={souMestre}
        iniciarEmEdicao={abrirEditando}
        biblioteca={biblioteca}
        metadadosPoderes={metadadosPoderes}
        campaignId={campaignId}
        aoVoltar={async () => {
          // Invalida qualquer GET de atualização iniciado pela ficha que
          // está sendo fechada antes de voltar à lista.
          selecaoEpochRef.current += 1;
          setAbrirEditando(false);
          setSelecionado(null);
          await carregar();
        }}
        aoSalvar={async (nome, data, status) => {
          const epoch = selecaoEpochRef.current;
          const characterId = selecionado.personagem.id;
          // BUG_0002: envia o updatedAt carregado — fichas com níveis
          // financiados por XP exigem base atual para aceitar escrita.
          const atualizado = await api.atualizarPersonagem(characterId, {
            name: nome, data, status,
            baseUpdatedAt: selecionado.personagem.updatedAt,
          });
          if (selecaoEpochRef.current === epoch) setSelecionado(atualizado);
          await carregar();
        }}
        aoRecarregar={async () => {
          const epoch = selecaoEpochRef.current;
          const characterId = selecionado.personagem.id;
          const atualizado = await api.obterPersonagem(characterId);
          // Uma confirmação tardia só atualiza a ficha que iniciou a ação.
          // Se houve saída e reabertura (inclusive do mesmo personagem),
          // o novo detalhe permanece intacto.
          if (selecaoEpochRef.current === epoch) setSelecionado(atualizado);
          await carregar();
        }}
      />
    );
  }

  return (
    <>
      <section className="cartao">
        <div className="linha-entre">
          <h2>Personagens{verArquivados ? " arquivados" : ""}</h2>
          <div className="linha">
            {souMestre && (
              <>
                <button className="secundario" onClick={() => {
                  setFiltroStatus("");
                  setVerArquivados((v) => !v);
                }}>
                  {verArquivados ? "Ver ativos" : "Ver arquivados"}
                </button>
                {!verArquivados && (
                  <button className="secundario" aria-busy={carregandoXpLote}
                    onClick={() => void abrirXpLote()}>
                    {carregandoXpLote ? "Preparando XP…" : "XP em lote"}
                  </button>
                )}
              </>
            )}
            {!verArquivados && (
            <button onClick={() => setCriando((v) => !v)} disabled={modelosPublicados.length === 0}>
              {criando ? "Cancelar" : "Novo personagem"}
            </button>
            )}
          </div>
        </div>
        {erro && <EstadoErro aoTentarNovamente={carregar}>{erro}</EstadoErro>}
        {carregando && <EstadoCarregando>Carregando personagens…</EstadoCarregando>}
        {modelosPublicados.length === 0 && (
          <p className="meta">Nenhum modelo de ficha publicado. O mestre precisa criar e publicar uma ficha primeiro.</p>
        )}
        {criando && modelosPublicados.length > 0 && (
          <NovoPersonagem
            modelos={modelosPublicados}
            souMestre={souMestre === true}
            aoCriar={async (nome, templateVersionId, isNpc) => {
              const criado = await api.criarPersonagem(campaignId, { name: nome, templateVersionId, isNpc });
              setCriando(false);
              setAbrirEditando(true);
              selecionarDetalhe(criado);
            }}
            aoCancelar={() => setCriando(false)}
          />
        )}
      </section>

      {souMestre && !verArquivados && <LotesNpc campaignId={campaignId} />}

      <section className="cartao">
        <div className="linha filtros-lista">
          <input type="search" placeholder={verArquivados ? "Buscar arquivado…" : "Buscar personagem…"} aria-label="Buscar personagem" value={busca} onChange={(e) => setBusca(e.target.value)} />
          <select aria-label="Filtrar por status" value={filtroStatus} onChange={(e) => setFiltroStatus(e.target.value)}>
            <option value="">Todos os status</option>
            {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {souMestre && (
            <select aria-label="Filtrar por tipo" value={filtroTipo} onChange={(e) => setFiltroTipo(e.target.value === "jogador" || e.target.value === "npc" ? e.target.value : "")}>
              <option value="">Todos</option>
              <option value="jogador">Jogadores</option>
              <option value="npc">NPCs</option>
            </select>
          )}
        </div>
        {visiveis.length === 0 ? (
          <EstadoVazio icone={temFiltrosAtivos ? "vazio-busca" : "vazio-lista"}>
            {temFiltrosAtivos
              ? "Nenhum personagem corresponde à busca."
              : (verArquivados ? "Nenhum personagem arquivado." : "Nenhum personagem ainda.")}
          </EstadoVazio>
        ) : (
          <table className="tabela">
            <thead>
              <tr><th>Nome</th><th>Dono</th><th>Status</th><th>Atualizado</th></tr>
            </thead>
            <tbody>
              {visiveis.map((p) => (
                <tr key={p.id} className={`clicavel${p.status === "arquivado" ? " arquivado" : ""}`} onClick={() => void abrir(p.id)}>
                  <td><span className="linha"><AvatarRetrato retrato={p.retrato} nome={p.name} tamanho={30} />{p.name}{p.isNpc && <span className="badge badge-npc"> NPC</span>}</span></td>
                  <td>{p.displayName ?? p.dono}</td>
                  <td>
                    <span className={`badge badge-${p.status}`}>{STATUS_LABEL[p.status] ?? p.status}</span>
                    {p.status === "arquivado" && p.arquivadoDe && (
                      <span className="meta"> (era {STATUS_LABEL[p.arquivadoDe] ?? p.arquivadoDe})</span>
                    )}
                  </td>
                  <td>{new Date(p.updatedAt).toLocaleString("pt-BR")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {cursorPersonagens && (
          <div className="linha-entre" aria-live="polite">
            <span className="meta">Mostrando {personagens.length} personagens.</span>
            <button type="button" className="secundario" disabled={carregandoMaisPersonagens}
              onClick={() => void carregarMaisPersonagens()}>
              {carregandoMaisPersonagens ? "Carregando personagens…" : "Carregar mais personagens"}
            </button>
          </div>
        )}
      </section>
      {xpLoteAberto && souMestre && (
        <XpLote campaignId={campaignId} personagens={personagensXpLote} nomes={new Map(personagensXpLote.map((p) => [p.id, p.name]))} aoFechar={() => setXpLoteAberto(false)} />
      )}
    </>
  );
}

function NovoPersonagem({ modelos, souMestre, aoCriar, aoCancelar }: {
  modelos: ModeloResumo[];
  souMestre: boolean;
  aoCriar: (nome: string, templateVersionId?: string, isNpc?: boolean) => Promise<void>;
  aoCancelar: () => void;
}) {
  const [nome, setNome] = useState("");
  const [modeloId, setModeloId] = useState("");
  const [isNpc, setIsNpc] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);

  const submeter = async (e: FormEvent) => {
    e.preventDefault();
    setEnviando(true);
    setErro(null);
    try {
      const modelo = modelos.find((m) => m.id === modeloId);
      await aoCriar(nome, modelo?.versaoAtual?.id, isNpc || undefined);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao criar");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <form className="formulario" onSubmit={submeter}>
      <div className="grade-2">
        <label>Nome do personagem<input value={nome} onChange={(e) => setNome(e.target.value)} required /></label>
        <label>Modelo de ficha
          <select value={modeloId} onChange={(e) => setModeloId(e.target.value)} required>
            <option value="">Escolher…</option>
            {modelos.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
      </div>
      {souMestre && (
        <label className="check">
          <input type="checkbox" checked={isNpc} onChange={(e) => setIsNpc(e.target.checked)} />
          NPC — personagem do mestre (inimigo, aliado ou figurante; nasce aprovado)
        </label>
      )}
      {erro && <p className="erro">{erro}</p>}
      <div className="linha">
        <button type="submit" disabled={enviando}>{enviando ? "Criando…" : "Criar e preencher"}</button>
        <button type="button" className="secundario" onClick={aoCancelar}>Cancelar</button>
      </div>
      <p className="meta">{isNpc ? "O NPC nasce como rascunho privado — você preenche a ficha e aprova quando concluir." : "O personagem será criado como rascunho — você pode salvar e continuar depois."}</p>
    </form>
  );
}

interface ErroValidacao {
  mensagem: string;
  campoId?: string;
  codigo?: string;
}

/** Interpreta as três formas de erro que o backend pode devolver:
 *  - { erros: [{campoId?, codigo, mensagem}] }  (motor de regras)
 *  - { campoId: mensagem, ... }               (validarFicha — mapa)
 *  - [{ campoId?, mensagem }]                (lista simples) */
function extrairErrosValidacao(detalhes: unknown): ErroValidacao[] {
  if (!detalhes || typeof detalhes !== "object") return [];
  const d = detalhes as Record<string, unknown>;
  if (Array.isArray(d.erros)) {
    return (d.erros as Record<string, unknown>[])
      .map((e) => ({
        mensagem: String(e.mensagem ?? e.erro ?? "Requisito não atendido"),
        campoId: typeof e.campoId === "string" ? e.campoId : undefined,
        codigo: typeof e.codigo === "string" ? e.codigo : undefined,
      }))
      .filter((e) => e.mensagem);
  }
  if (Array.isArray(detalhes)) {
    return (detalhes as Record<string, unknown>[])
      .map((e) => ({
        mensagem: String(e.mensagem ?? "Dado inválido"),
        campoId: typeof e.campoId === "string" ? e.campoId : undefined,
      }))
      .filter((e) => e.mensagem);
  }
  // Shape {campoId, codigo} sem mensagem — ex.: PATCH 400
  // campo_obrigatorio ("não pode ser esvaziado"). Sem este ramo o fallback
  // abaixo exporia UUID/código interno como "mensagem" ao usuário.
  const chaves = Object.keys(d);
  if (chaves.every((k) => k === "campoId" || k === "codigo" || k === "mensagem")
    && typeof d.campoId === "string" && typeof d.codigo === "string") {
    return [{
      campoId: d.campoId,
      codigo: d.codigo,
      mensagem: typeof d.mensagem === "string" && d.mensagem
        ? d.mensagem
        : d.codigo === "campo_obrigatorio"
          ? "O campo obrigatório não pode ser esvaziado."
          : "Valor inválido para este campo.",
    }];
  }
  // mapa campoId -> mensagem (validarFicha). Todas as chaves são preservadas:
  // "erros" e "pontos" podem ser IDs legítimos de campos do modelo.
  return Object.entries(d).map(([campoId, v]) => ({ campoId, mensagem: String(v) }));
}

function PersonagemDetalheView({ detalhe, souMestre, iniciarEmEdicao, biblioteca, metadadosPoderes, campaignId, aoVoltar, aoSalvar, aoRecarregar }: {
  detalhe: PersonagemDetalhe;
  souMestre: boolean;
  /** Issue #132: true só na abertura pós-criação — ficha já nasce em
   *  edição. Reaberturas/recargas voltam à visualização normal. */
  iniciarEmEdicao?: boolean;
  biblioteca: Record<string, ElementoVinculavel[]> | null;
  metadadosPoderes: MetadadoPoder[];
  campaignId: string;
  aoVoltar: () => Promise<void>;
  aoSalvar: (nome: string, data: Record<string, unknown>, status?: string) => Promise<void>;
  aoRecarregar: () => Promise<void>;
}) {
  const { personagem, ficha } = detalhe;
  const estrutura = ficha?.estrutura ?? null;
  const inicial = ficha?.campos ?? {};
  const { valores, setValores, aoMudar } = useFichaValores(inicial as Record<string, unknown>);
  // P1 (auditoria): quando o detalhe recarregado traz versão nova do
  // servidor (pós-409, "Atualizar", retorno de operação), o formulário
  // passa a editar sobre o estado atual — nunca envia valores velhos
  // com token baseUpdatedAt novo. Rascunho divergente é substituído de
  // forma VISÍVEL (aviso abaixo), não silenciosa.
  const versaoServidor = personagem.updatedAt ?? "";
  const valoresRef = useRef(valores);
  valoresRef.current = valores;
  const inicialRef = useRef(inicial);
  const versaoRef = useRef(versaoServidor);
  useEffect(() => {
    if (versaoServidor === versaoRef.current) return;
    versaoRef.current = versaoServidor;
    const anterior = inicialRef.current;
    inicialRef.current = inicial;
    const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const tinhaRascunho = !igual(valoresRef.current, anterior) && !igual(valoresRef.current, inicial);
    setValores(inicial as Record<string, unknown>);
    if (tinhaRascunho) {
      setMsg("A ficha foi alterada no servidor — o formulário foi sincronizado com a versão atual. Revise antes de salvar.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [versaoServidor]);
  const [nome, setNome] = useState(personagem.name);
  const [editando, setEditando] = useState(iniciarEmEdicao === true);
  const [sincronizandoPoder, setSincronizandoPoder] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [errosValidacao, setErrosValidacao] = useState<ErroValidacao[] | null>(null);
  const [confirmando, setConfirmando] = useState<"excluir" | "arquivar" | "restaurar" | null>(null);
  const [retratoModal, setRetratoModal] = useState(false);
  const [operando, setOperando] = useState(false);
  // Pontos de entrada 1.1.0 fora da ficha: Equipamento/Armazém e Internet.
  // Módulos independentes — abrir um não fecha o Patrimônio legado.
  const [modulo, setModulo] = useState<"equipamento" | "internet" | "civil" | null>(null);
  // Atalho LOJA-B: o Armazém sinaliza o item; a Internet abre a aba
  // "Vender" já com ele pré-selecionado (a operação financeira mora lá).
  const [itemVendaPendente, setItemVendaPendente] = useState<ItemInventario | null>(null);
  const alternarModulo = (m: "equipamento" | "internet" | "civil") => {
    const proximo = modulo === m ? null : m;
    setModulo(proximo);
    if (proximo !== "internet") setItemVendaPendente(null);
  };

  // UX-2 (#132): índice de seções da ficha — mobile-only via CSS.
  // A ficha mede ~3 telas em 390px; o índice leva direto a cada
  // região sem rolagem longa. O offset `top` acompanha a altura real
  // do header .topo (que quebra linha no mobile) via ResizeObserver.
  const [topoAltura, setTopoAltura] = useState(0);
  useEffect(() => {
    const topo = document.querySelector("header.topo");
    if (!topo) return;
    const medir = () => setTopoAltura(topo.getBoundingClientRect().height);
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(topo);
    return () => ro.disconnect();
  }, []);
  const irParaSecao = (id: string) => {
    const el = document.getElementById(id);
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
    // Mesmo padrão do A4 (#secao-patrimonio): foco SR sem re-scroll.
    requestAnimationFrame(() => el?.focus({ preventScroll: true }));
  };

  const arquivado = personagem.status === "arquivado";
  // Ficha aprovada/bloqueada/arquivada fica trancada para o jogador até o
  // mestre reabrir/restaurar; o mestre edita tudo que não está arquivado.
  // NPC nunca é editável por quem não é o dono (jogador que apenas LÊ a
  // ficha revelada não pode editar nem em status "reaberta" — o backend
  // também rejeita, mas a UI não deve nem oferecer o botão).
  const podeEditar = !arquivado && (souMestre ||
    (personagem.isNpc !== true && personagem.ehEu === true &&
      personagem.status !== "bloqueada" && personagem.status !== "aprovada"));
  // Exclusão: mestre sempre; jogador só o próprio personagem em status editável.
  const podeExcluir = souMestre || (personagem.ehEu === true && STATUS_EXCLUIVEIS.has(personagem.status));
  // Retrato: metadado do personagem — mestre sempre; dono do próprio
  // personagem (NPC só pelo mestre); arquivado é somente leitura.
  const podeMudarRetrato = !arquivado && (souMestre || (personagem.ehEu === true && personagem.isNpc !== true));
  // Invariante defensiva (INTERMEDIÁRIO #403 P3): o modo edição só é
  // efetivo quando a ficha é editável — um caller futuro não pode
  // violar "editando ⇒ podeEditar" via iniciarEmEdicao.
  const emEdicao = editando && podeEditar;
  const estruturaVazia = !estrutura || estrutura.secoes.length === 0;

  const executarOperacao = async () => {
    if (!confirmando) return;
    setOperando(true);
    setErro(null);
    setMsg(null);
    try {
      if (confirmando === "excluir") {
        await api.excluirPersonagem(personagem.id);
        await aoVoltar(); // personagem sumiu — volta à lista
        return;
      }
      if (confirmando === "arquivar") {
        await api.arquivarPersonagem(personagem.id);
        setConfirmando(null);
        await aoVoltar();
        return;
      }
      await api.desarquivarPersonagem(personagem.id);
      setConfirmando(null);
      await aoRecarregar();
    } catch (e) {
      // 409 (histórico) ou 403: mantém o personagem e mostra o motivo.
      setErro(e instanceof Error ? e.message : "Erro na operação");
      setConfirmando(null);
    } finally {
      setOperando(false);
    }
  };

  const salvar = async (status?: string) => {
    setSalvando(true);
    setErro(null);
    setMsg(null);
    setErrosValidacao(null);
    try {
      await aoSalvar(nome, valores, status);
      setMsg(status === "aguardando_aprovacao" ? "Ficha enviada para aprovação." : "Ficha salva.");
      setEditando(false);
    } catch (e) {
      // BUG_0002: conflito de base (ficha mudou no servidor, ex.: compra
      // de XP) — sincroniza explicitamente em vez de perder a edição em
      // silêncio. Tratado ANTES do parser de validação: o `detalhes` do
      // 409 não é um mapa de erros de campo.
      if (e instanceof ApiError && e.status === 409) {
        setErro(e.message);
        void aoRecarregar();
      } else {
        const estruturados = extrairErrosValidacao(e instanceof ApiError ? e.detalhes : undefined);
        if (estruturados.length > 0) {
          // Painel persistente com TODOS os motivos — dados preenchidos
          // permanecem intactos para correção e nova tentativa.
          setErrosValidacao(estruturados);
          setErro("Não foi possível salvar o personagem. Existem requisitos que precisam ser corrigidos.");
        } else {
          setErro(e instanceof Error ? e.message : "Erro ao salvar");
        }
      }
    } finally {
      setSalvando(false);
    }
  };

  // Rótulo do campo para localizar o erro dentro da ficha.
  const rotuloCampo = (campoId?: string) => {
    if (!campoId || !estrutura) return null;
    for (const s of estrutura.secoes) {
      const c = [...s.campos, ...estrutura.secoes.filter((x) => x.parentId === s.id).flatMap((x) => x.campos)].find((x) => x.id === campoId);
      if (c) return c.label;
    }
    return null;
  };
  const irParaCampo = (campoId?: string) => {
    if (!campoId) return;
    const el = document.getElementById(`ficha-campo-${campoId}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    el?.classList.add("campo-pulso");
    setTimeout(() => el?.classList.remove("campo-pulso"), 1600);
  };

  return (
    <>
      <section className="cartao">
        <div className="linha-entre">
          <div className="linha">
            <AvatarRetrato retrato={personagem.retrato} nome={personagem.name} tamanho={64} />
            <div>
            <h2>{personagem.name}{personagem.isNpc && <span className="badge badge-npc"> NPC</span>}{personagem.isNpc && <span className={`badge ${personagem.npcRevelado ? "badge-aprovada" : "badge-bloqueada"}`}>{personagem.npcRevelado ? " ficha visível" : " ficha oculta"}</span>}</h2>
            <p className="meta ficha-dono">
              Jogador: <strong>{personagem.isNpc ? "Mestre (NPC)" : (personagem.donoNome ?? "—")}</strong>
              {" · "}
              <span className={`badge badge-${personagem.status}`}>{STATUS_LABEL[personagem.status] ?? personagem.status}</span>
              {ficha?.pontosBonus?.selado && <span className="badge badge-selo" title="Os pontos desta ficha estão selados — só o mestre pode alterá-los"> pontos selados</span>}
            </p>
            </div>
          </div>
          <div className="linha">
            {podeMudarRetrato && !emEdicao && (
              <button className="secundario" onClick={() => setRetratoModal(true)}>Alterar retrato</button>
            )}
            <button className="secundario" onClick={() => void aoVoltar()}>Voltar</button>
          </div>
        </div>
        {souMestre && emEdicao && (
          <label>Nome do personagem<input value={nome} onChange={(e) => setNome(e.target.value)} /></label>
        )}
        {!emEdicao && souMestre && <p className="meta">Nome do personagem: {personagem.name}</p>}
        {erro && <p className="erro">{erro}</p>}
        {msg && <p className="online">{msg}</p>}
        <div className="linha">
          {!emEdicao && podeEditar && <button disabled={sincronizandoPoder} onClick={() => { setErrosValidacao(null); setErro(null); setEditando(true); }}>{sincronizandoPoder ? "Sincronizando ficha…" : "Editar ficha"}</button>}
          {emEdicao && (
            <>
              <button onClick={() => void salvar()} disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</button>
              {!souMestre && <button className="secundario" onClick={() => void salvar("aguardando_aprovacao")} disabled={salvando}>Enviar para aprovação</button>}
              <button className="secundario" onClick={() => { setEditando(false); setValores(inicial as Record<string, unknown>); setNome(personagem.name); setErrosValidacao(null); setErro(null); }}>Cancelar</button>
            </>
          )}
          {souMestre && !emEdicao && !arquivado && (
            <>
              {personagem.status !== "aprovada" && <button onClick={() => void salvar("aprovada")}>Aprovar</button>}
              {personagem.status === "aprovada" && <button className="secundario" onClick={() => void salvar("reaberta")}>Reabrir</button>}
              {personagem.status !== "devolvida" && personagem.status !== "aprovada" && <button className="secundario" onClick={() => void salvar("devolvida")}>Devolver</button>}
              {personagem.status !== "bloqueada" ? (
                <button className="perigo" onClick={() => void salvar("bloqueada")}>Bloquear</button>
              ) : (
                <button className="secundario" onClick={() => void salvar("rascunho")}>Desbloquear</button>
              )}
              <button className="secundario" onClick={() => setConfirmando("arquivar")}>Arquivar</button>
            </>
          )}
          {souMestre && !emEdicao && arquivado && (
            <button className="secundario" onClick={() => setConfirmando("restaurar")}>Restaurar</button>
          )}
          {souMestre && personagem.isNpc && !emEdicao && personagem.status !== "rascunho" && (
            <button
              className="secundario"
              disabled={operando}
              title="Define se os jogadores podem ler a ficha deste NPC (somente campos públicos)"
              onClick={async () => {
                setOperando(true); setErro(null); setMsg(null);
                try {
                  await api.definirNpcVisibilidade(personagem.id, !personagem.npcRevelado);
                  await aoRecarregar();
                } catch (e) {
                  setErro(e instanceof Error ? e.message : "Erro ao alterar visibilidade");
                } finally {
                  setOperando(false);
                }
              }}
            >{personagem.npcRevelado ? "Ocultar ficha dos jogadores" : "Exibir ficha para jogadores"}</button>
          )}
          {souMestre && personagem.isNpc && !emEdicao && personagem.status === "rascunho" && (
            <p className="meta">NPC em rascunho — privado até a aprovação. A visibilidade para jogadores só pode ser definida depois de aprovar.</p>
          )}
          {!emEdicao && podeExcluir && (
            <button className="perigo" onClick={() => setConfirmando("excluir")}>Excluir</button>
          )}
        </div>
        {arquivado && (
          <p className="meta">Personagem arquivado{personagem.arquivadoDe ? ` (era ${STATUS_LABEL[personagem.arquivadoDe] ?? personagem.arquivadoDe})` : ""} — ficha, inventário e histórico preservados, somente leitura.</p>
        )}
      </section>

      {/* UX-2 (#132): índice da ficha — visível só em ≤640px via CSS.
          Só monta quando há regiões navegáveis (dono/mestre); leitor de
          NPC revelado vê apenas Ficha+header e não precisa de índice. */}
      {(souMestre || personagem.ehEu === true) && (
        <nav className="ficha-indice" aria-label="Índice da ficha" style={{ top: topoAltura }}>
          <span className="ficha-indice-rotulo">Ir para:</span>
          <button type="button" className="secundario" onClick={() => irParaSecao("secao-ficha")}>Ficha</button>
          <button type="button" className="secundario" onClick={() => irParaSecao("secao-modulos")}>Módulos</button>
          <button type="button" className="secundario" onClick={() => irParaSecao("secao-patrimonio")}>Patrimônio</button>
          <button type="button" className="secundario" onClick={() => irParaSecao("secao-extrato")}>Extrato XP</button>
        </nav>
      )}

      {confirmando === "excluir" && (
        <ModalConfirmar
          titulo="Excluir personagem"
          mensagem={<>Esta ação excluirá definitivamente <strong>{personagem.name}</strong> e os dados exclusivos associados (ficha, inventário, equipamentos, veículos e contas). Registros históricos de testes ou movimentações financeiras impedem a exclusão. <strong>Esta ação não poderá ser desfeita.</strong></>}
          rotuloConfirmar="Excluir definitivamente"
          perigo
          ocupado={operando}
          aoConfirmar={() => void executarOperacao()}
          aoCancelar={() => setConfirmando(null)}
        />
      )}
      {confirmando === "arquivar" && (
        <ModalConfirmar
          titulo="Arquivar personagem"
          mensagem={<>Arquivar <strong>{personagem.name}</strong> o remove das listagens ativas, preservando integralmente ficha, inventário, veículos, anotações e histórico. O mestre pode restaurá-lo depois.</>}
          rotuloConfirmar="Arquivar"
          ocupado={operando}
          aoConfirmar={() => void executarOperacao()}
          aoCancelar={() => setConfirmando(null)}
        />
      )}
      {confirmando === "restaurar" && (
        <ModalConfirmar
          titulo="Restaurar personagem"
          mensagem={<>Restaurar <strong>{personagem.name}</strong> devolve-o à listagem ativa com o status anterior ao arquivamento.</>}
          rotuloConfirmar="Restaurar"
          ocupado={operando}
          aoConfirmar={() => void executarOperacao()}
          aoCancelar={() => setConfirmando(null)}
        />
      )}
      {retratoModal && (
        <ModalRetrato
          characterId={personagem.id}
          campaignId={campaignId}
          retratoAtual={personagem.retrato}
          nome={personagem.name}
          aoMudar={() => void aoRecarregar()}
          aoFechar={() => setRetratoModal(false)}
        />
      )}

      <section className="cartao ficha-cartao" id="secao-ficha" tabIndex={-1}>
        <h3>Ficha</h3>
        {ficha?.pontos?.habilitado && (
          <div className="pontos-resumo">
            {ficha.pontos.pools.map((pool) => (
              <span key={pool.id} className={`badge ${pool.saldo < 0 ? "badge-negativo" : ""}`}>
                {pool.nome}: {pool.saldo}/{pool.disponiveis} pts
                {pool.recebidos ? ` (+${pool.recebidos} transf.)` : ""}
                {pool.cedidos ? ` (-${pool.cedidos} transf.)` : ""}
              </span>
            ))}
            {ficha.pontos.transferencias?.map((t, i) => (
              <span key={i} className="tag">{t.de} → {t.para}: {t.pontos} pts</span>
            ))}
          </div>
        )}
        {souMestre && ficha && (
          <PainelPontosMestre ficha={ficha} characterId={personagem.id} aoMudar={aoRecarregar} somenteLeitura={arquivado} />
        )}
        {ficha?.validacao && !ficha.validacao.ok && ficha.validacao.erros.length > 0 && (
          <div className="caixa-validacao erro">
            <p><strong>Pendências das regras da campanha:</strong></p>
            <ul>
              {ficha.validacao.erros.map((e, i) => <li key={i}>{e.mensagem}</li>)}
            </ul>
          </div>
        )}
        {errosValidacao && errosValidacao.length > 0 && (
          <div className="caixa-validacao erro erros-salvamento" role="alert">
            <p><strong>Não foi possível salvar — corrija os itens abaixo:</strong></p>
            <ul>
              {errosValidacao.map((e, i) => (
                <li key={i}>
                  {rotuloCampo(e.campoId) && <strong>{rotuloCampo(e.campoId)}: </strong>}
                  {e.mensagem}
                  {e.campoId && estrutura?.secoes.some((s) => [...s.campos, ...estrutura.secoes.filter((x) => x.parentId === s.id).flatMap((x) => x.campos)].some((c) => c.id === e.campoId)) && (
                    <button type="button" className="mini" onClick={() => irParaCampo(e.campoId)}> ir para o campo</button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {estruturaVazia && <p className="meta">Esta ficha ainda não possui campos configurados.</p>}
        {ficha?.vida && (
          <Vida vidaInicial={ficha.vida} characterId={personagem.id} aoErro={setErro} somenteLeitura={arquivado} />
        )}
        {personagem.contadoresMortes && (
          <p className="meta contadores-mortes">
            Mortes — Humano {personagem.contadoresMortes.H} · Meta-humano {personagem.contadoresMortes.MH} · Vampiro {personagem.contadoresMortes.V} · Lobisomem {personagem.contadoresMortes.L}
          </p>
        )}
        {estrutura && !estruturaVazia && (
          <FichaForm
            estrutura={estrutura}
            valores={valores}
            calculados={ficha?.calculados}
            somenteLeitura={!emEdicao}
            aoMudar={emEdicao ? aoMudar : undefined}
            biblioteca={biblioteca ?? undefined}
            metadadosPoderes={metadadosPoderes}
            personagemId={personagem.id}
            pontosInicial={ficha?.pontos}
            poderesCfg={ficha?.poderes ?? null}
            permissoesNatureza={ficha?.permissoesNatureza}
            carteiras={ficha?.carteiras}
            ehMestre={souMestre}
            podeLerSangue={souMestre || personagem.ehEu === true}
            podeAtivarPoder={personagem.ehEu === true && !arquivado && !emEdicao}
            aoAtualizarPersonagem={aoRecarregar}
            aoMudarAtivacaoPoder={setSincronizandoPoder}
            campaignId={campaignId}
            camposComErro={new Set(errosValidacao?.map((e) => e.campoId).filter((x): x is string => !!x) ?? [])}
          />
        )}
      </section>

      {/* Pontos de entrada independentes da ficha (1.1.0): Equipamento/
          Armazém e Internet. Mesmo recorte de audiência do Patrimônio —
          dono do personagem ou mestre. Internet não aparece em
          arquivado (patrimônio congelado, sem comércio). */}
      {(souMestre || personagem.ehEu === true) && (
        <section className="cartao" id="secao-modulos" tabIndex={-1}>
          <div className="linha" role="group" aria-label="Módulos do personagem">
            <button
              className={modulo === "equipamento" ? "ativo" : "secundario"}
              aria-pressed={modulo === "equipamento"}
              onClick={() => alternarModulo("equipamento")}
            >Equipamento/Armazém</button>
            {!arquivado && (
              <button
                className={modulo === "internet" ? "ativo" : "secundario"}
                aria-pressed={modulo === "internet"}
                onClick={() => alternarModulo("internet")}
              >Internet</button>
            )}
            <button
              className={modulo === "civil" ? "ativo" : "secundario"}
              aria-pressed={modulo === "civil"}
              onClick={() => alternarModulo("civil")}
            >Registro Civil</button>
          </div>
        </section>
      )}
      {modulo === "equipamento" && (souMestre || personagem.ehEu === true) && (
        <EquipamentoArmazem
          characterId={personagem.id}
          campaignId={campaignId}
          aoVenderItem={(item) => { setItemVendaPendente(item); setModulo("internet"); }}
        />
      )}
      {modulo === "internet" && !arquivado && (souMestre || personagem.ehEu === true) && (
        <Internet
          characterId={personagem.id}
          campaignId={campaignId}
          souMestre={souMestre}
          itemInicial={itemVendaPendente}
          aoItemConsumido={() => setItemVendaPendente(null)}
        />
      )}
      {/* Registro Civil (1.1.3 F2): documento institucional — módulo
          independente da ficha, mesmo recorte de audiência. NPC sem
          dono não monta (gate ehEu||souMestre); arquivado/falecido
          viram somente leitura dentro do componente. */}
      {modulo === "civil" && (souMestre || personagem.ehEu === true) && (
        <Civil
          characterId={personagem.id}
          campaignId={campaignId}
          souMestre={souMestre}
          ehEu={personagem.ehEu === true}
          somenteLeitura={arquivado}
        />
      )}

      {/* Patrimônio só para mestre/dono: leitor de NPC revelado não é
          dono — montar o componente dispararia consultas 403 desnecessárias. */}
      {(souMestre || personagem.ehEu === true) && modulo === null && (
        <Patrimonio
          characterId={personagem.id}
          campaignId={campaignId}
          souMestre={souMestre}
          somenteLeitura={arquivado}
          pausado={modulo === "internet"}
        />
      )}

      {/* Extrato de XP: somente mestre/dono — mesmo recorte do backend
          (GET /progressao). Leitor de NPC revelado não é dono e não vê. */}
      {(souMestre || personagem.ehEu === true) && (
        <div id="secao-extrato" tabIndex={-1}>
          <ExtratoXp characterId={personagem.id} />
        </div>
      )}
    </>
  );
}

/** Painel do mestre: concede/remove o bônus individual de pontos
 *  (__pontos) com motivo — funciona mesmo com a ficha selada. */
function PainelPontosMestre({ ficha, characterId, aoMudar, somenteLeitura = false }: {
  ficha: NonNullable<PersonagemDetalhe["ficha"]>;
  characterId: string;
  aoMudar: () => Promise<void>;
  /** Arquivado: saldo e histórico continuam visíveis; só os controles somem. */
  somenteLeitura?: boolean;
}) {
  const pb = ficha.pontosBonus;
  const [acao, setAcao] = useState<"conceder" | "remover">("conceder");
  const [quantidade, setQuantidade] = useState("1");
  const [motivo, setMotivo] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const q = Number(quantidade);
    if (!Number.isInteger(q) || q < 1) { setErro("Quantidade deve ser um inteiro positivo"); return; }
    if (!motivo.trim()) { setErro("Informe o motivo"); return; }
    setEnviando(true);
    setErro(null);
    setMsg(null);
    try {
      await api.adminPontos(characterId, { acao, quantidade: q, motivo: motivo.trim() });
      setMsg(acao === "conceder" ? `+${q} pontos concedidos.` : `−${q} pontos removidos.`);
      setMotivo("");
      await aoMudar();
    } catch (err2) {
      setErro(err2 instanceof Error ? err2.message : "Erro ao alterar pontos");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="painel-pontos">
      <p className="meta">
        Bônus do mestre: <strong>{pb?.bonus ?? 0}</strong> pts
        {pb?.selado && " · pontos selados (jogador não altera)"}
      </p>
      {pb?.historico && pb.historico.length > 0 && (
        <ul className="historico-pontos">
          {pb.historico.slice(-5).reverse().map((h, i) => (
            <li key={i} className="meta">
              {h.quantidade > 0 ? "+" : ""}{h.quantidade} — {h.motivo} ({h.autorNome ?? "?"}, {new Date(h.em).toLocaleDateString("pt-BR")})
            </li>
          ))}
        </ul>
      )}
      {!somenteLeitura && (
      <form className="linha" onSubmit={enviar}>
        <select aria-label="Ação de pontos" value={acao} onChange={(e) => setAcao(e.target.value as "conceder" | "remover")}>
          <option value="conceder">Conceder</option>
          <option value="remover">Remover</option>
        </select>
        <input type="number" aria-label="Quantidade de pontos" min={1} value={quantidade} onChange={(e) => setQuantidade(e.target.value)} style={{ width: "5rem" }} required />
        <input type="text" placeholder="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} required style={{ flex: 1 }} />
        <button type="submit" disabled={enviando}>{enviando ? "…" : "Aplicar"}</button>
      </form>
      )}
      {erro && <p className="erro">{erro}</p>}
      {msg && <p className="online">{msg}</p>}
    </div>
  );
}
