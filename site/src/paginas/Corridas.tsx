// Interface do aplicativo de transporte da campanha (F9g).
// Passageiro solicita uma corrida; motorista-jogador ativa presença e aceita
// chamadas; Mestre acompanha/despacha motoristas NPC. Tarifas e transições
// são sempre calculadas/validadas pelo servidor.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, type CorridaResumo, type EmpresaResumo, type LugarCampanha, type PersonagemResumo, type Veiculo } from "../api";

interface Props { campaignId: string; souMestre: boolean; }

const STATUS: Record<string, string> = {
  solicitada: "Procurando motorista",
  aceita: "Motorista aceitou",
  a_caminho: "Motorista a caminho",
  em_andamento: "Corrida em andamento",
  concluida: "Concluída",
  expirada: "Expirada",
  cancelada_pelo_passageiro: "Cancelada pelo passageiro",
  cancelada_pelo_motorista: "Cancelada pelo motorista",
  no_show: "Não comparecimento",
  disputada: "Em disputa",
  resolvida_pelo_mestre: "Resolvida pelo Mestre",
};
const ERROS: Record<string, string> = {
  origem_nao_fixada: "Escolha um local de partida.",
  origem_inexistente: "O local de partida não existe ou foi arquivado.",
  destino_inexistente: "O destino não existe ou foi arquivado.",
  origem_igual_destino: "Escolha locais diferentes para partida e destino.",
  localizacao_insuficiente: "A partida e o destino precisam ter coordenadas X e Y cadastradas na aba Lugares.",
  plataforma_ausente: "Ainda não há uma empresa configurada como plataforma do Uber nesta campanha. O Mestre pode configurar abaixo.",
  plataforma_ambigua: "Há mais de uma plataforma marcada como aplicativo de transporte. Deixe somente uma ativa.",
  plataforma_sem_conta: "A empresa-plataforma precisa ter exatamente uma conta financeira.",
  saldo_insuficiente: "O passageiro não tem saldo suficiente para aceitar esta corrida.",
  pagador_ambiguo: "O personagem passageiro tem mais de uma conta possível. O Mestre precisa definir a conta de pagamento.",
  sem_motorista_disponivel: "Não há motorista disponível para aceitar esta chamada.",
  motorista_ausente: "Este personagem não possui uma conta financeira para receber corridas.",
  motorista_invalido: "Escolha um personagem de jogador válido como motorista.",
  motorista_fora_da_frota: "O motorista NPC precisa estar empregado na plataforma de transporte.",
  motorista_ocupado: "Este motorista já está em outra corrida.",
  motorista_indisponivel: "Este motorista não está disponível.",
  modo_motorista_off: "Ative o modo motorista antes de aceitar chamadas.",
  veiculo_ausente: "O motorista precisa ter um veículo próprio ou locado elegível.",
  veiculo_ambiguo: "Escolha qual veículo será usado nesta corrida.",
  veiculo_nao_autorizado: "Este veículo não pertence ao motorista nem está locado para ele.",
  habilitacao_exigida: "A campanha exige habilitação de condução para trabalhar como motorista.",
  janela_aceite_vencida: "O prazo para aceitar esta chamada terminou.",
  transicao_invalida: "Esta etapa não está mais disponível para a corrida.",
  corrida_designada: "Esta corrida já foi atribuída a outro motorista.",
  motorista_sem_conta: "O motorista precisa ter uma conta financeira para receber.",
  request_divergente: "O pedido foi alterado; atualize a lista e tente novamente.",
};

function dinheiro(cents?: number) {
  if (typeof cents !== "number") return "—";
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}
function labelLugar(l: LugarCampanha | undefined) { return l?.nome ?? "Local indisponível"; }
function mapaNomes(lugares: LugarCampanha[]) { return new Map(lugares.map((l) => [l.id, l.nome])); }

