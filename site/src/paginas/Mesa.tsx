import { useCallback, useEffect, useRef, useState, type FormEvent, type PointerEvent as ReactPointerEvent } from "react";
import { flushSync } from "react-dom";
import {
  api,
  type Sessao, type MensagemMesa, type TesteMesa, type TurnosState,
  type Membro, type PersonagemResumo, type CampanhaResumo, type ElementoVinculavel,
  type ParticipanteEntradaCombate, type EncontroCombateMesa, type VttState, type TokenVtt,
  type ElementoRegra, arquivoUrl,
} from "../api";
import { getSocket } from "../socket";
import { avisoRateLimit, retryAfterDoAck } from "../limiteSocket";
import PainelDados, { CartaoExibicao, usePreferenciasDados } from "../Dados";
import PainelDefeitos from "../PainelDefeitos";
import MesaDados3D, { seedDeId } from "../MesaDadosFisicaLazy";
import MesaDadosArea from "../MesaDadosArea";
import type { ItemDadoMesa } from "../MesaDados3D";
import { efeitoDaClasse, classificarD10, rotuloClasseD10, faceExibida, type ClasseD10 } from "../convencaoD10";
import { ModalConfirmar } from "../Modal";
import {
  reconstruirEfeitosCombate,
  type EstadoEfeitoCombate,
  type EventoEfeitoCombate,
} from "../../../servidor/src/lib/combate-efeitos.ts";
import { IndicadorConexao } from "../ConexaoSocket";
import PainelSangue from "../PainelSangue";
import { criarFilaMestreVoice } from "../lib/mestreVoice";
// Núcleo matemático da régua (Issue #125): MESMO módulo do servidor —
// distância euclidiana corrigida pela proporção real do mapa e
// conversão pela calibração da sessão. Sem dependência de UI/viewport.
import {
  medirRegua, calibracaoValida, arredondarParaApresentacao,
  type DimensoesMapa, type PontoNormalizado,
} from "../../../servidor/src/lib/regua.ts";

// Badge de outcome: canônicos D10 (#411) + legados legíveis + neutro p/ desconhecidos.
const OUTCOMES_CANONICOS = new Set(["erro_critico", "erro", "acerto", "acerto_critico"]);
const OUTCOMES_LEGADOS = new Set(["sucesso", "parcial", "falha", "falha_critica"]);
function classeBadgeOutcome(outcome: string | null | undefined): string {
  if (!outcome) return "preparacao";
  if (OUTCOMES_CANONICOS.has(outcome)) {
    return outcome === "acerto" || outcome === "acerto_critico" ? "aprovada"
      : outcome === "erro" ? "devolvida" : "bloqueada";
  }
  if (OUTCOMES_LEGADOS.has(outcome)) return outcome;
  return "preparacao";
}

// TEST-1: seed canônico de categorias de ação — espelha
// CATEGORIAS_ACAO_D10 em servidor/src/lib/d10.ts (o servidor valida;
// rulesets podem estender). Metadado de agrupamento, sem efeito mecânico.
const CATEGORIAS_ACAO: { valor: string; rotulo: string }[] = [
  { valor: "conducao", rotulo: "Condução" },
  { valor: "manipulacao", rotulo: "Manipulação" },
  { valor: "hacking", rotulo: "Hacking" },
  { valor: "investigacao", rotulo: "Investigação" },
  { valor: "policia", rotulo: "Polícia" },
  { valor: "trabalho", rotulo: "Trabalho" },
  { valor: "social", rotulo: "Social" },
  { valor: "exploracao", rotulo: "Exploração" },
  { valor: "combate", rotulo: "Combate" },
  { valor: "cura", rotulo: "Cura/recuperação" },
  { valor: "controle", rotulo: "Controle/enfraquecimento" },
  { valor: "suporte", rotulo: "Suporte/benefícios" },
  { valor: "objetivo", rotulo: "Objetivo" },
  { valor: "interacao", rotulo: "Interação tática" },
  { valor: "outro", rotulo: "Outro" },
];
const ROTULO_CATEGORIA_ACAO = new Map(CATEGORIAS_ACAO.map((c) => [c.valor, c.rotulo]));
function rotuloCategoriaAcao(categoria: string | null | undefined): string | null {
  if (!categoria) return null;
  return ROTULO_CATEGORIA_ACAO.get(categoria) ?? categoria;
}

function efeitoCanonicoDoTeste(teste: TesteMesa, elementos: ElementoRegra[]) {
  const skillRef = teste.skillRef && typeof teste.skillRef === "object" && !Array.isArray(teste.skillRef)
    ? teste.skillRef as Record<string, unknown> : {};
  const regra = skillRef.regra && typeof skillRef.regra === "object" && !Array.isArray(skillRef.regra)
    ? skillRef.regra as Record<string, unknown> : {};
  const key = typeof skillRef.elementoKey === "string" ? skillRef.elementoKey
    : regra.kind === "poder" && typeof regra.key === "string" ? regra.key : null;
  if (!key) return null;
  const poder = elementos.find((elemento) => elemento.kind === "poder" && elemento.key === key);
  const efeito = poder?.definition?.efeitoCombate;
  if (!efeito || !Array.isArray(efeito.magnitudesPermitidas)
    || !Number.isSafeInteger(efeito.duracaoMaximaRodadas)) return null;
  return { poderKey: key, efeito };
}

function efeitosAtivosDoEncontro(encontro: EncontroCombateMesa): {
  efeitos: EstadoEfeitoCombate[];
  erro: boolean;
} {
  const dataEncontro = encontro.data ?? {};
  if (dataEncontro.__xpAcoesNormalizadasInvalidas === true) {
    return { efeitos: [], erro: true };
  }
  const acoes = Array.isArray(dataEncontro.acoes) ? dataEncontro.acoes : [];
  const eventos = acoes
    .filter((acao): acao is Record<string, unknown> =>
      !!acao && typeof acao === "object" && !Array.isArray(acao)
      && typeof (acao as Record<string, unknown>).tipo === "string"
      && String((acao as Record<string, unknown>).tipo).startsWith("efeito_"),
    )
    .sort((a, b) => Number(a.sequence) - Number(b.sequence));
  if (eventos.length === 0) return { efeitos: [], erro: false };
  try {
    const estados = reconstruirEfeitosCombate(eventos as unknown as EventoEfeitoCombate[], encontro.rodada);
    return {
      efeitos: estados.filter((estado) =>
        estado.estado === "ativo" && encontro.rodada <= estado.expiraAposRodada),
      erro: false,
    };
  } catch {
    return { efeitos: [], erro: true };
  }
}

interface Props {
  campaignId: string;
  campanha: CampanhaResumo | null;
}


function FormularioAcaoLivreEncontro({
  campaignId,
  encontro,
  personagens,
  aoAtualizado,
  aoErro,
}: {
  campaignId: string;
  encontro: EncontroCombateMesa;
  personagens: PersonagemResumo[];
  aoAtualizado: (encontro: EncontroCombateMesa) => void;
  aoErro: (mensagem: string) => void;
}) {
  const [characterId, setCharacterId] = useState("");
  const [categoria, setCategoria] = useState("combate");
  const [descricao, setDescricao] = useState("");
  const [impactoTaticoConfirmado, setImpactoTaticoConfirmado] = useState(false);
  const [momentoCriticoConfirmado, setMomentoCriticoConfirmado] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const participantes = encontro.participantes ?? [];
  const elegiveis = personagens.filter((personagem) =>
    personagem.status !== "arquivado" && participantes.some((participante) =>
      personagem.isNpc
        ? participante.tipo === "npc" && participante.refId === personagem.id
          && participante.atorId === "npc:" + personagem.id
        : !personagem.isNpc && !!personagem.membershipId
          && participante.tipo === "jogador"
          && participante.refId === personagem.membershipId
          && participante.characterId === personagem.id,
    ),
  );

  const registrar = async (evento: FormEvent) => {
    evento.preventDefault();
    if (salvando) return;
    if (!elegiveis.some((personagem) => personagem.id === characterId)) {
      aoErro("Selecione uma ficha participante deste encontro.");
      return;
    }
    if (descricao.trim().length < 3) {
      aoErro("Descreva a ação tática livre (mínimo de 3 caracteres).");
      return;
    }
    if (!impactoTaticoConfirmado) {
      aoErro("Ação gratuita só conta quando o Mestre confirma impacto tático real. Para tentativa sem efeito que consome a ação do turno, use o registro de ação legítima.");
      return;
    }
    setSalvando(true);
    try {
      const resposta = await api.registrarAcaoLivreCombate(campaignId, encontro.id, {
        requestId: crypto.randomUUID(),
        characterId,
        categoria,
        descricao: descricao.trim(),
        impactoTaticoConfirmado: true,
        momentoCriticoConfirmado,
      });
      aoAtualizado(resposta.encontro);
      setDescricao("");
      setImpactoTaticoConfirmado(false);
      setMomentoCriticoConfirmado(false);
    } catch (erro) {
      aoErro(erro instanceof Error ? erro.message : "Não foi possível registrar a ação livre.");
    } finally {
      setSalvando(false);
    }
  };

  return (
    <form className="formulario lista-meta" onSubmit={(e) => void registrar(e)}
      style={{ borderTop: "1px solid var(--borda, #8885)", marginTop: 8, paddingTop: 8 }}>
      <strong>Registrar ação tática livre — rodada {encontro.rodada}</strong>
      <p className="meta">Use quando uma ação gratuita do personagem não consumir a ação principal. Só registre para XP quando o Mestre confirmar impacto tático real; a ação não presume dano, cura, Controle, Suporte nem consequência mecânica automática.</p>
      <label>Ficha participante
        <select value={characterId} onChange={(e) => setCharacterId(e.target.value)} required>
          <option value="">Selecione a ficha</option>
          {elegiveis.map((personagem) => (
            <option key={personagem.id} value={personagem.id}>
              {personagem.isNpc ? "NPC" : "Jogador"} · {personagem.name}
            </option>
          ))}
        </select>
      </label>
      <label>Categoria
        <select value={categoria} onChange={(e) => setCategoria(e.target.value)} required>
          {CATEGORIAS_ACAO.map((item) => <option key={item.valor} value={item.valor}>{item.rotulo}</option>)}
        </select>
      </label>
      <label>Descrição / justificativa do Mestre
        <textarea value={descricao} maxLength={500} rows={2}
          onChange={(e) => setDescricao(e.target.value)}
          placeholder="Ex.: puxou um aliado para trás da cobertura e fechou a passagem." required />
      </label>
      <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
        <input type="checkbox" checked={impactoTaticoConfirmado}
          onChange={(e) => setImpactoTaticoConfirmado(e.target.checked)} />
        Impacto tático real confirmado pelo Mestre (obrigatório para ação gratuita contar no XP)
      </label>
      <label style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
        <input type="checkbox" checked={momentoCriticoConfirmado}
          onChange={(e) => setMomentoCriticoConfirmado(e.target.checked)} />
        Momento crítico (a descrição será usada como justificativa)
      </label>
      <button type="submit" disabled={salvando || elegiveis.length === 0 || !characterId || descricao.trim().length < 3}>
        {salvando ? "Registrando…" : "Confirmar ação livre"}
      </button>
    </form>
  );
}


function FormularioAcaoLegitimaEncontro({
  campaignId,
  encontro,
  atorId,
  aoAtualizado,
  aoErro,
}: {
  campaignId: string;
  encontro: EncontroCombateMesa;
  atorId: string;
  aoAtualizado: (encontro: EncontroCombateMesa) => void;
  aoErro: (mensagem: string) => void;
}) {
  const [categoria, setCategoria] = useState("interacao");
  const [descricao, setDescricao] = useState("");
  const [salvando, setSalvando] = useState(false);
  const economia = encontro.data?.economia;
  const acaoJaUsada = economia?.rodada === encontro.rodada
    && economia.porAtor?.[atorId]?.acao === true;
  const atorAtual = encontro.participantes.find((p) => p.atorId === atorId);

  const registrar = async (evento: FormEvent) => {
    evento.preventDefault();
    if (salvando || acaoJaUsada) return;
    if (descricao.trim().length < 3) {
      aoErro("Descreva a tentativa legítima (mínimo de 3 caracteres).");
      return;
    }
    setSalvando(true);
    try {
      const resposta = await api.registrarAcaoLegitimaCombate(campaignId, encontro.id, {
        requestId: crypto.randomUUID(),
        categoria,
        descricao: descricao.trim(),
      });
      aoAtualizado(resposta.encontro);
      setDescricao("");
    } catch (erro) {
      aoErro(erro instanceof Error ? erro.message : "Não foi possível registrar a ação principal.");
    } finally {
      setSalvando(false);
    }
  };

  return (
    <form className="formulario lista-meta" onSubmit={(e) => void registrar(e)}
      style={{ borderTop: "1px solid var(--borda, #8885)", marginTop: 8, paddingTop: 8 }}>
      <strong>Ação principal sem efeito — rodada {encontro.rodada}</strong>
      <p className="meta">
        {atorAtual?.nome ?? "Ator da vez"} · Use apenas para uma tentativa não-D10 permitida pelas regras que consumiu a ação principal, mas falhou ou não produziu efeito. Conta somente em Quantidade e consome a ação desta rodada. Ataques, testes D10 e movimentos devem usar seus registros próprios.
      </p>
      <label>Categoria
        <select value={categoria} onChange={(e) => setCategoria(e.target.value)} required>
          {CATEGORIAS_ACAO.map((item) => <option key={item.valor} value={item.valor}>{item.rotulo}</option>)}
        </select>
      </label>
      <label>Descrição / adjudicação do Mestre
        <textarea value={descricao} maxLength={500} rows={2}
          onChange={(e) => setDescricao(e.target.value)}
          placeholder="Ex.: tentou abrir a porta trancada, mas a fechadura não cedeu." required />
      </label>
      <button type="submit" disabled={salvando || acaoJaUsada || descricao.trim().length < 3}>
        {salvando ? "Registrando…" : acaoJaUsada ? "Ação principal já consumida nesta rodada" : "Registrar tentativa sem efeito"}
      </button>
    </form>
  );
}

function PainelEncontrosCombate({
  campaignId,
  personagens,
  encontros,
  aoCriado,
  aoAtualizado,
  aoErro,
}: {
  campaignId: string;
  personagens: PersonagemResumo[];
  encontros: EncontroCombateMesa[];
  aoCriado: (encontro: EncontroCombateMesa) => void;
  aoAtualizado: (encontro: EncontroCombateMesa) => void;
  aoErro: (mensagem: string) => void;
}) {
  const [nome, setNome] = useState("");
  const [local, setLocal] = useState("");
  const [dados, setDados] = useState("1");
  const [selecionados, setSelecionados] = useState<string[]>([]);
  const [salvando, setSalvando] = useState(false);
  const [operacaoEncontro, setOperacaoEncontro] = useState<string | null>(null);
  const [motivosRemocaoEfeito, setMotivosRemocaoEfeito] = useState<Record<string, string>>({});

  useEffect(() => {
    let socket: ReturnType<typeof getSocket>;
    try {
      socket = getSocket();
    } catch {
      return;
    }
    const efeitosAtualizados = (evento: { campaignId?: string; encounterId?: string }) => {
      if (evento?.campaignId !== campaignId || !evento.encounterId) return;
      void api.listarEncontrosCombate(campaignId)
        .then((resposta) => {
          const atualizado = resposta.encontros.find((item) => item.id === evento.encounterId);
          if (atualizado) aoAtualizado(atualizado);
        })
        .catch(() => undefined);
    };
    socket.on("mesa:efeitos:atualizados", efeitosAtualizados);
    return () => {
      socket.off("mesa:efeitos:atualizados", efeitosAtualizados);
    };
  }, [campaignId, aoAtualizado]);

  const elegiveis = personagens.filter((p) =>
    p.status === "aprovada"
    && (p.isNpc ? p.npcRevelado === true : typeof p.membershipId === "string" && p.membershipId.length > 0),
  );
  const selecionadosValidos = selecionados.filter((id) => elegiveis.some((p) => p.id === id));
  const quantidadeDados = Number(dados);
  const dadosValidos = Number.isInteger(quantidadeDados) && quantidadeDados >= 1 && quantidadeDados <= 10;

  const alternar = (id: string, marcado: boolean) => {
    setSelecionados((atuais) => marcado
      ? (atuais.includes(id) || atuais.length >= 50 ? atuais : [...atuais, id])
      : atuais.filter((atual) => atual !== id));
  };

  const criar = async (evento: FormEvent) => {
    evento.preventDefault();
    if (salvando) return;
    if (!dadosValidos) { aoErro("Use de 1 a 10 dados d20 por participante."); return; }
    const escolhidos = elegiveis.filter((p) => selecionadosValidos.includes(p.id));
    const participantes: ParticipanteEntradaCombate[] = [];
    for (const p of escolhidos) {
      if (p.isNpc) {
        participantes.push({ tipo: "npc", characterId: p.id });
      } else if (typeof p.membershipId === "string" && p.membershipId.trim()) {
        participantes.push({ tipo: "jogador", membershipId: p.membershipId, characterId: p.id });
      }
    }
    if (participantes.length === 0) {
      aoErro("Selecione pelo menos uma ficha aprovada para iniciar o encontro.");
      return;
    }
    setSalvando(true);
    try {
      const resposta = await api.criarEncontroCombate(campaignId, {
        nome: nome.trim() || undefined,
        local: local.trim() || undefined,
        dados: quantidadeDados,
        participantes,
        requestId: crypto.randomUUID(),
      });
      aoCriado(resposta.encontro);
      setNome("");
      setLocal("");
      setSelecionados([]);
    } catch (erro) {
      aoErro(erro instanceof Error ? erro.message : "Não foi possível criar o encontro.");
    } finally {
      setSalvando(false);
    }
  };

  const atualizarTurno = async (encontro: EncontroCombateMesa, acao: "avancar" | "voltar") => {
    if (operacaoEncontro) return;
    setOperacaoEncontro(encontro.id);
    try {
      const resposta = await api.atualizarTurnoEncontro(campaignId, encontro.id, { acao });
      aoAtualizado(resposta.encontro);
    } catch (erro) {
      aoErro(erro instanceof Error ? erro.message : "Não foi possível avançar a rodada.");
    } finally {
      setOperacaoEncontro(null);
    }
  };

  const removerEfeito = async (encontro: EncontroCombateMesa, efeito: EstadoEfeitoCombate) => {
    if (operacaoEncontro) return;
    const motivo = (motivosRemocaoEfeito[efeito.effectId] ?? "").trim();
    if (motivo.length < 3) {
      aoErro("Informe um motivo com pelo menos 3 caracteres para remover o efeito.");
      return;
    }
    setOperacaoEncontro(encontro.id);
    try {
      const resposta = await api.removerEfeitoCombate(campaignId, encontro.id, efeito.effectId, {
        requestId: crypto.randomUUID(),
        motivo,
      });
      aoAtualizado(resposta.encontro);
      setMotivosRemocaoEfeito((atuais) => {
        const proximo = { ...atuais };
        delete proximo[efeito.effectId];
        return proximo;
      });
    } catch (erro) {
      aoErro(erro instanceof Error ? erro.message : "Não foi possível remover o efeito.");
    } finally {
      setOperacaoEncontro(null);
    }
  };

  const encerrarEncontro = async (encontro: EncontroCombateMesa) => {
    if (operacaoEncontro) return;
    setOperacaoEncontro(encontro.id);
    try {
      const resposta = await api.encerrarEncontroCombate(campaignId, encontro.id, crypto.randomUUID());
      aoAtualizado(resposta.encontro);
    } catch (erro) {
      aoErro(erro instanceof Error ? erro.message : "Não foi possível encerrar o encontro.");
    } finally {
      setOperacaoEncontro(null);
    }
  };

  return (
    <section className="cartao">
      <h3>Encontros de combate</h3>
      <p className="meta">O Mestre escolhe cada ficha que entra no combate. O mesmo jogador pode participar com mais de um personagem; cada ficha terá iniciativa, turno e economia separados. A recompensa XP continua limitada a uma ficha por jogador.</p>
      <form className="formulario" onSubmit={(e) => void criar(e)}>
        <div className="grade-2">
          <label>Nome do encontro
            <input value={nome} maxLength={200} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Emboscada no beco" />
          </label>
          <label>Local
            <input value={local} maxLength={300} onChange={(e) => setLocal(e.target.value)} placeholder="Local do combate" />
          </label>
        </div>
        <label>Dados d20 por ficha
          <input type="number" min="1" max="10" step="1" value={dados} onChange={(e) => setDados(e.target.value)} />
        </label>
        <fieldset className="lista-meta" style={{ border: "1px solid var(--borda, #8885)", borderRadius: 8, padding: 10 }}>
          <legend>Fichas participantes ({selecionadosValidos.length}/50)</legend>
          {elegiveis.length === 0 && <p className="meta">Nenhuma ficha aprovada e visível está disponível para o encontro.</p>}
          {elegiveis.map((p) => (
            <label className="check" key={p.id} style={{ display: "flex", alignItems: "center", gap: 8, margin: "6px 0" }}>
              <input
                type="checkbox"
                checked={selecionadosValidos.includes(p.id)}
                disabled={!selecionadosValidos.includes(p.id) && selecionadosValidos.length >= 50}
                onChange={(e) => alternar(p.id, e.target.checked)}
              />
              <span>{p.isNpc ? "NPC" : "Jogador"} · {p.name} · {p.isNpc ? (p.npcRevelado ? "visível" : "oculto") : (p.displayName ?? p.dono ?? "Jogador")}</span>
            </label>
          ))}
        </fieldset>
        <button type="submit" disabled={salvando || selecionadosValidos.length === 0 || !dadosValidos}>
          {salvando ? "Criando encontro…" : "Criar encontro e congelar fichas"}
        </button>
      </form>
      <div className="lista-meta">
        <strong>Encontros ativos ({encontros.length})</strong>
        {encontros.length === 0
          ? <p className="meta">Nenhum encontro ativo.</p>
          : encontros.map((encontro) => {
            const indiceAtual = encontro.atual;
            const atorAtual = typeof indiceAtual === "number" && Number.isSafeInteger(indiceAtual)
              ? encontro.ordem[indiceAtual]
              : undefined;
            return (
            <article key={encontro.id} style={{ borderTop: "1px solid var(--borda, #8885)", paddingTop: 8, marginTop: 8 }}>
              <strong>{encontro.nome ?? "Encontro sem nome"}</strong>
              <p className="meta">Rodada {encontro.rodada} · {encontro.participantes.length} ficha(s)
                {atorAtual
                  ? " · Vez: " + (encontro.participantes.find((p) => p.atorId === atorAtual)?.nome ?? "—")
                  : " · Sem turno definido"}
              </p>
              <p className="meta">{encontro.participantes.map((p) => (p.tipo === "npc" ? "NPC" : "Jogador") + " · " + p.nome).join(" · ")}</p>
              {(() => {
                const resumoEfeitos = efeitosAtivosDoEncontro(encontro);
                return (
                  <div className="lista-meta" style={{ borderTop: "1px solid var(--borda, #8885)", paddingTop: 8, marginTop: 8 }}>
                    <strong>Efeitos ativos ({resumoEfeitos.efeitos.length})</strong>
                    {resumoEfeitos.erro && <p className="erro">Não foi possível reconstruir o ledger de efeitos. A remoção foi bloqueada por segurança.</p>}
                    {resumoEfeitos.efeitos.map((efeito) => (
                      <div key={efeito.effectId} className="linha-meta" style={{ borderTop: "1px solid var(--borda, #8885)", paddingTop: 6 }}>
                        <p className="meta">
                          <strong>{efeito.effectKey}</strong> · {efeito.categoria} · {efeito.magnitude} {efeito.unidade}
                          {efeito.modificadorD10
                            ? ` · D10 ${efeito.modificadorD10 === "bonus_dados" ? "+" : "−"}${efeito.magnitude} dado(s)`
                            : ""}
                          {" · alvo: " + (personagens.find((p) => p.id === efeito.targetCharacterId)?.name ?? efeito.targetCharacterId)}
                          {" · expira após rodada " + efeito.expiraAposRodada}
                        </p>
                        <label>Motivo da remoção
                          <input
                            value={motivosRemocaoEfeito[efeito.effectId] ?? ""}
                            maxLength={500}
                            onChange={(e) => setMotivosRemocaoEfeito((atuais) => ({
                              ...atuais, [efeito.effectId]: e.target.value,
                            }))}
                            placeholder="Justifique o encerramento do efeito"
                          />
                        </label>
                        <button type="button" className="secundario"
                          disabled={operacaoEncontro !== null || resumoEfeitos.erro
                            || (motivosRemocaoEfeito[efeito.effectId] ?? "").trim().length < 3}
                          onClick={() => void removerEfeito(encontro, efeito)}>
                          Remover efeito
                        </button>
                      </div>
                    ))}
                    {!resumoEfeitos.erro && resumoEfeitos.efeitos.length === 0
                      && <p className="meta">Nenhum efeito ativo nesta rodada.</p>}
                  </div>
                );
              })()}
              {encontro.estado === "ativo" && <FormularioAcaoLivreEncontro campaignId={campaignId} encontro={encontro} personagens={personagens} aoAtualizado={aoAtualizado} aoErro={aoErro} />}
              {encontro.estado === "ativo" && atorAtual
                && <FormularioAcaoLegitimaEncontro campaignId={campaignId} encontro={encontro} atorId={atorAtual} aoAtualizado={aoAtualizado} aoErro={aoErro} />}
              {encontro.estado === "ativo" && atorAtual
                && <FormularioAcaoLegitimaEncontro campaignId={campaignId} encontro={encontro} atorId={atorAtual} aoAtualizado={aoAtualizado} aoErro={aoErro} />}
              <div className="linha linha-botoes">
                <button type="button" className="secundario" disabled={operacaoEncontro !== null || encontro.ordem.length === 0}
                  onClick={() => void atualizarTurno(encontro, "voltar")}>Voltar turno</button>
                <button type="button" className="secundario" disabled={operacaoEncontro !== null || encontro.ordem.length === 0}
                  onClick={() => void atualizarTurno(encontro, "avancar")}>Avançar turno / rodada</button>
                <button type="button" className="perigo" disabled={operacaoEncontro !== null}
                  onClick={() => void encerrarEncontro(encontro)}>Encerrar encontro</button>
              </div>
            </article>
            );
          })}
      </div>
    </section>
  );
}

