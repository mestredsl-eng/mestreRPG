// Trabalho — vagas e candidaturas (1.1.3 F6c, #411; contrato TG
// 7295866399 + caminhos 7296072821, GO Dono 7296803143). Três
// superfícies: board global self-scoped (todo membro não-espectador),
// candidaturas do próprio ator (jogador) e gestão de vagas por empresa
// (gestor via company_managers; mestre via bypass). Decisões
// aceitar/recusar e fechamento são do lado empresa — a UI nunca
// decide sozinha, sempre chama a API e recarrega.
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  api, listarTodosPersonagens,
  type CandidaturaEmpresaTodas, type CandidaturaMinha,
  type PersonagemResumo, type PeriodicidadeVaga,
  type StatusCandidatura, type VagaBoard, type VagaEmpresa, type VagaInput,
} from "../api";
import { EstadoCarregando, EstadoErro } from "../EstadoFeedback";
import EstadoVazio from "../EstadoVazio";

const PERIODICIDADES: [PeriodicidadeVaga, string][] = [
  ["semanal", "Semanal"], ["quinzenal", "Quinzenal"], ["mensal", "Mensal"],
];

const CATEGORIAS_PROFISSIONAIS_PADRAO = [
  "Administração", "Agricultura", "Alimentação", "Comércio", "Construção",
  "Educação", "Indústria", "Jurídico", "Limpeza", "Saúde", "Segurança",
  "Serviços", "Tecnologia", "Transporte", "Turismo", "Outros",
];

const STATUS_CANDIDATURA: Record<StatusCandidatura, string> = {
  pendente: "Pendente", aceita: "Aceita", recusada: "Recusada",
  desistida: "Desistida", encerrada: "Encerrada",
};
const STATUS_VAGA: Record<string, string> = {
  aberta: "Aberta", fechada: "Fechada", cancelada: "Cancelada",
};