export default function Corridas({ campaignId, souMestre }: Props) {
  const [aba, setAba] = useState<"passageiro" | "motorista">("passageiro");
  const [lugares, setLugares] = useState<LugarCampanha[]>([]);
  const [cursorLugares, setCursorLugares] = useState<string | null>(null);
  const [buscaLugar, setBuscaLugar] = useState("");
  const [buscaLugarAtiva, setBuscaLugarAtiva] = useState("");
  const [carregandoMaisLugares, setCarregandoMaisLugares] = useState(false);
  const [personagens, setPersonagens] = useState<PersonagemResumo[]>([]);
  const [buscaPersonagens, setBuscaPersonagens] = useState("");
  const [buscaAtivaPersonagens, setBuscaAtivaPersonagens] = useState("");
  const [cursorPersonagens, setCursorPersonagens] = useState<string | null>(null);
  const [carregandoPersonagens, setCarregandoPersonagens] = useState(false);
  const [carregandoMaisPersonagens, setCarregandoMaisPersonagens] = useState(false);
  const [corridas, setCorridas] = useState<CorridaResumo[]>([]);
  const [paginacaoCorridas, setPaginacaoCorridas] = useState({ total: 0, limite: 50, offset: 0, temMais: false });
  const [offsetCorridas, setOffsetCorridas] = useState(0);
  const [abertas, setAbertas] = useState<CorridaResumo[]>([]);
  const [paginacaoAbertas, setPaginacaoAbertas] = useState({ total: 0, limite: 50, offset: 0, temMais: false });
  const [carregandoMaisAbertas, setCarregandoMaisAbertas] = useState(false);
  const [veiculos, setVeiculos] = useState<Veiculo[]>([]);
  const [empresas, setEmpresas] = useState<EmpresaResumo[]>([]);
  const [plataforma, setPlataforma] = useState<EmpresaResumo | null>(null);
  const [detalheEmpresa, setDetalheEmpresa] = useState<{ contas: { id: string; name: string }[] } | null>(null);
  const [personagemPassageiro, setPersonagemPassageiro] = useState("");
  const [origemId, setOrigemId] = useState("");
  const [destinoId, setDestinoId] = useState("");
  const [personagemMotorista, setPersonagemMotorista] = useState("");
  const [veiculoId, setVeiculoId] = useState("");
  const [modoMotorista, setModoMotorista] = useState(false);
  const [nomePlataforma, setNomePlataforma] = useState("Uber da Campanha");
  const [nomeContaPlataforma, setNomeContaPlataforma] = useState("Conta operacional Uber");
  const [erro, setErro] = useState<string | null>(null);
  const [erroConfig, setErroConfig] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [carregando, setCarregando] = useState(true);
  // Busca de personagens usada pelos seletores: primeira página de 50,
  // busca SQL por nome e cursor para não baixar a campanha inteira ao abrir.
  const geracaoPersonagens = useRef(0);
  const personagensSelecionadosRef = useRef({ passageiro: "", motorista: "" });
  personagensSelecionadosRef.current = { passageiro: personagemPassageiro, motorista: personagemMotorista };
  // Evita que uma resposta da campanha/página anterior sobrescreva a atual.
  const geracaoCarregamento = useRef(0);
  const geracaoOfertas = useRef(0);
  const montado = useRef(true);

  const personagensJogaveis = useMemo(() => personagens.filter((p) =>
    !p.isNpc && (souMestre || p.ehEu) && ["aprovada", "reaberta"].includes(p.status)
  ), [personagens, souMestre]);
  const carregarPersonagens = useCallback(async (termo = "") => {
    const geracao = ++geracaoPersonagens.current;
    const busca = termo.trim();
    setCarregandoPersonagens(true);
    setCarregandoMaisPersonagens(false);
    try {
      const pagina = await api.listarPersonagens(campaignId, false, {
        tipo: "jogador",
        limite: 50,
        ...(busca ? { q: busca } : {}),
      });
      if (geracao !== geracaoPersonagens.current) return;
      setBuscaAtivaPersonagens(busca);
      setCursorPersonagens(pagina.nextCursor);
      setPersonagens((atuais) => {
        const selecionados = new Set(
          Object.values(personagensSelecionadosRef.current).filter(Boolean),
        );
        const porId = new Map(
          atuais.filter((p) => selecionados.has(p.id)).map((p) => [p.id, p] as const),
        );
        for (const personagem of pagina.personagens) porId.set(personagem.id, personagem);
        return [...porId.values()];
      });
    } catch (e) {
      if (geracao === geracaoPersonagens.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível buscar personagens.");
      }
    } finally {
      if (geracao === geracaoPersonagens.current) setCarregandoPersonagens(false);
    }
  }, [campaignId]);

  const carregarMaisPersonagens = async () => {
    if (!cursorPersonagens || carregandoMaisPersonagens || carregandoPersonagens) return;
    const geracao = geracaoPersonagens.current;
    setCarregandoMaisPersonagens(true);
    try {
      const pagina = await api.listarPersonagens(campaignId, false, {
        tipo: "jogador",
        limite: 50,
        cursor: cursorPersonagens,
        ...(buscaAtivaPersonagens ? { q: buscaAtivaPersonagens } : {}),
      });
      if (geracao !== geracaoPersonagens.current) return;
      setPersonagens((atuais) => {
        const porId = new Map(atuais.map((p) => [p.id, p] as const));
        for (const personagem of pagina.personagens) porId.set(personagem.id, personagem);
        return [...porId.values()];
      });
      setCursorPersonagens(pagina.nextCursor);
    } catch (e) {
      if (geracao === geracaoPersonagens.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar mais personagens.");
      }
    } finally {
      if (geracao === geracaoPersonagens.current) setCarregandoMaisPersonagens(false);
    }
  };

  useEffect(() => {
    geracaoPersonagens.current += 1;
    personagensSelecionadosRef.current = { passageiro: "", motorista: "" };
    setPersonagens([]);
    setPersonagemPassageiro("");
    setPersonagemMotorista("");
    setBuscaPersonagens("");
    setBuscaAtivaPersonagens("");
    setCursorPersonagens(null);
    void carregarPersonagens("");
    return () => { geracaoPersonagens.current += 1; };
  }, [campaignId, souMestre, carregarPersonagens]);

  const lugaresComCoordenadas = useMemo(() => lugares.filter((l) =>
    typeof l.posX === "number" && typeof l.posY === "number" && !l.arquivado
  ), [lugares]);
  const nomesLugar = useMemo(() => mapaNomes(lugares), [lugares]);
  const plataformaDetectada = useMemo(() => empresas.filter((e) => e.status === "ativo" && (e.data as Record<string, unknown> | undefined)?.app_transporte === true), [empresas]);

  const carregar = useCallback(async (): Promise<boolean | null> => {
    let filaAtualizada = false;
    const minhaGeracao = ++geracaoCarregamento.current;
    const minhaGeracaoOfertas = ++geracaoOfertas.current;
    const vigente = () => montado.current && geracaoCarregamento.current === minhaGeracao;
    const ofertasVigentes = () => montado.current && geracaoOfertas.current === minhaGeracaoOfertas;
    setCarregandoMaisAbertas(false);
    setErro(null); setCarregando(true);
    try {
      const [l, r] = await Promise.all([
        api.corridasLugares(campaignId),
        api.corridasMinhas(campaignId, { limite: 50, offset: offsetCorridas }),
      ]);
      if (!vigente()) return null;
      setLugares(l.lugares);
      setCursorLugares(l.nextCursor);
      setBuscaLugarAtiva("");
      setCarregandoMaisLugares(false);
      setCorridas(r.corridas);
      setPaginacaoCorridas(r.paginacao);
      if (souMestre) {
        const { empresas: lista } = await api.empresasListar(campaignId);
        if (!vigente()) return null;
        setEmpresas(lista);
        const marcadas = lista.filter((e) => e.status === "ativo" && (e.data as Record<string, unknown> | undefined)?.app_transporte === true);
        if (marcadas.length === 1) {
          setPlataforma(marcadas[0]);
          const d = await api.empresaObter(campaignId, marcadas[0].id);
          if (!vigente()) return null;
          setDetalheEmpresa({ contas: d.contas ?? [] });
        } else {
          setPlataforma(null); setDetalheEmpresa(null);
        }
        const fila = await api.corridasAbertas(campaignId, { limite: 50, offset: 0 });
        if (!vigente() || !ofertasVigentes()) return null;
        setAbertas(fila.corridas);
        setPaginacaoAbertas(fila.paginacao);
        filaAtualizada = true;
      }
      return filaAtualizada;
    } catch (e) {
      if (!vigente()) return null;
      setErro(e instanceof Error ? e.message : "Não foi possível carregar o Uber.");
      return false;
    } finally {
      if (vigente()) setCarregando(false);
    }
  }, [campaignId, souMestre, offsetCorridas]);

  const buscarLugares = async () => {
    const geracao = geracaoCarregamento.current;
    const termo = buscaLugar.trim();
    setCarregandoMaisLugares(true);
    setErro(null);
    try {
      const pagina = await api.corridasLugares(campaignId, undefined, termo);
      if (!montado.current || geracao !== geracaoCarregamento.current) return;
      setLugares((atuais) => {
        const porId = new Map(atuais.map((lugar) => [lugar.id, lugar]));
        for (const lugar of pagina.lugares) porId.set(lugar.id, lugar);
        return [...porId.values()];
      });
      setCursorLugares(pagina.nextCursor);
      setBuscaLugarAtiva(termo);
    } catch (e) {
      if (montado.current && geracao === geracaoCarregamento.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível buscar locais.");
      }
    } finally {
      if (montado.current && geracao === geracaoCarregamento.current) setCarregandoMaisLugares(false);
    }
  };

  const carregarMaisLugares = async () => {
    if (!cursorLugares || carregandoMaisLugares || carregando) return;
    const geracao = geracaoCarregamento.current;
    setCarregandoMaisLugares(true);
    try {
      const pagina = await api.corridasLugares(campaignId, cursorLugares, buscaLugarAtiva);
      if (!montado.current || geracao !== geracaoCarregamento.current) return;
      setLugares((atuais) => {
        const porId = new Map(atuais.map((lugar) => [lugar.id, lugar]));
        for (const lugar of pagina.lugares) porId.set(lugar.id, lugar);
        return [...porId.values()];
      });
      setCursorLugares(pagina.nextCursor);
    } catch (e) {
      if (montado.current && geracao === geracaoCarregamento.current) {
        setErro(e instanceof Error ? e.message : "Não foi possível carregar mais locais.");
      }
    } finally {
      if (montado.current && geracao === geracaoCarregamento.current) setCarregandoMaisLugares(false);
    }
  };

  const carregarOfertas = useCallback(async () => {
    const minhaGeracao = ++geracaoOfertas.current;
    const vigente = () => montado.current && geracaoOfertas.current === minhaGeracao;
    setCarregandoMaisAbertas(false);
    try {
      const fila = await api.corridasAbertas(campaignId, { limite: 50, offset: 0 });
      if (!vigente()) return;
      setAbertas(fila.corridas);
      setPaginacaoAbertas(fila.paginacao);
    } catch (e) {
      if (vigente()) setErro(e instanceof Error ? e.message : "Não foi possível carregar as chamadas abertas.");
    }
  }, [campaignId]);

  const carregarMaisOfertas = async () => {
    if (!paginacaoAbertas.temMais || carregandoMaisAbertas) return;
    const minhaGeracao = ++geracaoOfertas.current;
    const vigente = () => montado.current && geracaoOfertas.current === minhaGeracao;
    setCarregandoMaisAbertas(true);
    try {
      const pagina = await api.corridasAbertas(campaignId, { limite: 50, offset: abertas.length });
      if (!vigente()) return;
      setAbertas((atuais) => {
        const ids = new Set(atuais.map((corrida) => corrida.id));
        return [...atuais, ...pagina.corridas.filter((corrida) => !ids.has(corrida.id))];
      });
      setPaginacaoAbertas(pagina.paginacao);
    } catch (e) {
      if (vigente()) setErro(e instanceof Error ? e.message : "Não foi possível carregar mais chamadas abertas.");
    } finally {
      if (vigente()) setCarregandoMaisAbertas(false);
    }
  };

  useEffect(() => {
    montado.current = true;
    return () => {
      montado.current = false;
      geracaoCarregamento.current += 1;
      geracaoOfertas.current += 1;
    };
  }, []);

  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => {
    if (!personagemMotorista || souMestre) {
      setVeiculos([]);
      if (souMestre) setModoMotorista(false);
      return;
    }
    let vivo = true;
    setModoMotorista(false);
    Promise.all([
      api.listarVeiculos(personagemMotorista),
      api.corridaModoMotoristaObter(campaignId, personagemMotorista),
    ]).then(([v, p]) => {
      if (!vivo) return;
      setVeiculos(v.veiculos);
      setModoMotorista(p.modo_motorista);
    }).catch(() => {
      if (!vivo) return;
      setVeiculos([]);
      setModoMotorista(false);
    });
    return () => { vivo = false; };
  }, [campaignId, personagemMotorista, souMestre]);

  const atualizar = async () => {
    setOcupado(true);
    try {
      const filaAtualizada = await carregar();
      // A carga geral do Mestre inclui a fila. Em falha, usa o fallback;
      // jogadores-motoristas sempre consultam a fila separadamente.
      if (filaAtualizada === false) await carregarOfertas();
    } finally { setOcupado(false); }
  };

  const executar = async (acao: () => Promise<unknown>) => {
    setOcupado(true); setErro(null);
    try {
      await acao();
      const filaAtualizada = await carregar();
      if (filaAtualizada === false) await carregarOfertas();
    } catch (e) {
      const mensagem = e instanceof ApiError ? (ERROS[e.message] ?? ERROS[String((e.detalhes as { erro?: string } | undefined)?.erro)] ?? ERROS[e.message] ?? e.message) : "A operação não foi concluída.";
      setErro(mensagem);
    } finally { setOcupado(false); }
  };

  const pedirCorrida = async () => {
    if (!personagemPassageiro || !origemId || !destinoId) { setErro("Selecione personagem, partida e destino."); return; }
    await executar(() => api.corridaSolicitar(campaignId, {
      passageiroCharacterId: personagemPassageiro, origemPlaceId: origemId, destinoPlaceId: destinoId,
      requestId: crypto.randomUUID(),
    }));
  };

  const definirModo = async (ativo: boolean) => {
    if (!personagemMotorista) { setErro("Escolha o personagem que será motorista."); return; }
    await executar(async () => {
      await api.corridaModoMotorista(campaignId, personagemMotorista, ativo);
      setModoMotorista(ativo);
    });
  };

  const aceitar = (rideId: string) => executar(() => api.corridaAceitar(campaignId, rideId, {
    ...(souMestre ? {} : { motoristaCharacterId: personagemMotorista, ...(veiculoId ? { veiculoId } : {}) }),
    requestId: crypto.randomUUID(),
  }));
  const acaminho = (rideId: string) => executar(() => api.corridaACaminho(campaignId, rideId));
  const iniciar = (rideId: string) => executar(() => api.corridaIniciar(campaignId, rideId));
  const concluir = (rideId: string) => executar(() => api.corridaConcluir(campaignId, rideId));
  const cancelar = (rideId: string) => executar(() => api.corridaCancelar(campaignId, rideId));

  const configurarPlataforma = async () => {
    setOcupado(true); setErroConfig(null);
    try {
      const criada = await api.empresaCriar(campaignId, {
        name: nomePlataforma.trim() || "Uber da Campanha",
        category: "transporte",
        description: "Plataforma de transporte por aplicativo da campanha",
        data: {
          app_transporte: true,
          tarifa_app: { base_cents: 500, por_km_cents: 150, por_min_cents: 30, comissao_bp: 2000, velocidade_media_kmh: 30 },
        },
      });
      await api.empresaContaCriar(campaignId, criada.id, { type: "corrente", name: nomeContaPlataforma.trim() || "Conta operacional Uber", balanceReais: 0, currency: "BRL" });
      await carregar();
    } catch (e) {
      await carregar();
      setErroConfig(e instanceof Error ? e.message : "Não foi possível configurar a plataforma.");
    } finally { setOcupado(false); }
  };

  const criarContaOperacional = async () => {
    if (!plataforma) return;
    setOcupado(true); setErroConfig(null);
    try {
      await api.empresaContaCriar(campaignId, plataforma.id, {
        type: "corrente", name: nomeContaPlataforma.trim() || "Conta operacional Uber",
        balanceReais: 0, currency: "BRL",
      });
      await carregar();
    } catch (e) {
      setErroConfig(e instanceof Error ? e.message : "Não foi possível criar a conta operacional.");
    } finally { setOcupado(false); }
  };

  const temCoordenadas = lugaresComCoordenadas.length >= 2;
  const motoristasVisiveis = personagensJogaveis;

  return (
    <div className="corridas-app">
      <section className="cartao">
        <div className="linha-entre">
          <div>
            <h2>Uber da campanha</h2>
            <p className="meta">Corridas usam os lugares físicos cadastrados e as coordenadas do mapa. Não usa GPS real.</p>
          </div>
          <button type="button" className="secundario" onClick={() => void atualizar()} disabled={ocupado}>Atualizar</button>
        </div>
        {erro && <p className="erro" role="alert">{erro}</p>}
        {erroConfig && <p className="erro" role="alert">{erroConfig}</p>}
        {carregando ? <p className="meta">Carregando…</p> : (
          <>
            {souMestre && plataformaDetectada.length !== 1 && (
              <section className="cartao">
                <h3>Configuração da plataforma</h3>
                {plataformaDetectada.length > 1 ? (
                  <p className="erro">Há {plataformaDetectada.length} empresas com app_transporte ativo. Deixe exatamente uma para habilitar as corridas.</p>
                ) : (
                  <>
                    <p className="meta">Ainda não existe uma empresa-plataforma. Crie a empresa do aplicativo e sua conta financeira operacional. A tarifa inicial será configurada pelo sistema.</p>
                    <label>Nome da plataforma<input value={nomePlataforma} onChange={(e) => setNomePlataforma(e.target.value)} maxLength={160} /></label>
                    <label>Nome da conta<input value={nomeContaPlataforma} onChange={(e) => setNomeContaPlataforma(e.target.value)} maxLength={120} /></label>
                    <button type="button" onClick={() => void configurarPlataforma()} disabled={ocupado || !nomePlataforma.trim() || !nomeContaPlataforma.trim()}>Configurar aplicativo de transporte</button>
                  </>
                )}
              </section>
            )}
            {souMestre && plataformaDetectada.length === 1 && (
              <div>
                <p className="meta">Plataforma: {plataforma?.name} · Contas cadastradas: {detalheEmpresa?.contas.length ?? "verificando"} (o motor exige exatamente uma).</p>
                {detalheEmpresa?.contas.length === 0 && (
                  <div className="linha">
                    <label>Nome da conta operacional<input value={nomeContaPlataforma} onChange={(e) => setNomeContaPlataforma(e.target.value)} maxLength={120} /></label>
                    <button type="button" onClick={() => void criarContaOperacional()} disabled={ocupado}>Criar conta operacional</button>
                  </div>
                )}
                {!!detalheEmpresa && detalheEmpresa.contas.length > 1 && (
                  <p className="erro">A empresa tem mais de uma conta. O motor exige exatamente uma conta operacional; remova/regularize as duplicadas na gestão financeira antes de iniciar corridas.</p>
                )}
              </div>
            )}
            {!temCoordenadas && <p className="erro">Cadastre pelo menos dois lugares com posição X/Y na aba Lugares antes de solicitar uma corrida.</p>}
            <div className="abas" role="tablist" aria-label="Fluxo Uber">
              <button type="button" className={aba === "passageiro" ? "ativo" : "secundario"} role="tab" aria-selected={aba === "passageiro"} onClick={() => setAba("passageiro")}>Passageiro</button>
              <button type="button" className={aba === "motorista" ? "ativo" : "secundario"} role="tab" aria-selected={aba === "motorista"} onClick={() => setAba("motorista")}>Motorista</button>
            </div>
            {(!souMestre || aba === "passageiro") && (
            <form className="linha" onSubmit={(e) => { e.preventDefault(); void carregarPersonagens(buscaPersonagens); }}>
              <label htmlFor="corrida-busca-personagem">Buscar personagem</label>
              <input id="corrida-busca-personagem" value={buscaPersonagens}
                onChange={(e) => setBuscaPersonagens(e.target.value)} maxLength={120}
                placeholder="Nome do personagem" />
              <button type="submit" className="secundario" disabled={carregandoPersonagens}>Buscar</button>
              <button type="button" className="secundario" disabled={carregandoPersonagens || (!buscaPersonagens && !buscaAtivaPersonagens)}
                onClick={() => { setBuscaPersonagens(""); void carregarPersonagens(""); }}>Limpar</button>
              {cursorPersonagens && (
                <button type="button" className="secundario" disabled={carregandoMaisPersonagens || carregandoPersonagens}
                  onClick={() => void carregarMaisPersonagens()}>
                  {carregandoMaisPersonagens ? "Carregando personagens…" : "Carregar mais personagens"}
                </button>
              )}
              {carregandoPersonagens && <span className="meta" role="status">Buscando personagens…</span>}
            </form>
            )}
          </>
        )}
      </section>

      {!carregando && aba === "passageiro" && (
        <>
          <section className="cartao">
            <h3>Solicitar uma corrida</h3>
            <label htmlFor="corrida-passageiro">Personagem passageiro</label>
            <select id="corrida-passageiro" value={personagemPassageiro} onChange={(e) => setPersonagemPassageiro(e.target.value)}>
              <option value="">Selecione…</option>
              {personagensJogaveis.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <label htmlFor="corrida-busca-lugar">Buscar local</label>
            <div className="linha">
              <input id="corrida-busca-lugar" value={buscaLugar}
                onChange={(e) => setBuscaLugar(e.target.value)} maxLength={120}
                placeholder="Nome do local" />
              <button type="button" className="secundario" onClick={() => void buscarLugares()}
                disabled={carregandoMaisLugares || carregando}>Buscar locais</button>
            </div>
            <label htmlFor="corrida-origem">Local de partida</label>
            <select id="corrida-origem" value={origemId} onChange={(e) => setOrigemId(e.target.value)}>
              <option value="">Selecione…</option>
              {lugaresComCoordenadas.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
            </select>
            <label htmlFor="corrida-destino">Destino</label>
            <select id="corrida-destino" value={destinoId} onChange={(e) => setDestinoId(e.target.value)}>
              <option value="">Selecione…</option>
              {lugaresComCoordenadas.filter((l) => l.id !== origemId).map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
            </select>
            {cursorLugares && (
              <button type="button" className="secundario" onClick={() => void carregarMaisLugares()}
                disabled={carregandoMaisLugares || carregando}>
                {carregandoMaisLugares ? "Carregando locais…" : "Carregar mais locais"}
              </button>
            )}
            <button type="button" onClick={() => void pedirCorrida()} disabled={ocupado || !temCoordenadas || !personagemPassageiro || !origemId || !destinoId || origemId === destinoId}>Solicitar Uber</button>
            <p className="meta">O sistema estima distância e tarifa com base nas coordenadas cadastradas; o saldo é verificado pelo servidor no aceite e cobrado ao concluir.</p>
          </section>
          <section className="cartao">
            <h3>Minhas corridas</h3>
            {corridas.length === 0 ? <p className="meta">Nenhuma corrida solicitada.</p> : corridas.map((r) => (
              <article className="corrida-card" key={r.id}>
                <strong>{STATUS[r.status] ?? r.status}</strong>
                <p>{labelLugar(nomesLugar.get(r.origemPlaceId) ? lugares.find((l) => l.id === r.origemPlaceId) : undefined)} → {labelLugar(lugares.find((l) => l.id === r.destinoPlaceId))}</p>
                <p>{r.distanciaKm.toFixed(1)} km · {dinheiro(r.tarifaCents)}</p>
                {["solicitada", "aceita", "a_caminho"].includes(r.status) && r.passageiroCharacterId === personagemPassageiro && (
                  <button type="button" className="secundario" onClick={() => void cancelar(r.id)} disabled={ocupado}>Cancelar corrida</button>
                )}
                {souMestre && r.status === "solicitada" && (
                  <button type="button" onClick={() => void aceitar(r.id)} disabled={ocupado}>Aceitar e despachar motorista NPC</button>
                )}
                {souMestre && r.status === "aceita" && <button type="button" onClick={() => void acaminho(r.id)} disabled={ocupado}>Motorista a caminho</button>}
                {souMestre && r.status === "a_caminho" && <button type="button" onClick={() => void iniciar(r.id)} disabled={ocupado}>Confirmar embarque e iniciar</button>}
                {souMestre && r.status === "em_andamento" && <button type="button" onClick={() => void concluir(r.id)} disabled={ocupado}>Concluir e cobrar corrida</button>}
              </article>
            ))}
            <div className="linha-entre">
              <span className="meta">{paginacaoCorridas.total} corrida(s) · mostrando {corridas.length} nesta página</span>
              <div className="linha">
                <button type="button" className="secundario" disabled={offsetCorridas === 0}
                  onClick={() => setOffsetCorridas(Math.max(0, offsetCorridas - paginacaoCorridas.limite))}>Anterior</button>
                <button type="button" className="secundario" disabled={!paginacaoCorridas.temMais}
                  onClick={() => setOffsetCorridas(offsetCorridas + paginacaoCorridas.limite)}>Próxima</button>
              </div>
            </div>
          </section>
        </>
      )}

      {!carregando && aba === "motorista" && (
        <>
          <section className="cartao">
            {souMestre ? (
              <>
                <h3>Fila de chamadas para despacho</h3>
                <p className="meta">O Mestre pode aceitar uma chamada e atribuir automaticamente um motorista NPC empregado na plataforma de transporte.</p>
                <button type="button" className="secundario" onClick={() => void carregarOfertas()} disabled={ocupado}>Atualizar chamadas abertas</button>
                {abertas.length === 0 ? <p className="meta">Nenhuma chamada aberta sem motorista.</p> : abertas.map((r) => (
                  <article className="corrida-card" key={r.id}>
                    <strong>{dinheiro(r.tarifaCents)} · {r.distanciaKm.toFixed(1)} km</strong>
                    <p>{r.origemNome ?? lugares.find((l) => l.id === r.origemPlaceId)?.nome ?? "Origem"} → {r.destinoNome ?? lugares.find((l) => l.id === r.destinoPlaceId)?.nome ?? "Destino"}</p>
                    <button type="button" onClick={() => void aceitar(r.id)} disabled={ocupado}>Aceitar e despachar motorista NPC</button>
                  </article>
                ))}
                {paginacaoAbertas.temMais && (
                  <button type="button" className="secundario" disabled={carregandoMaisAbertas}
                    onClick={() => void carregarMaisOfertas()}>
                    {carregandoMaisAbertas ? "Carregando chamadas…" : "Carregar mais chamadas"}
                  </button>
                )}
              </>
            ) : (
              <>
            <h3>Entrar como motorista</h3>
            <label htmlFor="corrida-motorista">Personagem motorista</label>
            <select id="corrida-motorista" value={personagemMotorista} onChange={(e) => setPersonagemMotorista(e.target.value)}>
              <option value="">Selecione…</option>
              {motoristasVisiveis.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <button type="button" onClick={() => void definirModo(!modoMotorista)} disabled={ocupado || !personagemMotorista}>
              {modoMotorista ? "Ficar offline" : "Ficar online para corridas"}
            </button>
            {modoMotorista && (
              <>
                <label htmlFor="corrida-veiculo">Veículo para aceitar chamadas</label>
                <select id="corrida-veiculo" value={veiculoId} onChange={(e) => setVeiculoId(e.target.value)}>
                  <option value="">Escolha se houver mais de um…</option>
                  {veiculos.map((v) => <option key={v.id} value={v.id}>{v.name}{v.brand ? ` · ${v.brand}` : ""}{v.model ? ` ${v.model}` : ""}</option>)}
                </select>
                <button type="button" className="secundario" onClick={() => void carregarOfertas()}>Atualizar chamadas</button>
                {veiculos.length === 0 && <p className="erro">Este personagem não tem veículo próprio/locado válido. Cadastre ou alugue um veículo antes de aceitar corridas.</p>}
                {abertas.length === 0 ? <p className="meta">Nenhuma chamada aberta agora.</p> : abertas.map((r) => (
                  <article className="corrida-card" key={r.id}>
                    <strong>{dinheiro(r.tarifaCents)} · {r.distanciaKm.toFixed(1)} km</strong>
                    <p>{r.origemNome ?? lugares.find((l) => l.id === r.origemPlaceId)?.nome ?? "Origem"} → {r.destinoNome ?? lugares.find((l) => l.id === r.destinoPlaceId)?.nome ?? "Destino"}</p>
                    <button type="button" onClick={() => void aceitar(r.id)} disabled={ocupado || !personagemMotorista || !veiculos.length || (veiculos.length > 1 && !veiculoId)}>Aceitar chamada</button>
                  </article>
                ))}
                {paginacaoAbertas.temMais && (
                  <button type="button" className="secundario" disabled={carregandoMaisAbertas}
                    onClick={() => void carregarMaisOfertas()}>
                    {carregandoMaisAbertas ? "Carregando chamadas…" : "Carregar mais chamadas"}
                  </button>
                )}
              </>
            )}
              </>
            )}
          </section>
          {!souMestre && corridas.filter((r) => r.motoristaCharacterId === personagemMotorista && ["aceita", "a_caminho", "em_andamento"].includes(r.status)).map((r) => (
            <section className="cartao" key={r.id}>
              <h3>Corrida em serviço</h3>
              <strong>{STATUS[r.status] ?? r.status}</strong>
              <p>{lugares.find((l) => l.id === r.origemPlaceId)?.nome} → {lugares.find((l) => l.id === r.destinoPlaceId)?.nome}</p>
              {r.status === "aceita" && <button type="button" onClick={() => void acaminho(r.id)} disabled={ocupado}>Marcar que estou a caminho</button>}
              {r.status === "a_caminho" && <button type="button" onClick={() => void iniciar(r.id)} disabled={ocupado}>Confirmar embarque e iniciar</button>}
              {r.status === "em_andamento" && <button type="button" onClick={() => void concluir(r.id)} disabled={ocupado}>Concluir corrida e cobrar</button>}
            </section>
          ))}
        </>
      )}
    </div>
  );
}