interface TimerView { status?: string; remainingMs?: number; totalMs?: number; endsAt?: number; servidorAgora?: number }

/** Item do histórico de rolagens da mesa — metadados autorizados pelo servidor. */
interface RolagemMesa {
  id: string;
  dados: number[][];
  lados: number[];
  total: number | null;
  motivo?: string | null;
  autor?: string;
  papel?: string | null;
  solicitante?: string | null;
  personagem?: string | null;
  campo?: Record<string, string> | null;
  /** Rolagem livre (sem teste de ficha) — base do rótulo "Mão livre". */
  livre?: boolean;
  /** "dano" quando o lançamento livre foi no modo dano. */
  modo?: string | null;
  ts: number;
  vitalidade?: { nivel: number; nome: string; penalidadeDados: number; dadosOriginais: number; dadosFinais: number; modificadorEfeitosDados?: number; excecaoMestre?: boolean } | null;
  modificadorEfeitosDados?: number;
  dadosOriginais?: number;
  d10?: {
    positivos?: number; negativos?: number; minimo: number; lancados: number;
    sucessos: number; falhas: number;
    avaliacao?: { valor: number; face: number; classe: ClasseD10; sucesso: boolean }[];
  } | null;
}

/** Converte uma rolagem autorizada em itens do tabuleiro 3D, com o
 *  estado visual por dado derivado da classificação oficial (D10). */
function itensDoRol(r: RolagemMesa): ItemDadoMesa[] {
  const av = r.d10?.avaliacao;
  const usarAvaliacao = !!av && r.dados.length === 1 && r.lados[0] === 10;
  return r.dados.flatMap((resultados, gi) =>
    resultados.map((v, vi) => {
      const item: ItemDadoMesa = { lados: r.lados[gi], valor: v };
      if (r.d10 && usarAvaliacao) {
        const a = av[vi] ?? classificarD10(v, r.d10.minimo);
        item.estado = efeitoDaClasse(a.classe);
      }
      return item;
    }),
  );
}

/** Categoria/tipo do campo em texto legível — derivada APENAS dos
 *  metadados que o servidor sanitizou da estrutura validada da ficha
 *  (campoDoSkillRef). Ordem: categoria livre → semantico → tipo;
 *  valores internos desconhecidos nunca aparecem crus. */
const SEMANTICO_CAMPO_ROTULO: Record<string, string> = {
  atributo: "Atributo", habilidade: "Habilidade", conhecimento: "Conhecimento",
  profissao: "Profissão", especializacao: "Especialização", poder: "Poder",
  vantagem: "Vantagem", defeito: "Defeito", talento: "Talento",
};
const TIPO_CAMPO_ROTULO: Record<string, string> = {
  texto: "Texto", texto_longo: "Texto", inteiro: "Número", decimal: "Número",
  moeda: "Valor", data: "Data", checkbox: "Marcação", selecao_unica: "Opção",
  selecao_multipla: "Opções", selecao_nivel: "Nível", lista: "Lista",
  tabela: "Registro", calculado: "Calculado", referencia: "Referência",
};
function categoriaLegivelCampo(campo?: Record<string, string> | null): string | null {
  if (!campo) return null;
  const categoria = campo.categoria?.trim();
  if (categoria) return categoria;
  const semantico = campo.semantico ? SEMANTICO_CAMPO_ROTULO[campo.semantico] : undefined;
  if (semantico) return semantico;
  const tipo = campo.tipo ? TIPO_CAMPO_ROTULO[campo.tipo] : undefined;
  return tipo ?? null;
}

/** Rótulo da finalidade no histórico: dano mantém "Dano"; rolagem livre
 *  sem ficha é "Mão livre" (com motivo quando informado); teste de ficha
 *  se identifica por personagem/campo, não por este rótulo. */
function rotuloMotivoRolagem(r: RolagemMesa): string {
  if (r.modo === "dano") return r.motivo ?? "Dano";
  if (r.livre) return `Mão livre${r.motivo ? ` · ${r.motivo}` : ""}`;
  return r.motivo ?? "";
}

const LADOS = [4, 6, 8, 10, 20] as const;

/** Percentual da barra de HP do token: divisor real quando maximo>0;
 *  máximo/atual inválidos ou máximo <= 0 renderizam 0 (sem NaN); clamp 0–100. */
function percentualVida(atual: number, maximo: number): number {
  if (!Number.isFinite(atual) || !Number.isFinite(maximo) || maximo <= 0) return 0;
  return Math.max(0, Math.min(100, (atual / maximo) * 100));
}

/**
 * Validação local do HP manual (F19-B): exige ambos os campos preenchidos,
 * finitos, 0 <= atual <= máximo e máximo > 0 — decimais válidos aceitos.
 * Retorna {atual,maximo}, null quando ambos vazios, ou mensagem de erro.
 * O servidor continua sendo a autoridade final.
 */
function validarHpManual(atualTxt: string, maxTxt: string): { atual: number; maximo: number } | null | string {
  const a = atualTxt.trim(), m = maxTxt.trim();
  if (a === "" && m === "") return null;
  if (a === "" || m === "") return "HP manual exige valor atual e máximo (ou deixe ambos vazios).";
  const atual = Number(a), maximo = Number(m);
  if (!Number.isFinite(atual) || !Number.isFinite(maximo)) return "HP manual inválido: use números.";
  if (maximo <= 0 || atual < 0 || atual > maximo) return "HP manual inválido: use 0 ≤ atual ≤ máximo e máximo > 0.";
  return { atual, maximo };
}

function fmtTempo(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/**
 * Mescla o histórico HTTP com mensagens já recebidas pelo Socket.IO.
 * A consulta pode ter começado antes de um evento em tempo real e terminar
 * depois dele; substituir a lista nesse caso apagaria uma mensagem legítima.
 */
function mesclarMensagens(historico: MensagemMesa[], atuais: MensagemMesa[]): MensagemMesa[] {
  const porId = new Map<string, MensagemMesa>();
  for (const mensagem of historico) porId.set(mensagem.id, mensagem);
  for (const mensagem of atuais) {
    if (!porId.has(mensagem.id)) porId.set(mensagem.id, mensagem);
  }
  return [...porId.values()]
    .sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt))
    .slice(-400);
}