function fmtSalario(cents: number | null, periodicidade: string | null) {
  if (cents === null || cents === undefined) return "A combinar";
  const valor = (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const per = periodicidade ? `/${periodicidade}` : "";
  return `${valor}${per}`;
}

function fmtData(ms: number | null | undefined) {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
}

interface Props {
  campaignId: string;
  souMestre: boolean;
  meuPapel: string;
}

export default function Trabalho({ campaignId, souMestre, meuPapel }: Props) {
  const ehJogador = meuPapel === "jogador";
  const [vagas, setVagas] = useState<VagaBoard[] | null>(null);
  const [candidaturas, setCandidaturas] = useState<CandidaturaMinha[] | null>(null);
  const [personagens, setPersonagens] = useState<PersonagemResumo[]>([]);
  const [empresasGestao, setEmpresasGestao] = useState<{ id: string; nome: string; origem: "gestor" | "mestre" }[]>([]);
  const [offsetEmpresasGestao, setOffsetEmpresasGestao] = useState(0);
  const [paginacaoEmpresasGestao, setPaginacaoEmpresasGestao] = useState({ total: 0, limite: 25, offset: 0, temMais: false });
  const [carregandoEmpresasGestao, setCarregandoEmpresasGestao] = useState(false);
  const [erroEmpresasGestao, setErroEmpresasGestao] = useState<string | null>(null);
  const [empresaSelecionadaId, setEmpresaSelecionadaId] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [filtroCategoria, setFiltroCategoria] = useState("");
  const [offsetVagas, setOffsetVagas] = useState(0);
  const [offsetCandidaturas, setOffsetCandidaturas] = useState(0);
  const [paginacaoCandidaturas, setPaginacaoCandidaturas] = useState({ total: 0, limite: 50, offset: 0, temMais: false });
  const [categoriasServidor, setCategoriasServidor] = useState<string[]>([]);
  const [paginacaoVagas, setPaginacaoVagas] = useState({ total: 0, limite: 25, offset: 0, temMais: false });
  const geracao = useRef(0);
  const geracaoEmpresasGestao = useRef(0);
  // Paginar candidaturas/vagas não exige refazer a lista do seletor do jogador.
  const personagensCache = useRef<{ chave: string; promise: Promise<PersonagemResumo[]> } | null>(null);
  const montado = useRef(true);
  useEffect(() => {
    // React StrictMode executa setup → cleanup → setup em desenvolvimento.
    // Reativar a guarda no setup impede descartar as respostas da segunda montagem.
    montado.current = true;
    return () => { montado.current = false; };
  }, []);

  const carregar = useCallback(async () => {
    const minha = ++geracao.current;
    const vigente = () => montado.current && geracao.current === minha;
    setErro(null);
    try {
      let promessaPersonagens: Promise<PersonagemResumo[]>;
      if (ehJogador) {
        const chavePersonagens = `${campaignId}:jogador`;
        let cachePersonagens = personagensCache.current?.chave === chavePersonagens
          ? personagensCache.current.promise
          : undefined;
        if (!cachePersonagens) {
          const novaPromessa = listarTodosPersonagens(campaignId, false, { tipo: "jogador" });
          personagensCache.current = { chave: chavePersonagens, promise: novaPromessa };
          void novaPromessa.catch(() => {
            if (personagensCache.current?.promise === novaPromessa) personagensCache.current = null;
          });
          cachePersonagens = novaPromessa;
        }
        promessaPersonagens = cachePersonagens;
      } else {
        promessaPersonagens = Promise.resolve([]);
      }
      const [v, cands, pers] = await Promise.all([
        api.trabalhoVagas(campaignId, {
          categoria: filtroCategoria || undefined, limite: 25, offset: offsetVagas,
        }),
        ehJogador
          ? api.trabalhoCandidaturas(campaignId, { limite: 50, offset: offsetCandidaturas })
          : Promise.resolve({
            candidaturas: [] as CandidaturaMinha[],
            paginacao: { total: 0, limite: 50, offset: 0, temMais: false },
          }),
        promessaPersonagens,
      ]);
      if (!vigente()) return;
      setVagas(v.vagas);
      setCategoriasServidor(v.categorias);
      setPaginacaoVagas(v.paginacao);
      setCandidaturas(cands.candidaturas);
      setPaginacaoCandidaturas(cands.paginacao);
      setPersonagens(pers);
    } catch (e) {
      if (vigente()) setErro(e instanceof Error ? e.message : "Erro ao carregar trabalho");
    }
  }, [campaignId, ehJogador, souMestre, filtroCategoria, offsetVagas, offsetCandidaturas]);

  useEffect(() => { void carregar(); }, [carregar]);

  // A lista de gestão carrega em paralelo com o quadro, em páginas de 25.
  // O detalhe de vagas/candidaturas só é montado depois que uma empresa é escolhida.
  const carregarEmpresasGestao = useCallback(async () => {
    const minha = ++geracaoEmpresasGestao.current;
    const vigente = () => montado.current && geracaoEmpresasGestao.current === minha;
    setCarregandoEmpresasGestao(true);
    setErroEmpresasGestao(null);
    // Não manter ações da página anterior durante a troca de campanha/página.
    // Se a nova consulta falhar, a tela deve mostrar o erro sem expor lista obsoleta.
    setEmpresasGestao([]);
    setEmpresaSelecionadaId(null);
    setPaginacaoEmpresasGestao({
      total: 0, limite: 25, offset: offsetEmpresasGestao, temMais: false,
    });
    try {
      const opcoes = { limite: 25, offset: offsetEmpresasGestao };
      if (souMestre) {
        const resposta = await api.empresasListar(campaignId, opcoes);
        if (!vigente()) return;
        const empresas = resposta.empresas.map((e) => ({
          id: e.id, nome: e.name, origem: "mestre" as const,
        }));
        setEmpresasGestao(empresas);
        setPaginacaoEmpresasGestao(resposta.paginacao ?? {
          total: empresas.length, limite: 25, offset: offsetEmpresasGestao, temMais: false,
        });
        setEmpresaSelecionadaId((atual) => empresas.some((e) => e.id === atual) ? atual : null);
      } else {
        const resposta = await api.trabalhoEmpresas(campaignId, opcoes);
        if (!vigente()) return;
        const empresas = resposta.empresas.map((e) => ({
          id: e.id, nome: e.nome, origem: "gestor" as const,
        }));
        setEmpresasGestao(empresas);
        setPaginacaoEmpresasGestao(resposta.paginacao ?? {
          total: empresas.length, limite: 25, offset: offsetEmpresasGestao, temMais: false,
        });
        setEmpresaSelecionadaId((atual) => empresas.some((e) => e.id === atual) ? atual : null);
      }
    } catch (e) {
      if (vigente()) setErroEmpresasGestao(e instanceof Error ? e.message : "Erro ao carregar empresas");
    } finally {
      if (vigente()) setCarregandoEmpresasGestao(false);
    }
  }, [campaignId, souMestre, offsetEmpresasGestao]);

  useEffect(() => { void carregarEmpresasGestao(); }, [carregarEmpresasGestao]);

  /** Personagens elegíveis do ator: aprovados, não-NPC. */
  const elegiveis = useMemo(
    () => personagens.filter((p) => p.ehEu && !p.isNpc && p.status === "aprovada"),
    [personagens],
  );
  const categoriasProfissionais = Array.from(new Set([
    ...CATEGORIAS_PROFISSIONAIS_PADRAO,
    ...categoriasServidor,
  ])).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const empresaSelecionada = empresasGestao.find((e) => e.id === empresaSelecionadaId) ?? null;

  const candidatar = async (vaga: VagaBoard, characterId: string) => {
    const chave = `cand-${vaga.id}-${characterId}`;
    setOcupado(chave);
    try {
      await api.empresaCandidaturaCriar(campaignId, vaga.empresaId, vaga.id, { characterId });
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao candidatar");
      await carregar();
    } finally {
      setOcupado(null);
    }
  };

  const desistir = async (vagaId: string, empresaId: string, candidaturaId: string) => {
    const chave = `des-${candidaturaId}`;
    setOcupado(chave);
    try {
      await api.empresaCandidaturaDesistir(campaignId, empresaId, vagaId, candidaturaId);
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Erro ao desistir");
    } finally {
      setOcupado(null);
    }
  };

  if (vagas === null) {
    return erro
      ? <EstadoErro aoTentarNovamente={carregar}>{erro}</EstadoErro>
      : <EstadoCarregando />;
  }
  if (erro && vagas.length === 0 && candidaturas === null) return <EstadoErro aoTentarNovamente={carregar}>{erro}</EstadoErro>;

  return (
    <div className="trabalho">
      {erro && <EstadoErro aoTentarNovamente={carregar}>{erro}</EstadoErro>}

      <section className="cartao" aria-label="Vagas de emprego">
        <h3>Vagas abertas</h3>
        <label>Categoria profissional
          <select aria-label="Filtrar vagas por categoria profissional" value={filtroCategoria}
            onChange={(e) => { setFiltroCategoria(e.target.value); setOffsetVagas(0); }}>
            <option value="">Todas as categorias</option>
            {categoriasProfissionais.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value="__sem_categoria__">Sem categoria</option>
          </select>
        </label>
        {vagas.length === 0 ? (
          <EstadoVazio icone="vazio-lista"><p><strong>{filtroCategoria ? "Nenhuma vaga nesta categoria" : "Nenhuma vaga aberta"}</strong><br />Quando uma empresa publicar uma vaga, ela aparece aqui.</p></EstadoVazio>
        ) : (
          <ul className="lista-vagas">
            {vagas.map((v) => {
              const pendentes = new Set(
                v.minhasCandidaturas.filter((c) => c.status === "pendente").map((c) => c.characterId),
              );
              return (
                <li key={v.id} className="cartao-vaga">
                  <div className="vaga-cabecalho">
                    <strong>{v.cargo}</strong>
                    <span className="meta">{v.empresaNome}</span>
                  </div>
                  {v.category && <span className="badge badge-npc">{v.category}</span>}
                  <p className="meta">
                    {fmtSalario(v.salaryCents, v.periodicidade)}
                    {v.descricao ? ` · ${v.descricao}` : ""}
                  </p>
                  {v.minhasCandidaturas.length > 0 && (
                    <ul className="lista-candidaturas-proprias">
                      {v.minhasCandidaturas.map((c) => (
                        <li key={c.id}>
                          {c.characterNome ?? "Personagem"} — {STATUS_CANDIDATURA[c.status] ?? c.status}
                        </li>
                      ))}
                    </ul>
                  )}
                  {ehJogador && (
                    <div className="linha">
                      {elegiveis.filter((p) => !pendentes.has(p.id)).map((p) => (
                        <button
                          key={p.id}
                          className="secundario"
                          disabled={ocupado === `cand-${v.id}-${p.id}`}
                          onClick={() => void candidatar(v, p.id)}
                        >
                          {ocupado === `cand-${v.id}-${p.id}` ? "Candidatando…" : `Candidatar ${p.name}`}
                        </button>
                      ))}
                      {elegiveis.length === 0 && (
                        <span className="meta">Nenhum personagem aprovado para candidatar.</span>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <div className="linha-entre">
          <span className="meta">{paginacaoVagas.total} vaga(s) · mostrando {vagas.length} nesta página</span>
          <div className="linha">
            <button className="secundario" disabled={offsetVagas === 0}
              onClick={() => setOffsetVagas(Math.max(0, offsetVagas - paginacaoVagas.limite))}>Anterior</button>
            <button className="secundario" disabled={!paginacaoVagas.temMais}
              onClick={() => setOffsetVagas(offsetVagas + paginacaoVagas.limite)}>Próxima</button>
          </div>
        </div>
      </section>

      {ehJogador && candidaturas !== null && (
        <section className="cartao" aria-label="Minhas candidaturas">
          <h3>Minhas candidaturas</h3>
          {candidaturas.length === 0 ? (
            <EstadoVazio icone="vazio-lista"><p><strong>Nenhuma candidatura</strong><br />Candidate-se a uma vaga aberta para acompanhar aqui.</p></EstadoVazio>
          ) : (
            <ul className="lista-candidaturas">
              {candidaturas.map((c) => (
                <li key={c.id} className="linha-entre">
                  <div>
                    <strong>{c.cargo}</strong>
                    <span className="meta"> — {c.empresaNome} · vaga {STATUS_VAGA[c.statusDaVaga] ?? c.statusDaVaga}</span>
                    <p className="meta">
                      {STATUS_CANDIDATURA[c.status] ?? c.status}
                      {c.motivo ? ` · ${c.motivo}` : ""} · {fmtData(c.createdAt)}
                    </p>
                  </div>
                  {c.status === "pendente" && c.statusDaVaga === "aberta" && (
                    <button
                      className="secundario"
                      disabled={ocupado === `des-${c.id}`}
                      onClick={() => void desistir(c.vagaId, c.empresaId, c.id)}
                    >
                      {ocupado === `des-${c.id}` ? "Desistindo…" : "Desistir"}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <div className="linha-entre">
            <span className="meta">{paginacaoCandidaturas.total} candidatura(s) · mostrando {candidaturas.length} nesta página</span>
            <div className="linha">
              <button className="secundario" disabled={offsetCandidaturas === 0}
                onClick={() => setOffsetCandidaturas(Math.max(0, offsetCandidaturas - paginacaoCandidaturas.limite))}>Anterior</button>
              <button className="secundario" disabled={!paginacaoCandidaturas.temMais}
                onClick={() => setOffsetCandidaturas(offsetCandidaturas + paginacaoCandidaturas.limite)}>Próxima</button>
            </div>
          </div>
        </section>
      )}

      {(empresasGestao.length > 0 || carregandoEmpresasGestao || erroEmpresasGestao) && (
        <section className="cartao" aria-label="Vagas da empresa">
          <h3>{souMestre ? "Empresas da campanha" : "Vagas das empresas que gestiono"}</h3>
          {erroEmpresasGestao && (
            <EstadoErro aoTentarNovamente={carregarEmpresasGestao}>{erroEmpresasGestao}</EstadoErro>
          )}
          {empresasGestao.length === 0 ? (
            carregandoEmpresasGestao && !erroEmpresasGestao ? <EstadoCarregando /> : null
          ) : (
            <>
              <ul className="lista-candidaturas">
                {empresasGestao.map((emp) => (
                  <li key={emp.id} className="linha-entre">
                    <strong>{emp.nome}</strong>
                    <button
                      type="button"
                      className="secundario"
                      aria-expanded={empresaSelecionadaId === emp.id}
                      onClick={() => setEmpresaSelecionadaId((atual) => atual === emp.id ? null : emp.id)}
                    >
                      {empresaSelecionadaId === emp.id ? "Fechar gestão" : "Gerenciar vagas"}
                    </button>
                  </li>
                ))}
              </ul>
              {paginacaoEmpresasGestao.total > 0 && (
                <div className="linha-entre">
                  <span className="meta">
                    {paginacaoEmpresasGestao.total} empresa(s) · mostrando {empresasGestao.length} nesta página
                  </span>
                  <div className="linha">
                    <button
                      type="button"
                      className="secundario"
                      disabled={offsetEmpresasGestao === 0}
                      onClick={() => {
                        setEmpresaSelecionadaId(null);
                        setOffsetEmpresasGestao(Math.max(0, offsetEmpresasGestao - paginacaoEmpresasGestao.limite));
                      }}
                    >
                      Empresas anteriores
                    </button>
                    <button
                      type="button"
                      className="secundario"
                      disabled={!paginacaoEmpresasGestao.temMais}
                      onClick={() => {
                        setEmpresaSelecionadaId(null);
                        setOffsetEmpresasGestao(offsetEmpresasGestao + paginacaoEmpresasGestao.limite);
                      }}
                    >
                      Próximas empresas
                    </button>
                  </div>
                </div>
              )}
              {empresaSelecionada && (
                <GestaoEmpresa
                  key={empresaSelecionada.id}
                  campaignId={campaignId}
                  empresaId={empresaSelecionada.id}
                  empresaNome={empresaSelecionada.nome}
                  souMestre={souMestre}
                  onMudou={carregar}
                  onFechar={() => setEmpresaSelecionadaId(null)}
                />
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}

// ---------- gestão por empresa ----------

function GestaoEmpresa({ campaignId, empresaId, empresaNome, souMestre, onMudou, onFechar }: {
  campaignId: string; empresaId: string; empresaNome: string; souMestre: boolean;
  onMudou: () => Promise<void>; onFechar: () => void;
}) {
  const [vagas, setVagas] = useState<VagaEmpresa[] | null>(null);
  const [offsetVagas, setOffsetVagas] = useState(0);
  const [paginacaoVagas, setPaginacaoVagas] = useState({ total: 0, limite: 25, offset: 0, temMais: false });
  const [candidaturas, setCandidaturas] = useState<CandidaturaEmpresaTodas[]>([]);
  const [paginacaoCandidaturas, setPaginacaoCandidaturas] = useState({ total: 0, limite: 50, offset: 0, temMais: false });
  const [carregandoMaisCandidaturas, setCarregandoMaisCandidaturas] = useState(false);
  const [formAberto, setFormAberto] = useState(false);
  const [editando, setEditando] = useState<VagaEmpresa | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [form, setForm] = useState<VagaInput>({ cargo: "", category: null, descricao: null, salaryCents: null, periodicidade: null });
  const [salarioReais, setSalarioReais] = useState("");
  const [motivoRecusa, setMotivoRecusa] = useState<Record<string, string>>({});
  const geracao = useRef(0);
  const montado = useRef(true);
  useEffect(() => {
    // React StrictMode executa setup → cleanup → setup em desenvolvimento.
    // Reativar a guarda no setup impede descartar as respostas da segunda montagem.
    montado.current = true;
    return () => { montado.current = false; };
  }, []);

  const carregar = useCallback(async () => {
    const minha = ++geracao.current;
    const vigente = () => montado.current && geracao.current === minha;
    setErro(null);
    // A nova página precisa substituir a anterior; em caso de erro, não
    // manter vagas antigas disponíveis para edição/decisão.
    setVagas(null);
    setCandidaturas([]);
    setPaginacaoVagas({ total: 0, limite: 25, offset: offsetVagas, temMais: false });
    setPaginacaoCandidaturas({ total: 0, limite: 50, offset: 0, temMais: false });
    setCarregandoMaisCandidaturas(false);
    try {
      const [v, todas] = await Promise.all([
        api.empresaVagas(campaignId, empresaId, { limite: 25, offset: offsetVagas }),
        api.empresaCandidaturas(campaignId, empresaId, { limite: 50, offset: 0 }),
      ]);
      if (!vigente()) return;
      setVagas(v.vagas);
      setPaginacaoVagas(v.paginacao ?? {
        total: v.vagas.length, limite: 25, offset: offsetVagas, temMais: false,
      });
      setCandidaturas(todas.candidaturas);
      setPaginacaoCandidaturas(todas.paginacao);
    } catch (e) {
      if (vigente()) setErro(e instanceof Error ? e.message : "Erro ao carregar vagas");
    }
  }, [campaignId, empresaId, offsetVagas]);

  useEffect(() => { void carregar(); }, [carregar]);

  const carregarMaisCandidaturas = async () => {
    if (!paginacaoCandidaturas.temMais || carregandoMaisCandidaturas) return;
    const minhaGeracao = geracao.current;
    const vigente = () => montado.current && geracao.current === minhaGeracao;
    setCarregandoMaisCandidaturas(true);
    setErro(null);
    try {
      const proximoOffset = candidaturas.length;
      const pagina = await api.empresaCandidaturas(campaignId, empresaId, {
        limite: paginacaoCandidaturas.limite,
        offset: proximoOffset,
      });
      if (!vigente()) return;
      setCandidaturas((atuais) => {
        const ids = new Set(atuais.map((c) => c.id));
        return [...atuais, ...pagina.candidaturas.filter((c) => !ids.has(c.id))];
      });
      setPaginacaoCandidaturas(pagina.paginacao);
    } catch (e) {
      if (vigente()) setErro(e instanceof Error ? e.message : "Erro ao carregar mais candidaturas");
    } finally {
      if (vigente()) setCarregandoMaisCandidaturas(false);
    }
  };

  const candidaturasDaVaga = (vagaId: string) =>
    candidaturas.filter((c) => c.openingId === vagaId);

  const abrirForm = (vaga?: VagaEmpresa) => {
    setEditando(vaga ?? null);
    setFormAberto(true);
    setErro(null);
    if (vaga) {
      setForm({
        cargo: vaga.cargo, category: vaga.category, descricao: vaga.descricao,
        salaryCents: vaga.salaryCents, periodicidade: vaga.periodicidade,
      });
      setSalarioReais(vaga.salaryCents !== null ? String(vaga.salaryCents / 100) : "");
    } else {
      setForm({ cargo: "", category: null, descricao: null, salaryCents: null, periodicidade: null });
      setSalarioReais("");
    }
  };

  const salvarVaga = async (e: FormEvent) => {
    e.preventDefault();
    setOcupado("vaga");
    setErro(null);
    const reais = salarioReais.trim() === "" ? null : Number(salarioReais.replace(",", "."));
    const payload: VagaInput = {
      cargo: form.cargo.trim(),
      category: form.category?.trim() || null,
      descricao: form.descricao?.trim() || null,
      salaryCents: reais === null || Number.isNaN(reais) ? null : Math.round(reais * 100),
      periodicidade: form.periodicidade,
    };
    try {
      if (editando) {
        await api.empresaVagaEditar(campaignId, empresaId, editando.id, payload);
      } else {
        await api.empresaVagaCriar(campaignId, empresaId, payload);
      }
      setFormAberto(false);
      setEditando(null);
      if (!editando && offsetVagas !== 0) setOffsetVagas(0);
      else await carregar();
      await onMudou();
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao salvar vaga");
    } finally {
      setOcupado(null);
    }
  };

  const transitar = async (vagaId: string, acao: "fechar" | "cancelar") => {
    setOcupado(`vaga-${vagaId}`);
    setErro(null);
    try {
      if (acao === "fechar") await api.empresaVagaFechar(campaignId, empresaId, vagaId);
      else await api.empresaVagaCancelar(campaignId, empresaId, vagaId);
      await Promise.all([carregar(), onMudou()]);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao atualizar vaga");
    } finally {
      setOcupado(null);
    }
  };

  const decidir = async (vagaId: string, candidaturaId: string, decisao: "aceitar" | "recusar") => {
    const chave = `dec-${candidaturaId}`;
    setOcupado(chave);
    setErro(null);
    try {
      if (decisao === "aceitar") {
        await api.empresaCandidaturaAceitar(campaignId, empresaId, vagaId, candidaturaId);
      } else {
        await api.empresaCandidaturaRecusar(campaignId, empresaId, vagaId, candidaturaId, motivoRecusa[candidaturaId] || undefined);
      }
      setMotivoRecusa((m) => ({ ...m, [candidaturaId]: "" }));
      await Promise.all([carregar(), onMudou()]);
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao decidir candidatura");
    } finally {
      setOcupado(null);
    }
  };

  if (vagas === null) {
    return erro
      ? <EstadoErro aoTentarNovamente={carregar}>{erro}</EstadoErro>
      : <EstadoCarregando />;
  }

  return (
    <div className="gestao-empresa">
      <div className="linha-entre">
        <h4>{empresaNome}{souMestre ? "" : " (você é gestor)"}</h4>
        <div className="linha">
          <button className="secundario" onClick={() => abrirForm()}>Nova vaga</button>
          <button type="button" className="secundario" onClick={onFechar}>Fechar gestão</button>
        </div>
      </div>
      {erro && <p className="erro" role="alert">{erro}</p>}

      {formAberto && (
        <form className="formulario" onSubmit={(e) => void salvarVaga(e)} aria-label={editando ? "Editar vaga" : "Nova vaga"}>
          <label>Cargo<input value={form.cargo} onChange={(e) => setForm({ ...form, cargo: e.target.value })} required maxLength={80} /></label>
          <label>Categoria profissional<input list={`categorias-profissionais-vagas-${empresaId}`} value={form.category ?? ""} onChange={(e) => setForm({ ...form, category: e.target.value })} maxLength={60} placeholder="Ex.: Saúde, Segurança, Educação" /></label>
          <datalist id={`categorias-profissionais-vagas-${empresaId}`}>
            {CATEGORIAS_PROFISSIONAIS_PADRAO.map((c) => <option key={c} value={c} />)}
          </datalist>
          <label>Descrição<textarea value={form.descricao ?? ""} onChange={(e) => setForm({ ...form, descricao: e.target.value })} rows={2} maxLength={4000} /></label>
          <label>Salário (R$)<input inputMode="decimal" value={salarioReais} onChange={(e) => setSalarioReais(e.target.value)} placeholder="Opcional — exige periodicidade" /></label>
          <label>Periodicidade
            <select value={form.periodicidade ?? ""} onChange={(e) => setForm({ ...form, periodicidade: (e.target.value || null) as PeriodicidadeVaga | null })}>
              <option value="">—</option>
              {PERIODICIDADES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <div className="linha">
            <button type="submit" disabled={ocupado === "vaga"}>{ocupado === "vaga" ? "Salvando…" : editando ? "Salvar alterações" : "Publicar vaga"}</button>
            <button type="button" className="secundario" onClick={() => { setFormAberto(false); setEditando(null); }}>Cancelar</button>
          </div>
        </form>
      )}

      {vagas.length === 0 ? (
        <p className="meta">Nenhuma vaga publicada por esta empresa.</p>
      ) : (
        <ul className="lista-vagas">
          {vagas.map((v) => {
            const cands = candidaturasDaVaga(v.id);
            const pendentes = cands.filter((c) => c.status === "pendente");
            return (
              <li key={v.id} className="cartao-vaga">
                <div className="vaga-cabecalho">
                  <strong>{v.cargo}</strong>
                  <span className="meta">{STATUS_VAGA[v.status] ?? v.status}</span>
                </div>
                {v.category && <span className="badge badge-npc">{v.category}</span>}
                <p className="meta">
                  {fmtSalario(v.salaryCents, v.periodicidade)}
                  {v.descricao ? ` · ${v.descricao}` : ""}
                </p>
                {v.status === "aberta" && (
                  <div className="linha">
                    <button className="secundario" onClick={() => abrirForm(v)}>Editar</button>
                    <button className="secundario" disabled={ocupado === `vaga-${v.id}`} onClick={() => void transitar(v.id, "fechar")}>
                      {ocupado === `vaga-${v.id}` ? "Atualizando…" : "Fechar vaga"}
                    </button>
                    <button className="secundario" disabled={ocupado === `vaga-${v.id}`} onClick={() => void transitar(v.id, "cancelar")}>
                      Cancelar vaga
                    </button>
                  </div>
                )}
                {cands.length > 0 && (
                  <ul className="lista-candidaturas">
                    {cands.map((c) => (
                      <li key={c.id}>
                        <div className="linha-entre">
                          <div>
                            <strong>{c.characterNome}</strong>
                            <span className="meta"> — {STATUS_CANDIDATURA[c.status] ?? c.status}</span>
                            {c.motivo && <p className="meta">Motivo: {c.motivo}</p>}
                          </div>
                          {v.status === "aberta" && c.status === "pendente" && (
                            <div className="linha">
                              <input
                                className="campo-motivo"
                                placeholder="Motivo da recusa (opcional)"
                                maxLength={500}
                                value={motivoRecusa[c.id] ?? ""}
                                onChange={(e) => setMotivoRecusa((m) => ({ ...m, [c.id]: e.target.value }))}
                                aria-label={`Motivo da recusa para ${c.characterNome}`}
                              />
                              <button disabled={ocupado === `dec-${c.id}`} onClick={() => void decidir(v.id, c.id, "aceitar")}>
                                {ocupado === `dec-${c.id}` ? "…" : "Aceitar"}
                              </button>
                              <button className="secundario" disabled={ocupado === `dec-${c.id}`} onClick={() => void decidir(v.id, c.id, "recusar")}>
                                Recusar
                              </button>
                            </div>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {v.status === "aberta" && pendentes.length === 0 && cands.length === 0 && (
                  <p className="meta">Nenhuma candidatura ainda.</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {paginacaoVagas.total > 0 && (
        <div className="linha-entre">
          <span className="meta">
            {paginacaoVagas.total} vaga(s) · mostrando {vagas.length} nesta página
          </span>
          <div className="linha">
            <button
              type="button"
              className="secundario"
              disabled={offsetVagas === 0}
              onClick={() => setOffsetVagas(Math.max(0, offsetVagas - paginacaoVagas.limite))}
            >
              Vagas anteriores
            </button>
            <button
              type="button"
              className="secundario"
              disabled={!paginacaoVagas.temMais}
              onClick={() => setOffsetVagas(offsetVagas + paginacaoVagas.limite)}
            >
              Próximas vagas
            </button>
          </div>
        </div>
      )}
      {paginacaoCandidaturas.total > 0 && (
        <div className="linha-entre">
          <span className="meta">{candidaturas.length} de {paginacaoCandidaturas.total} candidatura(s) carregada(s).</span>
          {paginacaoCandidaturas.temMais && (
            <button type="button" className="secundario" disabled={carregandoMaisCandidaturas}
              onClick={() => void carregarMaisCandidaturas()}>
              {carregandoMaisCandidaturas ? "Carregando candidaturas…" : "Carregar mais candidaturas"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
