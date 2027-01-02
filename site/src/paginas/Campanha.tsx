import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api, type CampanhaResumo, type Convite, type Membro, type PermissoesMembro } from "../api";
import { getSocket } from "../socket";
import { IndicadorConexao } from "../ConexaoSocket";
import { useSincronizacaoCampanha, registrarSyncOk } from "../useSincronizacao";
import { statusLabel } from "./Campanhas";
import { ModalConfirmar } from "../Modal";
import ModelosFicha from "./ModelosFicha";
import Personagens from "./Personagens";
import Regras from "./Regras";
import Mesa from "./Mesa";
import Diario from "./Diario";
import Historico from "./Historico";
import Arquivos from "./Arquivos";
import Orgaos from "./Orgaos";
import RelogioMundo from "../RelogioMundo";
import TerritorioPagina from "./Territorio";
import Lugares from "./Lugares";
import Instituicoes from "./Instituicoes";
import MapaCampanha from "./MapaCampanha";
import Trabalho from "./Trabalho";
import XpRecompensas from "./XpRecompensas";

import InstalacoesExperimentais from "./InstalacoesExperimentais";
import type { NomeIconeInterface } from "../IconeInterface";
import EstadoVazio from "../EstadoVazio";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";

const STATUS_OPCOES = [
  ["preparacao", "Em preparação"],
  ["andamento", "Em andamento"],
  ["pausada", "Pausada"],
  ["concluida", "Concluída"],
  ["arquivada", "Arquivada"],
] as const;

const PAPEL_LABEL: Record<string, string> = { mestre: "Mestre", jogador: "Jogador", espectador: "Espectador" };
type Aba = "info" | "mesa" | "personagens" | "diario" | "historico" | "arquivos" | "orgaos" | "territorio" | "lugares" | "instituicoes" | "mapa" | "trabalho" | "fichas" | "regras" | "participantes" | "convites" | "instalacoes" | "xp";

export interface NavegacaoCampanha {
  abas: { id: string; rotulo: string; icone: NomeIconeInterface }[];
  ativa: string;
  selecionar: (id: string) => void;
}

// A aba Mesa tem ciclo próprio e não recebe marca do shell.