export default function Mesa({ campaignId, campanha }: Props) {
  const [sessoes, setSessoes] = useState<Sessao[]>([]);
  const [ativa, setAtiva] = useState<Sessao | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const souMestre = campanha?.meuPapel === "mestre";
  const seqSessoesRef = useRef(0);
  const ativaRef = useRef<Sessao | null>(null);
  useEffect(() => { ativaRef.current = ativa; }, [ativa]);

  const carregar = useCallback(async () => {
    const seq = ++seqSessoesRef.current;
    try {
      const { sessoes } = await api.listarSessoes(campaignId);
      if (seq !== seqSessoesRef.current) return; // resposta de geração antiga
      setSessoes(sessoes);
      setErro(null);
      return sessoes;
    } catch (e) { setErro(e instanceof Error ? e.message : "Erro"); return null; }
  }, [campaignId]);

  useEffect(() => { void carregar(); }, [carregar]);

  // campanha:restaurada — snapshot/import substituiu o estado: a sessão
  // selecionada pode ter sumido ou trocado de ID. Rebusca a lista real
  // (resposta de geração antiga é descartada pelo seq) e, se o ID não
  // existir mais, desmonta a MesaView — nenhum mapa/token/mensagem da
  // sessão antiga permanece na tela.
  const [restKey, setRestKey] = useState(0);
  useEffect(() => {
    const socket = getSocket();
    const aoRestaurada = (d: { campaignId?: string }) => {
      if (d?.campaignId !== campaignId) return;
      // Socket.IO chama este handler fora do ciclo React. O flushSync
      // confirma o bloqueio no DOM antes do próximo paint; setState comum
      // pode ser adiado e deixar um frame com tokens da sessão pré-restore.
      flushSync(() => setRestKey((k) => k + 1));
      void carregar().then((lista) => {
        if (!lista) return;
        setAtiva((atual) => {
          if (!atual) return atual;
          const mantida = lista.find((s) => s.id === atual.id) ?? null;
          return mantida; // ID preservado revalida via ACK; ID removido desmonta
        });
      });
    };
    socket.on("campanha:restaurada", aoRestaurada);
    return () => { socket.off("campanha:restaurada", aoRestaurada); };
  }, [campaignId, carregar]);

  // Reconexão com a lista de sessões aberta (MesaView desmontada):
  // Campanha.tsx pula o entrar-campanha no connect quando a aba é Mesa
  // (a MesaView cobriria o caso montada) — sem sessão aberta ninguém
  // reingressa na room campanha:* e o cliente perde campanha:restaurada
  // para sempre (lista congelada após restore/import).
  useEffect(() => {
    const socket = getSocket();
    const aoConnect = () => {
      if (!ativaRef.current) socket.emit("entrar-campanha", campaignId, () => undefined);
    };
    socket.on("connect", aoConnect);
    return () => { socket.off("connect", aoConnect); };
  }, [campaignId]);

  if (ativa) {
    // A identidade da sessão é também a identidade da view: a troca desmonta
    // a instância anterior e impede respostas HTTP atrasadas de repovoarem o
    // estado da nova sessão (inclusive mensagens privadas do histórico).
    return <MesaView key={ativa.id} campaignId={campaignId} sessao={ativa} souMestre={souMestre} restKey={restKey} aoSair={() => { setAtiva(null); void carregar(); }} />;
  }

  return (
    <section className="cartao">
      <div className="linha-entre">
        <h2>Mesa</h2>
        {souMestre && (
          <button onClick={async () => {
            try { const { sessao } = await api.criarSessao(campaignId); setAtiva(sessao); }
            catch (e) { setErro(e instanceof Error ? e.message : "Erro"); }
          }}>Iniciar sessão</button>
        )}
      </div>
      {erro && <p className="erro">{erro}</p>}
      {sessoes.length === 0 ? <p className="meta">Nenhuma sessão ainda.</p> : (
        <table className="tabela">
          <thead><tr><th>#</th><th>Nome</th><th>Status</th><th>Início</th></tr></thead>
          <tbody>
            {sessoes.map((s) => (
              <tr key={s.id} className="clicavel" onClick={() => s.status !== "encerrada" && setAtiva(s)}>
                <td>{s.number}</td>
                <td>{s.name}</td>
                <td><span className={`badge badge-${s.status === "ativa" ? "aprovada" : s.status === "pausada" ? "devolvida" : "bloqueada"}`}>{s.status}</span></td>
                <td>{s.startedAt ? new Date(s.startedAt).toLocaleString("pt-BR") : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

// ================= VIEW DA MESA =================

function MesaView({ campaignId, sessao, souMestre, restKey = 0, aoSair }: {
  campaignId: string; sessao: Sessao; souMestre: boolean; restKey?: number; aoSair: () => void;
}) {
  const [mensagens, setMensagens] = useState<MensagemMesa[]>([]);
  const [testes, setTestes] = useState<TesteMesa[]>([]);
  const [turnos, setTurnos] = useState<TurnosState>({ ordem: [], atual: -1, ativo: false });
  const [timer, setTimer] = useState<TimerView | null>(sessao.timerState ?? null);
  const [duracaoTimerMinutos, setDuracaoTimerMinutos] = useState("5");
  const [dadosIniciativa, setDadosIniciativa] = useState("1");
  const [npcsIniciativa, setNpcsIniciativa] = useState<string[]>([]);
  const [online, setOnline] = useState<string[]>([]);
  const [membros, setMembros] = useState<Membro[]>([]);
  const [personagens, setPersonagens] = useState<PersonagemResumo[]>([]);
  const [falaComo, setFalaComo] = useState("");
  const [generoNarrador, setGeneroNarrador] = useState<"feminina" | "masculina">("feminina");
  const [vozAutomatica, setVozAutomatica] = useState(true);
  const [vozAtiva, setVozAtiva] = useState(false);
  const [avisoVoz, setAvisoVoz] = useState<string | null>(null);
  const vozAutomaticaRef = useRef(true);
  const vozAtivaRef = useRef(false);
  const mensagensFaladasRef = useRef(new Set<string>());
  const filaVozRef = useRef<ReturnType<typeof criarFilaMestreVoice> | null>(null);
  const [vozDisponivel, setVozDisponivel] = useState(false);
  // A fila pertence ao ciclo de vida do efeito, não ao render. No React
  // StrictMode (desenvolvimento), o setup/cleanup/setup extra destrói a
  // primeira fila; o segundo setup cria uma instância nova e utilizável.
  useEffect(() => {
    const fila = criarFilaMestreVoice();
    filaVozRef.current = fila;
    setVozDisponivel(fila.disponivel);
    return () => {
      fila.destruir();
      if (filaVozRef.current === fila) filaVozRef.current = null;
    };
  }, []);
  useEffect(() => { vozAtivaRef.current = vozAtiva; }, [vozAtiva]);
  // A fila é local à sessão: ao alternar de sessão na mesma MesaView,
  // cancela áudio pendente e limpa a deduplicação para não narrar conteúdo
  // que pertence à sessão anterior.
  const sessaoVozRef = useRef(sessao.id);
  useEffect(() => {
    if (sessaoVozRef.current === sessao.id) return;
    sessaoVozRef.current = sessao.id;
    filaVozRef.current?.parar();
    mensagensFaladasRef.current.clear();
  }, [sessao.id]);
  const [papel, setPapel] = useState<string>(souMestre ? "mestre" : "jogador");
  const [encontrosCombate, setEncontrosCombate] = useState<EncontroCombateMesa[]>([]);
  useEffect(() => {
    if (papel === "espectador") { setEncontrosCombate([]); return; }
    let ativo = true;
    api.listarEncontrosCombate(campaignId)
      .then((resposta) => { if (ativo) setEncontrosCombate(resposta.encontros.filter((e) => e.estado === "ativo")); })
      .catch(() => { if (ativo) setEncontrosCombate([]); });
    return () => { ativo = false; };
  }, [campaignId, papel]);
  // papel ATUAL vem do ACK de mesa:entrar — a prop inicial só serve
  // para o primeiro render; após cada entrada/reentrada o servidor é
  // a fonte de verdade para todos os controles administrativos.
  const ehMestreAtual = papel === "mestre";
  const personagensFalantes = personagens.filter((p) =>
    p.status !== "arquivado" && (ehMestreAtual || (p.ehEu && !p.isNpc))
  );
  useEffect(() => {
    const proprios = personagens.filter((p) => p.ehEu && !p.isNpc && p.status !== "arquivado");
    if (proprios.length === 1) setFalaComo((atual) => atual || proprios[0].id);
  }, [personagens]);
  const avisoAoAtivarVoz = (fila: ReturnType<typeof criarFilaMestreVoice>) => {
    if (fila.temVozEmPortugues === false) {
      return "Nenhuma voz em português foi encontrada neste dispositivo. O navegador tentará usar a voz padrão; instale uma voz pt-BR nas configurações do sistema para melhor resultado.";
    }
    if (fila.temVozEmPortugues === null) {
      return "Voz ativada. O navegador ainda não listou as vozes instaladas; a seleção pode usar a voz padrão até elas carregarem.";
    }
    return "Voz ativada neste dispositivo. As vozes disponíveis dependem do navegador e do sistema.";
  };
  const falarMensagem = (mensagem: MensagemMesa) => {
    const fila = filaVozRef.current;
    if (!fila?.disponivel) { setAvisoVoz("Este navegador não oferece leitura de voz. O chat continua funcionando normalmente."); return; }
    if (!fila.ativa) {
      if (!fila.ativar()) return;
      vozAtivaRef.current = true;
      setVozAtiva(true);
      setAvisoVoz(avisoAoAtivarVoz(fila));
    }
    fila.enfileirar(mensagem.content, mensagem.speakerGender ?? null);
  };
  const ativarVoz = () => {
    const fila = filaVozRef.current;
    if (!fila?.ativar()) { setAvisoVoz("Este navegador não oferece leitura de voz."); return; }
    vozAtivaRef.current = true;
    setVozAtiva(true);
    setAvisoVoz(avisoAoAtivarVoz(fila));
  };
  const pararVoz = () => filaVozRef.current?.parar();
  const [entradaFalhou, setEntradaFalhou] = useState(false);
  // A mudança de restKey bloqueia a primeira renderização pós-restore,
  // antes mesmo do useEffect limpar o estado mantido em memória.
  const restKeyAplicadoRef = useRef(restKey);
  const [podeEnviar, setPodeEnviar] = useState(true);
  // geração de permissões: incrementa a cada mesa:permissao:atualizada —
  // respostas assíncronas de sincronização emitidas antes da mudança mais
  // recente são descartadas (não restauram papel/permissões obsoletos)
  const [permSeq, setPermSeq] = useState(0);
  const permSeqRef = useRef(0);
  // papel efetivo conhecido pelo cliente — atualizado SINCRONAMENTE no
  // handler do evento privado (antes de qualquer render) para que a
  // comparação de privilégio nunca use um valor defasado de efeito
  const papelRef = useRef(papel);
  useEffect(() => { papelRef.current = papel; }, [papel]);
  const nivelPapelFn = (p?: string | null) => (p === "mestre" ? 2 : p === "espectador" ? 0 : 1);
  // queda de privilégio pendente de sincronização autorizada: o
  // tabuleiro VTT NÃO pode renderizar a visão anterior enquanto a
  // resposta válida da geração atual não chegar — estado participa do
  // render (não depende de useEffect para ativar a proteção)
  const [visaoBloqueada, setVisaoBloqueada] = useState(false);
  // recarga filtrada por papel: descarta resposta de geração antiga —
  // dados privados recebidos enquanto o usuário era mestre não podem
  // ser repovoados por HTTP emitido antes da mudança de papel
  const recarregarFiltrado = useCallback(() => {
    const seq = permSeqRef.current;
    void Promise.all([
      api.listarMensagens(campaignId, sessao.id),
      api.listarTestes(campaignId, sessao.id),
      api.obterEstadoMesa(campaignId, sessao.id),
    ]).then(([msgs, tes, est]) => {
      // geração superada: rebusca sob a seq vigente — um evento de
      // permissão (sem troca de papel) pode não disparar novo reload e
      // a lista ficaria vazia/obsoleta até a próxima mudança de papel
      if (seq !== permSeqRef.current) { recarregarFiltrado(); return; }
      setMensagens((atuais) => mesclarMensagens(msgs.mensagens, atuais));
      setTestes(tes.testes);
      setTurnos(est.turnos);
      setTimer(est.sessao.timerState ?? null);
      setSessaoAtual(est.sessao);
    }).catch(() => undefined);
  }, [campaignId, sessao.id]);
  const revogadoRef = useRef(false);
  const [meuUserId, setMeuUserId] = useState<string>("");
  // meuUserId também em ref: callbacks de socket não podem usar um
  // closure com o valor antigo após troca de conta/papel
  const meuUserIdRef = useRef("");
  useEffect(() => { meuUserIdRef.current = meuUserId; }, [meuUserId]);
  // espelhos em ref do estado carregado pela API confiável — os handlers
  // de socket são registrados uma vez e não podem capturar `personagens`/
  // `testes` obsoletos do closure; ehEu vem do servidor (listarPersonagens)
  const personagensRef = useRef<PersonagemResumo[]>([]);
  const testesRef = useRef<TesteMesa[]>([]);
  useEffect(() => { personagensRef.current = personagens; }, [personagens]);
  useEffect(() => { testesRef.current = testes; }, [testes]);
  // personagens acompanham o papel efetivo: mestre/jogador recebem a
  // lista autorizada pelo servidor; espectador não consulta o endpoint
  // (a requisição seria recusada) — a lista é esvaziada. A geração
  // permSeqRef descarta respostas emitidas antes da mudança de papel
  // mais recente: um GET iniciado como mestre não pode repovoar a
  // lista depois de um rebaixamento.
  const recarregarPersonagens = useCallback(() => {
    const seq = permSeqRef.current;
    const limpar = () => { personagensRef.current = []; setPersonagens([]); };
    if (papelRef.current === "espectador") { limpar(); return; }
    void api.listarPersonagens(campaignId).then((pers) => {
      // idem: geração superada → rebusca com a seq atual (ver recarregarFiltrado)
      if (seq !== permSeqRef.current) { recarregarPersonagens(); return; }
      personagensRef.current = pers.personagens;
      setPersonagens(pers.personagens);
    }).catch(() => {
      if (seq !== permSeqRef.current) { recarregarPersonagens(); return; }
      limpar(); // erro: não conservar lista privilegiada obsoleta
    });
  }, [campaignId]);
  const [texto, setTexto] = useState("");
  const [comoAcao, setComoAcao] = useState(false);
  const [privado, setPrivado] = useState(false);
  const [secreto, setSecreto] = useState(false);
  const [destinoPriv, setDestinoPriv] = useState("");
  const [rolagens, setRolagens] = useState<RolagemMesa[]>([]);
  const [minimoD10, setMinimoD10] = useState(6);
  const [elementosRegras, setElementosRegras] = useState<ElementoRegra[]>([]);
  // Preferências individuais de visibilidade (Issue #147) — compartilhadas
  // com o PainelDados para que os toggles afetem Mesa e painel juntos.
  const prefsDados = usePreferenciasDados();
  // Tumble otimista do próprio lançamento: dados "no ar" até o evento
  // oficial do servidor chegar — mesma semente (requestId) do rollId,
  // então a trajetória continua sem reiniciar a física.
  const [pendente, setPendente] = useState<{ dados: ItemDadoMesa[]; semente: number; ts: number } | null>(null);
  const aoPendencia = useCallback((dados: ItemDadoMesa[] | null, requestId: string) => {
    setPendente(dados ? { dados, semente: seedDeId(requestId), ts: Date.now() } : null);
  }, []);
  const [erro, setErro] = useState<string | null>(null);
  const [sessaoAtual, setSessaoAtual] = useState(sessao);
  const [confirmandoEncerrar, setConfirmandoEncerrar] = useState(false);
  const [ocupadoEncerrar, setOcupadoEncerrar] = useState(false);
  const chatRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);
  const [, forcarTick] = useState(0);

  const souDonoTeste = useCallback((t: TesteMesa) => {
    const p = personagens.find((x) => x.id === t.characterId);
    return !!p?.ehEu;
  }, [personagens]);

  // erro assíncrono genérico (REST, filho) não pode sobrescrever a
  // mensagem terminal de revogação — ela só sai com reativação ativa
  const reportarErro = useCallback((msg: string | null) => {
    if (msg !== null && !revogadoRef.current) setErro(msg);
  }, []);

  const carregarMembrosAtivos = useCallback(async () => {
    const porId = new Map<string, Membro>();
    let offset = 0;
    while (true) {
      const pagina = await api.buscarMembros(campaignId, {
        limite: 50, offset, somenteAtivos: true,
      });
      for (const membro of pagina.membros) porId.set(membro.membershipId, membro);
      if (!pagina.paginacao?.temMais || pagina.membros.length === 0) break;
      offset += pagina.membros.length;
    }
    return [...porId.values()];
  }, [campaignId]);

  // carga completa (mensagens, testes, turnos, timer, sessão, membros,
  // personagens, regras): geração própria via permSeqRef — respostas de
  // gerações antigas são descartadas. Usada na carga inicial, na
  // reconexão e após campanha:restaurada com ID preservado.
  const recarregarCompleta = useCallback(() => {
    const seq = permSeqRef.current;
    void (async () => {
      try {
        const [msgs, tes, est, mem, pers, configRegras, efeitosCombate] = await Promise.all([
          api.listarMensagens(campaignId, sessao.id),
          api.listarTestes(campaignId, sessao.id),
          api.obterEstadoMesa(campaignId, sessao.id),
          carregarMembrosAtivos().catch(() => [] as Membro[]),
          papelRef.current === "espectador"
            ? Promise.resolve({ personagens: [] as PersonagemResumo[] })
            : api.listarPersonagens(campaignId).catch(() => ({ personagens: [] as PersonagemResumo[] })),
          api.obterConfigRegras(campaignId).catch(() => null),
          api.listarEfeitosCombate(campaignId).catch(() => ({ elementos: [] as ElementoRegra[] })),
        ]);
        // geração superada → rebusca com a seq vigente (mesmo motivo de
        // recarregarFiltrado/recarregarPersonagens)
        if (seq !== permSeqRef.current) { recarregarCompleta(); return; }
        setMensagens((atuais) => mesclarMensagens(msgs.mensagens, atuais));
        setTestes(tes.testes);
        setTurnos(est.turnos);
        setTimer(est.sessao.timerState ?? null);
        setSessaoAtual(est.sessao);
        setMembros(mem);
        setPersonagens(pers.personagens);
        const minD10 = configRegras?.config?.dados?.d10SucessoMinimo;
        if (typeof minD10 === "number") setMinimoD10(minD10);
        setElementosRegras(Array.isArray(efeitosCombate?.elementos) ? efeitosCombate.elementos : []);
        const eu = mem.find((m) => m.ehEu);
        if (eu) setMeuUserId(eu.userId);
      } catch (e) { reportarErro(e instanceof Error ? e.message : "Erro ao carregar mesa"); }
    })();
  }, [campaignId, sessao.id, reportarErro, carregarMembrosAtivos]);

  // Troca de sessão na mesma MesaView: nunca mesclar o histórico anterior
  // com a resposta da nova sessão. A visão fica bloqueada até mesa:entrar
  // confirmar a nova sessão; o merge de mensagens passa a começar vazio.
  const sessaoEstadoRef = useRef(sessao.id);
  useEffect(() => {
    if (sessaoEstadoRef.current === sessao.id) return;
    sessaoEstadoRef.current = sessao.id;
    setEntradaFalhou(true);
    setPapel("espectador");
    papelRef.current = "espectador";
    setPodeEnviar(false);
    setMensagens([]);
    setTestes([]);
    setRolagens([]);
    setTurnos({ ordem: [], atual: -1, ativo: false });
    setTimer(sessao.timerState ?? null);
    setSessaoAtual(sessao);
    setPendente(null);
    setOnline([]);
    setTexto("");
    setComoAcao(false);
    setPrivado(false);
    setSecreto(false);
    setDestinoPriv("");
    setErro(null);
  }, [sessao.id]);

  // Restauração da campanha invalida a visão anterior imediatamente.
  // Só o ACK mesa:entrar pode retirar o bloqueio e instalar o novo vttState.
  useEffect(() => {
    if (restKey > 0) {
      setEntradaFalhou(true);
      setVisaoBloqueada(true);
      setPodeEnviar(false);
      setMensagens([]);
      setTestes([]);
      setRolagens([]);
      setTurnos({ ordem: [], atual: -1, ativo: false });
      setTimer(null);
      setMembros([]);
      setPersonagens([]);
      personagensRef.current = [];
      setOnline([]);
      setPendente(null);
      setSessaoAtual((atual) => ({ ...atual, vttState: null }));
      setErro("Campanha restaurada — validando novamente o acesso à mesa…");
    }
  }, [restKey]);

  // papel devolvido pela sincronização ordenada do VTT: autoritativo,
  // mas só se emitido depois da permissão mais recente recebida —
  // permissões individuais só mudam via evento privado ou ACK de entrada
  // (o sync não transporta permissões)
  const aoPapelServidorEstavel = useCallback((p: string | undefined, seq: number) => {
    if (seq !== permSeqRef.current) return;
    // ACK válido da geração atual: visão autorizada aplicada pelo
    // filho — libera o bloqueio de queda de privilégio e rebusca o
    // histórico já filtrado pelo papel confirmado
    setVisaoBloqueada(false);
    recarregarFiltrado();
    if (!p) return;
    const papelAntes = papelRef.current;
    papelRef.current = p;
    setPapel(p);
    if (p !== papelAntes) recarregarPersonagens();
  }, [recarregarFiltrado, recarregarPersonagens]);

  // socket
  useEffect(() => {
    const socket = getSocket();
    socket.emit("entrar-campanha", campaignId, () => undefined);

    // Filtro de autorização no cliente (defesa em profundidade — o
    // servidor também filtra na emissão e no histórico): um evento
    // privado produzido antes de uma mudança de papel pode chegar
    // atrasado; a regra é a MESMA de mensagemVisivel/visibilidade do
    // backend, avaliada contra o papel ATUAL (papelRef, síncrono).
    const papelAtual = () => papelRef.current;
    const souMestreAtual = () => papelAtual() === "mestre";
    // `privado` contraditório prevalece: qualquer valor "truthy" que não
    // seja explicitamente false marca o conteúdo como privado — um
    // pacote visibility:"publica" + privado:true NUNCA vira público
    const flagPrivado = (v: unknown) => v != null && v !== false;
    const autorizaMensagem = (m: { visibility?: string; authorId?: string | null; recipients?: unknown; privado?: unknown }) => {
      const vis = m.visibility;
      // rótulos privados explícitos: mestre/secreta só para mestre atual
      if (vis === "mestre" || vis === "secreta") return souMestreAtual();
      if (vis === "privada") {
        if (souMestreAtual()) return true;
        const rec = Array.isArray(m.recipients) ? m.recipients : [];
        return m.authorId === meuUserIdRef.current || rec.includes(meuUserIdRef.current);
      }
      // publica/sistema sem flag privada → público; COM flag contraditória
      // o conteúdo é tratado como privado → só o mestre atual o vê
      if (vis === "publica" || vis === "sistema") return flagPrivado(m.privado) ? souMestreAtual() : true;
      // ausência/tipo inválido/rótulo desconhecido: fail-closed
      return souMestreAtual();
    };
    // propriedade atual do personagem segundo o estado carregado pela
    // API (ehEu é computado no servidor) — usada para autorizar conteúdo
    // privado do DONO do personagem, nunca por campos do próprio pacote
    const souDonoPersonagemRef = (characterId?: string | null) =>
      !!characterId && personagensRef.current.some((p) => p.id === characterId && p.ehEu);
    // teste conhecido pelo estado local: amarra o evento ao registro
    // já validado (characterId do pacote precisa bater com o do teste)
    const testeConhecidoRef = (testId?: string | null) =>
      !!testId ? testesRef.current.find((x) => x.id === testId) ?? null : null;
    // classificação fail-closed alinhada ao servidor: somente "publica"
    // é pública e somente "privada" chega ao dono — "mestre"/"secreta"/
    // "sistema"/ausente/inválido são exclusivos de mestres atuais.
    // `privado` contraditório nunca promove nada a público.
    const classeEventoTeste = (vis: unknown, flagPriv: unknown): "publica" | "privada" | "mestre" => {
      // a classificação RESERVADA prevalece sobre qualquer flag
      // contraditória: privado:true nunca rebaixa mestre/secreta/
      // desconhecida para um conteúdo que o dono possa ver
      if (vis === "mestre" || vis === "secreta") return "mestre";
      if (vis !== "publica" && vis !== "privada") return "mestre"; // ausente/nula/vazia/inválida
      if (vis === "privada") return "privada";
      return flagPrivado(flagPriv) ? "privada" : "publica";
    };
    const aoMensagem = (m: MensagemMesa & { autorNome?: string; visibility?: string; authorId?: string | null; recipients?: unknown }) => {
      // Isolamento por sessão (auditoria #149): mensagens privadas chegam
      // por usuario:<id> — uma aba de OUTRA sessão do mesmo usuário não
      // pode exibi-las. Validação explícita: sessionId null é a ÚNICA
      // forma legítima sem sessão (mensagem de campanha); UUID só passa
      // quando é ESTA sessão. undefined, vazio, tipo inválido ou UUID de
      // outra sessão → rejeita antes de qualquer filtro de conteúdo.
      if (m.sessionId !== null && m.sessionId !== sessao.id) return;
      if (!autorizaMensagem(m)) return; // autorização antes de armazenar ou narrar
      setMensagens((prev) => prev.some((x) => x.id === m.id) ? prev : [...prev.slice(-400), m]);
      // Apenas mensagens novas recebidas em tempo real entram na fila;
      // o histórico HTTP nunca é narrado ao abrir/reconectar a mesa.
      const jaRecebida = mensagensFaladasRef.current.has(m.id);
      if (!jaRecebida) mensagensFaladasRef.current.add(m.id);
      if (mensagensFaladasRef.current.size > 800) {
        const primeiro = mensagensFaladasRef.current.values().next().value;
        if (primeiro) mensagensFaladasRef.current.delete(primeiro);
      }
      if (
        !jaRecebida && vozAtivaRef.current && vozAutomaticaRef.current &&
        (m.kind === "texto" || m.kind === "acao")
      ) {
        filaVozRef.current?.enfileirar(m.content, m.speakerGender ?? null);
      }
    };
    const aoTeste = (t: TesteMesa & { alvo?: number | null; dados?: { lados: number; count: number }; pool?: { positivos: number; negativos: number; dadosLados: number }; privado?: boolean; visibility?: string }) => {
      // teste: só "publica" é pública e só "privada" chega ao dono;
      // mestre/secreta/desconhecida são exclusivas de mestres atuais —
      // Isolamento por sessão (auditoria #149): eventos privados chegam
      // por usuario:<id> — um listener de OUTRA sessão do mesmo usuário
      // não pode exibir teste que não é dela. Fail-closed.
      if ((t as { sessionId?: string }).sessionId !== sessao.id) return;
      // `privado:true` contraditório é tratado como privado
      const classe = classeEventoTeste((t as { visibility?: string }).visibility, (t as { privado?: unknown }).privado);
      if (classe === "mestre" && !souMestreAtual()) return;
      if (classe === "privada" && !souMestreAtual() && !souDonoPersonagemRef(t.characterId)) return;
      setTestes((prev) => prev.some((x) => x.id === t.id) ? prev : [t as TesteMesa, ...prev]);
      if (t.alvo !== undefined && t.alvo !== null) {
        setRolagens((r) => [...r, { id: `aviso-${t.id}`, dados: [], lados: [t.dados?.lados ?? 20], total: null, motivo: (t as { rotulo?: string }).rotulo ?? "Teste solicitado", autor: t.requestedBy, ts: Date.now() }]);
      }
    };
    const aoRolagem = (r: { id: string; sessionId?: string; testId?: string; characterId?: string | null; characterName?: string | null; dados?: number[]; grupos?: { lados: number; resultados: number[] }[]; total: number; lados?: number; count?: number; rolador?: string; papel?: string | null; solicitante?: string | null; campo?: Record<string, string> | null; motivo?: string | null; visibility?: string; privado?: unknown; userId?: string; alvo?: number | null; createdAt?: string; vitalidade?: { nivel: number; nome: string; penalidadeDados: number; dadosOriginais: number; dadosFinais: number; modificadorEfeitosDados?: number; excecaoMestre?: boolean } | null; modificadorEfeitosDados?: number; dadosOriginais?: number; d10?: { positivos?: number; negativos?: number; minimo: number; lancados: number; sucessos: number; falhas: number; avaliacao?: { valor: number; face: number; classe: ClasseD10; sucesso: boolean }[] } | null; modo?: string | null }) => {
      // Isolamento por sessão (auditoria #149): o usuário pode ter duas
      // sessões abertas — eventos privados chegam por usuario:<id> e um
      // listener de OUTRA sessão não pode exibir rolagem que não é dela.
      // Fail-closed: evento sem sessionId também é ignorado.
      if (r.sessionId !== sessao.id) return;
      // rolagem: mesma classificação fail-closed — mestre/secreta/
      // desconhecida só para mestre atual; privada segue a regra de
      // dono/teste conhecido/rolador livre
      const classeR = classeEventoTeste(r.visibility, r.privado);
      if (classeR === "mestre" && !souMestreAtual()) return;
      if (classeR === "privada" && !souMestreAtual()) {
        const tst = testeConhecidoRef(r.testId);
        // rolagem de teste que o cliente não conhece (estado da API/
        // eventos legítimos) é forjada ou fora de contexto — rejeita;
        // nunca cai no characterId livre do pacote
        if (r.testId && !tst) return;
        if (tst && r.characterId && tst.characterId !== r.characterId) return; // pacote inconsistente
        const donoOk = souDonoPersonagemRef(tst?.characterId ?? r.characterId);
        // rolagem DE TESTE: só mestre ou dono do personagem — userId
        // adulterado não autoriza. Rolagem LIVRE privada: o próprio
        // rolador também é destinatário legítimo (contrato do servidor)
        if (!donoOk && (r.testId || r.userId !== meuUserIdRef.current)) return;
      }
      if (r.testId) setTestes((prev) => prev.map((t) => t.id === r.testId ? { ...t, status: "rolado" } : t));
      const grupos = r.grupos ?? (r.dados ? [{ lados: r.lados ?? 20, resultados: r.dados }] : []);
      setRolagens((prev) => prev.some((x) => x.id === r.id) ? prev : [...prev, {
        id: r.id, dados: grupos.map((g) => g.resultados), lados: grupos.map((g) => g.lados),
        total: r.total, motivo: r.motivo ?? null, autor: r.rolador, ts: Date.now(),
        papel: r.papel ?? null, solicitante: r.solicitante ?? null,
        personagem: r.characterName ?? null, campo: r.campo ?? null, livre: !r.testId, modo: r.modo ?? null,
        vitalidade: r.vitalidade ?? null, modificadorEfeitosDados: r.modificadorEfeitosDados ?? 0,
        dadosOriginais: r.dadosOriginais, d10: r.d10 ?? null,
      }]);
    };
    const aoDecisao = (d: { testId: string; sessionId?: string; characterId?: string | null; outcome: string; nota?: string | null; characterName?: string; visibility?: string; privado?: unknown }) => {
      // mesmo isolamento por sessão do aoRolagem/aoTeste (auditoria #149)
      if (d.sessionId !== sessao.id) return;
      // decisão: mesma classificação fail-closed — mestre/secreta/
      // desconhecida só para mestre atual; privada exige teste conhecido
      // e dono atual do personagem (ehEu do estado da API)
      const classeD = classeEventoTeste(d.visibility, d.privado);
      if (classeD === "mestre" && !souMestreAtual()) return;
      if (classeD === "privada" && !souMestreAtual()) {
        const tst = testeConhecidoRef(d.testId);
        // decisão privada de teste desconhecido → forjada/fora de
        // contexto — rejeita (nunca usa characterId livre do pacote)
        if (d.testId && !tst) return;
        if (tst && d.characterId && tst.characterId !== d.characterId) return;
        if (!souDonoPersonagemRef(tst?.characterId ?? d.characterId)) return;
      }
      setTestes((prev) => prev.map((t) => t.id === d.testId ? { ...t, status: "decidido", outcome: d.outcome, outcomeNote: d.nota ?? null } : t));
    };
    const aoTurnos = (t: { turnos: TurnosState }) => setTurnos(t.turnos);
    const aoTimer = (t: TimerView & { sessionId?: string }) => {
      if (t.sessionId === sessao.id || !t.sessionId) setTimer(t);
    };
    const aoPresenca = (p: { sessionId: string; online: string[] }) => {
      if (p.sessionId === sessao.id) setOnline(p.online);
    };
    const aoSessao = () => {
      const seq = permSeqRef.current;
      void api.obterEstadoMesa(campaignId, sessao.id).then((e) => {
        if (seq !== permSeqRef.current) return; // resposta de geração antiga
        setSessaoAtual(e.sessao); setTurnos(e.turnos);
      }).catch(() => undefined);
    };
    // Notificação privada pós-persistência do servidor: papel/status/
    // permissões ATUAIS da minha membership nesta campanha. Só o canal
    // usuario:* a entrega — nunca é payload de campanha inteira.
    const aoPermissao = (d: { campaignId?: string; papel?: string; status?: string; permissoes?: { enviarMensagens?: boolean } }) => {
      if (d?.campaignId !== campaignId) return;
      permSeqRef.current += 1;
      setPermSeq(permSeqRef.current);
      if (d.status && d.status !== "ativo") {
        // revogação: o servidor já removeu este socket das salas da
        // sessão — invalidar a visão inteira até uma NOVA entrada
        // autorizada (nunca restaurar pelo ACK antigo)
        revogadoRef.current = true;
        setEntradaFalhou(true);
        setVisaoBloqueada(true);
        setPapel("espectador");
        papelRef.current = "espectador";
        // revogação invalida TODO o histórico carregado — inclusive o
        // que foi recebido enquanto o usuário tinha privilégios maiores
        setMensagens([]);
        setTestes([]);
        setRolagens([]);
        personagensRef.current = [];
        setPersonagens([]);
        setErro("Seu acesso a esta campanha foi revogado — entre novamente para solicitar acesso.");
        return;
      }
      if (revogadoRef.current) {
        // reativação: só um caminho de autorização novo restaura o acesso
        // — e somente com status "ativo" explícito. O emissor do servidor
        // (notificarPermissaoAtualizada) sempre envia status; evento sem
        // status ou com qualquer outro estado NÃO limpa o bloqueio.
        if (d.status === "ativo") {
          revogadoRef.current = false;
          setEntradaFalhou(false);
          setErro(null); // a mensagem de revogação não pode sobreviver à reautorização
          entrar();
        }
      }
      if (d.papel) {
        // compara o privilégio ANTES de aplicar: queda exige proteção
        // visual imediata (mesmo render) + invalidação do histórico
        // que pode conter dados do papel anterior (mensagens privadas/
        // secretas, testes e rolagens já carregados em memória)
        const papelAntes = papelRef.current;
        const nivelAntes = nivelPapelFn(papelAntes);
        const nivelDepois = nivelPapelFn(d.papel);
        if (nivelDepois < nivelAntes) {
          setVisaoBloqueada(true);
          setMensagens([]);
          setTestes([]);
          setRolagens([]);
          // redução de privilégio: a lista de personagens é limpa no
          // mesmo render — uma resposta HTTP emitida como papel anterior
          // não pode repovoá-la (guarda de geração em recarregarPersonagens)
          personagensRef.current = [];
          setPersonagens([]);
          recarregarFiltrado();
        } else {
          setVisaoBloqueada(false);
        }
        papelRef.current = d.papel;
        setPapel(d.papel);
        if (d.papel !== papelAntes) recarregarPersonagens();
      }
      // mesma regra do servidor (mesa:mensagem): espectador só envia se
      // tiver enviarMensagens explícito
      setPodeEnviar((d.papel ?? "jogador") !== "espectador" || d.permissoes?.enviarMensagens === true);
    };
    socket.on("mesa:mensagem", aoMensagem);
    socket.on("mesa:teste", aoTeste);
    socket.on("mesa:rolagem", aoRolagem);
    socket.on("mesa:decisao", aoDecisao);
    socket.on("mesa:turnos", aoTurnos);
    socket.on("mesa:timer", aoTimer);
    socket.on("mesa:presenca", aoPresenca);
    socket.on("sessao:atualizada", aoSessao);
    socket.on("mesa:permissao:atualizada", aoPermissao);

    // mesa:entrar também na reconexão do socket: sem isso o novo socket
    // nunca volta à sala sessao:* e a mesa (vtt, chat, timer) fica muda
    // até recarregar a página. O servidor revalida tudo e devolve o
    // vttState filtrado — a visão é reconstruída do zero. A intenção de
    // permanecer na sessão NÃO depende de ACK anterior: se o socket
    // cair depois de o servidor processar a entrada mas antes do ACK,
    // a reconexão precisa solicitar nova entrada mesmo assim. O listener
    // é registrado antes da primeira solicitação; socket já conectado
    // entra uma única vez, desconectado aguarda o connect.
    let ativo = true;
    let entradaPendente = false;
    let tentativaEntrada = 0;
    const entrar = () => {
      // nunca envia entrada com socket desconectado (o emit seria
      // enfileirado); uma única entrada ativa por conexão
      if (!ativo || entradaPendente || !socket.connected) return;
      // reconexão = novo socket.id no servidor: as rooms campanha:*/
      // sessao:* são por conexão e precisam ser refeitas — sem isso a
      // mesa fica surda a eventos de campanha (restauração, presença)
      socket.emit("entrar-campanha", campaignId, () => undefined);
      const tentativa = ++tentativaEntrada;
      entradaPendente = true;
      socket.emit("mesa:entrar", { sessionId: sessao.id }, (r: { ok?: boolean; papel?: string; podeEnviar?: boolean; turnos?: TurnosState; presenca?: string[]; sessao?: Sessao; erro?: string; codigo?: string; retryAfterMs?: number }) => {
        // ACK de tentativa antiga (conexão anterior) não libera a
        // trava nem atualiza estado de uma tentativa mais recente
        if (!ativo || tentativa !== tentativaEntrada) return;
        entradaPendente = false;
        if (r?.ok) {
          // O ACK é o primeiro estado de mesa filtrado após a restauração.
          // Só aqui a visão pode voltar a ser exibida.
          restKeyAplicadoRef.current = restKey;
          setEntradaFalhou(false);
          setVisaoBloqueada(false);
          setErro(null);
          if (r.papel) { papelRef.current = r.papel; setPapel(r.papel); }
          if (typeof r.podeEnviar === "boolean") setPodeEnviar(r.podeEnviar);
          if (r.turnos) setTurnos(r.turnos);
          if (r.presenca) setOnline(r.presenca);
          if (r.sessao) setSessaoAtual(r.sessao); // inclui vttState fresco (mapa/tokens/névoa)
          // reconexão pode ter perdido campanha:restaurada: a entrada
          // autorizada devolve o estado atual — recarga COMPLETA
          // (mensagens/testes/membros/personagens/regras/timer/sessão)
          // descartando gerações HTTP antigas via permSeqRef
          recarregarCompleta();
        } else {
          // Uma revogação já recebida é mais específica que QUALQUER ACK
          // posterior — inclusive "Sessão não encontrada" de um ID
          // substituído por restauração/importação e RATE_LIMITED
          // transitório: sem esta guarda o aoSair() abaixo desmontaria a
          // view, o retry reagendaria entradas contra uma sessão morta e
          // a mensagem de revogação seria apagada, devolvendo o usuário
          // à lista como se nada tivesse acontecido. O ACK não pode
          // apagar a causa nem fazer parecer que a mesa está autorizada.
          if (revogadoRef.current) {
            setEntradaFalhou(true);
            setPapel("espectador");
            papelRef.current = "espectador";
            setErro("Seu acesso a esta campanha foi revogado — entre novamente para solicitar acesso.");
            return;
          }
          // RATE_LIMITED é transitório, não rejeição de autorização —
          // mas a espera não pode manter dados privilegiados visíveis:
          // bloqueia a visão imediatamente e reagenda a entrada após
          // retryAfterMs; um ACK autorizado reconstrói tudo
          const espera = retryAfterDoAck(r);
          if (espera !== null) {
            const msg = avisoRateLimit(espera);
            if (msg) setErro(msg);
            setEntradaFalhou(true);
            setPapel("espectador");
            window.setTimeout(() => { if (ativo) entrar(); }, espera + 250);
            return;
          }
          // sessão substituída por restauração/importação: o ID não
          // existe mais — desmonta a view e volta à lista real em vez
          // de manter mapa/tokens/mensagens de uma sessão morta
          if (typeof r?.erro === "string" && /não encontrada/i.test(r.erro)) { aoSair(); return; }
          // rejeição de autorização: invalida a visão — o servidor
          // não juntou o socket à sala, então nenhum evento novo
          // chegará; controles e painel saem de cena até nova entrada
          setEntradaFalhou(true);
          setPapel("espectador");
          setErro("Não foi possível entrar na mesa — acesso não autorizado");
        }
      });
    };
    const aoConnect = () => entrar();
    // disconnect invalida a tentativa em curso: o próximo connect
    // dispara nova entrada mesmo que o ACK anterior nunca tenha chegado
    const aoDisconnect = () => { entradaPendente = false; };
    socket.on("connect", aoConnect);
    socket.on("disconnect", aoDisconnect);
    if (socket.connected) entrar();

    return () => {
      ativo = false;
      socket.emit("mesa:sair", { sessionId: sessao.id });
      socket.off("mesa:mensagem", aoMensagem);
      socket.off("mesa:teste", aoTeste);
      socket.off("mesa:rolagem", aoRolagem);
      socket.off("mesa:decisao", aoDecisao);
      socket.off("mesa:turnos", aoTurnos);
      socket.off("mesa:timer", aoTimer);
      socket.off("mesa:presenca", aoPresenca);
      socket.off("sessao:atualizada", aoSessao);
      socket.off("mesa:permissao:atualizada", aoPermissao);
      socket.off("connect", aoConnect);
      socket.off("disconnect", aoDisconnect);
      socket.emit("sair-campanha", campaignId);
    };
  }, [campaignId, sessao.id, recarregarFiltrado, recarregarCompleta, recarregarPersonagens, restKey]);

  // auto-scroll chat
  useEffect(() => { chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight }); }, [mensagens.length]);

  // tick local do timer entre eventos do servidor
  useEffect(() => {
    if (timer?.status !== "rodando") return;
    timerRef.current = window.setInterval(() => forcarTick((n) => n + 1), 500);
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [timer?.status]);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const content = texto.trim();
    if (!content) return;
    const socket = getSocket();
    socket.emit("mesa:mensagem", {
      sessionId: sessao.id, content, clientId: crypto.randomUUID(),
      tipo: comoAcao ? "acao" : "texto",
      visibilidade: secreto ? "secreta" : privado ? "privada" : "publica",
      destinatarioUserId: privado ? destinoPriv || undefined : undefined,
      speakerCharacterId: falaComo && falaComo !== "__narrador__" ? falaComo : undefined,
      speakerNarrator: falaComo === "__narrador__",
      speakerNarratorGender: falaComo === "__narrador__" ? generoNarrador : undefined,
    }, (r: { ok?: boolean; erro?: string; codigo?: string; retryAfterMs?: number }) => {
      const espera = retryAfterDoAck(r);
      if (espera !== null) { const msg = avisoRateLimit(espera); if (msg) reportarErro(msg); return; }
      if (!r?.ok) reportarErro(r?.erro ?? "Falha ao enviar");
      else setTexto("");
    });
  };

  const socketEmit = (evento: string, payload: Record<string, unknown>, cb?: (r: { ok?: boolean; erro?: string; codigo?: string; retryAfterMs?: number }) => void) => {
    getSocket().emit(evento, { sessionId: sessao.id, ...payload }, cb ?? ((r: { ok?: boolean; erro?: string; codigo?: string; retryAfterMs?: number }) => {
      const espera = retryAfterDoAck(r);
      if (espera !== null) { const msg = avisoRateLimit(espera); if (msg) reportarErro(msg); return; }
      if (r && !r.ok) reportarErro(r.erro ?? "Erro");
    }));
  };

  const pausarSessao = async () => {
    const novo = sessaoAtual.status === "pausada" ? "ativa" : "pausada";
    await api.atualizarSessao(campaignId, sessao.id, { status: novo });
    setSessaoAtual({ ...sessaoAtual, status: novo });
  };
  const encerrarSessao = async () => {
    if (ocupadoEncerrar) return;
    setOcupadoEncerrar(true);
    try {
      await api.atualizarSessao(campaignId, sessao.id, { status: "encerrada" });
      aoSair();
    } finally {
      setOcupadoEncerrar(false);
    }
  };

  const restantes = timer?.status === "rodando" && timer.endsAt && timer.servidorAgora
    ? Math.max(0, timer.endsAt - timer.servidorAgora)
    : timer?.remainingMs ?? 0;
  const minutosTimer = duracaoTimerMinutos.trim() === "" ? NaN : Number(duracaoTimerMinutos);
  const duracaoTimerValida = Number.isInteger(minutosTimer) && minutosTimer >= 1 && minutosTimer <= 1440;
  const duracaoTimerSegundos = duracaoTimerValida ? minutosTimer * 60 : null;
  const acaoTimer = timer?.status === "rodando" ? "pausar" : timer?.status === "pausado" ? "retomar" : "iniciar";

  const testesPendentes = testes.filter((t) => t.status === "pendente");
  const testesRecentes = testes.filter((t) => t.status !== "pendente").slice(0, 10);

  const nomeMembro = (membershipId: string) => {
    const m = membros.find((x) => x.membershipId === membershipId);
    return m ? (m.displayName || m.username) : "?";
  };
  const nomeAtor = (atorId: string) => {
    const resultado = turnos.iniciativa?.find((r) => r.atorId === atorId);
    if (resultado) return resultado.nome;
    if (atorId.startsWith("npc:")) return personagens.find((p) => p.id === atorId.slice(4))?.name ?? "NPC";
    return nomeMembro(atorId);
  };
  // Estados legados podem ter ativo:true com ordem vazia ou `atual`
  // fora dos limites — sem ator resolvível a renderização não pode
  // chamar nomeAtor (que assume string válida).
  const atorAtualId = turnos.ativo && turnos.atual >= 0 ? turnos.ordem[turnos.atual] : undefined;
  const turnoAtualNome = atorAtualId ? nomeAtor(atorAtualId) : null;
  const npcsElegiveisIniciativa = personagens.filter((p) => p.isNpc && p.npcRevelado && p.status === "aprovada");
  const quantidadeDadosIniciativa = dadosIniciativa.trim() === "" ? NaN : Number(dadosIniciativa);
  const iniciativaValida = Number.isInteger(quantidadeDadosIniciativa) && quantidadeDadosIniciativa >= 1 && quantidadeDadosIniciativa <= 10;

  // Tabuleiro 3D compartilhado (Issue #147): mostra a ÚLTIMA rolagem
  // autorizada recebida via Socket.IO — pública para todos, privada só
  // para os destinatários do filtro fail-closed em aoRolagem. O tumble
  // otimista (pendente) só aparece enquanto for mais novo que o último
  // evento oficial; a mesma semente (requestId = rollId) mantém a
  // trajetória contínua quando o resultado chega.
  const ultimoQuadro = [...rolagens].reverse().find((r) => r.dados.some((g) => g.length > 0));
  const usandoPendente = !!pendente && (!ultimoQuadro || pendente.ts > ultimoQuadro.ts);
  const dadosQuadro: ItemDadoMesa[] = usandoPendente ? pendente!.dados : ultimoQuadro ? itensDoRol(ultimoQuadro) : [];
  const sementeQuadro = usandoPendente ? pendente!.semente : ultimoQuadro ? seedDeId(ultimoQuadro.id) : 7;
  const visibilidade = prefsDados.visibilidade;
  const podeLancar = papel !== "espectador" && sessaoAtual.status !== "encerrada";
  const painelDadosEl = podeLancar ? (
    <PainelDados
      sessionId={sessao.id} aoErro={reportarErro} minimoPadrao={minimoD10}
      souMestre={ehMestreAtual} prefsDados={prefsDados} aoPendencia={aoPendencia}
    />
  ) : null;
  // Espectadores (e sessões encerradas) não recebem lançadores, mas as
  // preferências de exibição são INDIVIDUAIS — cada usuário ajusta as
  // próprias sem ganhar controle de rolagem (auditoria #149).
  const exibicaoEl = !painelDadosEl ? <CartaoExibicao prefsDados={prefsDados} /> : null;

  // entrada rejeitada: não apresenta a visão antiga como atual —
  // sem chat, mapa, tokens nem controles até uma nova entrada autorizada
  if (sessaoEstadoRef.current !== sessao.id || entradaFalhou || restKey > restKeyAplicadoRef.current) {
    return (
      <div className="mesa-view">
        <section className="cartao">
          <div className="linha-entre">
            <h2>Mesa — {sessaoAtual.name}</h2>
            <button className="secundario" onClick={aoSair}>Sair da mesa</button>
          </div>
          {restKey > restKeyAplicadoRef.current
            ? <p className="erro">Campanha restaurada — validando novamente o acesso à mesa…</p>
            : erro
              ? <p className="erro">{erro}</p>
              : null}
        </section>
      </div>
    );
  }

  return (
    <div className="mesa-view">
    <>
      <section className="cartao">
        <div className="linha-entre">
          <div>
            <h2>Mesa — {sessaoAtual.name}</h2>
            <p className="meta">
              <span className={`badge badge-${sessaoAtual.status === "ativa" ? "aprovada" : "devolvida"}`}>{sessaoAtual.status}</span>
              {" "}Online: {online.length ? online.map((id) => membros.find((m) => m.userId === id)?.displayName || membros.find((m) => m.userId === id)?.username || "?").join(", ") : "ninguém"}
              {" · "}<IndicadorConexao />
            </p>
          </div>
          <div className="linha">
            {ehMestreAtual && sessaoAtual.status !== "encerrada" && (
              <>
                <button className="secundario" onClick={() => void pausarSessao()}>{sessaoAtual.status === "pausada" ? "Retomar" : "Pausar"}</button>
                <button className="perigo" onClick={() => setConfirmandoEncerrar(true)}>Encerrar</button>
              </>
            )}
            <button className="secundario" onClick={aoSair}>Sair da mesa</button>
          </div>
        </div>
        {erro && <p className="erro">{erro}</p>}
      </section>

      <div className="mesa-grade">
        {/* coluna esquerda: chat */}
        <section className="cartao mesa-chat">
          <div className="chat-cabecalho">
            <h3>Chat</h3>
            <div className="chat-voz-controles">
              <label className="check">
                <input type="checkbox" checked={vozAutomatica} onChange={(e) => {
                  const ativa = e.target.checked;
                  vozAutomaticaRef.current = ativa;
                  setVozAutomatica(ativa);
                }} />
                Ler novas mensagens
              </label>
              <button type="button" className="secundario" onClick={ativarVoz} disabled={!vozDisponivel}>
                {vozAtiva ? "Voz ativada" : "Ativar voz"}
              </button>
              <button type="button" className="secundario" onClick={pararVoz}>Parar</button>
            </div>
          </div>
          {avisoVoz && <p className="meta chat-voz-nota">{avisoVoz}</p>}
          <p className="meta chat-voz-nota">A voz é gerada neste dispositivo. O timbre depende das vozes disponíveis no navegador; alguns navegadores exigem o primeiro clique em “Ativar voz”.</p>
          <div className="chat-lista" ref={chatRef}>
            {mensagens.map((m) => (
              <div key={m.id} className={`chat-msg chat-${m.kind} ${m.visibility === "privada" ? "privada" : m.visibility === "mestre" ? "secreta" : ""}`}>
                <div className="chat-msg-topo">
                  <div>
                    <span className="chat-autor">{m.speakerName ?? m.autorNome ?? m.autor?.displayName ?? m.autor?.username ?? "Sistema"}</span>
                    {m.speakerName && <span className="chat-voz-identidade">por {m.autorNome ?? m.autor?.displayName ?? m.autor?.username ?? "membro da mesa"}</span>}
                    <span className="chat-hora">{new Date(m.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
                    {m.visibility === "privada" && <span className="tag">privada</span>}
                    {m.visibility === "mestre" && ehMestreAtual && <span className="tag">secreta</span>}
                  </div>
                  <button type="button" className="chat-ler" title="Ler mensagem em voz alta" onClick={() => falarMensagem(m)} disabled={!vozDisponivel}>Ler</button>
                </div>
                <div className="chat-conteudo">{m.content}</div>
              </div>
            ))}
            {mensagens.length === 0 && <p className="meta">Sem mensagens ainda.</p>}
          </div>
          {sessaoAtual.status !== "encerrada" && (papel !== "espectador" || podeEnviar) && (
            <form className="chat-form" onSubmit={enviar}>
              <div className="linha">
                <label className="check"><input type="checkbox" checked={comoAcao} onChange={(e) => setComoAcao(e.target.checked)} /> Ação</label>
                {ehMestreAtual && <>
                  <label className="check"><input type="checkbox" checked={privado} onChange={(e) => { setPrivado(e.target.checked); if (e.target.checked) setSecreto(false); }} /> Privada</label>
                  <label className="check"><input type="checkbox" checked={secreto} onChange={(e) => { setSecreto(e.target.checked); if (e.target.checked) setPrivado(false); }} /> Secreta</label>
                </>}
              </div>
              {privado && !secreto && (
                <select value={destinoPriv} onChange={(e) => setDestinoPriv(e.target.value)}>
                  <option value="">Destinatário…</option>
                  {membros.filter((m) => m.userId !== meuUserId).map((m) => <option key={m.userId} value={m.userId}>{m.displayName || m.username}</option>)}
                </select>
              )}
              <label className="chat-falar-como">
                <span>Falar como</span>
                <select value={falaComo} onChange={(e) => setFalaComo(e.target.value)}>
                  <option value="">Minha conta (sem personagem)</option>
                  {personagensFalantes.map((p) => <option key={p.id} value={p.id}>{p.name}{p.isNpc ? " · NPC" : ""}</option>)}
                  {ehMestreAtual && <option value="__narrador__">Narrador</option>}
                </select>
              </label>
              {falaComo === "__narrador__" && (
                <label className="chat-falar-como">
                  <span>Voz do narrador</span>
                  <select value={generoNarrador} onChange={(e) => setGeneroNarrador(e.target.value as "feminina" | "masculina")}>
                    <option value="feminina">Feminina</option>
                    <option value="masculina">Masculina</option>
                  </select>
                </label>
              )}
              <div className="linha">
                <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={comoAcao ? "Declare sua ação…" : "Mensagem…"} required />
                <button type="submit">Enviar</button>
              </div>
            </form>
          )}
          {papel === "espectador" && <p className="meta">{podeEnviar ? "Modo espectador — pode comentar no chat." : "Modo espectador — apenas leitura."}</p>}
        </section>

        {/* coluna direita: painéis */}
        <div className="mesa-lateral">
          {ehMestreAtual && sessaoAtual.status !== "encerrada" && (
            <PainelEncontrosCombate
              campaignId={campaignId}
              personagens={personagens}
              encontros={encontrosCombate}
              aoCriado={(encontro) => setEncontrosCombate((atuais) => [
                encontro,
                ...atuais.filter((atual) => atual.id !== encontro.id),
              ])}
              aoAtualizado={(encontro) => setEncontrosCombate((atuais) => encontro.estado === "ativo"
                ? [encontro, ...atuais.filter((atual) => atual.id !== encontro.id)]
                : atuais.filter((atual) => atual.id !== encontro.id))}
              aoErro={reportarErro}
            />
          )}
          {/* turno */}
          <section className="cartao">
            <h3>Turno</h3>
            {turnos.ativo ? (
              <p><strong>{turnoAtualNome ?? "—"}</strong> é a vez</p>
            ) : <p className="meta">Sem sequência ativa.</p>}
            {ehMestreAtual && (
              <div className="linha linha-botoes">
                <button className="secundario" onClick={() => socketEmit("mesa:turno", { acao: "iniciar", ordem: membros.map((m) => m.membershipId) })}>Iniciar</button>
                <button className="secundario" onClick={() => socketEmit("mesa:turno", { acao: "avancar" })}>Avançar</button>
                <button className="secundario" onClick={() => socketEmit("mesa:turno", { acao: "voltar" })}>Voltar</button>
                <button className="secundario" onClick={() => socketEmit("mesa:turno", { acao: "pular" })}>Pular</button>
                <button className="secundario" onClick={() => socketEmit("mesa:turno", { acao: "encerrar" })}>Encerrar</button>
              </div>
            )}
            {ehMestreAtual && (
              <div className="mesa-iniciativa">
                <label className="meta">Dados d20 por participante
                  <input type="number" min="1" max="10" step="1" value={dadosIniciativa} onChange={(e) => setDadosIniciativa(e.target.value)} />
                </label>
                {npcsElegiveisIniciativa.length > 0 && (
                  <div className="linha">
                    {npcsElegiveisIniciativa.map((npc) => (
                      <label className="check" key={npc.id}>
                        <input type="checkbox" checked={npcsIniciativa.includes(npc.id)} onChange={(e) => setNpcsIniciativa((atuais) => e.target.checked
                          ? (atuais.length < 20 ? [...atuais, npc.id] : atuais)
                          : atuais.filter((id) => id !== npc.id))} />
                        {npc.name}
                      </label>
                    ))}
                  </div>
                )}
                <button className="secundario" disabled={!iniciativaValida} onClick={() => socketEmit("mesa:turno", {
                  acao: "iniciativa", dados: quantidadeDadosIniciativa,
                  npcs: npcsIniciativa.filter((id) => npcsElegiveisIniciativa.some((npc) => npc.id === id)),
                })}>Rolar iniciativa</button>
              </div>
            )}
            {turnos.ativo && turnos.ordem.length > 0 && (
              <p className="meta">Ordem: {turnos.ordem.map((id, i) => (
                // key inclui "atual": o span remonta ao virar/deixar de ser
                // o turno corrente, disparando o pulso de micro-tag-turno
                // só na troca — sem re-render forçado nem timer.
                <span key={i === turnos.atual ? `${id}#atual` : id} className={i === turnos.atual ? "tag tag-atual" : "tag"}>{nomeAtor(id)}</span>
              ))}</p>
            )}
            {turnos.iniciativa && (
              <p className="meta">Resultados: {turnos.iniciativa.map((r) => `${r.nome}: ${r.dados.join(" + ")} = ${r.total}`).join(" · ")}</p>
            )}
          </section>

          {/* temporizador */}
          <section className="cartao">
            <h3>Temporizador</h3>
            <p className={`timer-display ${timer?.status === "rodando" ? "rodando" : ""}`}>
              {timer?.status === "rodando" || timer?.status === "pausado" ? fmtTempo(restantes)
                : timer?.status === "parado" && (timer?.totalMs ?? 0) > 0 ? "Tempo encerrado" : "—"}
              {timer?.status === "pausado" && <span className="meta"> (pausado)</span>}
            </p>
            {ehMestreAtual && sessaoAtual.status !== "encerrada" && (
              <>
                <div className="linha-ferramentas">
                  <label>
                    Duração (minutos)
                    <input type="number" min="1" max="1440" step="1" value={duracaoTimerMinutos} onChange={(e) => setDuracaoTimerMinutos(e.target.value)} aria-label="Duração do temporizador em minutos" />
                  </label>
                  <span className="meta">De 1 minuto a 24 horas</span>
                </div>
                {!duracaoTimerValida && (
                  <p className="erro">Duração inválida — informe um número inteiro de minutos entre 1 e 1440.</p>
                )}
                <div className="linha linha-botoes">
                  <button className="secundario" disabled={acaoTimer === "iniciar" && !duracaoTimerValida}
                    onClick={() => socketEmit("mesa:timer", { acao: acaoTimer, duracaoSegundos: duracaoTimerSegundos ?? undefined })}>
                    {acaoTimer === "pausar" ? "Pausar" : acaoTimer === "retomar" ? "Retomar" : duracaoTimerValida ? "Iniciar (" + minutosTimer + " min)" : "Iniciar"}
                  </button>
                  <button className="secundario" disabled={!duracaoTimerValida}
                    onClick={() => socketEmit("mesa:timer", { acao: "reiniciar", duracaoSegundos: duracaoTimerSegundos ?? undefined })}>Reiniciar com duração escolhida</button>
                  <button className="secundario" onClick={() => socketEmit("mesa:timer", { acao: "encerrar" })}>Encerrar</button>
                </div>
              </>
            )}
          </section>

          {/* testes pendentes */}
          {testesPendentes.length > 0 && (
            <section className="cartao">
              <h3>Testes pendentes</h3>
              {testesPendentes.map((t) => {
                const ehDono = souDonoTeste(t);
                const podeAgir = ehMestreAtual || ehDono;
                const efeitoD10 = efeitoCanonicoDoTeste(t, elementosRegras);
                const participantesEncontro = t.encontroId
                  ? encontrosCombate.find((encontro) => encontro.id === t.encontroId)?.participantes ?? []
                  : [];
                const alvosEfeitoElegiveis = personagens.filter((personagem) =>
                  personagem.status !== "arquivado" && (personagem.isNpc
                    ? participantesEncontro.some((participante) =>
                      participante.tipo === "npc" && participante.refId === personagem.id
                      && participante.atorId === "npc:" + personagem.id)
                    : participantesEncontro.some((participante) =>
                      participante.tipo === "jogador" && participante.refId === personagem.membershipId
                      && participante.characterId === personagem.id)),
                );
                return (
                  <div key={t.id} className="teste-card">
                    <p><strong>{personagens.find((p) => p.id === t.characterId)?.name ?? "?"}</strong> — {t.acao ?? String((t.skillRef as { rotulo?: string } | null)?.rotulo ?? t.rotulo ?? "teste")}{rotuloCategoriaAcao(t.acaoCategoria) ? <span className="tag">{rotuloCategoriaAcao(t.acaoCategoria)}</span> : null}{(t.pool?.dadosLados ?? t.diceSides) === 10 && <span className="tag">D10</span>}</p>
                    {(() => {
                      const lados = t.pool?.dadosLados ?? t.diceSides;
                      const pool = t.pool ?? (t.modifiers?.positivos != null ? { positivos: t.modifiers.positivos, negativos: t.modifiers.malus ?? 0, dadosLados: lados } : null);
                      return pool ? (
                        <p className="meta">
                          {pool.positivos}d{pool.dadosLados} positivo{pool.positivos === 1 ? "" : "s"}
                          {pool.negativos ? ` · −${pool.negativos} negativo${pool.negativos === 1 ? "" : ""} → ${Math.max(0, pool.positivos - pool.negativos)} efetivo${pool.positivos - pool.negativos === 1 ? "" : "s"}` : ""}
                        </p>
                      ) : null;
                    })()}
                    {ehMestreAtual && <p className="meta">{t.diceCount}d{t.diceSides}{t.target != null ? ` · alvo ${t.target}` : ""}</p>}
                    {podeAgir && t.status === "pendente" && (
                      <div className="linha linha-botoes">
                        {(ehMestreAtual || ehDono) && (
                          <button onClick={() => getSocket().emit("mesa:teste:rolar", { testId: t.id, requestId: crypto.randomUUID() }, (r: { ok?: boolean; dados?: number[]; total?: number; codigo?: string; retryAfterMs?: number }) => {
                            const espera = retryAfterDoAck(r);
                            if (espera !== null) { const msg = avisoRateLimit(espera); if (msg) reportarErro(msg); return; }
                            if (r?.dados) setRolagens((prev) => [...prev, { id: `t-${t.id}`, dados: [r.dados!], lados: [t.pool?.dadosLados ?? t.dados?.lados ?? t.diceSides ?? 20], total: r.total ?? null, motivo: "Teste", ts: Date.now() }]);
                          })}>Rolar</button>
                        )}
                        {ehMestreAtual && (
                          <select id={`out-${t.id}`} defaultValue={t.outcomeSugerido ?? ""} key={`out-${t.id}-${t.outcomeSugerido ?? ""}`}>
                            <option value="" disabled>Decidir…</option>
                            <option value="erro_critico">Erro crítico</option>
                            <option value="erro">Erro</option>
                            <option value="acerto">Acerto</option>
                            <option value="acerto_critico">Acerto crítico</option>
                          </select>
                        )}
                        {ehMestreAtual && !!t.encontroId && (t.acaoCategoria === "controle" || t.acaoCategoria === "suporte") && (
                          <>
                            <label style={{ minWidth: 220 }}>
                              {t.acaoCategoria === "controle" ? "Alvos afetados pelo Controle" : "Alvos beneficiados pelo Suporte"}
                              <select id={`alvos-efeito-${t.id}`} multiple size={Math.min(4, Math.max(2, alvosEfeitoElegiveis.length))} aria-label="Personagens afetados pelo efeito">
                                {alvosEfeitoElegiveis.map((p) => (
                                  <option key={p.id} value={p.id}>{p.name}{p.isNpc ? " (NPC)" : " (Jogador)"}</option>
                                ))}
                              </select>
                            </label>
                            {efeitoD10?.efeito && (
                              <>
                                <label style={{ minWidth: 220 }}>
                                  Alvos resistentes
                                  <select id={`alvos-resistidos-${t.id}`} multiple size={Math.min(4, Math.max(2, alvosEfeitoElegiveis.length))} aria-label="Personagens que resistiram ao efeito">
                                    {alvosEfeitoElegiveis.map((p) => (
                                      <option key={p.id} value={p.id}>{p.name}{p.isNpc ? " (NPC)" : " (Jogador)"}</option>
                                    ))}
                                  </select>
                                </label>
                                <label>
                                  Magnitude ({efeitoD10.efeito.unidade})
                                  <select id={`magnitude-efeito-${t.id}`} defaultValue="">
                                    <option value="" disabled>Escolha a magnitude</option>
                                    {efeitoD10.efeito.magnitudesPermitidas.map((valor) => (
                                      <option key={valor} value={String(valor)}>{valor}</option>
                                    ))}
                                  </select>
                                </label>
                                <label>
                                  Duração (rodadas)
                                  <input id={`duracao-efeito-${t.id}`} type="number" min="1"
                                    max={efeitoD10.efeito.duracaoMaximaRodadas} step="1"
                                    defaultValue={efeitoD10.efeito.duracaoMaximaRodadas} />
                                </label>
                                <p className="meta">Poder: {efeitoD10.poderKey} · máximo {efeitoD10.efeito.duracaoMaximaRodadas} rodada(s) · política: {efeitoD10.efeito.politicaEmpilhamento}.</p>
                              </>
                            )}
                          </>
                        )}
                        {ehMestreAtual && !!t.encontroId && t.acaoCategoria === "objetivo" && (
                          <>
                            <label style={{ minWidth: 190 }}>
                              Resultado do objetivo
                              <select id={`resultado-objetivo-${t.id}`} defaultValue="">
                                <option value="">Somente ação/rolagem</option>
                                <option value="avanco">Avanço confirmado</option>
                                <option value="conclusao">Objetivo concluído</option>
                              </select>
                            </label>
                            <label style={{ minWidth: 190 }}>
                              ID estável do objetivo
                              <input id={`objetivo-id-${t.id}`} placeholder="ex.: reator-central" maxLength={80} autoComplete="off" />
                            </label>
                            <label style={{ minWidth: 190 }}>
                              ID único deste marco
                              <input id={`marco-id-${t.id}`} placeholder="ex.: abrir-acesso" maxLength={80} autoComplete="off" />
                            </label>
                            <span className="meta">Reutilize o mesmo ID para o objetivo e use um marco diferente em cada avanço. O servidor bloqueia marcos repetidos e ações após a conclusão.</span>
                          </>
                        )}
                        {ehMestreAtual && (
                          <>
                            {!!t.encontroId && (
                              <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                                <input id={`momento-critico-${t.id}`} type="checkbox" />
                                Momento crítico
                              </label>
                            )}
                            <input id={`nota-${t.id}`} placeholder="Nota narrativa (obrigatória ao divergir, confirmar efeito, objetivo ou momento crítico)" style={{ minWidth: 160 }} />
                            <button className="secundario" onClick={() => {
                              const sel = document.getElementById(`out-${t.id}`) as HTMLSelectElement;
                              if (!sel.value) return;
                              const nota = (document.getElementById(`nota-${t.id}`) as HTMLInputElement)?.value;
                              const seletorAlvos = document.getElementById(`alvos-efeito-${t.id}`) as HTMLSelectElement | null;
                              const alvosEfeitoConfirmado = seletorAlvos
                                ? Array.from(seletorAlvos.selectedOptions).map((opcao) => opcao.value)
                                : [];
                              const seletorResistidos = document.getElementById(`alvos-resistidos-${t.id}`) as HTMLSelectElement | null;
                              const alvosEfeitoResistido = seletorResistidos
                                ? Array.from(seletorResistidos.selectedOptions).map((opcao) => opcao.value)
                                : [];
                              const alvosEfeitoTodos = [...alvosEfeitoConfirmado, ...alvosEfeitoResistido];
                              const seletorObjetivo = document.getElementById(`resultado-objetivo-${t.id}`) as HTMLSelectElement | null;
                              const resultadoObjetivo = seletorObjetivo?.value as "" | "avanco" | "conclusao" | undefined;
                              const objetivoId = ((document.getElementById(`objetivo-id-${t.id}`) as HTMLInputElement | null)?.value ?? "").trim();
                              const marcoId = ((document.getElementById(`marco-id-${t.id}`) as HTMLInputElement | null)?.value ?? "").trim();
                              const idsObjetivoValidos = /^[a-z0-9][a-z0-9._:-]{0,79}$/.test(objetivoId)
                                && /^[a-z0-9][a-z0-9._:-]{0,79}$/.test(marcoId);
                              const momentoCriticoConfirmado = (document.getElementById(`momento-critico-${t.id}`) as HTMLInputElement | null)?.checked === true;
                              if (alvosEfeitoTodos.length > 20) {
                                reportarErro("É possível selecionar no máximo 20 alvos entre afetados e resistentes.");
                                return;
                              }
                              if (resultadoObjetivo && !idsObjetivoValidos) {
                                reportarErro("Informe o ID estável do objetivo e o ID único do marco. Use minúsculas, números, ponto, hífen, dois-pontos ou sublinhado (até 80 caracteres).");
                                return;
                              }
                              if (!resultadoObjetivo && (objetivoId || marcoId)) {
                                reportarErro("Selecione avanço ou conclusão antes de preencher os IDs do objetivo.");
                                return;
                              }
                              if (alvosEfeitoConfirmado.some((id) => alvosEfeitoResistido.includes(id))) {
                                reportarErro("Um personagem não pode estar afetado e resistente ao mesmo efeito.");
                                return;
                              }
                              if (alvosEfeitoTodos.length > 0 && !["acerto", "acerto_critico"].includes(sel.value)) {
                                reportarErro("Só um D10 bem-sucedido pode aplicar ou confirmar resistência a um efeito.");
                                return;
                              }
                              let parametrosEfeito: { magnitude: number; duracaoRodadas: number } | undefined;
                              if (efeitoD10?.efeito && alvosEfeitoTodos.length > 0) {
                                const magnitudeTexto = (document.getElementById(`magnitude-efeito-${t.id}`) as HTMLSelectElement | null)?.value ?? "";
                                const duracaoTexto = (document.getElementById(`duracao-efeito-${t.id}`) as HTMLInputElement | null)?.value ?? "";
                                const magnitude = Number(magnitudeTexto);
                                const duracaoRodadas = Number(duracaoTexto);
                                if (!magnitudeTexto || !efeitoD10.efeito.magnitudesPermitidas.includes(magnitude)
                                  || !Number.isSafeInteger(duracaoRodadas) || duracaoRodadas < 1
                                  || duracaoRodadas > efeitoD10.efeito.duracaoMaximaRodadas) {
                                  reportarErro("Escolha uma magnitude permitida e uma duração dentro do limite do Poder.");
                                  return;
                                }
                                parametrosEfeito = { magnitude, duracaoRodadas };
                              }
                              if ((alvosEfeitoTodos.length > 0 || resultadoObjetivo || momentoCriticoConfirmado) && !nota?.trim()) {
                                reportarErro("Justifique a confirmação do efeito, do avanço/conclusão do objetivo ou do momento crítico.");
                                return;
                              }
                              getSocket().emit("mesa:teste:decidir", {
                                testId: t.id, outcome: sel.value, nota: nota || undefined,
                                ...(alvosEfeitoConfirmado.length > 0 ? { alvosEfeitoConfirmado } : {}),
                                ...(alvosEfeitoResistido.length > 0 ? { alvosEfeitoResistido } : {}),
                                ...(parametrosEfeito ? { efeito: parametrosEfeito } : {}),
                                ...(resultadoObjetivo ? { resultadoObjetivo, objetivoId, marcoId } : {}),
                                ...(momentoCriticoConfirmado ? { momentoCriticoConfirmado: true } : {}),
                              }, (r: { ok?: boolean; erro?: string; codigo?: string; retryAfterMs?: number }) => {
                                const espera = retryAfterDoAck(r);
                                if (espera !== null) { const msg = avisoRateLimit(espera); if (msg) reportarErro(msg); return; }
                                if (r?.ok === false) {
                                  const mensagens: Record<string, string> = {
                                    marco_objetivo_ja_registrado: "Este marco já foi registrado neste encontro. Use outro marco ou revise o registro anterior.",
                                    objetivo_ja_concluido: "Este objetivo já foi concluído; não é possível registrar novos avanços.",
                                  };
                                  reportarErro((r.codigo && mensagens[r.codigo]) || r.erro || "Não foi possível registrar a decisão do teste.");
                                }
                              });
                            }}>Confirmar</button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          )}

          {/* TEST-1 — declaração de ação pelo jogador (próprio personagem) */}
          {papel === "jogador" && sessaoAtual.status !== "encerrada" && (
            <DeclararAcao
              sessionId={sessao.id}
              campaignId={campaignId}
              personagens={personagens.filter((p) => p.ehEu && !p.isNpc && p.status !== "arquivado")}
              encontros={encontrosCombate}
              aoErro={reportarErro}
            />
          )}

          {/* desafio D10 pela ficha (mestre) — fluxo principal */}
          {ehMestreAtual && (
            <DesafioD10 sessionId={sessao.id} campaignId={campaignId} personagens={personagens} encontros={encontrosCombate} aoErro={reportarErro} ehMestre={ehMestreAtual} />
          )}

          {/* teste manual genérico (mestre) — opção secundária */}
          {ehMestreAtual && (
            <SolicitarTeste sessionId={sessao.id} personagens={personagens} aoErro={reportarErro} />
          )}

          {/* defeitos dos personagens (somente mestre — consulta) */}
          {ehMestreAtual && (
            <PainelDefeitos campaignId={campaignId} />
          )}

          {/* Tabuleiro 3D compartilhado + lançadores: os controles ficam
              DENTRO da área ampliável — o usuário lança dados sem sair
              da tela cheia (Issue #147). Com a bandeja oculta, os
              controles continuam visíveis e funcionais. */}
          {/* A área permanece montada com a bandeja oculta (só os
              controles ficam) — alternar a preferência não remonta o
              painel nem perde o estado dos formulários (Issue #147). */}
          {(visibilidade.bandeja || painelDadosEl || exibicaoEl) && (
            <MesaDadosArea ariaLabel="Mesa de dados 3D compartilhada">
              {visibilidade.bandeja && <MesaDados3D dados={dadosQuadro} semente={sementeQuadro} />}
              {painelDadosEl}
              {exibicaoEl}
            </MesaDadosArea>
          )}

          {/* resultados de dados — histórico completo (Issue #147):
              rolador, papel, personagem, campo/categoria, dados
              individuais com classificação e total. A preferência
              "rolagens" só oculta a exibição — nada é apagado. */}
          {rolagens.length > 0 && visibilidade.rolagens && (
            <section className="cartao">
              <h3>Rolagens</h3>
              {rolagens.slice(-8).reverse().map((r) => (
                <div key={r.id} className="rolagem-item" data-rolagem-id={r.id}>
                  <div className="linha">
                    <MesaDados3D dados={itensDoRol(r)} semente={seedDeId(r.id)} />
                    {r.total !== null && <strong> = {r.total}</strong>}
                  </div>
                  <p className="meta">
                    {r.autor ?? ""}
                    {r.papel ? ` (${r.papel === "mestre" ? "Mestre" : r.papel === "jogador" ? "Jogador" : r.papel})` : ""}
                    {rotuloMotivoRolagem(r) ? ` — ${rotuloMotivoRolagem(r)}` : ""} · {new Date(r.ts).toLocaleTimeString("pt-BR")}
                  </p>
                  {(r.personagem || r.campo?.rotulo || (r.solicitante && r.solicitante !== r.autor)) && (
                    <p className="meta">
                      {r.personagem ? `Personagem: ${r.personagem}` : ""}
                      {r.campo?.rotulo ? `${r.personagem ? " · " : ""}Campo: ${r.campo.rotulo}` : ""}
                      {categoriaLegivelCampo(r.campo) ? ` (${categoriaLegivelCampo(r.campo)})` : ""}
                      {r.campo?.secao ? ` · ${r.campo.secao}` : ""}
                      {r.solicitante && r.solicitante !== r.autor ? `${r.personagem || r.campo?.rotulo ? " · " : ""}Solicitado por: ${r.solicitante}` : ""}
                    </p>
                  )}
                  {r.d10?.avaliacao ? (
                    <p className="meta">
                      Dados: {r.d10.avaliacao.map((a) => `${a.face} ${rotuloClasseD10(a.classe)}`).join(" · ")}
                    </p>
                  ) : r.dados.some((g) => g.length > 0) ? (
                    <p className="meta">
                      Dados: {r.dados.flatMap((g, gi) => g.map((v) => faceExibida(r.lados[gi], v))).join(", ")}
                      {" · "}{r.dados.map((g, gi) => `${g.length}d${r.lados[gi]}`).join(" + ")}
                    </p>
                  ) : null}
                  {r.vitalidade && (
                    <p className="meta vitalidade-rolagem">
                      Vitalidade: {r.vitalidade.nome}
                      {r.vitalidade.penalidadeDados > 0 && ` (−${r.vitalidade.penalidadeDados} dado${r.vitalidade.penalidadeDados > 1 ? "s" : ""})`}
                      {` — ${r.vitalidade.dadosOriginais}d → ${r.vitalidade.dadosFinais}d`}
                      {r.vitalidade.excecaoMestre && " · exceção do mestre"}
                    </p>
                  )}
                  {r.modificadorEfeitosDados !== undefined && r.modificadorEfeitosDados !== 0 && (
                    <p className="meta">
                      Modificador de efeitos persistentes: {r.modificadorEfeitosDados > 0 ? "+" : "−"}
                      {Math.abs(r.modificadorEfeitosDados)} dado(s)
                    </p>
                  )}
                  {r.d10 && (
                    <p className="meta d10-rolagem">
                      D10: {r.d10.positivos} positivo{r.d10.positivos === 1 ? "" : "s"}
                      {r.d10.negativos ? ` − ${r.d10.negativos} negativo${r.d10.negativos === 1 ? "" : "s"}` : ""}
                      {` → ${r.d10.lancados} lançado${r.d10.lancados === 1 ? "" : "s"} · `}
                      <strong>{r.d10.sucessos} sucesso{r.d10.sucessos === 1 ? "" : "s"}</strong>
                      {` / ${r.d10.falhas} falha${r.d10.falhas === 1 ? "" : "s"} (mín ${r.d10.minimo})`}
                    </p>
                  )}
                </div>
              ))}
            </section>
          )}
        </div>
      </div>

      {/* mesa virtual: mapa + tokens */}
      <TabuleiroVtt
        campaignId={campaignId}
        sessionId={sessao.id}
        souMestre={ehMestreAtual}
        ehEspectador={papel === "espectador"}
        meuUserId={meuUserId}
        membros={membros}
        npcs={personagens.filter((p) => p.isNpc)}
        fichas={personagens.filter((p) => !p.isNpc)}
        encerrada={sessaoAtual.status === "encerrada"}
        inicial={sessaoAtual.vttState ?? sessao.vttState ?? null}
        atualizacaoPapel={permSeq}
        geracaoRef={permSeqRef}
        visaoBloqueada={visaoBloqueada}
        aoPapelServidor={aoPapelServidorEstavel}
      />

      {/* decisões recentes */}
      {testesRecentes.length > 0 && (
        <section className="cartao">
          <h3>Decisões recentes</h3>
          <table className="tabela">
            <thead><tr><th>Personagem</th><th>Resultado</th><th>Ação</th><th>Obs.</th><th>Recuperação</th></tr></thead>
            <tbody>
              {testesRecentes.map((t) => {
                const encontro = t.encontroId ? encontrosCombate.find((e) => e.id === t.encontroId) : undefined;
                const curaBemSucedida = t.status === "decidido"
                  && (t.outcome === "acerto" || t.outcome === "acerto_critico")
                  && (t.acaoCategoria === "cura" || t.acaoCategoria === "suporte");
                return (
                  <tr key={t.id}>
                    <td>{personagens.find((p) => p.id === t.characterId)?.name ?? "?"}</td>
                    <td><span className={`badge badge-${classeBadgeOutcome(t.outcome ?? t.status)}`}>{t.outcome ?? t.status}</span></td>
                    <td>{t.acao ?? "—"}{rotuloCategoriaAcao(t.acaoCategoria) ? <span className="tag"> {rotuloCategoriaAcao(t.acaoCategoria)}</span> : null}</td>
                    <td>{t.outcomeNote ?? "—"}</td>
                    <td>{ehMestreAtual && encontro && curaBemSucedida ? (
                      <AplicarCuraTeste
                        teste={t}
                        encontro={encontro}
                        personagens={personagens}
                        aoErro={reportarErro}
                        aoAplicar={() => { recarregarFiltrado(); recarregarPersonagens(); }}
                      />
                    ) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      {confirmandoEncerrar && (
        <ModalConfirmar
          titulo="Encerrar sessão"
          mensagem="Encerrar a sessão?"
          rotuloConfirmar="Encerrar"
          perigo
          ocupado={ocupadoEncerrar}
          aoConfirmar={() => void encerrarSessao()}
          aoCancelar={() => { if (!ocupadoEncerrar) setConfirmandoEncerrar(false); }}
        />
      )}
    </>
    </div>
  );
}

// ================= COMPONENTES =================

function SolicitarTeste({ sessionId, personagens, aoErro }: {
  sessionId: string; personagens: PersonagemResumo[];
  aoErro: (e: string | null) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [characterId, setCharacterId] = useState("");
  const [rotulo, setRotulo] = useState("");
  const [lados, setLados] = useState(20);
  const [count, setCount] = useState(1);
  const [minimo, setMinimo] = useState<number | "">("");
  const [privado, setPrivado] = useState(false);

  if (personagens.length === 0) return null;
  return (
    <section className="cartao">
      <div className="linha-entre">
        <h3>Rolagem personalizada (teste manual)</h3>
        <button className="secundario" onClick={() => setAberto(!aberto)}>{aberto ? "− Fechar" : "+ Personalizada"}</button>
      </div>
      {aberto && (
        <form className="formulario" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          getSocket().emit("mesa:teste:pedir", {
            sessionId, characterId, rotulo: rotulo || undefined,
            dadosLados: lados, dadosCount: count,
            minimo: minimo === "" ? undefined : Number(minimo),
            visibilidade: privado ? "privada" : "publica",
            requestId: crypto.randomUUID(),
          }, (r: { ok?: boolean; erro?: string; codigo?: string; retryAfterMs?: number }) => {
            if (r?.ok) { setAberto(false); setRotulo(""); }
            else {
              const espera = retryAfterDoAck(r);
              const aviso = espera !== null ? avisoRateLimit(espera) : null;
              aoErro(aviso ?? r?.erro ?? "Erro");
            }
          });
        }}>
          <label>Personagem
            <select value={characterId} onChange={(e) => setCharacterId(e.target.value)} required>
              <option value="">Escolher…</option>
              {personagens.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.displayName ?? p.dono})</option>)}
            </select>
          </label>
          <label>Habilidade/atributo (rótulo)
            <input value={rotulo} onChange={(e) => setRotulo(e.target.value)} placeholder="Ex.: Percepção, Computação…" />
          </label>
          <div className="grade-2">
            <label>Dado
              <select value={lados} onChange={(e) => setLados(Number(e.target.value))}>
                {LADOS.map((l) => <option key={l} value={l}>d{l}</option>)}
              </select>
            </label>
            <label>Quantidade
              <input type="number" min="1" max="30" value={count} onChange={(e) => setCount(Number(e.target.value))} />
            </label>
            <label>Mínimo (opcional, oculto do jogador se privado)
              <input type="number" value={minimo} onChange={(e) => setMinimo(e.target.value === "" ? "" : Number(e.target.value))} />
            </label>
            <label className="check"><input type="checkbox" checked={privado} onChange={(e) => setPrivado(e.target.checked)} /> Visibilidade privada</label>
          </div>
          <button type="submit">Solicitar</button>
        </form>
      )}
    </section>
  );
}

/** Desafio D10: mestre escolhe personagem + campo numérico da ficha; o
 *  servidor calcula os dados positivos pelo valor do campo e aplica os
 *  dados negativos como malus. O jogador rola pelo fluxo de teste normal. */
// Mesmo critério do backend (campoElegivelParaTeste em lib/ficha.ts):
// usadoEmTestes explícito manda; sem a flag (fichas antigas), cai no
// fallback por semântica — números "livres" (idade, contadores) não entram.
const SEMANTICOS_TESTAVEIS_FALLBACK = new Set(["atributo", "habilidade", "conhecimento", "talento", "poder"]);

// Regra compartilhada com o backend (campoElegivelParaTeste* em
// servidor/src/lib/ficha.ts): flag explícita manda; sem flag, fallback
// semântico — moeda/item nunca são stats de teste.
function regraElegivelTeste(c: { semantico?: string; usadoEmTestes?: boolean }): boolean {
  if (c.semantico === "moeda" || c.semantico === "item") return false;
  if (c.usadoEmTestes === true) return true;
  if (c.usadoEmTestes === false) return false;
  return SEMANTICOS_TESTAVEIS_FALLBACK.has(c.semantico ?? "");
}

function campoElegivelTeste(c: { tipo: string; semantico?: string; usadoEmTestes?: boolean }): boolean {
  return (c.tipo === "inteiro" || c.tipo === "decimal") && regraElegivelTeste(c);
}

// selecao_nivel elegível gera UMA OPÇÃO POR ELEMENTO selecionado — o nível
// individual é o valor do teste; o campo inteiro nunca vira um número.
function campoElegivelTesteNivel(c: { tipo: string; semantico?: string; usadoEmTestes?: boolean }): boolean {
  return c.tipo === "selecao_nivel" && regraElegivelTeste(c);
}

interface CampoTeste {
  /** Identidade da opção no <select> — campo + elemento (se houver). */
  optId: string;
  id: string;
  elementoKey?: string;
  label: string;
  valor: number;
  secao: string;
}
interface GrupoTeste { titulo: string; campos: CampoTeste[] }

// Carrega ficha + biblioteca e devolve os campos elegíveis agrupados por
// seção — mesma enumeração para o desafio do mestre e a declaração do
// jogador (TEST-1). O servidor revalida tudo; aqui é só UX.
async function carregarGruposTeste(campaignId: string, characterId: string): Promise<GrupoTeste[]> {
  const [det, vinc] = await Promise.all([
    api.obterPersonagem(characterId),
    api.obterVinculaveis(campaignId).catch(() => ({ elementos: {} as Record<string, ElementoVinculavel[]> })),
  ]);
  const biblioteca = vinc.elementos ?? {};
  const nomeElemento = (c: { regraKind?: string; opcoes?: string[] }, key: string): string => {
    if (c.regraKind) {
      const el = biblioteca[c.regraKind]?.find((e) => e.key === key);
      if (el?.name) return el.name;
    }
    return key;
  };
  const valores = det.ficha?.campos ?? {};
  const porSecao = new Map<string, CampoTeste[]>();
  const empurrar = (c: CampoTeste, titulo: string) => {
    const lista = porSecao.get(titulo) ?? [];
    lista.push(c);
    porSecao.set(titulo, lista);
  };
  for (const s of det.ficha?.estrutura?.secoes ?? []) {
    const titulo = s.titulo || "Outros campos";
    for (const c of s.campos ?? []) {
      const v = valores[c.id];
      if (campoElegivelTeste(c)) {
        // campo escalar: o valor persistido precisa ser número finito
        if (typeof v === "number" && Number.isFinite(v)) {
          empurrar({ optId: JSON.stringify([c.id]), id: c.id, label: c.label, valor: v, secao: titulo }, titulo);
        }
        continue;
      }
      if (campoElegivelTesteNivel(c)) {
        // selecao_nivel: cada elemento com nivel >= 1 vira uma opção
        // própria — o nível individual é o valor do teste.
        if (!Array.isArray(v)) continue;
        for (const item of v as { key?: unknown; nivel?: unknown }[]) {
          if (!item || typeof item !== "object") continue;
          const nivel = typeof item.nivel === "number" && Number.isFinite(item.nivel) ? item.nivel : 0;
          if (typeof item.key !== "string" || !item.key || nivel < 1) continue;
          const nome = nomeElemento(c, item.key);
          empurrar({
            optId: JSON.stringify([c.id, item.key]), id: c.id, elementoKey: item.key,
            label: `${c.label} — ${nome}`, valor: nivel, secao: titulo,
          }, titulo);
        }
      }
    }
  }
  return [...porSecao.entries()].map(([titulo, campos]) => ({ titulo, campos }));
}

function DesafioD10({ sessionId, campaignId, personagens, encontros, aoErro, ehMestre = false }: {
  sessionId: string; campaignId: string; personagens: PersonagemResumo[]; encontros: EncontroCombateMesa[];
  aoErro: (e: string | null) => void; ehMestre?: boolean;
}) {
  // Fluxo principal: o formulário já abre visível — o mestre não precisa
  // descobrir uma ação escondida para solicitar teste pela ficha.
  const [aberto, setAberto] = useState(true);
  const [tipoAlvo, setTipoAlvo] = useState<"jogador" | "npc">("jogador");
  const [personagensAlvo, setPersonagensAlvo] = useState<PersonagemResumo[]>(
    () => personagens.filter((p) => tipoAlvo === "npc" ? p.isNpc : !p.isNpc),
  );
  const [cursorPersonagens, setCursorPersonagens] = useState<string | null>(null);
  const [carregandoPersonagens, setCarregandoPersonagens] = useState(false);
  const [carregandoMaisPersonagens, setCarregandoMaisPersonagens] = useState(false);
  const seqListaRef = useRef(0);
  const [characterId, setCharacterId] = useState("");
  const [grupos, setGrupos] = useState<GrupoTeste[]>([]);
  const [selecao, setSelecao] = useState("");
  const [negativos, setNegativos] = useState(0);
  const [privado, setPrivado] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const seqFichaRef = useRef(0);
  // TEST-1: ação declarada + categoria são opcionais no pedido do mestre
  // (mesmo seed canônico do jogador; metadado, sem efeito mecânico).
  const [acao, setAcao] = useState("");
  const [acaoCategoria, setAcaoCategoria] = useState("");
  const [encontroId, setEncontroId] = useState("");

  // O endpoint já filtra por tipo e pagina por cursor. O desafio não
  // deve depender da primeira página genérica carregada pela Mesa: em
  // campanhas grandes, centenas/milhares de NPCs podem existir depois dela.
  useEffect(() => {
    const seq = ++seqListaRef.current;
    setPersonagensAlvo([]);
    setCursorPersonagens(null);
    setCarregandoMaisPersonagens(false);
    setCarregandoPersonagens(true);
    void api.listarPersonagens(campaignId, false, { tipo: tipoAlvo, limite: 100 })
      .then((resposta) => {
        if (seq !== seqListaRef.current) return;
        setPersonagensAlvo(resposta.personagens);
        setCursorPersonagens(resposta.nextCursor);
      })
      .catch((erro: unknown) => {
        if (seq !== seqListaRef.current) return;
        setPersonagensAlvo([]);
        setCursorPersonagens(null);
        aoErro(erro instanceof Error ? erro.message : "Não foi possível carregar personagens");
      })
      .finally(() => {
        if (seq === seqListaRef.current) setCarregandoPersonagens(false);
      });
    return () => {
      if (seq === seqListaRef.current) seqListaRef.current += 1;
    };
  }, [campaignId, tipoAlvo, aoErro]);

  const carregarMaisPersonagens = async () => {
    const cursor = cursorPersonagens;
    if (!cursor || carregandoMaisPersonagens || carregandoPersonagens) return;
    const seq = seqListaRef.current;
    setCarregandoMaisPersonagens(true);
    try {
      const resposta = await api.listarPersonagens(campaignId, false, {
        tipo: tipoAlvo, limite: 100, cursor,
      });
      if (seq !== seqListaRef.current) return;
      setPersonagensAlvo((atuais) => {
        const ids = new Set(atuais.map((p) => p.id));
        return [...atuais, ...resposta.personagens.filter((p) => !ids.has(p.id))];
      });
      setCursorPersonagens(resposta.nextCursor);
    } catch (erro) {
      if (seq === seqListaRef.current) {
        aoErro(erro instanceof Error ? erro.message : "Não foi possível carregar mais personagens");
      }
    } finally {
      if (seq === seqListaRef.current) setCarregandoMaisPersonagens(false);
    }
  };

  const escolherPersonagem = async (id: string) => {
    const seq = ++seqFichaRef.current;
    setCharacterId(id);
    setSelecao("");
    setGrupos([]);
    if (!id) { setCarregando(false); return; }
    setCarregando(true);
    try {
      const novosGrupos = await carregarGruposTeste(campaignId, id);
      if (seq === seqFichaRef.current) setGrupos(novosGrupos);
    } catch { /* sem ficha acessível */ }
    finally {
      if (seq === seqFichaRef.current) setCarregando(false);
    }
  };

  const mudarTipoAlvo = (tipo: "jogador" | "npc") => {
    ++seqFichaRef.current; // invalida uma consulta da ficha do grupo anterior
    ++seqListaRef.current; // invalida a página pendente do tipo anterior
    setTipoAlvo(tipo);
    setPersonagensAlvo([]);
    setCursorPersonagens(null);
    setCarregandoMaisPersonagens(false);
    setCarregandoPersonagens(true);
    // A ficha e os campos anteriores não podem continuar selecionados
    // quando o Mestre troca de grupo.
    setCharacterId("");
    setSelecao("");
    setGrupos([]);
    setCarregando(false);
  };

  const campos = grupos.flatMap((g) => g.campos);
  const campoSel = campos.find((c) => c.optId === selecao);
  const efetivos = campoSel ? Math.max(0, Math.round(campoSel.valor) - Math.max(0, Math.round(negativos) || 0)) : null;

  return (
    <section className="cartao cartao-destaque">
      <div className="linha-entre">
        <h3>Solicitar teste pela ficha</h3>
        <button className="secundario" onClick={() => setAberto(!aberto)}>{aberto ? "− Fechar" : "+ Desafio"}</button>
      </div>
      {aberto && (
        <form className="formulario" onSubmit={(e: FormEvent) => {
          e.preventDefault();
          if (!campoSel) { aoErro("Escolha a habilidade/atributo do personagem"); return; }
          if (encontroId && (!acao.trim() || acaoCategoria === "combate")) {
            aoErro("Para vincular ao combate, descreva uma ação não ofensiva e selecione a categoria adequada.");
            return;
          }
          getSocket().emit("mesa:teste:pedir", {
            sessionId, characterId, campoId: campoSel.id,
            ...(encontroId ? { encontroId } : {}),
            ...(campoSel.elementoKey ? { elementoKey: campoSel.elementoKey } : {}),
            rotulo: campoSel.label,
            dadosLados: 10, malus: Math.max(0, Math.round(negativos) || 0),
            acao: acao.trim() || undefined,
            acaoCategoria: acaoCategoria || undefined,
            visibilidade: privado ? "privada" : "publica",
            requestId: crypto.randomUUID(),
          }, (r: { ok?: boolean; erro?: string; codigo?: string; retryAfterMs?: number }) => {
            if (r?.ok) { setAberto(false); setNegativos(0); setAcao(""); setAcaoCategoria(""); }
            else {
              const espera = retryAfterDoAck(r);
              const aviso = espera !== null ? avisoRateLimit(espera) : null;
              aoErro(aviso ?? r?.erro ?? "Erro");
            }
          });
        }}>
          <div className="grade-2">
            <label>Tipo
              <select value={tipoAlvo} onChange={(e) => mudarTipoAlvo(e.target.value as "jogador" | "npc")}>
                <option value="jogador">Jogador</option>
                <option value="npc">NPC</option>
              </select>
            </label>
            <label>{tipoAlvo === "npc" ? "NPC" : "Jogador"}
              <select value={characterId} onChange={(e) => void escolherPersonagem(e.target.value)} required disabled={carregandoPersonagens}>
                <option value="">{carregandoPersonagens
                  ? "Carregando lista…"
                  : personagensAlvo.length ? "Escolher…" : tipoAlvo === "npc" ? "Nenhum NPC disponível" : "Nenhum jogador disponível"}</option>
                {personagensAlvo.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.displayName ?? p.dono})</option>)}
              </select>
            </label>
            {cursorPersonagens && (
              <button type="button" className="secundario" disabled={carregandoMaisPersonagens}
                onClick={() => void carregarMaisPersonagens()}>
                {carregandoMaisPersonagens ? "Carregando…" : "Carregar mais"}
              </button>
            )}
          </div>
          <label>Habilidade/atributo (define os dados positivos)
            <select value={selecao} onChange={(e) => setSelecao(e.target.value)} required disabled={!characterId || carregando}>
              <option value="">{carregando ? "Carregando ficha…" : "Escolher…"}</option>
              {grupos.map((g) => (
                <optgroup key={g.titulo} label={g.titulo}>
                  {g.campos.map((c) => <option key={c.optId} value={c.optId}>{c.label} ({Math.round(c.valor)})</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          {campos.length === 0 && characterId && !carregando && (
            <p className="meta">
              Nenhum campo elegível para teste nesta ficha. Apenas campos numéricos (inteiro/decimal) ou elementos
              de seleções com nível das seções Atributos, Habilidades, Conhecimentos e Talentos — ou marcados como
              "Usado em testes" no editor de fichas — podem gerar dados. Itens, moedas e contadores não entram no desafio.
            </p>
          )}
          {campoSel && (
            <p className="meta">
              {Math.round(campoSel.valor)} dado{Math.round(campoSel.valor) === 1 ? "" : "s"} positivo{Math.round(campoSel.valor) === 1 ? "" : "s"} (valor do campo)
            </p>
          )}
          <div className="grade-2">
            <label>Dados negativos (penalidade do mestre)
              <input type="number" min="0" max="30" value={negativos} onChange={(e) => setNegativos(Number(e.target.value))} />
            </label>
            <label className="check"><input type="checkbox" checked={privado} onChange={(e) => setPrivado(e.target.checked)} /> Desafio privado</label>
          </div>
          <label>Vincular a encontro ativo (opcional)
            <select value={encontroId} onChange={(e) => setEncontroId(e.target.value)}>
              <option value="">Teste fora de combate</option>
              {encontros.map((encontro) => <option key={encontro.id} value={encontro.id}>{encontro.nome ?? "Encontro"} — rodada {encontro.rodada}</option>)}
            </select>
          </label>
          <div className="grade-2">
            <label>Ação declarada (opcional)
              <input value={acao} maxLength={200} onChange={(e) => setAcao(e.target.value)} placeholder="Ex.: forçar a porta do cofre" />
            </label>
            <label>Categoria da ação (opcional)
              <select value={acaoCategoria} onChange={(e) => setAcaoCategoria(e.target.value)}>
                <option value="">Sem categoria</option>
                {CATEGORIAS_ACAO.map((c) => <option key={c.valor} value={c.valor}>{c.rotulo}</option>)}
              </select>
            </label>
          </div>
          {campoSel && (
            <p className="desafio-pool">
              Pool: <strong>{Math.round(campoSel.valor)}</strong> positivos
              {Math.max(0, Math.round(negativos) || 0) > 0 && <> − <strong>{Math.max(0, Math.round(negativos) || 0)}</strong> negativos</>}
              {" "}= <strong>{efetivos}</strong> d10 efetivo{efetivos === 1 ? "" : "s"} · sucesso ≥ mínimo da campanha
            </p>
          )}
          <button type="submit" disabled={!campoSel}>Enviar desafio</button>
        </form>
      )}
      {/* C8-C1 (Issue #186): leitura de Sangue do personagem escolhido
          no desafio — somente leitura via GET /characters/:id/sangue;
          some sozinho quando o usuário não tem acesso (403). */}
      {aberto && characterId && (
        <PainelSangue characterId={characterId} ehMestre={ehMestre} />
      )}
    </section>
  );
}

/** Aplica HP real como efeito de uma ação D10 de cura/suporte já
 *  aprovada pelo Mestre e vinculada ao mesmo encontro. O servidor valida
 *  novamente a identidade, a faixa e a oportunidade antes de gravar. */
function AplicarCuraTeste({ teste, encontro, personagens, aoErro, aoAplicar }: {
  teste: TesteMesa;
  encontro: EncontroCombateMesa;
  personagens: PersonagemResumo[];
  aoErro: (e: string | null) => void;
  aoAplicar: () => void;
}) {
  const [alvoId, setAlvoId] = useState("");
  const [quantidade, setQuantidade] = useState("");
  const [salvando, setSalvando] = useState(false);
  const participantes = encontro.participantes ?? [];
  const alvos = personagens.filter((personagem) => personagem.status !== "arquivado" && participantes.some((participante) =>
    personagem.isNpc
      ? participante.tipo === "npc" && participante.refId === personagem.id && participante.atorId === "npc:" + personagem.id
      : !!personagem.membershipId && participante.tipo === "jogador"
        && participante.refId === personagem.membershipId && participante.atorId === personagem.membershipId,
  ));
  const curaRegistrada = teste.curaAplicada;
  useEffect(() => {
    if (!alvos.some((alvo) => alvo.id === alvoId)) setAlvoId(alvos.length === 1 ? alvos[0].id : "");
  }, [alvos.map((alvo) => alvo.id).join(","), alvoId]);

  const aplicar = async (event: FormEvent) => {
    event.preventDefault();
    const valor = quantidade.trim() === "" ? NaN : Number(quantidade);
    if (!alvoId || !Number.isSafeInteger(valor) || valor <= 0) {
      aoErro("Escolha um participante e informe uma quantidade inteira positiva de HP.");
      return;
    }
    setSalvando(true);
    aoErro(null);
    try {
      await api.alterarHp(alvoId, {
        acao: "recuperar",
        quantidade: valor,
        motivo: "Cura aplicada após ação D10 " + (teste.acao ?? teste.id),
        encontroId: encontro.id,
        testId: teste.id,
      });
      setQuantidade("");
      aoAplicar();
      aoErro(null);
    } catch (e) {
      aoErro(e instanceof Error ? e.message : "Não foi possível aplicar a recuperação");
    } finally {
      setSalvando(false);
    }
  };

  if (typeof curaRegistrada === "number") {
    const alvo = personagens.find((p) => p.id === teste.curaAlvoCharacterId);
    return <span className="meta">+{curaRegistrada} HP em {alvo?.name ?? "alvo registrado"}</span>;
  }
  if (!alvos.length) return <span className="meta">Sem alvo participante disponível</span>;
  return (
    <form className="formulario" onSubmit={aplicar}>
      <select aria-label="Alvo da recuperação" value={alvoId} onChange={(e) => setAlvoId(e.target.value)} required>
        <option value="">Escolher alvo…</option>
        {alvos.map((alvo) => <option key={alvo.id} value={alvo.id}>{alvo.name}</option>)}
      </select>
      <input aria-label="Quantidade de HP recuperado" type="number" min="1" step="1" value={quantidade}
        onChange={(e) => setQuantidade(e.target.value)} placeholder="HP" required />
      <button type="submit" disabled={salvando || !alvoId}>{salvando ? "Aplicando…" : "Aplicar cura"}</button>
    </form>
  );
}

/** TEST-1 — declaração de ação do jogador: ele descreve a intenção, a
 *  categoria (opcional, seed canônico) e a capacidade da PRÓPRIA ficha
 *  que acredita pertinente. Pool, malus, dificuldade e outcome são
 *  derivados/decididos no servidor e pelo mestre — o formulário não os
 *  expõe (o handler rejeita mecânica vinda do jogador). */
function DeclararAcao({ sessionId, campaignId, personagens, encontros, aoErro }: {
  sessionId: string; campaignId: string; personagens: PersonagemResumo[]; encontros: EncontroCombateMesa[];
  aoErro: (e: string | null) => void;
}) {
  const [characterId, setCharacterId] = useState("");
  const [grupos, setGrupos] = useState<GrupoTeste[]>([]);
  const [selecao, setSelecao] = useState("");
  const [acao, setAcao] = useState("");
  const [acaoCategoria, setAcaoCategoria] = useState("");
  const [encontroId, setEncontroId] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [enviando, setEnviando] = useState(false);

  // Personagem é sempre o próprio (não-NPC, não arquivado) — select só
  // aparece se o jogador tiver mais de um.
  useEffect(() => {
    if (personagens.length === 1) setCharacterId((atual) => atual || personagens[0].id);
    else setCharacterId("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personagens.map((p) => p.id).join(",")]);

  useEffect(() => {
    if (!characterId) { setGrupos([]); setSelecao(""); return; }
    let vivo = true;
    setCarregando(true);
    carregarGruposTeste(campaignId, characterId)
      .then((g) => { if (vivo) setGrupos(g); })
      .catch(() => { if (vivo) setGrupos([]); })
      .finally(() => { if (vivo) setCarregando(false); });
    return () => { vivo = false; };
  }, [campaignId, characterId]);

  const campos = grupos.flatMap((g) => g.campos);
  const campoSel = campos.find((c) => c.optId === selecao);
  if (personagens.length === 0) return null;

  return (
    <section className="cartao cartao-destaque">
      <h3>Declarar ação</h3>
      <form className="formulario" onSubmit={(e: FormEvent) => {
        e.preventDefault();
        const acaoTxt = acao.trim();
        if (!acaoTxt) { aoErro("Descreva a ação que seu personagem tenta realizar"); return; }
        if (acaoTxt.length > 200) { aoErro("Ação muito longa (máx. 200 caracteres)"); return; }
        if (!campoSel) { aoErro("Escolha a capacidade da ficha que sustenta a ação"); return; }
        if (encontroId && acaoCategoria === "combate") {
          aoErro("Ataques ofensivos usam a ação de ataque do encontro, não o teste tático vinculado.");
          return;
        }
        if (enviando) return;
        setEnviando(true);
        getSocket().emit("mesa:teste:pedir", {
          sessionId, characterId, campoId: campoSel.id,
          ...(encontroId ? { encontroId } : {}),
          ...(campoSel.elementoKey ? { elementoKey: campoSel.elementoKey } : {}),
          rotulo: campoSel.label,
          acao: acaoTxt,
          acaoCategoria: acaoCategoria || undefined,
          requestId: crypto.randomUUID(),
        }, (r: { ok?: boolean; erro?: string; codigo?: string; retryAfterMs?: number }) => {
          setEnviando(false);
          if (r?.ok) { setAcao(""); setAcaoCategoria(""); setSelecao(""); }
          else {
            const espera = retryAfterDoAck(r);
            const aviso = espera !== null ? avisoRateLimit(espera) : null;
            aoErro(aviso ?? r?.erro ?? "Erro");
          }
        });
      }}>
        {personagens.length > 1 && (
          <label>Personagem
            <select value={characterId} onChange={(e) => setCharacterId(e.target.value)} required>
              <option value="">Escolher…</option>
              {personagens.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        <label>Sua ação
          <input value={acao} maxLength={200} onChange={(e) => setAcao(e.target.value)}
            placeholder="Ex.: forçar a porta do cofre sem ser ouvido" required />
        </label>
        <div className="grade-2">
          <label>Capacidade da ficha
            <select value={selecao} onChange={(e) => setSelecao(e.target.value)} required disabled={!characterId || carregando}>
              <option value="">{carregando ? "Carregando ficha…" : "Escolher…"}</option>
              {grupos.map((g) => (
                <optgroup key={g.titulo} label={g.titulo}>
                  {g.campos.map((c) => <option key={c.optId} value={c.optId}>{c.label} ({Math.round(c.valor)})</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <label>Categoria (opcional)
            <select value={acaoCategoria} onChange={(e) => setAcaoCategoria(e.target.value)}>
              <option value="">Sem categoria</option>
              {CATEGORIAS_ACAO.map((c) => <option key={c.valor} value={c.valor}>{c.rotulo}</option>)}
            </select>
          </label>
        </div>
        <label>Vincular a encontro ativo (opcional)
          <select value={encontroId} onChange={(e) => setEncontroId(e.target.value)}>
            <option value="">Teste fora de combate</option>
            {encontros.map((encontro) => <option key={encontro.id} value={encontro.id}>{encontro.nome ?? "Encontro"} — rodada {encontro.rodada}</option>)}
          </select>
        </label>
        {campoSel && (
          <p className="meta">
            {Math.round(campoSel.valor)} dado{Math.round(campoSel.valor) === 1 ? "" : "s"} positivo{Math.round(campoSel.valor) === 1 ? "" : "s"} (valor do campo) — pool final definido pela campanha
          </p>
        )}
        {campos.length === 0 && characterId && !carregando && (
          <p className="meta">Nenhuma capacidade elegível nesta ficha — peça ao mestre para verificar os campos marcados como "Usado em testes".</p>
        )}
        <button type="submit" disabled={!campoSel || !acao.trim() || enviando}>Declarar ação</button>
      </form>
    </section>
  );
}

// ================= MESA VIRTUAL (mapa + tokens) =================

// Posicao confirmada pelo servidor para um token. `rev` incrementa a
// cada mudança de posição vinda de estado autoritativo (mesa:vtt ou
// estado inicial) — movimentos otimistas locais nunca a alteram.
type PosicaoConfirmada = { x: number; y: number; rev: number };

// ---------- névoa de guerra (Etapa 2) ----------
// Geometria idêntica ao backend (servidor/src/lib/vtt.ts): cada traço é uma
// cápsula elíptica de raios (raioX, raioY) em coordenadas normalizadas 0–1.
// No canvas (espaço de pixels w×h) o raio elíptico vira (raioX*w, raioY*h).
const NEVOA_RAIO_MIN = 0.005;
const NEVOA_RAIO_MAX = 0.5;
const NEVOA_MAX_PONTOS = 128;

function vttInicialParse(inicial: VttState | string | null | undefined): VttState {
  if (!inicial) return { mapa: null, tokens: [] };
  if (typeof inicial === "string") {
    try { return JSON.parse(inicial) as VttState; } catch { return { mapa: null, tokens: [] }; }
  }
  return inicial;
}

/** Desenha uma cápsula elíptica (traço do backend) em coords normalizadas→pixels. */
function desenharTracoNevoa(
  ctx: CanvasRenderingContext2D, w: number, h: number,
  traco: { raioX: number; raioY: number; pontos: { x: number; y: number }[] },
) {
  const ps = traco.pontos;
  if (!ps.length) return;
  ctx.save();
  ctx.scale(w, h); // espaço normalizado 0–1
  if (ps.length === 1) {
    ctx.beginPath();
    ctx.ellipse(ps[0].x, ps[0].y, traco.raioX, traco.raioY, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = 2; // diâmetro unitário no espaço escalado pelo raio
  for (let i = 0; i < ps.length - 1; i++) {
    const a = ps[i], b = ps[i + 1];
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    ctx.save();
    ctx.translate(mx, my);
    ctx.scale(traco.raioX, traco.raioY);
    ctx.beginPath();
    ctx.moveTo((a.x - mx) / traco.raioX, (a.y - my) / traco.raioY);
    ctx.lineTo((b.x - mx) / traco.raioX, (b.y - my) / traco.raioY);
    ctx.stroke();
    ctx.restore();
  }
  // extremidades: elipses nos pontos iniciais/finais para cantos arredondados
  for (const p of [ps[0], ps[ps.length - 1]]) {
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, traco.raioX, traco.raioY, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Amostragem para o limite de 128 pontos, preservando início e fim. */
function amostrarPontos(ps: { x: number; y: number }[], max = NEVOA_MAX_PONTOS): { x: number; y: number }[] {
  if (ps.length <= max) return ps;
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < max; i++) {
    const idx = Math.round((i * (ps.length - 1)) / (max - 1));
    out.push(ps[idx]);
  }
  out[0] = ps[0];
  out[max - 1] = ps[ps.length - 1];
  return out;
}

function TabuleiroVtt({ campaignId, sessionId, souMestre, ehEspectador, meuUserId, membros, npcs, fichas, encerrada, inicial, atualizacaoPapel, geracaoRef, visaoBloqueada, aoPapelServidor }: {
  campaignId: string; sessionId: string; souMestre: boolean; ehEspectador: boolean; meuUserId: string;
  membros: Membro[]; npcs: PersonagemResumo[]; fichas: PersonagemResumo[]; encerrada: boolean; inicial: VttState | string | null;
  atualizacaoPapel: number;
  // geração autoritativa de permissões: referência do PAI, incrementada
  // sincronicamente no handler de mesa:permissao:atualizada — o filho
  // consulta .current no instante da resposta, sem depender de efeito
  geracaoRef: { current: number };
  // queda de privilégio sinalizada pelo pai já no processamento do
  // evento — participa do render, não espera useEffect
  visaoBloqueada: boolean;
  aoPapelServidor: (p: string | undefined, seq: number) => void;
}) {
  const [vtt, setVtt] = useState<VttState>(() => vttInicialParse(inicial));
  const [erroVtt, setErroVtt] = useState<string | null>(null);
  const [novoNome, setNovoNome] = useState("");
  const [novoUserId, setNovoUserId] = useState("");
  const [novoNpcId, setNovoNpcId] = useState("");
  // Ficha ativa do membro selecionado (Issue #179-A): token de jogador
  // precisa de personagemId concreto para carregar vida — nunca inferido
  // automaticamente (o usuário pode ter várias fichas).
  const [novoFichaId, setNovoFichaId] = useState("");
  const [selVtt, setSelVtt] = useState<string | null>(null);
  // HP manual de token sem ficha (F14/#127) — opcional, só mestre.
  const [novoHpAtual, setNovoHpAtual] = useState("");
  const [novoHpMaximo, setNovoHpMaximo] = useState("");
  const [edHpAtual, setEdHpAtual] = useState("");
  const [edHpMaximo, setEdHpMaximo] = useState("");
  const tabRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ id: string; movendo: boolean } | null>(null);
  const confRef = useRef<Map<string, PosicaoConfirmada>>(new Map());

  // Sincroniza a referência autoritativa SOMENTE com estados vindos do
  // servidor. O setVtt otimista do arraste nunca passa por aqui.
  const sincronizarAutoritativo = (estado: VttState) => {
    const mapa = confRef.current;
    const vistos = new Set<string>();
    for (const tk of estado.tokens ?? []) {
      vistos.add(tk.id);
      const prev = mapa.get(tk.id);
      if (!prev) mapa.set(tk.id, { x: tk.x, y: tk.y, rev: 1 });
      else if (prev.x !== tk.x || prev.y !== tk.y) mapa.set(tk.id, { x: tk.x, y: tk.y, rev: prev.rev + 1 });
    }
    for (const id of [...mapa.keys()]) if (!vistos.has(id)) mapa.delete(id);
  };

  useEffect(() => {
    const socket = getSocket();
    const aoVtt = (d: { sessionId?: string; vtt?: VttState }) => {
      if (d?.sessionId === sessionId && d.vtt) {
        // broadcast genérico ATUALIZA a visão, mas NÃO libera o estado
        // incerto: pode ser mutação de outra operação, não a pendente
        sincronizarAutoritativo(d.vtt);
        setVtt(d.vtt);
      }
    };
    socket.on("mesa:vtt", aoVtt);
    return () => { socket.off("mesa:vtt", aoVtt); };
  }, [sessionId]);

  // HP/vitalidade mudam sem emitir mesa:vtt (rotas de personagem emitem
  // personagens:atualizados; regras emitem regras:atualizadas). Em vez
  // de confiar em payload, o cliente pede releitura autoritativa —
  // o servidor devolve o VTT já filtrado por papel com a vida correta.
  // RATE_LIMITED é transitório: agenda UMA nova tentativa após
  // retryAfterMs (limitada), coalescida com os gatilhos de evento —
  // nunca loop nem tempestade de retries. Erros de autorização/sessão
  // encerrada não são repetidos.
  const sessaoVttRef = useRef<string | null>(null);
  useEffect(() => { sessaoVttRef.current = sessionId ?? null; }, [sessionId]);
  useEffect(() => {
    if (!sessionId || encerrada) return;
    const sessaoDestaVez = sessionId;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let tentativas = 0;
    const MAX_TENTATIVAS = 3;
    const aplicarSeAtual = (r: { ok?: boolean; papel?: string; vtt?: VttState; codigo?: string; retryAfterMs?: number } | undefined) => {
      // callback atrasado não pode aplicar o estado de uma sessão já trocada
      if (sessaoVttRef.current !== sessaoDestaVez) return;
      if (r?.ok && r.vtt) {
        tentativas = 0;
        sincronizarAutoritativo(r.vtt);
        setVtt(r.vtt);
        return;
      }
      const espera = retryAfterDoAck(r);
      if (espera !== null && tentativas < MAX_TENTATIVAS) {
        tentativas += 1;
        // no máximo UMA tentativa pendente: uma atualização nova
        // substitui a espera anterior (mantém só a mais recente)
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          retryTimer = null;
          solicitar();
        }, Math.max(espera, 50));
      }
    };
    const solicitar = () => {
      const sock = getSocket();
      // nunca reenviar com o socket desconectado — o próximo evento
      // de atualização agenda uma nova tentativa quando voltar
      if (!sock.connected) return;
      // uma nova solicitação substitui qualquer retry pendente
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      sock.volatile.emit("mesa:vtt:sincronizar", { sessionId: sessaoDestaVez }, aplicarSeAtual);
    };
    const sincronizar = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(solicitar, 250);
    };
    const socket = getSocket();
    socket.on("personagens:atualizados", sincronizar);
    socket.on("regras:atualizadas", sincronizar);
    return () => {
      if (timer) clearTimeout(timer);
      if (retryTimer) clearTimeout(retryTimer);
      socket.off("personagens:atualizados", sincronizar);
      socket.off("regras:atualizadas", sincronizar);
    };
  }, [sessionId, encerrada]);

  // sincroniza com o estado persistido quando a sessão é recarregada
  // (ex.: entrada tardia na sala — eventos emitidos antes do join se perdem)
  const inicialConteudoRef = useRef<string | null>(null);
  useEffect(() => {
    const ini = vttInicialParse(inicial);
    // recargas que devolvem o MESMO vttState (nova referência de objeto,
    // conteúdo idêntico) não podem derrubar o rascunho do pincel —
    // só uma mudança real de estado reinicia a visão
    const chave = JSON.stringify(ini);
    if (inicialConteudoRef.current === chave) return;
    inicialConteudoRef.current = chave;
    sincronizarAutoritativo(ini);
    setVtt(ini);
    setPincel(false); setPreviewNevoa(null); // sessão/troca de estado: limpa rascunho
    nivelAutorizadoRef.current = nivelAtual; // snapshot de entrada é autorizado
    marcarVisaoPapel(false);
    // snapshot de entrada também NÃO libera o estado incerto — só a
    // sincronização ordenada (mesa:vtt:nevoa:sincronizar) confirma
    // que toda operação já entregue terminou
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inicial]);

  // ---------- névoa de guerra ----------
  const nevoaCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [pincel, setPincel] = useState(false);          // modo desenho (só mestre)
  const [raioNevoa, setRaioNevoa] = useState(0.08);    // raio normalizado 0–1
  const [pendenteNevoa, setPendenteNevoa] = useState(false);
  const [previewNevoa, setPreviewNevoa] = useState<{ pontos: { x: number; y: number }[] } | null>(null);
  const desenhoRef = useRef<{ pontos: { x: number; y: number }[]; pointerId: number } | null>(null);
  const fimDesenhoRef = useRef<(() => void) | null>(null); // cancela gesto ativo + listeners
  const pendenteNevoaRef = useRef(false);                  // trava de operação única
  // estado incerto: a operação foi enviada mas o ACK não chegou no
  // timeout — o Socket.IO pode tê-la enfileirado e o servidor ainda
  // pode processá-la. NÃO é rejeição: mutações ficam bloqueadas até o
  // estado autoritativo do servidor reconciliar a visão local.
  const [nevoaIncerta, setNevoaIncerta] = useState(false);
  const nevoaIncertaRef = useRef(false);
  // geração de permissões: vem do PAI via geracaoRef (atualizada
  // sincronicamente no handler do evento privado). O prop
  // atualizacaoPapel apenas dispara o efeito de ressincronização.
  // nível de privilégio da visão ATUALMENTE exibida (2=mestre, 1=jogador,
  // 0=espectador): atualizado somente quando um estado autorizado é
  // aplicado (snapshot de entrada ou ACK válido da sincronização)
  const nivelAtual = souMestre ? 2 : ehEspectador ? 0 : 1;
  const nivelAutorizadoRef = useRef(nivelAtual);
  // visão segura durante rebaixamento: esconde mapa/tokens até a sync
  // válida trazer a visão filtrada — nunca exibe privilégio antigo
  const [visaoPapelPendente, setVisaoPapelPendente] = useState(false);
  const visaoPapelPendenteRef = useRef(false);
  const marcarVisaoPapel = (v: boolean) => { visaoPapelPendenteRef.current = v; setVisaoPapelPendente(v); };
  // espelho da proteção vinda do pai (queda de privilégio) para os
  // callbacks de reconexão consultarem sem depender de efeito
  const visaoBloqueadaRef = useRef(visaoBloqueada);
  visaoBloqueadaRef.current = visaoBloqueada;
  const nevoa = vtt.nevoa ?? { ativa: false, revelados: [] };
  const souMestreCena = souMestre && !encerrada && !!vtt.mapa;
  const [tamTab, setTamTab] = useState({ w: 0, h: 0 });

  // ---------- geometria do mapa (Issue #125, gate P2) ----------
  // O tabuleiro renderiza a imagem SEM letterbox: o container assume
  // exatamente a proporção intrínseca do mapa, então coordenadas
  // normalizadas 0–1 coincidem com a arte em qualquer aspecto.
  // Dimensões persistidas no upload têm prioridade; mapas legados sem
  // dimensões são medidos no cliente via imagem (mesma origem).
  const [dimsMapa, setDimsMapa] = useState<DimensoesMapa | null>(null);
  const outerRef = useRef<HTMLDivElement | null>(null);
  const [caixaMapa, setCaixaMapa] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    setDimsMapa(null);
    setCaixaMapa(null);
    const m = vtt.mapa;
    if (!m) return;
    const lw = m.largura, ht = m.altura;
    if (typeof lw === "number" && lw > 0 && typeof ht === "number" && ht > 0) {
      setDimsMapa({ largura: lw, altura: ht });
      return;
    }
    let vivo = true;
    const img = new Image();
    img.onload = () => {
      if (vivo && img.naturalWidth > 0 && img.naturalHeight > 0) {
        setDimsMapa({ largura: img.naturalWidth, altura: img.naturalHeight });
      }
    };
    img.src = arquivoUrl(campaignId, m.fileId);
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vtt.mapa?.fileId, vtt.mapa?.largura, vtt.mapa?.altura, campaignId]);

  // Caixa do tabuleiro em px: largura disponível × proporção do mapa,
  // limitada à altura máxima do CSS (62vh desktop / 50vh mobile ≤700px).
  // Centralizada pelo wrapper — nunca distorce a imagem.
  useEffect(() => {
    const outer = outerRef.current;
    if (!outer || !dimsMapa) { setCaixaMapa(null); return; }
    const medir = () => {
      const cw = outer.clientWidth;
      if (!cw) return;
      const maxH = window.innerHeight * (window.innerWidth <= 700 ? 0.5 : 0.62);
      const razao = dimsMapa.altura / dimsMapa.largura;
      let w = cw, h = w * razao;
      if (h > maxH) { h = maxH; w = h / razao; }
      setCaixaMapa({ w: Math.max(1, Math.floor(w)), h: Math.max(1, Math.floor(h)) });
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(outer);
    window.addEventListener("resize", medir);
    return () => { ro.disconnect(); window.removeEventListener("resize", medir); };
  }, [dimsMapa]);

  // ---------- régua de distância (Issue #125) ----------
  // Modo dedicado: pointerdown inicia a medida (snap em token quando o
  // ponteiro começa/sobrepõe um), drag atualiza o ponto final e o
  // resultado fica na tela até nova medida ou cancelamento. TUDO local
  // e efêmero — nenhum evento socket, nenhuma persistência de traço.
  const [reguaAtiva, setReguaAtiva] = useState(false);
  const [medida, setMedida] = useState<{
    a: PontoNormalizado; b: PontoNormalizado; ta: string | null; tb: string | null;
  } | null>(null);
  const reguaGestGesto = useRef<number | null>(null); // pointerId do gesto ativo
  const reguaGestLimpar = useRef<(() => void) | null>(null); // remove listeners do gesto
  const calibracao = vtt.regua ?? null;
  const calibracaoOk = calibracaoValida(calibracao) ? calibracao : null;
  // formulário de calibração do mestre (Issue #125)
  const [calibrando, setCalibrando] = useState(false);
  const [calUnidade, setCalUnidade] = useState("");
  const [calRefDist, setCalRefDist] = useState("");
  const [calRefValor, setCalRefValor] = useState("");
  const [erroCal, setErroCal] = useState<string | null>(null);
  const abrirCalibracao = () => {
    setCalUnidade(calibracaoOk?.unidade ?? "");
    setCalRefDist(calibracaoOk ? String(calibracaoOk.distanciaReferencia) : "");
    setCalRefValor(calibracaoOk ? String(calibracaoOk.valorReferencia) : "");
    setErroCal(null);
    setCalibrando(true);
  };
  const salvarCalibracao = () => {
    const candidata = {
      unidade: calUnidade,
      distanciaReferencia: Number(calRefDist),
      valorReferencia: Number(calRefValor),
    };
    if (!calibracaoValida(candidata)) {
      setErroCal("Calibração inválida — unidade obrigatória e números finitos positivos.");
      return;
    }
    emitirMapa({
      acao: "calibrar",
      regua: { unidade: candidata.unidade.trim(), distanciaReferencia: candidata.distanciaReferencia, valorReferencia: candidata.valorReferencia },
    });
    setCalibrando(false);
  };
  const removerCalibracao = () => {
    emitirMapa({ acao: "calibrar", regua: null });
    setCalibrando(false);
  };

  const limparRegua = useCallback(() => {
    reguaGestLimpar.current?.();
    reguaGestGesto.current = null;
    setMedida(null);
  }, []);

  // token sob o ponteiro: o elemento efetivamente sob as coordenadas
  // atuais (elementFromPoint), senão o centro mais próximo dentro de
  // 30px. NUNCA ev.target para o destino: em gestos de toque o Pointer
  // Capture implícito retém o alvo de origem durante todo o movimento
  // e o snap ficaria preso ao token inicial. Só tokens do estado já
  // filtrado pelo servidor são candidatos — ocultos de não-mestres nem
  // chegam ao cliente.
  const snapTokenRegua = (ev: { clientX: number; clientY: number }) => {
    const sobPonteiro = typeof document !== "undefined"
      ? (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)
      : null;
    const porAlvo = sobPonteiro?.closest?.(".vtt-token");
    const idAlvo = porAlvo?.getAttribute("data-token-id");
    const porId = idAlvo ? vtt.tokens.find((t) => t.id === idAlvo && t.ativo) : undefined;
    if (porId) return { ponto: { x: porId.x, y: porId.y }, token: porId };
    const p = pontoNormalizado(ev);
    if (!p) return null;
    const el = tabRef.current;
    if (!el) return { ponto: p, token: null };
    const r = el.getBoundingClientRect();
    const px = p.x * r.width, py = p.y * r.height;
    let melhor: TokenVtt | null = null, dist = 30;
    for (const tk of vtt.tokens) {
      if (!tk.ativo) continue;
      const d = Math.hypot(tk.x * r.width - px, tk.y * r.height - py);
      if (d <= dist) { dist = d; melhor = tk; }
    }
    return { ponto: melhor ? { x: melhor.x, y: melhor.y } : p, token: melhor };
  };

  const iniciarRegua = (e: ReactPointerEvent) => {
    if (!reguaAtiva || !dimsMapa || encerrada || visaoBloqueada || visaoPapelPendente || pincel || desenhoRef.current) return;
    if (reguaGestGesto.current !== null) return;
    const alvo = snapTokenRegua(e.nativeEvent);
    if (!alvo) return;
    e.preventDefault();
    const pid = e.pointerId;
    reguaGestGesto.current = pid;
    setMedida({ a: alvo.ponto, b: alvo.ponto, ta: alvo.token?.id ?? null, tb: alvo.token?.id ?? null });
    const mover = (ev: PointerEvent) => {
      if (reguaGestGesto.current !== ev.pointerId) return;
      const a2 = snapTokenRegua(ev);
      if (!a2) return;
      setMedida((m) => (m ? { ...m, b: a2.ponto, tb: a2.token?.id ?? null } : m));
    };
    const soltar = (ev: PointerEvent) => {
      if (reguaGestGesto.current !== ev.pointerId) return;
      reguaGestLimpar.current?.();
      reguaGestGesto.current = null;
    };
    const cancelar = (ev?: Event) => {
      const pid = (ev as PointerEvent | undefined)?.pointerId;
      if (pid !== undefined && reguaGestGesto.current !== pid) return;
      reguaGestLimpar.current?.();
      reguaGestGesto.current = null;
      setMedida(null); // gesto abortado: nenhuma medida parcial fica
    };
    const listeners = () => {
      window.removeEventListener("pointermove", mover);
      window.removeEventListener("pointerup", soltar);
      window.removeEventListener("pointercancel", cancelar);
      window.removeEventListener("lostpointercapture", cancelar);
      window.removeEventListener("blur", cancelar);
      document.removeEventListener("visibilitychange", aoVisibilidade);
    };
    const aoVisibilidade = () => { if (document.hidden) cancelar(); };
    reguaGestLimpar.current = listeners;
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
    window.addEventListener("pointercancel", cancelar);
    window.addEventListener("lostpointercapture", cancelar);
    window.addEventListener("blur", cancelar);
    document.addEventListener("visibilitychange", aoVisibilidade);
  };

  // ResizeObserver: o canvas acompanha o tabuleiro (rotação, viewport,
  // redimensionamento) e o desenho é refeito sem distorcer os traços —
  // as coordenadas normalizadas 0–1 não mudam.
  useEffect(() => {
    const el = tabRef.current;
    if (!el) return;
    const medir = () => setTamTab({ w: el.clientWidth, h: el.clientHeight });
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [vtt.mapa?.fileId]);

  // redesenha a camada de névoa quando o estado autoritativo muda.
  // Ordem: limpeza → névoa autoritativa (só se ativa) → destaque do mestre
  // → prévia do pincel SEMPRE por último (independe de nevoa.ativa).
  useEffect(() => {
    const cv = nevoaCanvasRef.current;
    const el = tabRef.current;
    if (!cv || !el) return;
    const w = tamTab.w || el.clientWidth, h = tamTab.h || el.clientHeight;
    if (!w || !h) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (nevoa.ativa) {
      if (!souMestre) {
        // não-mestres: véu visualmente opaco com buracos revelados
        // (destination-out). Não é confidencialidade dos bytes da imagem.
        ctx.save();
        ctx.fillStyle = "#0a0d14";
        ctx.fillRect(0, 0, w, h);
        ctx.globalCompositeOperation = "destination-out";
        ctx.fillStyle = "#000";
        for (const tr of nevoa.revelados) desenharTracoNevoa(ctx, w, h, tr);
        ctx.restore();
      } else {
        // mestre: destaque sutil das áreas reveladas (mapa segue visível)
        ctx.save();
        ctx.fillStyle = "rgba(120,200,255,0.10)";
        for (const tr of nevoa.revelados) desenharTracoNevoa(ctx, w, h, tr);
        ctx.strokeStyle = "rgba(120,200,255,0.35)";
        ctx.lineWidth = 1;
        for (const tr of nevoa.revelados) desenharTracoNevoa(ctx, w, h, tr);
        ctx.restore();
      }
    }
    // prévia do traço em desenho (mestre) — visível mesmo com névoa
    // ainda desativada: o primeiro traço é o que a ativa no servidor
    if (pincel && previewNevoa && previewNevoa.pontos.length) {
      ctx.save();
      ctx.fillStyle = "rgba(255,209,102,0.35)";
      ctx.strokeStyle = "rgba(255,209,102,0.8)";
      ctx.lineWidth = 1.5;
      desenharTracoNevoa(ctx, w, h, { raioX: raioNevoa, raioY: raioNevoa, pontos: previewNevoa.pontos });
      ctx.restore();
    }
  }, [nevoa, previewNevoa, pincel, raioNevoa, souMestre, tamTab, vtt.mapa?.fileId]);

  // limpa estados temporários ao trocar de sessão — cancela desenho
  // incompleto e TODOS os listeners do gesto antes de zerar o estado
  useEffect(() => {
    fimDesenhoRef.current?.();
    setPincel(false); setPreviewNevoa(null); desenhoRef.current = null; setPendenteNevoa(false);
    nevoaIncertaRef.current = false; setNevoaIncerta(false); // estado incerto é por sessão
  }, [sessionId]);
  // idem ao desmontar o componente
  useEffect(() => () => { fimDesenhoRef.current?.(); }, []);

  // Limpeza obrigatória da régua (Issue #125): ferramenta, pontos e
  // traço são locais e nunca restaurados — troca de papel, troca de
  // sessão/mapa, reconexão ou sessão encerrada zeram tudo.
  useEffect(() => { setReguaAtiva(false); limparRegua(); }, [sessionId, limparRegua]);
  useEffect(() => { setReguaAtiva(false); limparRegua(); }, [atualizacaoPapel, limparRegua]);
  useEffect(() => { if (encerrada) { setReguaAtiva(false); limparRegua(); } }, [encerrada, limparRegua]);
  useEffect(() => { setReguaAtiva(false); limparRegua(); }, [vtt.mapa?.fileId, limparRegua]);
  // reconexão: nunca restaurar medição antiga — zera ao 'connect' do socket
  useEffect(() => {
    const socket = getSocket();
    const aoConectar = () => { setReguaAtiva(false); limparRegua(); };
    socket.on("connect", aoConectar);
    return () => { socket.off("connect", aoConectar); };
  }, [limparRegua]);
  // token referenciado pela medida sumiu do estado recebido → limpa
  useEffect(() => {
    if (!medida) return;
    const ids = [medida.ta, medida.tb].filter((x): x is string => !!x);
    if (ids.some((id) => !vtt.tokens.some((t) => t.id === id && t.ativo))) limparRegua();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vtt.tokens]);
  // Esc cancela a medida exibida/em andamento
  useEffect(() => {
    if (!reguaAtiva && !medida) return;
    const aoTeclar = (ev: KeyboardEvent) => { if (ev.key === "Escape") limparRegua(); };
    window.addEventListener("keydown", aoTeclar);
    return () => window.removeEventListener("keydown", aoTeclar);
  }, [reguaAtiva, medida, limparRegua]);
  // desmontagem: remove listeners de gesto pendentes
  useEffect(() => () => { reguaGestLimpar.current?.(); }, []);

  // retorna null fora do retângulo do tabuleiro — nunca gruda o traço
  // nas bordas quando o ponteiro sai da área do mapa
  const pontoNormalizado = (ev: { clientX: number; clientY: number }) => {
    const el = tabRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const x = (ev.clientX - r.left) / r.width;
    const y = (ev.clientY - r.top) / r.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return null;
    return { x, y };
  };

  // Sincronização ORDENADA (barreira): mesa:vtt:nevoa:sincronizar entra
  // na mesma fila VTT do servidor que as mutações — como o transporte
  // preserva a ordem por conexão, a resposta só é produzida depois que
  // toda operação de névoa já entregue tiver terminado, e devolve o
  // estado filtrado autoritativo pós-operações. SOMENTE este ACK limpa
  // nevoaIncerta; broadcasts genéricos e snapshots de entrada não.
  const [syncPendente, setSyncPendente] = useState(false);
  const syncPendenteRef = useRef(false);
  // identificador sequencial por requisição: timeout/ACK de uma sync
  // antiga NUNCA controlam trava, erro ou pendência de uma sync mais
  // recente — cada requisição só pode ser encerrada por ela mesma
  const syncReqRef = useRef(0);
  // reenvios após timeout: o emit é volátil — um flap de transporte pode
  // perdê-lo sem desconectar o socket; sem retry a visão fica bloqueada
  // para sempre (placeholder sem nenhum caminho de recuperação)
  const syncRetryRef = useRef(0);
  const SYNC_MAX_RETRIES = 3;
  const sincronizarNevoa = () => {
    const sock = getSocket();
    if (!sock.connected) {
      // não enfileira pedido antigo: a reconexão dispara nova tentativa
      setErroVtt("Sem conexão — sincronização não enviada; será tentada ao reconectar");
      return;
    }
    if (syncPendenteRef.current) return;
    syncPendenteRef.current = true;
    setSyncPendente(true);
    setErroVtt("Sincronização da névoa em andamento — aguardando estado autoritativo…");
    let respondido = false;
    const reqId = ++syncReqRef.current;
    const seqPerm = geracaoRef.current; // geração de permissões no envio
    const timeout = window.setTimeout(() => {
      // timeout de requisição antiga não controla trava/erro de uma
      // sincronização mais recente
      if (respondido || reqId !== syncReqRef.current) return;
      respondido = true;
      syncPendenteRef.current = false;
      setSyncPendente(false);
      // nunca libera por decurso de tempo: estado incerto permanece.
      // Se a geração de permissões avançou enquanto esta sync estava
      // pendente, a resposta futura (se chegar) será obsoleta — dispara
      // já a sincronização da geração vigente. Geração inalterada também
      // reagenda (limite de tentativas): o emit volátil pode ter se
      // perdido num flap de transporte e nada mais limparia o bloqueio.
      setErroVtt("Sincronização sem resposta — ações continuam bloqueadas; tentando novamente");
      if (seqPerm !== geracaoRef.current) {
        syncRetryRef.current = 0;
        sincronizarNevoa();
      } else if (syncRetryRef.current < SYNC_MAX_RETRIES) {
        syncRetryRef.current += 1;
        sincronizarNevoa();
      } else {
        setErroVtt("Sincronização sem resposta — ações continuam bloqueadas; recarregue a página para tentar novamente");
      }
    }, 8000);
    sock.volatile.emit("mesa:vtt:nevoa:sincronizar", { sessionId }, (r: { ok?: boolean; erro?: string; papel?: string; vtt?: VttState }) => {
      if (respondido || reqId !== syncReqRef.current) return; // tardia ou de requisição superada
      respondido = true;
      window.clearTimeout(timeout);
      syncPendenteRef.current = false;
      setSyncPendente(false);
      // VALIDADE ANTES DE QUALQUER EFEITO: se uma permissão mais nova
      // chegou depois deste envio, a resposta inteira é obsoleta —
      // não aplica VTT, não sincroniza referência, não muda papel,
      // não libera nevoaIncerta, não limpa erro. O estado pendente já
      // foi liberado acima para a geração vigente poder sincronizar.
      if (seqPerm !== geracaoRef.current) {
        syncRetryRef.current = 0; // geração nova = orçamento novo de retries
        sincronizarNevoa(); // dispara sync da geração atual
        return;
      }
      if (r?.ok && r.vtt) {
        syncRetryRef.current = 0;
        sincronizarAutoritativo(r.vtt);
        setVtt(r.vtt);
        nivelAutorizadoRef.current = nivelAtual; // visão agora autorizada p/ papel atual
        marcarVisaoPapel(false);
        // papel autoritativo do servidor — o pai descarta se uma
        // permissão mais nova chegou depois deste envio
        aoPapelServidor(r.papel, seqPerm);
        nevoaIncertaRef.current = false;
        setNevoaIncerta(false);
        setErroVtt(null);
      } else {
        setErroVtt(r?.erro ?? "Sincronização falhou — ações continuam bloqueadas; tente novamente");
      }
    });
  };
  // estado incerto + reconexão: tenta a sincronização ordenada no connect
  useEffect(() => {
    const socket = getSocket();
    const aoConnectSync = () => {
      // reconexão: retoma sincronização pendente — seja por estado
      // incerto de névoa ou por visão aguardando papel autorizado
      if ((nevoaIncertaRef.current || visaoPapelPendenteRef.current || visaoBloqueadaRef.current) && !syncPendenteRef.current) sincronizarNevoa();
    };
    socket.on("connect", aoConnectSync);
    return () => { socket.off("connect", aoConnectSync); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // mudança de papel/status/permissão recebida pelo canal privado:
  // rebusca a visão autorizada via sincronização ordenada — cobre
  // promoção a mestre (visão completa), rebaixamento (visão filtrada) e
  // transição a espectador. Não libera nevoaIncerta por caminho paralelo:
  // o ACK do sync continua sendo a única barreira.
  const primeiroPerm = useRef(true);
  useEffect(() => {
    if (primeiroPerm.current) { primeiroPerm.current = false; return; }
    // rebaixamento de privilégio: a visão exibida pode conter dados do
    // papel anterior — esconde mapa/tokens até a sync autorizada chegar.
    // promoção/subida mantém a visão anterior (já menos privilegiada).
    if (nivelAtual < nivelAutorizadoRef.current) marcarVisaoPapel(true);
    if (!encerrada) sincronizarNevoa();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atualizacaoPapel]);

  // perda de papel de mestre com gesto de desenho ativo: cancela o
  // traço imediatamente — controles admin somem e o traço não pode
  // continuar sendo coletado para um papel sem autorização
  useEffect(() => {
    if (!souMestre) {
      fimDesenhoRef.current?.();
      setPincel(false); setPreviewNevoa(null); desenhoRef.current = null;
    }
  }, [souMestre]);

  const emitirNevoa = (acao: string, traco?: { raioX: number; raioY: number; pontos: { x: number; y: number }[] }) => {
    if (nevoaIncertaRef.current) {
      setErroVtt("Resultado de uma ação anterior é desconhecido — sincronize antes de nova ação");
      return;
    }
    const sock = getSocket();
    if (!sock.connected) {
      // Socket.IO enfileiraria o emit para depois — não enviar: o
      // usuário precisa saber que a ação NÃO foi disparada
      setErroVtt("Sem conexão com o servidor — ação de névoa não enviada");
      return;
    }
    if (pendenteNevoaRef.current) return; // uma operação por vez
    pendenteNevoaRef.current = true;
    setPendenteNevoa(true);
    setErroVtt(null);
    let respondido = false;
    const timeout = window.setTimeout(() => {
      if (respondido) return;
      respondido = true;
      pendenteNevoaRef.current = false;
      setPendenteNevoa(false);
      setPreviewNevoa(null);
      // ACK expirado ≠ rejeição: o emit pode ter sido entregue e o
      // servidor ainda pode aplicá-lo — ou pode nunca ter chegado.
      // Bloqueia novas mutações até a SINCRONIZAÇÃO ORDENADA confirmar
      // o estado; nunca reenvia a operação.
      nevoaIncertaRef.current = true;
      setNevoaIncerta(true);
      setErroVtt("Sem confirmação do servidor — resultado desconhecido; sincronizando…");
      sincronizarNevoa();
    }, 5000);
    // volatile: se a conexão cair durante o envio, a mutação NÃO fica
    // na fila de saída para execução tardia — ou foi entregue (e a
    // sincronização ordenada resolve) ou nunca existirá no servidor
    sock.volatile.emit("mesa:vtt:nevoa", { sessionId, acao, traco }, (r: { ok?: boolean; erro?: string; codigo?: string; retryAfterMs?: number }) => {
      if (respondido) return; // ACK tardio após o timeout: ignorar
      respondido = true;
      window.clearTimeout(timeout);
      pendenteNevoaRef.current = false;
      setPendenteNevoa(false);
      if (r && r.ok === false) {
        const espera = retryAfterDoAck(r);
        const aviso = espera !== null ? avisoRateLimit(espera) : null;
        setErroVtt(aviso ?? r.erro ?? "Ação de névoa recusada");
        setPreviewNevoa(null); // rejeição: limpa prévia, nada é confirmado localmente
      }
      // sucesso: o broadcast mesa:vtt traz o estado autoritativo
    });
  };

  // Gesto único de desenho: pointerId fixo, cleanup único que remove
  // TODOS os listeners registrados. pointerup finaliza e emite uma
  // única operação; pointercancel/lostpointercapture/blur/aba oculta
  // descartam o rascunho sem emitir nada. Um segundo ponteiro não
  // interfere: eventos de outro pointerId são ignorados e um novo
  // pointerdown é bloqueado enquanto há desenho ativo.
  const iniciarPincel = (e: ReactPointerEvent) => {
    if (!pincel || !souMestreCena || pendenteNevoaRef.current || nevoaIncertaRef.current || desenhoRef.current
      || reguaAtiva || reguaGestGesto.current !== null) return;
    const p = pontoNormalizado(e);
    if (!p) return;
    e.preventDefault();
    const pid = e.pointerId;
    try { (e.currentTarget as HTMLElement).setPointerCapture?.(pid); } catch { /* ok */ }
    desenhoRef.current = { pontos: [p], pointerId: pid };
    setPreviewNevoa({ pontos: [p] });

    const mover = (ev: PointerEvent) => {
      const d = desenhoRef.current;
      if (!d || d.pointerId !== ev.pointerId) return;
      const q = pontoNormalizado(ev);
      if (!q) return; // fora do tabuleiro: não acrescenta ponto de borda
      const ultimo = d.pontos[d.pontos.length - 1];
      // dedup por distância mínima para não inflar o traço
      if (Math.hypot(q.x - ultimo.x, q.y - ultimo.y) < 0.004) return;
      d.pontos.push(q);
      setPreviewNevoa({ pontos: [...d.pontos] });
    };
    function soltar(ev: PointerEvent) {
      const d = desenhoRef.current;
      if (!d || d.pointerId !== ev.pointerId) return;
      limpar();
      setPreviewNevoa(null);
      if (!d.pontos.length) return;
      const q = pontoNormalizado(ev); // pode ser null se soltou fora
      if (q) {
        const ultimo = d.pontos[d.pontos.length - 1];
        if (Math.hypot(q.x - ultimo.x, q.y - ultimo.y) >= 0.004) d.pontos.push(q);
      }
      const pontos = amostrarPontos(d.pontos);
      emitirNevoa("revelar", { raioX: raioNevoa, raioY: raioNevoa, pontos });
    }
    // cancelar(ev) com evento: só o ponteiro ativo cancela — um
    // pointercancel de ponteiro secundário é ignorado, como já ocorre
    // em pointermove/pointerup/lostpointercapture. Sem evento (blur,
    // aba oculta, troca de sessão, desmontar) cancela incondicionalmente.
    function cancelar(ev?: PointerEvent) {
      const d = desenhoRef.current;
      if (!d) return;
      if (ev && d.pointerId !== ev.pointerId) return;
      limpar();
      setPreviewNevoa(null);
    }
    function aoPerderCaptura(ev: PointerEvent) {
      const d = desenhoRef.current;
      if (d && d.pointerId === ev.pointerId) cancelar(ev);
    }
    function aoVisibilidade() { if (document.hidden) cancelar(); }
    function aoBlur() { cancelar(); }
    function limpar() {
      window.removeEventListener("pointermove", mover);
      window.removeEventListener("pointerup", soltar);
      window.removeEventListener("pointercancel", cancelar);
      window.removeEventListener("lostpointercapture", aoPerderCaptura);
      window.removeEventListener("blur", aoBlur);
      document.removeEventListener("visibilitychange", aoVisibilidade);
      desenhoRef.current = null;
      if (fimDesenhoRef.current === cancelar) fimDesenhoRef.current = null;
    }
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
    window.addEventListener("pointercancel", cancelar);
    window.addEventListener("lostpointercapture", aoPerderCaptura);
    window.addEventListener("blur", aoBlur);
    document.addEventListener("visibilitychange", aoVisibilidade);
    fimDesenhoRef.current = cancelar;
  };

  const emitir = (payload: Record<string, unknown>, cb?: (r: { ok?: boolean; erro?: string; codigo?: string; retryAfterMs?: number }) => void) => {
    getSocket().emit("mesa:vtt:token", { sessionId, ...payload }, (r: { ok?: boolean; erro?: string; codigo?: string; retryAfterMs?: number }) => {
      if (r && r.ok === false) {
        const espera = retryAfterDoAck(r);
        const aviso = espera !== null ? avisoRateLimit(espera) : null;
        setErroVtt(aviso ?? r.erro ?? "Ação recusada");
      }
      cb?.(r);
    });
  };
  const emitirMapa = (payload: Record<string, unknown>) => {
    getSocket().emit("mesa:vtt:mapa", { sessionId, ...payload }, (r: { ok?: boolean; erro?: string; codigo?: string; retryAfterMs?: number }) => {
      if (r && r.ok === false) {
        const espera = retryAfterDoAck(r);
        const aviso = espera !== null ? avisoRateLimit(espera) : null;
        setErroVtt(aviso ?? r.erro ?? "Ação recusada");
      }
    });
  };

  const ehDono = (tk: TokenVtt) =>
    souMestre || (!!meuUserId && (tk.userId === meuUserId || !!membros.find((m) => m.userId === meuUserId && tk.userId === m.userId)));

  const iniciarArraste = (tk: TokenVtt) => (e: ReactPointerEvent) => {
    // modo régua ativo: o tabuleiro mede em vez de arrastar tokens
    if (reguaAtiva) return;
    if (encerrada || ehEspectador || (!souMestre && !ehDono(tk))) return;
    e.preventDefault();
    try { (e.target as HTMLElement).setPointerCapture?.(e.pointerId); } catch { /* ponteiro sintético/inativo */ }
    dragRef.current = { id: tk.id, movendo: true };
    const mover = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d || d.id !== tk.id) return;
      const el = tabRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
      const y = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height));
      // otimista local; servidor confirma via mesa:vtt
      setVtt((v) => ({ ...v, tokens: v.tokens.map((t) => (t.id === tk.id ? { ...t, x, y } : t)) }));
    };
    const soltar = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", mover);
      window.removeEventListener("pointerup", soltar);
      const d = dragRef.current;
      dragRef.current = null;
      if (!d || d.id !== tk.id) return;
      const el = tabRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const x = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
      const y = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height));
      // posição final do drop também é otimista — garante que o visual
      // corresponda exatamente às coordenadas emitidas ao servidor
      setVtt((v) => ({ ...v, tokens: v.tokens.map((t) => (t.id === tk.id ? { ...t, x, y } : t)) }));
      // Rollback: rejeição/timeout só reverte se (a) a revisão
      // autoritativa do token não mudou desde o início desta operação
      // e (b) o token ainda está visualmente na posição otimista deste
      // drop. Restaura conf0 — última posição confirmada pelo servidor —
      // nunca o estado capturado do closure de renderização.
      const conf0 = confRef.current.get(tk.id) ?? { x: tk.x, y: tk.y, rev: 0 };
      const rev0 = conf0.rev;
      const reverter = () => setVtt((v) => {
        const conf = confRef.current.get(tk.id);
        if (!conf || conf.rev !== rev0) return v;
        const atual = v.tokens.find((t) => t.id === tk.id);
        if (!atual || atual.x !== x || atual.y !== y) return v;
        return { ...v, tokens: v.tokens.map((t) => (t.id === tk.id ? { ...t, x: conf0.x, y: conf0.y } : t)) };
      });
      let respondido = false;
      const timeout = window.setTimeout(() => {
        if (respondido) return;
        respondido = true;
        setErroVtt("Sem resposta do servidor — posição revertida");
        reverter();
      }, 5000);
      emitir({ acao: souMestre ? "atualizar" : "mover", token: { id: tk.id, x, y } }, (resp) => {
        respondido = true;
        window.clearTimeout(timeout);
        if (resp && resp.ok === false) reverter();
      });
    };
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
  };

  const enviarMapa = async (arquivo: File) => {
    setErroVtt(null);
    try {
      // Gate de geometria (Issue #125): mede as dimensões intrínsecas do
      // arquivo e persiste com o mapa — tokens e régua usam a mesma base.
      // Falha na medição não bloqueia o upload (cliente mede de novo via URL).
      let dims: DimensoesMapa | null = null;
      try {
        const url = URL.createObjectURL(arquivo);
        const img = new Image();
        await new Promise<void>((res, rej) => {
          img.onload = () => res();
          img.onerror = () => rej(new Error("decode"));
          img.src = url;
        });
        URL.revokeObjectURL(url);
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          dims = { largura: img.naturalWidth, altura: img.naturalHeight };
        }
      } catch { /* mantém mapa sem dims — fallback mede no cliente */ }
      const up = await api.enviarArquivo(campaignId, arquivo, { category: "mapa", visibility: "publica" });
      emitirMapa({ acao: "definir", mapa: { fileId: up.id, nome: arquivo.name, ...(dims ?? {}) } });
    } catch (e) {
      setErroVtt(e instanceof Error ? e.message : "Falha no upload do mapa");
    }
  };

  return (
    <section className="cartao mesa-vtt">
      <div className="linha-entre">
        <h3>Tabuleiro</h3>
        {souMestre && !encerrada && (
          <div className="linha">
            <label className="botao-mini secundario">
              {vtt.mapa ? "Trocar mapa" : "Definir mapa"}
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void enviarMapa(f); e.target.value = ""; }} />
            </label>
            {vtt.mapa && <button className="secundario" onClick={() => emitirMapa({ acao: "remover" })}>Remover mapa</button>}
          </div>
        )}
      </div>
      {erroVtt && <p className="erro">{erroVtt}</p>}
      {visaoBloqueada || visaoPapelPendente ? (
        <p className="dica">Permissões atualizadas — aguardando a visão autorizada do servidor…</p>
      ) : !vtt.mapa ? (
        <p className="dica">{souMestre ? "Nenhum mapa definido. Envie uma imagem para montar o tabuleiro." : "O mestre ainda não definiu um mapa para esta sessão."}</p>
      ) : (
        <div className="vtt-tabuleiro-outer" ref={outerRef}>
        <div
          ref={tabRef}
          className={`vtt-tabuleiro ${reguaAtiva ? "vtt-tabuleiro-regua" : ""}`}
          style={{
            backgroundImage: `url(${arquivoUrl(campaignId, vtt.mapa.fileId)})`,
            // Geometria exata (Issue #125): quando as dimensões intrínsecas
            // são conhecidas, o container assume a proporção real do mapa
            // em px — 100% 100% preenche sem distorcer nem letterbox, e as
            // coordenadas normalizadas 0–1 coincidem com a arte.
            ...(caixaMapa ? {
              width: caixaMapa.w, height: caixaMapa.h, maxHeight: "none",
              aspectRatio: "auto", backgroundSize: "100% 100%", margin: "0 auto",
            } : {}),
          }}
          onPointerDown={iniciarRegua}
        >
          <canvas
            ref={nevoaCanvasRef}
            className={`vtt-nevoa-canvas ${pincel ? "vtt-nevoa-canvas-pincel" : ""}`}
            onPointerDown={iniciarPincel}
          />
          {vtt.tokens.filter((t) => t.ativo).map((tk) => {
            const meu = ehDono(tk);
            return (
              <button
                key={tk.id}
                type="button"
                data-token-id={tk.id}
                className={`vtt-token ${meu ? "vtt-token-meu" : ""} ${tk.oculto ? "vtt-token-oculto" : ""}`}
                style={{ left: `${tk.x * 100}%`, top: `${tk.y * 100}%`, background: tk.cor, borderColor: tk.cor }}
                title={tk.oculto ? `${tk.nome} (oculto)` : tk.nome}
                onPointerDown={iniciarArraste(tk)}
                onClick={() => {
                  if (souMestre && !encerrada) {
                    setSelVtt(tk.id);
                    setEdHpAtual(tk.vida?.hp ? String(tk.vida.hp.atual) : "");
                    setEdHpMaximo(tk.vida?.hp ? String(tk.vida.hp.maximo) : "");
                  }
                }}
              >
                {tk.nome.slice(0, 2).toUpperCase()}
                {tk.vida?.hp && (
                  <span
                    // key por valor: o span remonta só quando HP muda de
                    // fato — micro-vida-muda dispara um flash único.
                    key={`hp-${tk.vida.hp.atual}-${tk.vida.hp.maximo}`}
                    className="vtt-token-hp"
                    title={`HP ${tk.vida.hp.atual}/${tk.vida.hp.maximo}`}
                  >
                    <span
                      className="vtt-token-hp-fill"
                      style={{ width: `${percentualVida(tk.vida.hp.atual, tk.vida.hp.maximo)}%` }}
                    />
                  </span>
                )}
                {tk.vida?.vitalidade && tk.vida.vitalidade.nivel > 0 && (
                  <span
                    key={`vit-${tk.vida.vitalidade.nivel}`}
                    className="vtt-token-vit"
                    title={`Vitalidade: ${tk.vida.vitalidade.nome} (nível ${tk.vida.vitalidade.nivel})`}
                  >{tk.vida.vitalidade.nivel}</span>
                )}
              </button>
            );
          })}
          {medida && dimsMapa && (() => {
            const calc = medirRegua(medida.a, medida.b, dimsMapa, calibracaoOk);
            if (!calc.ok) return null;
            const { distanciaMapa: dm, distanciaReal: dr, unidade } = calc.valor;
            const mx = ((medida.a.x + medida.b.x) / 2) * 100;
            const my = ((medida.a.y + medida.b.y) / 2) * 100;
            const fmt = (v: number) => arredondarParaApresentacao(v, 2).toLocaleString("pt-BR", { maximumFractionDigits: 2 });
            const rotulo = dr != null && unidade ? `${fmt(dr)} ${unidade}` : `${fmt(dm)} un. mapa`;
            return (
              <>
                <svg className="vtt-regua-svg" viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true" focusable="false">
                  <line
                    x1={medida.a.x} y1={medida.a.y} x2={medida.b.x} y2={medida.b.y}
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                <span className="vtt-regua-ponto" style={{ left: `${medida.a.x * 100}%`, top: `${medida.a.y * 100}%` }} />
                <span className="vtt-regua-ponto" style={{ left: `${medida.b.x * 100}%`, top: `${medida.b.y * 100}%` }} />
                <div className="vtt-regua-rotulo" style={{ left: `${mx}%`, top: `${my}%` }} role="status">
                  {rotulo}
                  {dr != null && <span className="vtt-regua-detalhe">{fmt(dm)} un. mapa</span>}
                </div>
              </>
            );
          })()}
        </div>
        </div>
      )}
      {vtt.mapa && (
        <div className="linha vtt-controles vtt-regua-controles">
          <button
            className={reguaAtiva ? "primario" : "secundario"}
            disabled={!dimsMapa || encerrada}
            title={dimsMapa ? "Medir distâncias no tabuleiro" : "Aguardando as dimensões do mapa…"}
            onClick={() => {
              if (reguaAtiva) { setReguaAtiva(false); limparRegua(); return; }
              // exclusividade régua × pincel: ativar a régua desliga o
              // pincel e descarta rascunho, gesto e prévia de névoa
              fimDesenhoRef.current?.();
              setPincel(false); setPreviewNevoa(null); desenhoRef.current = null;
              setReguaAtiva(true);
            }}
          >{reguaAtiva ? "Sair da régua" : "Régua"}</button>
          {reguaAtiva && (
            <>
              <span className="meta">
                {medida ? "Arraste para medir · Esc limpa" : "Clique e arraste entre dois pontos ou tokens"}
              </span>
              {medida && <button className="secundario" onClick={limparRegua}>Limpar medida</button>}
            </>
          )}
          {souMestre && !encerrada && (
            <button className="secundario" onClick={calibrando ? () => setCalibrando(false) : abrirCalibracao}>
              {calibrando ? "Fechar calibração" : "Calibrar régua"}
            </button>
          )}
          {calibracaoOk && !calibrando && (
            <span className="meta">
              Escala: {calibracaoOk.valorReferencia} {calibracaoOk.unidade} = {calibracaoOk.distanciaReferencia} un. mapa
            </span>
          )}
        </div>
      )}
      {calibrando && souMestre && !encerrada && (
        <div className="linha vtt-controles vtt-calibracao">
          <label>Unidade
            <input value={calUnidade} onChange={(e) => setCalUnidade(e.target.value)} placeholder="m, hex, casa…" maxLength={24} />
          </label>
          <label>Distância no mapa (un.)
            <input type="number" min="0" step="any" value={calRefDist} onChange={(e) => setCalRefDist(e.target.value)} placeholder="100" />
          </label>
          <label>Equivale a
            <input type="number" min="0" step="any" value={calRefValor} onChange={(e) => setCalRefValor(e.target.value)} placeholder="1,5" />
          </label>
          <button className="primario" onClick={salvarCalibracao}>Salvar escala</button>
          {calibracaoOk && <button className="perigo" onClick={removerCalibracao}>Remover escala</button>}
          {erroCal && <span className="erro">{erroCal}</span>}
        </div>
      )}
      {souMestre && !encerrada && vtt.mapa && (
        <div className="linha vtt-controles">
          <input placeholder="Nome do token" value={novoNome} onChange={(e) => setNovoNome(e.target.value)} />
          <select value={novoUserId} onChange={(e) => { setNovoUserId(e.target.value); setNovoFichaId(""); if (e.target.value) setNovoNpcId(""); }}>
            <option value="">Sem dono</option>
            {membros.filter((m) => m.status !== "removido").map((m) => (
              <option key={m.userId} value={m.userId}>{m.displayName || m.username}</option>
            ))}
          </select>
          {novoUserId && !novoNpcId && (() => {
            const membroSel = membros.find((m) => m.userId === novoUserId);
            const fichasDoMembro = fichas.filter((p) =>
              p.status !== "arquivado" && p.membershipId === membroSel?.membershipId);
            return (
              <select value={novoFichaId} onChange={(e) => setNovoFichaId(e.target.value)} aria-label="Vincular ficha do jogador">
                <option value="">Sem ficha (HP manual opcional)</option>
                {fichasDoMembro.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            );
          })()}
          {npcs.length > 0 && (
            <select value={novoNpcId} onChange={(e) => { setNovoNpcId(e.target.value); setNovoFichaId(""); if (e.target.value) setNovoUserId(""); }} aria-label="Vincular NPC">
              <option value="">Sem NPC</option>
              {npcs.map((p) => <option key={p.id} value={p.id}>{p.name} (NPC)</option>)}
            </select>
          )}
          {!novoNpcId && !novoFichaId && (
            <>
              <input
                type="number" min="0" step="any" placeholder="HP atual (opcional)"
                aria-label="HP atual do token"
                value={novoHpAtual} onChange={(e) => setNovoHpAtual(e.target.value)}
              />
              <input
                type="number" min="0" step="any" placeholder="HP máximo (opcional)"
                aria-label="HP máximo do token"
                value={novoHpMaximo} onChange={(e) => setNovoHpMaximo(e.target.value)}
              />
            </>
          )}
          <button
            className="primario"
            onClick={() => {
              if (!novoNome.trim()) return;
              const npc = npcs.find((p) => p.id === novoNpcId);
              const personagemId = npc?.id ?? (novoFichaId || null);
              // HP manual só existe sem ficha; exige ambos os campos ou
              // nenhum — valor parcial nunca é descartado em silêncio.
              let hpManual: { atual: number; maximo: number } | undefined;
              if (!personagemId && (novoHpAtual.trim() !== "" || novoHpMaximo.trim() !== "")) {
                const hpValido = validarHpManual(novoHpAtual, novoHpMaximo);
                if (typeof hpValido === "string") { setErroVtt(hpValido); return; }
                hpManual = hpValido ?? undefined;
              }
              emitir({
                acao: "criar",
                token: {
                  nome: novoNome.trim(), cor: "#4f8ef7", x: 0.5, y: 0.5,
                  userId: novoUserId || null,
                  personagemId,
                  ...(hpManual ? { hpManual } : {}),
                },
              }, (r) => {
                if (r?.ok === false) return;
                setNovoNome(""); setNovoUserId(""); setNovoNpcId(""); setNovoFichaId(""); setNovoHpAtual(""); setNovoHpMaximo("");
              });
            }}
          >Adicionar token</button>
          {selVtt && (() => {
            const tk = vtt.tokens.find((t) => t.id === selVtt);
            return tk ? (
              <>
                <button
                  className="secundario"
                  onClick={() => emitir({ acao: "atualizar", token: { id: tk.id, oculto: !tk.oculto } })}
                >{tk.oculto ? "Exibir" : "Ocultar"}</button>
                {!tk.personagemId && (
                  <span className="vtt-hp-manual">
                    <input
                      type="number" min="0" step="any" placeholder="HP atual"
                      aria-label="HP atual do token selecionado"
                      value={edHpAtual} onChange={(e) => setEdHpAtual(e.target.value)}
                    />
                    <input
                      type="number" min="0" step="any" placeholder="HP máximo"
                      aria-label="HP máximo do token selecionado"
                      value={edHpMaximo} onChange={(e) => setEdHpMaximo(e.target.value)}
                    />
                    <button
                      className="secundario"
                      onClick={() => {
                        const hpValido = validarHpManual(edHpAtual, edHpMaximo);
                        if (typeof hpValido === "string") { setErroVtt(hpValido); return; }
                        if (hpValido === null) { setErroVtt("HP manual vazio: preencha atual e máximo, ou use \"Limpar HP\"."); return; }
                        emitir({ acao: "atualizar", token: { id: tk.id, hpManual: hpValido } },
                          (r) => { if (r?.ok === false) return; setEdHpAtual(""); setEdHpMaximo(""); });
                      }}
                    >Salvar HP</button>
                    {tk.vida?.hp && (
                      <button
                        className="perigo"
                        onClick={() => emitir({ acao: "atualizar", token: { id: tk.id, hpManual: null } })}
                      >Limpar HP</button>
                    )}
                  </span>
                )}
                <button className="perigo" onClick={() => { emitir({ acao: "remover", token: { id: selVtt } }); setSelVtt(null); }}>Remover selecionado</button>
              </>
            ) : null;
          })()}
        </div>
      )}
      {souMestreCena && (
        <div className="linha vtt-controles vtt-nevoa-controles">
          <button
            className={pincel ? "primario" : "secundario"}
            disabled={pendenteNevoa || nevoaIncerta}
            onClick={() => {
              fimDesenhoRef.current?.();
              if (!pincel) {
                // exclusividade régua × pincel: ativar o pincel desliga
                // a régua e limpa medida/gesto de medição em andamento
                setReguaAtiva(false); limparRegua();
              }
              setPincel(!pincel);
            }}
          >{pincel ? "Sair do pincel" : "Pincel de névoa"}</button>
          {pincel && (
            <label className="vtt-nevoa-raio">
              Raio
              <input
                type="range" min={NEVOA_RAIO_MIN} max={NEVOA_RAIO_MAX} step={0.005}
                value={raioNevoa}
                onChange={(e) => setRaioNevoa(Number(e.target.value))}
              />
              <span>{Math.round(raioNevoa * 100)}%</span>
            </label>
          )}
          <button className="secundario" disabled={pendenteNevoa || nevoaIncerta || nevoa.revelados.length === 0}
            onClick={() => emitirNevoa("desfazer")}>Desfazer traço</button>
          <button className="secundario" disabled={pendenteNevoa || nevoaIncerta}
            onClick={() => emitirNevoa("ocultarTudo")}>Ocultar tudo</button>
          <button className="secundario" disabled={pendenteNevoa || nevoaIncerta}
            onClick={() => emitirNevoa("revelarTudo")}>Revelar tudo</button>
          {nevoaIncerta && (
            <button className="primario" disabled={syncPendente} onClick={sincronizarNevoa}>
              {syncPendente ? "Sincronizando…" : "Sincronizar névoa"}
            </button>
          )}
          <span className="meta">
            Névoa: {nevoa.ativa ? `ativa (${nevoa.revelados.length} traço${nevoa.revelados.length === 1 ? "" : "s"})` : "desativada"}
          </span>
        </div>
      )}
    </section>
  );
}