export default function Campanha({ id, aoVoltar, aoAtualizarNavegacao }: {
  id: string;
  aoVoltar: () => void;
  aoAtualizarNavegacao: (navegacao: NavegacaoCampanha | null) => void;
}) {
  const [campanha, setCampanha] = useState<CampanhaResumo | null>(null);
  const [membros, setMembros] = useState<Membro[]>([]);
  const [membrosCarregados, setMembrosCarregados] = useState(false);
  const [membrosCarregando, setMembrosCarregando] = useState(false);
  const [membrosErro, setMembrosErro] = useState(false);
  const [membrosOffset, setMembrosOffset] = useState(0);
  const [membrosTemMais, setMembrosTemMais] = useState(false);
  const [membrosMestresAtivos, setMembrosMestresAtivos] = useState(0);
  const [convites, setConvites] = useState<Convite[]>([]);
  const [convitesCarregados, setConvitesCarregados] = useState(false);
  const [convitesCarregando, setConvitesCarregando] = useState(false);
  const [convitesErro, setConvitesErro] = useState(false);
  const [aba, setAba] = useState<Aba>("info");
  const abaRef = useRef<Aba>("info");
  abaRef.current = aba;
  const [erro, setErro] = useState<string | null>(null);
  const [editando, setEditando] = useState(false);
  const [form, setForm] = useState({ name: "", description: "", system: "", status: "preparacao" });
  const [velocidadeCaminhada, setVelocidadeCaminhada] = useState("");
  const [salvandoTransporte, setSalvandoTransporte] = useState(false);
  // Evita que um resync iniciado pelo evento campanha:atualizada sobrescreva
  // um valor que o Mestre está editando localmente.
  const transporteEditadoRef = useRef(false);
  // Invalidates GETs that started before an edit/save, even after the PATCH clears dirty state.
  const transporteEdicaoVersaoRef = useRef(0);
  const [conviteCriado, setConviteCriado] = useState<{ code: string } | null>(null);
  const [conviteForm, setConviteForm] = useState({ role: "jogador", maxUses: "", expiresInHours: "", requiresApproval: false });
  const [confirmando, setConfirmando] = useState<{ m: Membro; acao: "remover" | "transferir" } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const souMestre = campanha?.meuPapel === "mestre";
  // Personagens exige mestre/jogador no backend (GET /characters → 403
  // para espectador): a aba e a página só existem para quem pode ler.
  const vePersonagens = campanha?.meuPapel !== "espectador";

  // A navegação desta campanha é publicada no Shell para ocupar a mesma
  // barra superior do menu global. As permissões e contagens continuam
  // derivadas da campanha carregada; o componente permanece dono da aba ativa.
  const abasVisiveis = useMemo(() => [
    { id: "info" as Aba, rotulo: "Informações", icone: "informacoes" as NomeIconeInterface },
    { id: "mesa" as Aba, rotulo: "Mesa", icone: "mesa" as NomeIconeInterface },
    ...(vePersonagens ? [{ id: "personagens" as Aba, rotulo: "Personagens", icone: "personagens" as NomeIconeInterface }] : []),
    { id: "diario" as Aba, rotulo: "Diário", icone: "diario" as NomeIconeInterface },
    { id: "historico" as Aba, rotulo: "Histórico", icone: "historico" as NomeIconeInterface },
    { id: "arquivos" as Aba, rotulo: "Arquivos", icone: "arquivos" as NomeIconeInterface },
    { id: "orgaos" as Aba, rotulo: "Órgãos", icone: "orgaos" as NomeIconeInterface },
    { id: "territorio" as Aba, rotulo: "Território", icone: "territorio" as NomeIconeInterface },
    { id: "lugares" as Aba, rotulo: "Lugares", icone: "territorio" as NomeIconeInterface },
    { id: "instituicoes" as Aba, rotulo: "Instituições", icone: "orgaos" as NomeIconeInterface },
    ...(vePersonagens ? [{ id: "mapa" as Aba, rotulo: "Mapa", icone: "territorio" as NomeIconeInterface }] : []),
    ...(vePersonagens ? [{ id: "trabalho" as Aba, rotulo: "Trabalho", icone: "trabalho" as NomeIconeInterface }] : []),
    ...(souMestre
      ? ([
          { id: "fichas" as Aba, rotulo: "Fichas", icone: "fichas" as NomeIconeInterface },
          { id: "regras" as Aba, rotulo: "Regras", icone: "regras" as NomeIconeInterface },
          { id: "participantes" as Aba, rotulo: "Participantes", icone: "participantes" as NomeIconeInterface },
          { id: "convites" as Aba, rotulo: "Convites", icone: "convites" as NomeIconeInterface },
          { id: "instalacoes" as Aba, rotulo: "Instalações", icone: "orgaos" as NomeIconeInterface },
          { id: "xp" as Aba, rotulo: "Recompensas XP", icone: "fichas" as NomeIconeInterface },
        ])
      : []),
  ], [vePersonagens, souMestre]);

  // Publica a lista autorizada na fase de layout: ao mudar o papel em tempo
  // real, o Shell não pode pintar um frame com seções que o novo papel não vê.
  useLayoutEffect(() => {
    if (!campanha) {
      aoAtualizarNavegacao(null);
      return;
    }
    const abaPublicada = abasVisiveis.some((item) => item.id === aba) ? aba : "info";
    if (abaPublicada !== aba) setAba(abaPublicada);
    aoAtualizarNavegacao({
      abas: abasVisiveis,
      ativa: abaPublicada,
      selecionar: (id) => {
        if (abasVisiveis.some((item) => item.id === id)) setAba(id as Aba);
      },
    });
  }, [campanha, abasVisiveis, aba, aoAtualizarNavegacao]);

  useEffect(() => () => aoAtualizarNavegacao(null), [aoAtualizarNavegacao]);

  const geracao = useRef(0);
  const membrosGeracao = useRef(0);
  const convitesGeracao = useRef(0);

  // A entrada da campanha carrega somente seus metadados. Participantes e
  // convites são consultados quando a respectiva aba é aberta.
  useEffect(() => {
    transporteEdicaoVersaoRef.current += 1;
    transporteEditadoRef.current = false;
  }, [id]);

  const carregar = useCallback(async () => {
    const g = ++geracao.current;
    const versaoTransporte = transporteEdicaoVersaoRef.current;
    try {
      const { campanha } = await api.obterCampanha(id);
      if (g !== geracao.current) return;
      setCampanha(campanha);
      setForm({
        name: campanha.name,
        description: campanha.description ?? "",
        system: campanha.system ?? "",
        status: campanha.status,
      });
      const settings = campanha.settings !== null && typeof campanha.settings === "object" && !Array.isArray(campanha.settings)
        ? campanha.settings as Record<string, unknown> : {};
      const transporte = settings.transporte !== null && typeof settings.transporte === "object" && !Array.isArray(settings.transporte)
        ? settings.transporte as Record<string, unknown> : {};
      const velocidade = transporte.velocidade_caminhada_kmh;
      if (versaoTransporte === transporteEdicaoVersaoRef.current && !transporteEditadoRef.current) {
        setVelocidadeCaminhada(typeof velocidade === "number" && Number.isFinite(velocidade) ? String(velocidade) : "");
      }
      setErro(null);
      registrarSyncOk(id, "info");
    } catch (e) {
      if (g === geracao.current) {
        setErro(e instanceof Error ? e.message : "Erro ao carregar campanha");
      }
    }
  }, [id]);

  const carregarMembros = useCallback(async (anexar = false) => {
    const offset = anexar ? membrosOffset : 0;
    const g = ++membrosGeracao.current;
    setMembrosCarregando(true);
    setMembrosErro(false);
    try {
      const resposta = await api.buscarMembros(id, { limite: 50, offset, excluirRemovidos: true });
      if (g !== membrosGeracao.current) return;
      setMembros((atuais) => {
        const base = anexar ? atuais : [];
        const ids = new Set(base.map((m) => m.membershipId));
        return [...base, ...resposta.membros.filter((m) => !ids.has(m.membershipId))];
      });
      setMembrosOffset(offset + resposta.membros.length);
      setMembrosTemMais(resposta.paginacao?.temMais === true);
      setMembrosMestresAtivos(resposta.paginacao?.mestresAtivos ?? 0);
      setMembrosCarregados(true);
      registrarSyncOk(id, "participantes");
    } catch {
      if (g === membrosGeracao.current) setMembrosErro(true);
    } finally {
      if (g === membrosGeracao.current) setMembrosCarregando(false);
    }
  }, [id, membrosOffset]);

  const carregarConvites = useCallback(async () => {
    const g = ++convitesGeracao.current;
    setConvitesCarregando(true);
    setConvitesErro(false);
    try {
      const { convites } = await api.listarConvites(id);
      if (g !== convitesGeracao.current) return;
      setConvites(convites);
      setConvitesCarregados(true);
      registrarSyncOk(id, "convites");
    } catch {
      if (g === convitesGeracao.current) setConvitesErro(true);
    } finally {
      if (g === convitesGeracao.current) setConvitesCarregando(false);
    }
  }, [id]);

  const invalidarExtras = useCallback(() => {
    membrosGeracao.current += 1;
    convitesGeracao.current += 1;
    // A lista e o cursor representam um snapshot anterior ao evento; não
    // mantenha linhas removidas/bloqueadas visíveis enquanto a página nova chega.
    setMembros([]);
    setMembrosOffset(0);
    setMembrosTemMais(false);
    setMembrosMestresAtivos(0);
    setMembrosCarregados(false);
    setMembrosCarregando(false);
    setMembrosErro(false);
    setConvites([]);
    setConvitesCarregados(false);
    setConvitesCarregando(false);
    setConvitesErro(false);
    void carregar();
  }, [carregar]);

  useEffect(() => {
    if (souMestre && aba === "participantes" && !membrosCarregados && !membrosCarregando && !membrosErro) {
      void carregarMembros(false);
    }
    if (souMestre && aba === "convites" && !convitesCarregados && !convitesCarregando && !convitesErro) {
      void carregarConvites();
    }
  }, [
    aba, souMestre, membrosCarregados, membrosCarregando, membrosErro, carregarMembros,
    convitesCarregados, convitesCarregando, convitesErro, carregarConvites,
  ]);

  // Invalidação por evento + resync na reconexão passam pelo hook único
  // (coalescência + connect → recarga). Aqui fica só o ciclo de vida da
  // room: entrar na conexão e a cada reconnect, sair no unmount.
  useSincronizacaoCampanha(["membros:atualizados", "campanha:atualizada"], invalidarExtras);

  useEffect(() => {
    void carregar();
    // Sincronização em tempo real: entra na room da campanha e recarrega em mudanças.
    // A sala pertence à conexão do socket — após uma reconexão é preciso entrar
    // de novo, senão os eventos desta campanha deixam de chegar. Na aba Mesa
    // a MesaView já reingressa nas rooms campanha:*/sessao:* a cada connect —
    // emitir aqui seria tráfego duplicado.
    const socket = getSocket();
    const entrar = () => {
      if (abaRef.current !== "mesa") socket.emit("entrar-campanha", id);
    };
    socket.emit("entrar-campanha", id);
    socket.on("connect", entrar);
    return () => {
      socket.off("connect", entrar);
      socket.emit("sair-campanha", id);
    };
  }, [id, carregar]);

  // Se a reconexão aconteceu na aba Mesa sem sessão aberta (MesaView não
  // montada → ninguém reingressou na room), a entrada acontece ao abrir
  // qualquer outra aba — as páginas já recarregam no mount de qualquer
  // forma, então nenhuma atualização se perde.
  const primeiraAba = useRef(true);
  useEffect(() => {
    if (primeiraAba.current) { primeiraAba.current = false; return; }
    if (aba !== "mesa") getSocket().emit("entrar-campanha", id);
  }, [aba, id]);

  const salvarEdicao = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await api.atualizarCampanha(id, {
        name: form.name,
        description: form.description,
        system: form.system,
        status: form.status,
      });
      setEditando(false);
      await carregar();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao salvar");
    }
  };

  const salvarTransporte = async (e: FormEvent) => {
    e.preventDefault();
    if (salvandoTransporte) return;
    const valor = velocidadeCaminhada.trim() === "" ? null : Number(velocidadeCaminhada);
    if (valor !== null && (!Number.isFinite(valor) || valor < 0.1 || valor > 30)) {
      setErro("A velocidade de caminhada deve estar entre 0,1 e 30 km/h.");
      return;
    }
    setSalvandoTransporte(true);
    try {
      const { campanha: atualizada } = await api.atualizarCampanha(id, {
        transporte: { velocidadeCaminhadaKmh: valor },
      });
      setCampanha((anterior) => anterior ? { ...anterior, settings: atualizada.settings, updatedAt: atualizada.updatedAt } : anterior);
      transporteEdicaoVersaoRef.current += 1;
      transporteEditadoRef.current = false;
      setVelocidadeCaminhada(valor === null ? "" : String(valor));
      setErro(null);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao salvar transporte");
    } finally {
      setSalvandoTransporte(false);
    }
  };

  const mudarMembro = async (m: Membro, dados: { role?: string; status?: string; permissions?: PermissoesMembro }) => {
    try {
      await api.atualizarMembro(id, m.membershipId, dados);
      await Promise.all([carregar(), carregarMembros(false)]);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao atualizar participante");
    }
  };

  const confirmarAcao = async () => {
    if (!confirmando || ocupado) return;
    const { m, acao } = confirmando;
    setOcupado(true);
    try {
      if (acao === "remover") await api.removerMembro(id, m.membershipId);
      else await api.transferirTitularidade(id, m.membershipId);
      setConfirmando(null);
      await Promise.all([carregar(), carregarMembros(false)]);
    } catch (err) {
      setErro(err instanceof Error ? err.message : acao === "remover" ? "Erro ao remover participante" : "Erro ao transferir titularidade");
    } finally {
      setOcupado(false);
    }
  };

  const criarConvite = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const { convite } = await api.criarConvite(id, {
        role: conviteForm.role,
        maxUses: conviteForm.maxUses ? Number(conviteForm.maxUses) : undefined,
        expiresInHours: conviteForm.expiresInHours ? Number(conviteForm.expiresInHours) : undefined,
        requiresApproval: conviteForm.requiresApproval,
      });
      setConviteCriado({ code: convite.code });
      await carregarConvites();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao criar convite");
    }
  };

  if (!campanha) {
    return <section className="cartao"><p>{erro ?? "Carregando…"}</p><button className="secundario" onClick={aoVoltar}>Voltar</button></section>;
  }

  const pendentes = membros.filter((m) => m.status === "pendente");

  // A tablist ARIA e a navegação por teclado são renderizadas no Shell,
  // mas cada painel continua no componente e aponta para a aba superior.

  return (
    <>
      <section className="cartao">
        <div className="linha-entre">
          <div>
            <h2>{campanha.name}</h2>
            <p className="meta">
              {campanha.system ? `Sistema: ${campanha.system} · ` : ""}
              {statusLabel(campanha.status)} · Você é {PAPEL_LABEL[campanha.meuPapel] ?? campanha.meuPapel}
              {" · "}<IndicadorConexao campaignId={id} tela={aba} />
            </p>
          </div>
        </div>
        {campanha.description && <p>{campanha.description}</p>}

        {/* Abas da campanha agora são publicadas pelo Shell na barra superior. */}
      </section>

      {aba === "mesa" && <div role="tabpanel" id="painel-mesa" aria-labelledby="aba-mesa"><Mesa campaignId={id} campanha={campanha} /></div>}
      {aba === "personagens" && vePersonagens && <div role="tabpanel" id="painel-personagens" aria-labelledby="aba-personagens"><Personagens campaignId={id} campanha={campanha} /></div>}
      {aba === "diario" && <div role="tabpanel" id="painel-diario" aria-labelledby="aba-diario"><Diario campaignId={id} campanha={campanha} /></div>}
      {aba === "historico" && <div role="tabpanel" id="painel-historico" aria-labelledby="aba-historico"><Historico campaignId={id} campanha={campanha} aoAtualizar={() => void carregar()} /></div>}
      {aba === "arquivos" && <div role="tabpanel" id="painel-arquivos" aria-labelledby="aba-arquivos"><Arquivos campaignId={id} campanha={campanha} /></div>}
      {aba === "orgaos" && <div role="tabpanel" id="painel-orgaos" aria-labelledby="aba-orgaos"><Orgaos campaignId={id} souMestre={souMestre} /></div>}
      {aba === "territorio" && <div role="tabpanel" id="painel-territorio" aria-labelledby="aba-territorio"><TerritorioPagina campaignId={id} souMestre={souMestre} /></div>}
      {aba === "lugares" && <div role="tabpanel" id="painel-lugares" aria-labelledby="aba-lugares"><Lugares campaignId={id} souMestre={souMestre} /></div>}
      {aba === "instituicoes" && <div role="tabpanel" id="painel-instituicoes" aria-labelledby="aba-instituicoes"><Instituicoes campaignId={id} souMestre={souMestre} /></div>}
      {aba === "mapa" && vePersonagens && <div role="tabpanel" id="painel-mapa" aria-labelledby="aba-mapa"><MapaCampanha campaignId={id} souMestre={!!souMestre} /></div>}
      {aba === "trabalho" && vePersonagens && <div role="tabpanel" id="painel-trabalho" aria-labelledby="aba-trabalho"><Trabalho campaignId={id} souMestre={souMestre} meuPapel={campanha.meuPapel} /></div>}
      {aba === "instalacoes" && souMestre && <div role="tabpanel" id="painel-instalacoes" aria-labelledby="aba-instalacoes"><InstalacoesExperimentais campaignId={id} /></div>}
      {aba === "fichas" && souMestre && <div role="tabpanel" id="painel-fichas" aria-labelledby="aba-fichas"><ModelosFicha campaignId={id} /></div>}
      {aba === "regras" && souMestre && <div role="tabpanel" id="painel-regras" aria-labelledby="aba-regras"><Regras campaignId={id} /></div>}
      {aba === "xp" && souMestre && <div role="tabpanel" id="painel-xp" aria-labelledby="aba-xp"><XpRecompensas campaignId={id} /></div>}

      {erro && <EstadoErro aoTentarNovamente={carregar}>{erro}</EstadoErro>}

      {aba === "info" && (
        <div role="tabpanel" id="painel-info" aria-labelledby="aba-info">
        {souMestre && <RelogioMundo campaignId={id} />}
        <section className="cartao">
          {!editando ? (
            <>
              <p><strong>Sistema:</strong> {campanha.system ?? "—"}</p>
              <p><strong>Status:</strong> {statusLabel(campanha.status)}</p>
              <p><strong>Descrição:</strong> {campanha.description ?? "—"}</p>
              {souMestre && <button onClick={() => setEditando(true)}>Editar campanha</button>}
            </>
          ) : (
            <form className="formulario" onSubmit={salvarEdicao}>
              <label>Nome<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} /></label>
              <label>Sistema de RPG<input value={form.system} onChange={(e) => setForm({ ...form, system: e.target.value })} /></label>
              <label>Status
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  {STATUS_OPCOES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              <label>Descrição<textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} /></label>
              <div className="linha">
                <button type="submit">Salvar</button>
                <button type="button" className="secundario" onClick={() => setEditando(false)}>Cancelar</button>
              </div>
            </form>
          )}
        </section>
        {souMestre && (
          <section className="cartao" aria-labelledby="config-transporte-titulo">
            <h3 id="config-transporte-titulo">Deslocamento cotidiano</h3>
            <p className="meta">Configure a velocidade média de caminhada usada quando o Mestre cadastrar distância física nas rotas do mapa. Deixe em branco para não oferecer caminhada automaticamente.</p>
            <form className="formulario" onSubmit={salvarTransporte}>
              <label>
                Velocidade de caminhada (km/h)
                <input
                  aria-label="Velocidade de caminhada em quilômetros por hora"
                  type="number" min="0.1" max="30" step="0.1"
                  value={velocidadeCaminhada}
                  onChange={(e) => {
                    transporteEdicaoVersaoRef.current += 1;
                    transporteEditadoRef.current = true;
                    setVelocidadeCaminhada(e.target.value);
                  }}
                  placeholder="Não configurada"
                />
              </label>
              <div className="linha">
                <button type="submit" disabled={salvandoTransporte}>
                  {salvandoTransporte ? "Salvando…" : "Salvar transporte"}
                </button>
                <button type="button" className="secundario" disabled={salvandoTransporte || velocidadeCaminhada === ""}
                  onClick={() => {
                    transporteEdicaoVersaoRef.current += 1;
                    transporteEditadoRef.current = true;
                    setVelocidadeCaminhada("");
                  }}>
                  Limpar campo
                </button>
              </div>
              <p className="meta">Faixa aceita: 0,1 a 30 km/h. O campo vazio desativa essa modalidade até o Mestre configurá-la.</p>
            </form>
          </section>
        )}
        </div>
      )}

      {aba === "participantes" && souMestre && (
        <div role="tabpanel" id="painel-participantes" aria-labelledby="aba-participantes">
        <section className="cartao">
          <h2>Participantes</h2>
          {membrosErro && <EstadoErro aoTentarNovamente={() => void carregarMembros(false)}>Não foi possível carregar os participantes.</EstadoErro>}
          {membrosCarregando && membros.length === 0 && <EstadoCarregando>Carregando participantes…</EstadoCarregando>}
          {pendentes.length > 0 && (
            <>
              <h3>Aguardando aprovação</h3>
              <table className="tabela">
                <tbody>
                  {pendentes.map((m) => (
                    <tr key={m.membershipId}>
                      <td>{m.displayName ?? m.username} <span className="meta">({m.username})</span></td>
                      <td>{PAPEL_LABEL[m.role] ?? m.role}</td>
                      <td className="acoes">
                        <button className="mini" onClick={() => void mudarMembro(m, { status: "ativo" })}>Aprovar</button>
                        <button className="mini perigo" onClick={() => void mudarMembro(m, { status: "removido" })}>Recusar</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <table className="tabela tabela-responsiva">
            <thead>
              <tr><th>Nome</th><th>Usuário</th><th>Papel</th><th>Status</th><th>Entrada</th><th>Permissões</th><th>Ações</th></tr>
            </thead>
            <tbody>
              {membros.filter((m) => m.status !== "removido").map((m) => (
                <tr key={m.membershipId} className={m.status === "bloqueado" ? "linha-bloqueada" : ""}>
                  <td>{m.displayName ?? "—"}</td>
                  <td>{m.username}</td>
                  <td>
                    <select
                      aria-label={`Papel de ${m.username}`}
                      value={m.role}
                      disabled={m.ehEu && m.role === "mestre" && membrosMestresAtivos <= 1}
                      onChange={(e) => void mudarMembro(m, { role: e.target.value })}
                    >
                      <option value="mestre">Mestre</option>
                      <option value="jogador">Jogador</option>
                      <option value="espectador">Espectador</option>
                    </select>
                  </td>
                  <td>
                    <select aria-label={`Status de ${m.username}`} value={m.status} onChange={(e) => void mudarMembro(m, { status: e.target.value })}>
                      <option value="ativo">Ativo</option>
                      <option value="bloqueado">Bloqueado</option>
                      <option value="pendente">Pendente</option>
                    </select>
                  </td>
                  <td>{m.joinedAt ? new Date(m.joinedAt).toLocaleDateString("pt-BR") : "—"}</td>
                  <td>
                    {m.role === "espectador" && m.status === "ativo" ? (
                      <div className="permissoes-membro">
                        {([
                          ["enviarMensagens", "chat"],
                          ["verBiblioteca", "arquivos"],
                          ["verHistorico", "histórico"],
                        ] as [keyof PermissoesMembro, string][]).map(([key, rotulo]) => {
                          const perms = (m.permissions ?? {}) as PermissoesMembro;
                          const padrao = key === "enviarMensagens" ? false : true;
                          const ativo = perms[key] ?? padrao;
                          return (
                            <label key={key} className="check" title={`Permitir ${rotulo}`}>
                              <input
                                type="checkbox"
                                checked={!!ativo}
                                onChange={(e) => void mudarMembro(m, { permissions: { [key]: e.target.checked } })}
                              />
                              {rotulo}
                            </label>
                          );
                        })}
                      </div>
                    ) : "—"}
                  </td>
                  <td className="acoes">
                    {m.role === "mestre" && m.status === "ativo" && !m.ehEu && (
                      <button className="mini" onClick={() => setConfirmando({ m, acao: "transferir" })}>Transferir</button>
                    )}
                    {!m.ehEu && (
                      <button className="mini perigo" onClick={() => setConfirmando({ m, acao: "remover" })}>Remover</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="cartoes-registro">
            {membros.filter((m) => m.status !== "removido").map((m) => (
              <div key={m.membershipId} className={`registro-cartao ${m.status === "bloqueado" ? "linha-bloqueada" : ""}`}>
                <div className="registro-campo"><span className="registro-rotulo">Nome</span><strong>{m.displayName ?? "—"}</strong></div>
                <div className="registro-campo"><span className="registro-rotulo">Usuário</span><span>{m.username}</span></div>
                <div className="registro-campo">
                  <span className="registro-rotulo">Papel</span>
                  <select
                    aria-label={`Papel de ${m.username}`}
                    value={m.role}
                    disabled={m.ehEu && m.role === "mestre" && membrosMestresAtivos <= 1}
                    onChange={(e) => void mudarMembro(m, { role: e.target.value })}
                  >
                    <option value="mestre">Mestre</option>
                    <option value="jogador">Jogador</option>
                    <option value="espectador">Espectador</option>
                  </select>
                </div>
                <div className="registro-campo">
                  <span className="registro-rotulo">Status</span>
                  <select aria-label={`Status de ${m.username}`} value={m.status} onChange={(e) => void mudarMembro(m, { status: e.target.value })}>
                    <option value="ativo">Ativo</option>
                    <option value="bloqueado">Bloqueado</option>
                    <option value="pendente">Pendente</option>
                  </select>
                </div>
                <div className="registro-campo"><span className="registro-rotulo">Entrada</span><span>{m.joinedAt ? new Date(m.joinedAt).toLocaleDateString("pt-BR") : "—"}</span></div>
                {m.role === "espectador" && m.status === "ativo" && (
                  <div className="registro-campo">
                    <span className="registro-rotulo">Permissões</span>
                    <div className="permissoes-membro">
                      {([
                        ["enviarMensagens", "chat"],
                        ["verBiblioteca", "arquivos"],
                        ["verHistorico", "histórico"],
                      ] as [keyof PermissoesMembro, string][]).map(([key, rotulo]) => {
                        const perms = (m.permissions ?? {}) as PermissoesMembro;
                        const padrao = key === "enviarMensagens" ? false : true;
                        const ativo = perms[key] ?? padrao;
                        return (
                          <label key={key} className="check" title={`Permitir ${rotulo}`}>
                            <input
                              type="checkbox"
                              checked={!!ativo}
                              onChange={(e) => void mudarMembro(m, { permissions: { [key]: e.target.checked } })}
                            />
                            {rotulo}
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div className="registro-acoes">
                  {m.role === "mestre" && m.status === "ativo" && !m.ehEu && (
                    <button className="mini" onClick={() => setConfirmando({ m, acao: "transferir" })}>Transferir</button>
                  )}
                  {!m.ehEu && (
                    <button className="mini perigo" onClick={() => setConfirmando({ m, acao: "remover" })}>Remover</button>
                  )}
                </div>
              </div>
            ))}
          </div>
          {membrosTemMais && (
            <div className="linha">
              <button className="secundario" disabled={membrosCarregando} onClick={() => void carregarMembros(true)}>
                {membrosCarregando ? "Carregando…" : "Carregar mais participantes"}
              </button>
            </div>
          )}
          {membrosCarregando && membros.length > 0 && <p className="meta">Carregando mais participantes…</p>}
        </section>
        </div>
      )}

      {aba === "convites" && souMestre && (
        <div role="tabpanel" id="painel-convites" aria-labelledby="aba-convites">
        <section className="cartao">
          <h2>Convites</h2>

          {conviteCriado && (
            <div className="convite-criado">
              <p><strong>Código:</strong> <code>{conviteCriado.code}</code></p>
              <p><strong>Link:</strong> <code>{`${window.location.origin}/convite?code=${conviteCriado.code}`}</code></p>
              <p className="meta">Copie agora — por segurança, o código não poderá ser exibido novamente.</p>
              <button className="secundario" onClick={() => setConviteCriado(null)}>Fechar</button>
            </div>
          )}

          <form className="formulario" onSubmit={criarConvite}>
            <div className="grade-2">
              <label>Papel inicial
                <select aria-label="Papel do convite" value={conviteForm.role} onChange={(e) => setConviteForm({ ...conviteForm, role: e.target.value })}>
                  <option value="jogador">Jogador</option>
                  <option value="espectador">Espectador</option>
                </select>
              </label>
              <label>Máx. de usos<input type="number" min="1" placeholder="Ilimitado" value={conviteForm.maxUses} onChange={(e) => setConviteForm({ ...conviteForm, maxUses: e.target.value })} /></label>
              <label>Expira em (horas)<input type="number" min="1" placeholder="Nunca" value={conviteForm.expiresInHours} onChange={(e) => setConviteForm({ ...conviteForm, expiresInHours: e.target.value })} /></label>
              <label className="checkbox">
                <input type="checkbox" checked={conviteForm.requiresApproval} onChange={(e) => setConviteForm({ ...conviteForm, requiresApproval: e.target.checked })} />
                Exigir aprovação do mestre
              </label>
            </div>
            <button type="submit">Gerar convite</button>
          </form>

          {convitesErro ? (
            <EstadoErro aoTentarNovamente={() => void carregarConvites()}>Não foi possível carregar os convites.</EstadoErro>
          ) : !convitesCarregados ? (
            <EstadoCarregando>Carregando convites…</EstadoCarregando>
          ) : convites.length === 0 ? (
            <EstadoVazio icone="vazio-lista">Nenhum convite gerado ainda.</EstadoVazio>
          ) : null}

          <table className="tabela tabela-responsiva">
            <thead>
              <tr><th>Criado em</th><th>Papel</th><th>Usos</th><th>Expira</th><th>Aprovação</th><th>Status</th><th></th></tr>
            </thead>
            <tbody>
              {convites.map((c) => (
                <tr key={c.id}>
                  <td>{new Date(c.createdAt).toLocaleString("pt-BR")}</td>
                  <td>{PAPEL_LABEL[c.role] ?? c.role}</td>
                  <td>{c.uses}{c.maxUses !== null ? `/${c.maxUses}` : ""}</td>
                  <td>{c.expiresAt ? new Date(c.expiresAt).toLocaleString("pt-BR") : "Nunca"}</td>
                  <td>{c.requiresApproval ? "Sim" : "Não"}</td>
                  <td>{c.status}</td>
                  <td>
                    {c.status === "ativo" && (
                      <button className="mini perigo" onClick={async () => { await api.revogarConvite(id, c.id); await carregarConvites(); }}>Revogar</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="cartoes-registro">
            {convites.map((c) => (
              <div key={c.id} className="registro-cartao">
                <div className="registro-campo"><span className="registro-rotulo">Criado em</span><span>{new Date(c.createdAt).toLocaleString("pt-BR")}</span></div>
                <div className="registro-campo"><span className="registro-rotulo">Papel</span><span>{PAPEL_LABEL[c.role] ?? c.role}</span></div>
                <div className="registro-campo"><span className="registro-rotulo">Usos</span><span>{c.uses}{c.maxUses !== null ? `/${c.maxUses}` : ""}</span></div>
                <div className="registro-campo"><span className="registro-rotulo">Expira</span><span>{c.expiresAt ? new Date(c.expiresAt).toLocaleString("pt-BR") : "Nunca"}</span></div>
                <div className="registro-campo"><span className="registro-rotulo">Aprovação</span><span>{c.requiresApproval ? "Sim" : "Não"}</span></div>
                <div className="registro-campo"><span className="registro-rotulo">Status</span><span>{c.status}</span></div>
                {c.status === "ativo" && (
                  <div className="registro-acoes">
                    <button className="mini perigo" onClick={async () => { await api.revogarConvite(id, c.id); await carregarConvites(); }}>Revogar</button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </section>
        </div>
      )}

      {confirmando && (
        <ModalConfirmar
          titulo={confirmando.acao === "remover" ? "Remover participante" : "Transferir titularidade"}
          mensagem={confirmando.acao === "remover"
            ? `Remover ${confirmando.m.displayName ?? confirmando.m.username} da campanha?`
            : `Transferir a titularidade da campanha para ${confirmando.m.displayName ?? confirmando.m.username}?`}
          rotuloConfirmar={confirmando.acao === "remover" ? "Remover" : "Transferir"}
          perigo={confirmando.acao === "remover"}
          ocupado={ocupado}
          aoConfirmar={() => void confirmarAcao()}
          aoCancelar={() => { if (!ocupado) setConfirmando(null); }}
        />
      )}
    </>
  );
}
