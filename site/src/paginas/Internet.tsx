import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  api, ApiError,
  type ContaFinanceira, type Equipamento, type ItemInventario,
  type LojaComercio, type OfertaComercio, type PedidoComercio, type PedidoComercioResumo,
  type ContaLoja, type ItemCatalogo, type Membro,
} from "../api";
import { getSocket } from "../socket";
import InternetDiegetica from "./internet/InternetDiegetica";
import Corridas from "./Corridas";
import Emergencia911 from "./internet/Emergencia911";
import { criarAdaptadorInternetApi } from "./internet/adaptador-api";
import { AbaBotao, aoTeclarAbas } from "./internet/abas";
import type { ConexaoRealtime } from "./internet/tipos";
import PatrocinioDiegetico from "../PatrocinioDiegetico";
import { ambienteParaLugar } from "../ambientes";

interface Props {
  characterId: string;
  campaignId: string;
  /** Atalho do Equipamento/Armazém: item pré-selecionado para venda
   *  (LOJA-B mora aqui — o Armazém só exibe e aponta). */
  itemInicial?: ItemInventario | null;
  /** Chamado quando o fluxo de venda do itemInicial é fechado — o pai
   *  limpa a pré-seleção para não reabrir a venda depois. */
  aoItemConsumido?: () => void;
  /** Mestre da campanha pode criar lojas e delegar gestores. */
  souMestre?: boolean;
}

const CATEGORIAS_PRODUTO_PADRAO = [
  "Alimentos", "Armas", "Bebidas", "Eletrônicos", "Equipamentos",
  "Ferramentas", "Medicamentos", "Roupas", "Tecnologia", "Veículos", "Outros",
];

const fmtMoeda = (cents: number, moeda = "BRL") =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: moeda }).format(cents / 100);

const MOTIVO_LABEL: Record<string, string> = {
  pericia_ou_conhecimento_insuficiente: "Conhecimento insuficiente — é preciso pelo menos 1 ponto em Computador ou Tecnologia (ou equivalentes configurados pela campanha).",
  dispositivo_ausente: "Nenhum dispositivo compatível (Notebook ou Celular) no patrimônio do personagem.",
};

const ERRO_LABEL: Record<string, string> = {
  internet_indisponivel: "Acesso à Internet revogado — os requisitos não são mais atendidos.",
  preco_divergente: "O preço mudou desde que você abriu a oferta.",
  estoque_insuficiente: "Estoque insuficiente para a quantidade pedida.",
  oferta_indisponivel: "Esta oferta não está mais disponível.",
  loja_fechada: "A loja está fechada no momento.",
  loja_sem_caixa: "A loja está sem caixa para concluir a operação.",
  saldo_insuficiente: "Saldo insuficiente na conta escolhida.",
  moedas_divergentes: "Moeda da conta incompatível com a da loja.",
  conta_nao_encontrada: "Conta de pagamento não encontrada.",
  request_id_divergente: "Conflito de requisição — recarregue e tente novamente.",
  item_sem_valor: "Item sem valor definido — a loja não pode cotar.",
  quantidade_insuficiente: "Quantidade indisponível no inventário.",
  item_equipado: "Item equipado não pode ser vendido.",
  caixa_insuficiente: "O caixa da loja não tem fundos suficientes.",
  template_indisponivel: "O vínculo do item com o catálogo não é mais válido — recarregue a vitrine.",
};

type FaseGate = "carregando" | "indisponivel" | "negado" | "elegivel";
type AbaInternet = "lojas" | "pedidos" | "vender" | "rede" | "aplicativos";

/** Ordem das abas do módulo — usada pelo teclado APG (setas/Home/End). */
const ABAS_INTERNET = ["lojas", "vender", "pedidos", "rede", "aplicativos"] as const;

interface PedidoIncerto {
  payload: Parameters<typeof api.comercioComprar>[1];
  rotulo: string;
}

/** Preço unitário autoritativo do item para LOJA-B: SOMENTE
 *  data.aquisicao.unitCents (gravado pelo servidor na compra). O campo
 *  valueCents é ambíguo (unit-vs-total) e o servidor o rejeita com
 *  422 item_sem_valor — a UI não deve exibir cotação que o backend
 *  recusaria. */
function precoUnitarioItem(item: ItemInventario): number | null {
  const aquisicao = item.data?.aquisicao as { unitCents?: unknown } | undefined;
  return typeof aquisicao?.unitCents === "number" ? aquisicao.unitCents : null;
}

function itemEquipado(item: ItemInventario, equipamentos: Equipamento[]): boolean {
  if (item.data?.equipped === true) return true;
  return equipamentos.some((e) => e.data?.inventoryEntryId === item.id);
}

/** Internet (1.1.0): comércio diegético do personagem. O gate de
 *  elegibilidade é do servidor (GET /comercio/elegibilidade — mesma
 *  função fail-closed das mutações); a UI apenas exibe o veredito e os
 *  motivos. Vitrine, checkout LOJA-A, venda LOJA-B (aba "Vender") e
 *  histórico conforme WF-D/WF-E aceitos. */
export default function Internet({ characterId, campaignId, itemInicial, aoItemConsumido, souMestre = false }: Props) {
  const [gate, setGate] = useState<{ fase: FaseGate; motivos: string[] }>({ fase: "elegivel", motivos: [] });
  const [aba, setAba] = useState<AbaInternet>("lojas");
  const [appAberto, setAppAberto] = useState<"uber" | "911" | null>(null);
  const [telefoneDisponivel, setTelefoneDisponivel] = useState<boolean | null>(null);
  const [lojas, setLojas] = useState<LojaComercio[] | null>(null);
  const [pedidos, setPedidos] = useState<PedidoComercioResumo[] | null>(null);
  const [paginacaoPedidos, setPaginacaoPedidos] = useState({ limite: 30, offset: 0, temMais: false });
  const [carregandoMaisPedidos, setCarregandoMaisPedidos] = useState(false);
  const pedidosGeracao = useRef(0);
  const [lojaSel, setLojaSel] = useState<LojaComercio | null>(null);
  const [contas, setContas] = useState<ContaFinanceira[]>([]);
  const [itens, setItens] = useState<ItemInventario[] | null>(null);
  const [erroVenda, setErroVenda] = useState<string | null>(null);
  const [erroContasVenda, setErroContasVenda] = useState<string | null>(null);
  const [paginacaoInventarioVenda, setPaginacaoInventarioVenda] = useState({ limite: 50, offset: 0, temMais: false });
  const [carregandoMaisItens, setCarregandoMaisItens] = useState(false);
  const inventarioGeracao = useRef(0);
  const [equipamentos, setEquipamentos] = useState<Equipamento[]>([]);
  const [vendendoItem, setVendendoItem] = useState<ItemInventario | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [recibo, setRecibo] = useState<PedidoComercio | null>(null);
  const [reciboCarregando, setReciboCarregando] = useState(false);
  const reciboGeracao = useRef(0);
  const [lojaGestao, setLojaGestao] = useState<LojaComercio | null>(null);
  const [criarLojaAberto, setCriarLojaAberto] = useState(false);
  const [conexaoRede, setConexaoRede] = useState<ConexaoRealtime>("conectado");
  const [lojasCarregadas, setLojasCarregadas] = useState(false);
  const lojasGeracao = useRef(0);
  const [paginacaoLojas, setPaginacaoLojas] = useState({ total: 0, limite: 20, offset: 0, temMais: false });
  const [carregandoMaisLojas, setCarregandoMaisLojas] = useState(false);
  const [pedidosCarregados, setPedidosCarregados] = useState(false);
  const [erroPedidos, setErroPedidos] = useState<string | null>(null);
  const [erroPedidosAnexar, setErroPedidosAnexar] = useState(false);
  const [erroLojas, setErroLojas] = useState<string | null>(null);
  const [erroLojasAnexar, setErroLojasAnexar] = useState(false);
  const [vendaCarregada, setVendaCarregada] = useState(false);
  const gateGeracao = useRef(0);
  const contasCheckoutGeracao = useRef(0);

  // Invalida respostas pendentes ao desmontar a página ou trocar de rota.
  useEffect(() => () => {
    gateGeracao.current += 1;
    contasCheckoutGeracao.current += 1;
    lojasGeracao.current += 1;
    pedidosGeracao.current += 1;
    inventarioGeracao.current += 1;
    reciboGeracao.current += 1;
  }, []);
  // Adaptador real F2/F3 (#352): construído sob demanda do gate já
  // validado — nenhuma chamada de rede acontece na construção; cada
  // método resolve conta/contatos/conversas via REST+socket e falha
  // honestamente quando o backend #362 ainda não responde.
  const adaptadorInternet = useMemo(
    () => criarAdaptadorInternetApi({ campaignId, characterId }),
    [campaignId, characterId],
  );
  const recarregarRef = useRef<() => Promise<void>>(async () => undefined);

  // O telefone é independente do gate de Internet/Computador. O
  // servidor verifica a posse de um celular canônico antes de liberar
  // a tela e volta a validar a posse ao abrir cada chamado.
  useEffect(() => {
    let vivo = true;
    const carregarTelefone = async () => {
      try {
        const q = new URLSearchParams({ characterId });
        const r = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/emergencias/telefone?${q}`, {
          credentials: "same-origin",
        });
        const corpo = await r.json().catch(() => ({})) as { disponivel?: boolean };
        if (vivo) setTelefoneDisponivel(r.ok && corpo.disponivel === true);
      } catch {
        if (vivo) setTelefoneDisponivel(false);
      }
    };
    void carregarTelefone();
    return () => { vivo = false; };
  }, [campaignId, characterId]);

  const painelTelefone = telefoneDisponivel ? (
    <section className="cartao cartao-campanha" aria-label="Telefone do personagem">
      {appAberto === "911" ? (
        <Emergencia911 campaignId={campaignId} characterId={characterId} aoVoltar={() => setAppAberto(null)} />
      ) : (
        <>
          <h4>Telefone do personagem</h4>
          <p className="meta">O 911 funciona pelo celular e não exige acesso à Internet nem pontos em Computador/Tecnologia.</p>
          <button type="button" className="secundario" aria-label="Abrir aplicativo 911 Emergência" onClick={() => setAppAberto("911")}>
            <span aria-hidden="true">📞</span> 911 Emergência
          </button>
        </>
      )}
    </section>
  ) : null;

  const carregarGate = useCallback(async () => {
    const geracao = ++gateGeracao.current;
    setGate({ fase: "carregando", motivos: [] });
    try {
      const r = await api.comercioElegibilidade(characterId);
      if (geracao !== gateGeracao.current) return;
      setGate(r.elegivel ? { fase: "elegivel", motivos: [] } : { fase: "negado", motivos: r.motivos });
    } catch {
      // Endpoint ausente (backend de comércio ainda não publicado nesta
      // versão do servidor) ou falha de rede — fail-closed, nunca presumir.
      if (geracao === gateGeracao.current) setGate({ fase: "indisponivel", motivos: [] });
    }
  }, [characterId]);

  // A Internet abre primeiro apenas a lista de lojas. Histórico, financeiro
  // e inventário são consultados somente quando a aba correspondente é aberta.
  const tratarErroLeitura = useCallback((e: unknown, fallback: string) => {
    if (e instanceof ApiError && e.status === 403 && e.message === "internet_indisponivel") {
      void carregarGate();
      return;
    }
    setErro(e instanceof Error ? e.message : fallback);
  }, [carregarGate]);

  const carregarLojas = useCallback(async (offset = 0, anexar = false) => {
    // Uma recarga da primeira página (socket/checkout/volta da vitrine)
    // invalida imediatamente qualquer página de uma fotografia anterior.
    const geracao = anexar ? lojasGeracao.current : ++lojasGeracao.current;
    if (anexar) setCarregandoMaisLojas(true);
    else setCarregandoMaisLojas(false);
    setErroLojas(null);
    setErroLojasAnexar(false);
    setErro(null);
    try {
      const resposta = await api.comercioLojas(campaignId, characterId, { limite: 20, offset });
      if (geracao !== lojasGeracao.current) return;
      setLojas((atuais) => {
        if (!anexar) return resposta.lojas;
        const existentes = new Set((atuais ?? []).map((loja) => loja.id));
        return [...(atuais ?? []), ...resposta.lojas.filter((loja) => !existentes.has(loja.id))];
      });
      setPaginacaoLojas(resposta.paginacao);
      setLojasCarregadas(true);
      setErroLojas(null);
      setErro(null);
    } catch (e) {
      if (geracao === lojasGeracao.current) {
        setErroLojas(e instanceof Error ? e.message : "Erro ao carregar lojas");
        setErroLojasAnexar(anexar);
        tratarErroLeitura(e, "Erro ao carregar lojas");
      }
    } finally {
      if (geracao === lojasGeracao.current && anexar) setCarregandoMaisLojas(false);
    }
  }, [campaignId, characterId, tratarErroLeitura]);

  const carregarPedidos = useCallback(async (offset = 0, anexar = false) => {
    const geracao = anexar ? pedidosGeracao.current : ++pedidosGeracao.current;
    if (!anexar) setCarregandoMaisPedidos(false);
    else setCarregandoMaisPedidos(true);
    setErroPedidos(null);
    setErroPedidosAnexar(false);
    setErro(null);
    try {
      const resposta = await api.comercioPedidos(characterId, { limite: 30, offset });
      if (geracao !== pedidosGeracao.current) return;
      setPedidos((atuais) => {
        if (!anexar || atuais === null) return resposta.pedidos;
        const ids = new Set(atuais.map((pedido) => pedido.id));
        return [...atuais, ...resposta.pedidos.filter((pedido) => !ids.has(pedido.id))];
      });
      setPaginacaoPedidos(resposta.paginacao);
      setPedidosCarregados(true);
      setErroPedidos(null);
      setErro(null);
    } catch (e) {
      if (geracao === pedidosGeracao.current) {
        setErroPedidos(e instanceof Error ? e.message : "Erro ao carregar histórico de pedidos");
        setErroPedidosAnexar(anexar);
        tratarErroLeitura(e, "Erro ao carregar histórico de pedidos");
      }
    } finally {
      if (geracao === pedidosGeracao.current) setCarregandoMaisPedidos(false);
    }
  }, [characterId, tratarErroLeitura]);

  const abrirRecibo = async (orderId: string) => {
    const geracao = ++reciboGeracao.current;
    setRecibo(null);
    setReciboCarregando(true);
    try {
      const resposta = await api.comercioPedido(characterId, orderId);
      if (geracao === reciboGeracao.current) setRecibo(resposta.pedido);
    } catch (e) {
      if (geracao === reciboGeracao.current) {
        setErro(e instanceof Error ? e.message : "Erro ao carregar recibo");
      }
    } finally {
      if (geracao === reciboGeracao.current) setReciboCarregando(false);
    }
  };

  const fecharRecibo = () => {
    reciboGeracao.current += 1;
    setRecibo(null);
    setReciboCarregando(false);
  };

  const carregarContasCheckout = useCallback(async () => {
    // Checkout é aberto sob demanda: sempre consulta saldo atual, sem
    // reutilizar snapshot de uma aba/sessão anterior.
    const geracao = ++contasCheckoutGeracao.current;
    const fin = await api.obterContasFinanceiro(characterId);
    if (geracao !== contasCheckoutGeracao.current) return [];
    setContas(fin.contas);
    return fin.contas;
  }, [characterId]);

  const carregarVenda = useCallback(async () => {
    const geracao = ++inventarioGeracao.current;
    setCarregandoMaisItens(false);
    setErroVenda(null);
    setErroContasVenda(null);
    try {
      // Inventário e equipamentos são dados obrigatórios para oferecer venda:
      // falhar fechado evita deixar a tela presa em "Carregando…" ou permitir
      // que um item equipado apareça como vendável por falta da consulta.
      const [invResult, eqResult, finResult] = await Promise.allSettled([
        api.listarInventarioPagina(characterId, { limite: 50, offset: 0 }),
        api.listarEquipamentos(characterId),
        api.obterContasFinanceiro(characterId),
      ]);
      if (geracao !== inventarioGeracao.current) return;
      // Inventário + equipamentos são obrigatórios para identificar itens
      // vendáveis. Contas são independentes: sua falha não deve esconder a
      // lista, mas mantém o checkout bloqueado até haver conta disponível.
      if (invResult.status === "rejected") throw invResult.reason;
      if (eqResult.status === "rejected") throw eqResult.reason;
      setItens(invResult.value.itens);
      setPaginacaoInventarioVenda(invResult.value.paginacao);
      setEquipamentos(eqResult.value.equipamentos);
      setVendaCarregada(true);
      if (finResult.status === "fulfilled") {
        setContas(finResult.value.contas);
        setErroContasVenda(null);
        setErro(null);
      } else {
        setContas([]);
        const mensagem = finResult.reason instanceof Error
          ? finResult.reason.message : "Não foi possível carregar as contas financeiras.";
        setErroContasVenda(mensagem);
        tratarErroLeitura(finResult.reason, "Não foi possível carregar as contas financeiras.");
      }
    } catch (e) {
      if (geracao === inventarioGeracao.current) {
        const mensagem = e instanceof Error ? e.message : "Não foi possível carregar os dados para venda.";
        setErroVenda(mensagem);
        tratarErroLeitura(e, "Não foi possível carregar os dados para venda.");
      }
    }
  }, [characterId, tratarErroLeitura]);

  const recarregarContasVenda = useCallback(async () => {
    const geracao = inventarioGeracao.current;
    setErroContasVenda(null);
    try {
      const fin = await api.obterContasFinanceiro(characterId);
      if (geracao !== inventarioGeracao.current) return;
      setContas(fin.contas);
      setErro(null);
    } catch (e) {
      if (geracao !== inventarioGeracao.current) return;
      setContas([]);
      setErroContasVenda(e instanceof Error ? e.message : "Não foi possível carregar as contas financeiras.");
      tratarErroLeitura(e, "Não foi possível carregar as contas financeiras.");
    }
  }, [characterId, tratarErroLeitura]);

  const carregarMaisItensInventario = useCallback(async () => {
    if (carregandoMaisItens || !paginacaoInventarioVenda.temMais) return;
    const geracao = inventarioGeracao.current;
    setCarregandoMaisItens(true);
    try {
      const resposta = await api.listarInventarioPagina(characterId, {
        limite: paginacaoInventarioVenda.limite,
        offset: paginacaoInventarioVenda.offset + paginacaoInventarioVenda.limite,
      });
      if (geracao !== inventarioGeracao.current) return;
      setItens((atuais) => {
        if (atuais === null) return resposta.itens;
        const ids = new Set(atuais.map((item) => item.id));
        return [...atuais, ...resposta.itens.filter((item) => !ids.has(item.id))];
      });
      setPaginacaoInventarioVenda(resposta.paginacao);
    } catch (e) {
      if (geracao === inventarioGeracao.current) tratarErroLeitura(e, "Erro ao carregar mais itens do inventário");
    } finally {
      if (geracao === inventarioGeracao.current) setCarregandoMaisItens(false);
    }
  }, [characterId, carregandoMaisItens, paginacaoInventarioVenda, tratarErroLeitura]);

  const recarregarAbaAtiva = useCallback(async () => {
    if (gate.fase !== "elegivel") return;
    if (aba === "lojas") await carregarLojas();
    else if (aba === "pedidos") await Promise.all([carregarPedidos(), carregarLojas()]);
    else if (aba === "vender") await Promise.all([carregarLojas(), carregarVenda()]);
  }, [aba, gate.fase, carregarLojas, carregarPedidos, carregarVenda]);
  recarregarRef.current = recarregarAbaAtiva;

  useEffect(() => {
    if (gate.fase !== "elegivel") return;
    if (aba === "lojas" && !lojasCarregadas) void carregarLojas();
    if (aba === "pedidos") {
      if (!pedidosCarregados) void carregarPedidos();
      if (!lojasCarregadas) void carregarLojas();
    }
    if (aba === "vender") {
      if (!lojasCarregadas) void carregarLojas();
      if (!vendaCarregada) void carregarVenda();
    }
  }, [aba, gate.fase, lojasCarregadas, pedidosCarregados, vendaCarregada, carregarLojas, carregarPedidos, carregarVenda]);

  useEffect(() => {
    if (gate.fase !== "elegivel") return;
    const socket = getSocket();
    socket.emit("entrar-campanha", campaignId, () => undefined);
    // Canal dedicado do comércio (#329 @ 0731e27): `comercio:atualizado`
    // não chega mais pela sala geral — a inscrição `entrar-internet` é
    // autorizada no servidor (titularidade + gate revalidado no join e a
    // cada entrega). Sem ela, nenhum evento de comércio é entregue.
    socket.emit("entrar-internet", { campaignId, characterId }, () => undefined);
    const aoMudar = () => void recarregarRef.current();
    socket.on("comercio:atualizado", aoMudar);
    socket.on("patrimonio:atualizado", aoMudar);
    return () => {
      socket.off("comercio:atualizado", aoMudar);
      socket.off("patrimonio:atualizado", aoMudar);
      socket.emit("sair-internet", { campaignId, characterId });
      socket.emit("sair-campanha", campaignId);
    };
  }, [campaignId, characterId, gate.fase]);

  // Atalho do Equipamento/Armazém: abre a aba "Vender" já com o item
  // pré-selecionado. O consumo limpa a pré-seleção no pai (evita
  // reabrir a venda ao remontar o módulo).
  useEffect(() => {
    if (!itemInicial) return;
    setAba("vender");
    setVendendoItem(itemInicial);
  }, [itemInicial]);

  // Estado de conexão do socket singleton — alimenta o banner de
  // reconexão da camada diegética (composer desabilita, histórico fica).
  useEffect(() => {
    if (aba !== "rede") return;
    const socket = getSocket();
    const atualizar = () => setConexaoRede(socket.connected ? "conectado" : "reconectando");
    atualizar();
    socket.on("connect", atualizar);
    socket.on("disconnect", atualizar);
    return () => {
      socket.off("connect", atualizar);
      socket.off("disconnect", atualizar);
    };
  }, [aba]);

  if (gate.fase === "carregando") {
    return <section className="cartao"><h3>Internet</h3><p className="meta">Verificando acesso…</p></section>;
  }
  if (gate.fase === "indisponivel") {
    return (
      <>
        <section className="cartao"><h3>Internet</h3>
          <p className="meta">O acesso à Internet não pôde ser verificado neste momento.</p>
        </section>
        {painelTelefone}
      </>
    );
  }
  if (gate.fase === "negado") {
    return (
      <>
        <section className="cartao"><h3>Internet</h3>
          <p><strong>Acesso à Internet não liberado.</strong></p>
          <ul className="meta">
            {gate.motivos.map((m) => <li key={m}>{MOTIVO_LABEL[m] ?? m}</li>)}
          </ul>
          <p className="meta">O servidor revalida o acesso em toda operação — esta tela é apenas o veredito atual.</p>
        </section>
        {painelTelefone}
      </>
    );
  }

  if (lojaGestao) {
    return (
      <section className="cartao" aria-label={`Gerenciar loja ${lojaGestao.name}`}>
        <GestaoLoja
          loja={lojaGestao}
          campaignId={campaignId}
          characterId={characterId}
          souMestre={souMestre}
          aoVoltar={() => { setLojaGestao(null); void carregarLojas(); }}
          aoAtualizar={carregarLojas}
        />
      </section>
    );
  }

  return (
    <section className="cartao" aria-label="Internet">
      <h3>Internet</h3>
      <div
        className="abas"
        role="tablist"
        aria-label="Internet do personagem"
        onKeyDown={(e) => aoTeclarAbas(e, [...ABAS_INTERNET], aba, (id) => setAba(id as AbaInternet))}
      >
        <AbaBotao id="lojas" rotulo="Lojas" ativo={aba === "lojas"} controles="painel-internet-lojas" aoClicar={() => setAba("lojas")} />
        <AbaBotao id="vender" rotulo="Vender" ativo={aba === "vender"} controles="painel-internet-vender" aoClicar={() => setAba("vender")} />
        <AbaBotao id="pedidos" rotulo="Histórico" ativo={aba === "pedidos"} controles="painel-internet-pedidos" aoClicar={() => setAba("pedidos")} />
        <AbaBotao id="rede" rotulo="Rede" ativo={aba === "rede"} controles="painel-internet-rede" aoClicar={() => setAba("rede")} />
        <AbaBotao id="aplicativos" rotulo="Aplicativos" ativo={aba === "aplicativos"} controles="painel-internet-aplicativos" aoClicar={() => { setAba("aplicativos"); setAppAberto(null); }} />
      </div>
      {erro && <p className="erro" role="alert">{erro}</p>}

      {aba === "lojas" && (
        <div role="tabpanel" id="painel-internet-lojas" aria-labelledby="aba-lojas">
        {!lojaSel && (
        <>
          <PatrocinioDiegetico />
          {souMestre && (
            <div className="cartao cartao-campanha">
              <div className="linha-entre">
                <strong>Administração do comércio</strong>
                <button className="secundario" onClick={() => setCriarLojaAberto((v) => !v)}>
                  {criarLojaAberto ? "Cancelar" : "Criar loja"}
                </button>
              </div>
              {criarLojaAberto && (
                <CriarLojaForm
                  campaignId={campaignId}
                  aoCancelar={() => setCriarLojaAberto(false)}
                  aoCriada={() => { setCriarLojaAberto(false); void carregarLojas(); }}
                />
              )}
            </div>
          )}
          {erroLojas && (
            <div role="alert" className="estado-feedback estado-erro">
              <p>{erroLojas}</p>
              <button type="button" className="secundario" onClick={() => void (erroLojasAnexar ? carregarLojas(paginacaoLojas.offset + paginacaoLojas.limite, true) : carregarLojas(0, false))}>
                Tentar carregar lojas novamente
              </button>
            </div>
          )}
          {lojas === null ? (erroLojas ? null : <p className="meta">Carregando lojas…</p>) : lojas.length === 0 ? (
            <p className="meta">Nenhuma loja registrada nesta campanha.</p>
          ) : (
            <>
              <ul className="lista-lojas">
                {lojas.map((l) => {
                  const ambiente = ambienteParaLugar([l.category ?? "", l.name], l.id);
                  return (
                    <li key={l.id} className="cartao cartao-campanha">
                      <div className="linha-entre">
                        <div className="loja-cabecalho">
                          {ambiente && (
                            <img
                              className="loja-miniatura"
                              src={ambiente.imagem}
                              alt=""
                              aria-hidden="true"
                              loading="lazy"
                              decoding="async"
                              onError={(event) => { event.currentTarget.style.display = "none"; }}
                            />
                          )}
                          <div className="loja-info">
                            <strong>{l.name}</strong>
                            {l.category && <span className="meta"> · {l.category}</span>}
                            {l.location && <span className="meta"> · {l.location}</span>}
                          </div>
                        </div>
                        <span className={`badge ${l.isOpen ? "badge-ativa" : "badge-bloqueada"}`}>{l.isOpen ? "Aberta" : "Fechada"}</span>
                      </div>
                      {l.description && <p className="meta">{l.description}</p>}
                      <p className="meta">Produtos e categorias disponíveis ao abrir a vitrine</p>
                      <div className="linha">
                        <button className="secundario" onClick={() => { setLojaSel(l); setErro(null); }}>Ver vitrine</button>
                        {l.podeGerenciar && <button onClick={() => setLojaGestao(l)}>Gerenciar loja</button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div className="linha-entre" aria-live="polite">
                <span className="meta">Exibindo {lojas.length} de {paginacaoLojas.total} lojas</span>
                {paginacaoLojas.temMais && (
                  <button
                    type="button"
                    className="secundario"
                    disabled={carregandoMaisLojas}
                    onClick={() => void carregarLojas(paginacaoLojas.offset + paginacaoLojas.limite, true)}
                  >
                    {carregandoMaisLojas ? "Carregando lojas…" : "Carregar mais lojas"}
                  </button>
                )}
              </div>
            </>
          )}
        </>
        )}

        {lojaSel && (
          <VitrineLoja
            loja={lojaSel}
            characterId={characterId}
            contas={contas}
            carregarContas={carregarContasCheckout}
            aoVoltar={() => { setLojaSel(null); void carregarLojas(); }}
            aoConcluido={(p) => {
              setLojaSel(null); setRecibo(p);
              void carregarLojas();
              if (pedidosCarregados) void carregarPedidos();
            }}
            aoErro={setErro}
          />
        )}
        </div>
      )}

      {aba === "vender" && (
        <div role="tabpanel" id="painel-internet-vender" aria-labelledby="aba-vender">
        {vendendoItem && (
          <VendaParaLoja
          characterId={characterId}
          campaignId={campaignId}
          item={vendendoItem}
          equipado={itemEquipado(vendendoItem, equipamentos)}
          lojas={lojas ?? []}
          contas={contas}
          erroContas={erroContasVenda}
          aoRecarregarContas={() => void recarregarContasVenda()}
          temMaisLojas={paginacaoLojas.temMais}
          carregandoMaisLojas={carregandoMaisLojas}
          aoCarregarMaisLojas={() => void carregarLojas(paginacaoLojas.offset + paginacaoLojas.limite, true)}
          aoFechar={() => { setVendendoItem(null); aoItemConsumido?.(); }}
          aoConcluido={(p) => {
            setVendendoItem(null); aoItemConsumido?.(); setRecibo(p);
            void carregarVenda(); void carregarLojas();
            if (pedidosCarregados) void carregarPedidos();
          }}
          aoErro={setErro}
        />
        )}

        {!vendendoItem && (
        itens === null ? (erroVenda ? (
          <div>
            <p className="erro" role="alert">{erroVenda}</p>
            <button type="button" className="secundario" onClick={() => void carregarVenda()}>
              Tentar carregar novamente
            </button>
          </div>
        ) : <p className="meta">Carregando inventário…</p>) : itens.length === 0 ? (
          <p className="meta">Inventário vazio — não há itens para vender.</p>
        ) : (
          <>
            <p className="meta">Itens do inventário que podem ser vendidos a uma loja. O servidor confirma o valor e a autorização em cada operação.</p>
            <table className="tabela">
              <thead>
                <tr><th>Item</th><th>Qtd</th><th>Localização</th><th>Estado</th><th></th></tr>
              </thead>
              <tbody>
                {itens.map((i) => {
                  const equipado = itemEquipado(i, equipamentos);
                  const semValor = precoUnitarioItem(i) === null;
                  return (
                    <tr key={i.id}>
                      <td>
                        {i.name}
                        {typeof i.data?.valueCents === "number" && (
                          <span className="meta"> · {fmtMoeda(i.data.valueCents as number)}</span>
                        )}
                      </td>
                      <td>{i.quantity}</td>
                      <td>{i.location ?? "—"}</td>
                      <td>{i.condition ?? "—"}</td>
                      <td>
                        <button
                          className="secundario"
                          disabled={equipado || semValor}
                          title={equipado ? "Item equipado não pode ser vendido" : semValor ? "Item sem valor — a loja não pode cotar" : "Vender para uma loja"}
                          onClick={() => { setErro(null); setVendendoItem(i); }}
                        >Vender</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {paginacaoInventarioVenda.temMais && (
              <button className="secundario" disabled={carregandoMaisItens}
                onClick={() => void carregarMaisItensInventario()}>
                {carregandoMaisItens ? "Carregando…" : "Carregar mais itens"}
              </button>
            )}
          </>
        )
        )}
        </div>
      )}

      {aba === "pedidos" && (
        <div role="tabpanel" id="painel-internet-pedidos" aria-labelledby="aba-pedidos">
        {erroPedidos && (
          <div role="alert" className="estado-feedback estado-erro">
            <p>{erroPedidos}</p>
            <button type="button" className="secundario" onClick={() => void (erroPedidosAnexar ? carregarPedidos(paginacaoPedidos.offset + paginacaoPedidos.limite, true) : carregarPedidos(0, false))}>
              Tentar carregar histórico novamente
            </button>
          </div>
        )}
        {pedidos === null ? (erroPedidos ? null : <p className="meta">Carregando histórico…</p>) : pedidos.length === 0 ? (
          <p className="meta">Nenhuma compra registrada.</p>
        ) : (
          <ul className="lista-lojas">
            {pedidos.map((p) => (
              <li key={p.id} className="cartao cartao-campanha clicavel" onClick={() => void abrirRecibo(p.id)}>
                <div className="linha-entre">
                  <strong>{p.shopName ?? lojas?.find((l) => l.id === p.shopId)?.name ?? "Loja"}</strong>
                  <span className="meta">{new Date(p.createdAt).toLocaleString("pt-BR")}</span>
                </div>
                <p className="meta">
                  {p.direcao === "venda_para_loja" ? "Venda para loja" : "Compra"} — {fmtMoeda(p.totalCents, p.currency)}
                </p>
                <span className={`badge ${p.status === "concluido" ? "badge-ativa" : "badge-bloqueada"}`}>{p.status}</span>{" "}
                {/* LOJA-B também aparece em /pedidos (buyerCharacterId = vendedor);
                    data.direction distingue — nunca exibir venda como compra. */}
                <span className="badge badge-npc">
                  {p.direcao === "venda_para_loja" ? "Venda p/ loja" : "Compra"}
                </span>
              </li>
            ))}
          </ul>
        )}
        {pedidos !== null && paginacaoPedidos.temMais && (
          <button className="secundario" disabled={carregandoMaisPedidos}
            onClick={() => void carregarPedidos(paginacaoPedidos.offset + paginacaoPedidos.limite, true)}>
            {carregandoMaisPedidos ? "Carregando…" : "Carregar mais pedidos"}
          </button>
        )}
        </div>
      )}

      {aba === "rede" && (
        <div role="tabpanel" id="painel-internet-rede" aria-labelledby="aba-rede">
          {/* Internet diegética (#352): mensagens/conta/contatos sobre o
              contrato F2/F3. Conta ausente e falhas de API viram estados
              honestos dentro do módulo — nunca dados simulados. */}
          <InternetDiegetica adaptador={adaptadorInternet} conexao={conexaoRede} campaignId={campaignId} characterId={characterId} />
        </div>
      )}

      {aba === "aplicativos" && (
        <div role="tabpanel" id="painel-internet-aplicativos" aria-labelledby="aba-aplicativos">
          {!appAberto ? (
            <section className="cartao cartao-campanha" aria-label="Aplicativos do celular">
              <h4>Aplicativos do celular</h4>
              <p className="meta">Abra os aplicativos disponíveis neste dispositivo.</p>
              <div className="linha">
                {telefoneDisponivel && (
                  <button type="button" className="secundario" aria-label="Abrir aplicativo 911 Emergência" onClick={() => setAppAberto("911")}>
                    <span aria-hidden="true">📞</span> 911 Emergência
                  </button>
                )}
                <button type="button" className="secundario" aria-label="Abrir aplicativo Uber" onClick={() => setAppAberto("uber")}>
                  <span aria-hidden="true">🚗</span> Uber
                </button>
              </div>
            </section>
          ) : appAberto === "911" ? (
            <Emergencia911 campaignId={campaignId} characterId={characterId} aoVoltar={() => setAppAberto(null)} />
          ) : (
            <div>
              <div className="linha-entre">
                <h4>Uber</h4>
                <button type="button" className="secundario" onClick={() => setAppAberto(null)}>Voltar aos aplicativos</button>
              </div>
              <Corridas campaignId={campaignId} souMestre={souMestre} />
            </div>
          )}
        </div>
      )}

      {reciboCarregando && <p className="meta" role="status">Carregando recibo…</p>}
      {recibo && <Recibo pedido={recibo} nomeLoja={pedidos?.find((p) => p.id === recibo.id)?.shopName ?? lojas?.find((l) => l.id === recibo.shopId)?.name} aoFechar={fecharRecibo} />}
    </section>
  );
}

/** Vitrine de uma loja: ofertas com preço/estoque autoritativos do
 *  servidor; compra via checkout com requestId idempotente. */
function VitrineLoja({ loja, characterId, contas, carregarContas, aoVoltar, aoConcluido, aoErro }: {
  loja: LojaComercio;
  characterId: string;
  contas: ContaFinanceira[];
  carregarContas: () => Promise<ContaFinanceira[]>;
  aoVoltar: () => void;
  aoConcluido: (p: PedidoComercio) => void;
  aoErro: (m: string | null) => void;
}) {
  const [ofertaSel, setOfertaSel] = useState<OfertaComercio | null>(null);
  const [lojaAtual, setLojaAtual] = useState(loja);
  const [categoriaFiltro, setCategoriaFiltro] = useState("todas");
  const [contasCheckout, setContasCheckout] = useState(contas);
  const [carregandoContas, setCarregandoContas] = useState(false);
  const [ofertas, setOfertas] = useState<OfertaComercio[]>([]);
  const [categoriasServidor, setCategoriasServidor] = useState<string[]>([]);
  const [paginacao, setPaginacao] = useState({ total: 0, limite: 20, offset: 0, temMais: false });
  const [carregandoOfertas, setCarregandoOfertas] = useState(true);
  const [erroOfertas, setErroOfertas] = useState<string | null>(null);
  // Cada consulta invalida respostas anteriores (ex.: troca rápida de categoria).
  const ofertasGeracao = useRef(0);
  const checkoutGeracao = useRef(0);
  const lojaGeracao = useRef(0);
  const vitrineMontadaRef = useRef(false);

  const carregarOfertas = useCallback(async (offset = 0, anexar = false) => {
    const geracao = ++ofertasGeracao.current;
    setCarregandoOfertas(true);
    setErroOfertas(null);
    // Uma nova consulta de primeira página (por exemplo, outra categoria)
    // não pode continuar exibindo resultados da consulta anterior.
    if (offset === 0 && !anexar) {
      setOfertas([]);
      setPaginacao({ total: 0, limite: 20, offset: 0, temMais: false });
    }
    try {
      const r = await api.comercioOfertasLoja(loja.campaignId, characterId, loja.id, {
        categoria: categoriaFiltro === "todas" ? undefined : categoriaFiltro,
        limite: 20,
        offset,
      });
      if (geracao !== ofertasGeracao.current) return;
      setOfertas((atuais) => {
        if (!anexar) return r.ofertas;
        const idsExistentes = new Set(atuais.map((oferta) => oferta.id));
        return [...atuais, ...r.ofertas.filter((oferta) => !idsExistentes.has(oferta.id))];
      });
      setCategoriasServidor(r.categorias);
      setPaginacao(r.paginacao);
    } catch (e) {
      if (geracao === ofertasGeracao.current) {
        setErroOfertas(e instanceof Error ? e.message : "Não foi possível carregar as ofertas.");
      }
    } finally {
      if (geracao === ofertasGeracao.current) setCarregandoOfertas(false);
    }
  }, [loja.campaignId, loja.id, characterId, categoriaFiltro]);

  useEffect(() => {
    vitrineMontadaRef.current = true;
    void carregarOfertas(0, false);
    return () => {
      vitrineMontadaRef.current = false;
      ofertasGeracao.current += 1;
      checkoutGeracao.current += 1;
      lojaGeracao.current += 1;
    };
  }, [carregarOfertas]);

  const abrirCheckout = async (oferta: OfertaComercio) => {
    const geracao = ++checkoutGeracao.current;
    setCarregandoContas(true);
    aoErro(null);
    try {
      const disponiveis = await carregarContas();
      if (!vitrineMontadaRef.current || geracao !== checkoutGeracao.current) return;
      setContasCheckout(disponiveis);
      setOfertaSel(oferta);
    } catch (e) {
      if (vitrineMontadaRef.current && geracao === checkoutGeracao.current) {
        aoErro(e instanceof Error ? e.message : "Não foi possível carregar as contas de pagamento.");
      }
    } finally {
      if (vitrineMontadaRef.current && geracao === checkoutGeracao.current) {
        setCarregandoContas(false);
      }
    }
  };

  const recarregarLoja = useCallback(async () => {
    const geracao = ++lojaGeracao.current;
    try {
      const { loja: atual } = await api.comercioLoja(loja.campaignId, characterId, loja.id);
      if (!vitrineMontadaRef.current || geracao !== lojaGeracao.current) return;
      setLojaAtual(atual);
    } catch { /* mantém os dados já carregados */ }
    if (vitrineMontadaRef.current && geracao === lojaGeracao.current) {
      await carregarOfertas(0, false);
    }
  }, [loja.campaignId, loja.id, characterId, carregarOfertas]);

  if (ofertaSel) {
    return (
      <CheckoutOferta
        loja={lojaAtual}
        characterId={characterId}
        oferta={ofertaSel}
        contas={contasCheckout}
        aoVoltar={() => { checkoutGeracao.current += 1; setOfertaSel(null); }}
        aoConcluido={aoConcluido}
        aoPrecoMudou={async (precoAtual) => {
          setOfertaSel({ ...ofertaSel, priceCents: precoAtual });
          await recarregarLoja();
        }}
        aoErro={aoErro}
      />
    );
  }

  const categoriasOferta = Array.from(new Set([
    ...CATEGORIAS_PRODUTO_PADRAO,
    ...categoriasServidor,
  ])).sort((a, b) => a.localeCompare(b, "pt-BR"));

  return (
    <div>
      <div className="linha-entre">
        <h4>{lojaAtual.name}</h4>
        <span className={`badge ${lojaAtual.isOpen ? "badge-ativa" : "badge-bloqueada"}`}>{lojaAtual.isOpen ? "Aberta" : "Fechada"}</span>
      </div>
      {lojaAtual.description && <p className="meta">{lojaAtual.description}</p>}
      {!lojaAtual.isOpen && <p className="meta">Loja fechada — é possível consultar as ofertas, mas não comprar.</p>}
      <label>Categoria do produto
        <select aria-label="Filtrar produtos por categoria" value={categoriaFiltro} onChange={(e) => setCategoriaFiltro(e.target.value)}>
          <option value="todas">Todas as categorias</option>
          {categoriasOferta.map((c) => <option key={c} value={c}>{c}</option>)}
          <option value="__sem_categoria__">Sem categoria</option>
        </select>
      </label>
      {erroOfertas && (
        <div role="alert" className="estado-feedback estado-erro">
          <p>{erroOfertas}</p>
          <button type="button" className="secundario" onClick={() => void carregarOfertas(0, false)}>
            Tentar carregar ofertas novamente
          </button>
        </div>
      )}
      {carregandoOfertas ? (
        <p className="meta">Carregando ofertas…</p>
      ) : erroOfertas ? null : ofertas.length === 0 ? (
        <p className="meta">{categoriaFiltro === "todas"
          ? "Nenhuma oferta ativa nesta loja."
          : "Nenhum produto cadastrado nesta categoria."}</p>
      ) : (
        <ul className="lista-lojas">
          {ofertas.map((o) => (
            <li key={o.id} className="cartao cartao-campanha">
              <div className="linha-entre">
                <strong>{o.name}</strong>
                <strong>{fmtMoeda(o.priceCents, o.currency)}</strong>
              </div>
              {o.category && <span className="badge badge-npc">{o.category}</span>}
              {o.description && <p className="meta">{o.description}</p>}
              <p className="meta">
                {o.emEstoque
                  ? (o.stockQty === null ? "Em estoque" : `${o.stockQty} em estoque`)
                  : "Esgotado"}
              </p>
              <button
                className="secundario"
                disabled={!lojaAtual.isOpen || !o.emEstoque || carregandoContas}
                title={!lojaAtual.isOpen ? "Loja fechada" : !o.emEstoque ? "Oferta esgotada" : undefined}
                onClick={() => void abrirCheckout(o)}
              >{carregandoContas ? "Carregando contas…" : "Comprar"}</button>
            </li>
          ))}
        </ul>
      )}
      {paginacao.temMais && (
        <button className="secundario" disabled={carregandoOfertas}
          onClick={() => void carregarOfertas(paginacao.offset + paginacao.limite, true)}>
          {carregandoOfertas ? "Carregando…" : "Carregar mais produtos"}
        </button>
      )}
      <button className="secundario" onClick={aoVoltar}>Voltar às lojas</button>
    </div>
  );
}

/** Checkout LOJA-A: quantidade + conta de pagamento + confirmação.
 *  requestId gerado UMA vez por tentativa; 409 de preço abre
 *  reconfirmação com o valor autoritativo atual; timeout/rede preserva
 *  o requestId para verificação idempotente (nunca reenvia payload
 *  divergente nem gera requestId novo às cegas). */
function CheckoutOferta({ loja, characterId, oferta, contas, aoVoltar, aoConcluido, aoPrecoMudou, aoErro }: {
  loja: LojaComercio;
  characterId: string;
  oferta: OfertaComercio;
  contas: ContaFinanceira[];
  aoVoltar: () => void;
  aoConcluido: (p: PedidoComercio) => void;
  aoPrecoMudou: (precoAtualCents: number) => Promise<void>;
  aoErro: (m: string | null) => void;
}) {
  const [qty, setQty] = useState(1);
  const [accountId, setAccountId] = useState(contas[0]?.id ?? "");
  const [enviando, setEnviando] = useState(false);
  const [erroLocal, setErroLocal] = useState<string | null>(null);
  const [reconfirmar, setReconfirmar] = useState<{ antigo: number; atual: number } | null>(null);
  const [incerto, setIncerto] = useState<PedidoIncerto | null>(null);
  const requestIdRef = useRef<string | null>(null);

  const precoAtual = oferta.priceCents;
  const maxQty = oferta.stockQty ?? 999;
  const total = precoAtual * qty;

  const montarPayload = (requestId: string) => ({
    shopId: loja.id,
    accountId,
    items: [{ offerId: oferta.id, qty, expectedUnitCents: precoAtual }],
    requestId,
  });

  const codigoErro = (e: unknown) => (e instanceof ApiError ? e.message : "");

  const submit = async () => {
    if (enviando) return;
    if (!accountId) { setErroLocal("Escolha a conta de pagamento."); return; }
    if (!requestIdRef.current) requestIdRef.current = crypto.randomUUID();
    setEnviando(true);
    setErroLocal(null);
    aoErro(null);
    try {
      const r = await api.comercioComprar(characterId, montarPayload(requestIdRef.current));
      // sucesso (201 ou replay idempotente): o servidor já gravou o pedido
      const { pedido } = await api.comercioPedido(characterId, r.id)
        .catch(() => ({ pedido: null as PedidoComercio | null }));
      aoConcluido(pedido ?? {
        id: r.id, campaignId: loja.campaignId, shopId: loja.id, requestId: requestIdRef.current!,
        buyerCharacterId: characterId,
        items: (r.itens ?? [{ offerId: oferta.id, name: oferta.name, qty, unitCents: precoAtual }]),
        totalCents: r.totalCents ?? total, currency: oferta.currency,
        status: "concluido", moneyTransactionIds: [], data: {}, createdAt: new Date().toISOString(),
      });
    } catch (e) {
      const codigo = codigoErro(e);
      if (codigo === "preco_divergente") {
        const atual = (e as ApiError).detalhes && typeof (e as ApiError).detalhes === "object"
          ? ((e as ApiError).detalhes as { precoAtualCents?: number }).precoAtualCents
          : undefined;
        setReconfirmar({ antigo: precoAtual, atual: typeof atual === "number" ? atual : precoAtual });
        setIncerto(null);
      } else if (e instanceof ApiError && e.status > 0 && e.status < 500) {
        setErroLocal(ERRO_LABEL[codigo] ?? codigo ?? "Não foi possível concluir a compra.");
        setIncerto(null);
      } else {
        // Timeout/rede/5xx: resultado incerto — NUNCA reenviar cegamente.
        // O requestId fica retido; "Verificar resultado" repete o MESMO
        // payload+requestId (replay idempotente do servidor).
        setIncerto({
          payload: montarPayload(requestIdRef.current),
          rotulo: "Não foi possível confirmar o resultado da compra.",
        });
      }
    } finally {
      setEnviando(false);
    }
  };

  const verificarResultado = async () => {
    if (!incerto || enviando) return;
    setEnviando(true);
    try {
      const r = await api.comercioComprar(characterId, incerto.payload);
      const { pedido } = await api.comercioPedido(characterId, r.id)
        .catch(() => ({ pedido: null as PedidoComercio | null }));
      aoConcluido(pedido ?? {
        id: r.id, campaignId: loja.campaignId, shopId: loja.id, requestId: incerto.payload.requestId,
        buyerCharacterId: characterId,
        items: (r.itens ?? [{ offerId: oferta.id, name: oferta.name, qty, unitCents: precoAtual }]),
        totalCents: r.totalCents ?? total, currency: oferta.currency,
        status: "concluido", moneyTransactionIds: [], data: {}, createdAt: new Date().toISOString(),
      });
    } catch (e) {
      const codigo = codigoErro(e);
      if (e instanceof ApiError && e.status > 0 && e.status < 500) {
        setErroLocal(ERRO_LABEL[codigo] ?? codigo ?? "A operação não foi concluída.");
        setIncerto(null);
      } else {
        setErroLocal("Ainda sem confirmação — tente verificar novamente em instantes.");
      }
    } finally {
      setEnviando(false);
    }
  };

  const confirmarRepreco = async () => {
    if (!reconfirmar) return;
    await aoPrecoMudou(reconfirmar.atual);
    setReconfirmar(null);
    // nova tentativa = novo requestId (a anterior falhou sem efeitos)
    requestIdRef.current = null;
  };

  return (
    <div>
      <h4>Comprar: {oferta.name}</h4>
      <p className="meta">{loja.name} · {fmtMoeda(precoAtual, oferta.currency)} cada</p>
      {reconfirmar && (
        <div className="cartao cartao-destaque" role="alert">
          <p><strong>Preço atualizado pela loja.</strong></p>
          <p>
            Antes: <s>{fmtMoeda(reconfirmar.antigo, oferta.currency)}</s>{" "}
            Agora: <strong>{fmtMoeda(reconfirmar.atual, oferta.currency)}</strong>
          </p>
          <p className="meta">Confirme novamente para concluir com o preço atual.</p>
          <div className="linha">
            <button onClick={() => void confirmarRepreco()} disabled={enviando}>
              Confirmar por {fmtMoeda(reconfirmar.atual * qty, oferta.currency)}
            </button>
            <button className="secundario" onClick={() => setReconfirmar(null)}>Cancelar</button>
          </div>
        </div>
      )}
      {!reconfirmar && (
        <>
          <label>
            Quantidade
            <input
              type="number" min={1} max={maxQty} value={qty}
              onChange={(e) => setQty(Math.max(1, Math.min(maxQty, Number(e.target.value) || 1)))}
            />
          </label>
          <label>
            Conta de pagamento
            <select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">— escolha —</option>
              {contas.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.type}) — saldo {fmtMoeda(c.balanceCents, c.currency)}
                </option>
              ))}
            </select>
          </label>
          {contas.length === 0 && (
            <p className="meta">Nenhuma conta financeira — crie uma no painel Patrimônio &gt; Dinheiro.</p>
          )}
          <p><strong>Total: {fmtMoeda(total, oferta.currency)}</strong></p>
          {erroLocal && <p className="erro" role="alert">{erroLocal}</p>}
          {incerto && (
            <div className="cartao cartao-destaque" role="alert">
              <p>{incerto.rotulo}</p>
              <div className="linha">
                <button onClick={() => void verificarResultado()} disabled={enviando}>
                  {enviando ? "Verificando…" : "Verificar resultado"}
                </button>
                <button className="secundario" onClick={aoVoltar} disabled={enviando}>Voltar</button>
              </div>
            </div>
          )}
          {!incerto && (
            <div className="linha" aria-busy={enviando}>
              <button onClick={() => void submit()} disabled={enviando || !accountId || !loja.isOpen || !oferta.emEstoque}>
                {enviando ? "Processando…" : `Finalizar — ${fmtMoeda(total, oferta.currency)}`}
              </button>
              <button className="secundario" onClick={aoVoltar} disabled={enviando}>Voltar</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Recibo imutável da operação — foco vai ao recibo ao abrir (a11y WF-D). */
function Recibo({ pedido, nomeLoja, aoFechar }: { pedido: PedidoComercio; nomeLoja?: string; aoFechar: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  // A coluna direction é a fonte atual; data.direction e direcao mantêm
  // compatibilidade com recibos legados/respostas parcialmente projetadas.
  // Qualquer marcador explícito de LOJA-B deve preservar o rótulo da venda.
  const direcao = [pedido.direction, pedido.direcao, pedido.data?.direction]
    .some((valor) => valor === "venda_para_loja") ? "Venda para loja" : "Compra";
  return (
    <div className="cartao cartao-destaque" role="dialog" aria-modal="true" aria-label="Recibo da operação">
      <div ref={ref} tabIndex={-1}>
        <h4>Recibo — {direcao}</h4>
        <p className="meta">
          Pedido {pedido.id.slice(0, 8)} · {new Date(pedido.createdAt).toLocaleString("pt-BR")}
          {nomeLoja ? ` · ${nomeLoja}` : ""}
        </p>
        <ul>
          {pedido.items.map((i, idx) => (
            <li key={idx}>{i.qty}× {i.name} — {fmtMoeda(i.unitCents * i.qty, pedido.currency)}</li>
          ))}
        </ul>
        <p><strong>Total: {fmtMoeda(pedido.totalCents, pedido.currency)}</strong></p>
        <button className="secundario" onClick={aoFechar}>Fechar recibo</button>
      </div>
    </div>
  );
}

/** LOJA-B (WF-E): venda de item do inventário para uma loja — mora na
 *  Internet (comércio é operação financeira do módulo; o Equipamento/
 *  Armazém só exibe o item e aponta para cá). O valor exibido na
 *  confirmação vem do dado autoritativo do item (aquisicao.unitCents)
 *  e é enviado como expectedUnitCents — o servidor revalida e responde
 *  409 preco_divergente se mudou, exigindo reconfirmação. requestId
 *  único por tentativa; timeout/rede preserva o requestId para
 *  verificação idempotente. Lojas/contas chegam prontas do componente
 *  pai (gate de Internet já avaliado como elegível). */
function VendaParaLoja({ characterId, campaignId, item, equipado, lojas, contas, erroContas, aoRecarregarContas, temMaisLojas, carregandoMaisLojas, aoCarregarMaisLojas, aoFechar, aoConcluido, aoErro }: {
  characterId: string;
  campaignId: string;
  item: ItemInventario;
  equipado: boolean;
  lojas: LojaComercio[];
  contas: ContaFinanceira[];
  erroContas: string | null;
  aoRecarregarContas: () => void;
  temMaisLojas: boolean;
  carregandoMaisLojas: boolean;
  aoCarregarMaisLojas: () => void;
  aoFechar: () => void;
  aoConcluido: (p: PedidoComercio) => void;
  aoErro: (m: string | null) => void;
}) {
  const [shopId, setShopId] = useState("");
  const [qty, setQty] = useState(1);
  const [accountId, setAccountId] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erroLocal, setErroLocal] = useState<string | null>(null);
  const [reconfirmar, setReconfirmar] = useState<number | null>(null);
  const [incerto, setIncerto] = useState<{ payload: Parameters<typeof api.comercioVender>[1]; rotulo: string } | null>(null);
  const requestIdRef = useRef<string | null>(null);

  const precoUnit = precoUnitarioItem(item);
  const lojasAbertas = lojas.filter((l) => l.isOpen);
  const shopIdEfetivo = lojasAbertas.find((loja) => loja.id === shopId)?.id ?? lojasAbertas[0]?.id ?? "";
  const accountIdEfetivo = contas.find((conta) => conta.id === accountId)?.id ?? contas[0]?.id ?? "";
  const maxQty = Math.floor(item.quantity);
  const total = (precoUnit ?? 0) * qty;

  const montarPayload = (requestId: string, unitCents: number) => ({
    shopId: shopIdEfetivo, accountId: accountIdEfetivo,
    inventoryEntryId: item.id, qty,
    expectedUnitCents: unitCents,
    requestId,
  });

  const concluir = async (r: { id: string; replay?: boolean; totalCents?: number }, requestId: string, unitCents: number) => {
    const { pedido } = await api.comercioPedido(characterId, r.id)
      .catch(() => ({ pedido: null as PedidoComercio | null }));
    // Esta jornada é sempre LOJA-B. Reforça o discriminador após ler o
    // recibo persistido para que campos legados inconsistentes não o rotulem
    // como compra na apresentação.
    const reciboVenda = pedido ? {
      ...pedido,
      direction: "venda_para_loja",
      direcao: "venda_para_loja",
      data: { ...pedido.data, direction: "venda_para_loja" },
    } : {
      id: r.id, campaignId, shopId: shopIdEfetivo, requestId, buyerCharacterId: characterId,
      items: [{ inventoryEntryId: item.id, name: item.name, qty, unitCents }],
      totalCents: r.totalCents ?? total, currency: "BRL",
      status: "concluido", moneyTransactionIds: [], direction: "venda_para_loja", direcao: "venda_para_loja",
      data: { direction: "venda_para_loja" },
      createdAt: new Date().toISOString(),
    };
    aoConcluido(reciboVenda);
  };

  const submit = async (unitCents: number) => {
    if (enviando) return;
    if (!shopIdEfetivo) { setErroLocal("Escolha a loja compradora."); return; }
    if (!accountIdEfetivo) { setErroLocal("Escolha a conta que recebe o valor."); return; }
    if (!requestIdRef.current) requestIdRef.current = crypto.randomUUID();
    setEnviando(true);
    setErroLocal(null);
    aoErro(null);
    try {
      const r = await api.comercioVender(characterId, montarPayload(requestIdRef.current, unitCents));
      await concluir(r, requestIdRef.current, unitCents);
    } catch (e) {
      const codigo = e instanceof ApiError ? e.message : "";
      if (codigo === "preco_divergente") {
        const atual = e instanceof ApiError && e.detalhes && typeof e.detalhes === "object"
          ? (e.detalhes as { precoAtualCents?: number }).precoAtualCents
          : undefined;
        setReconfirmar(typeof atual === "number" ? atual : unitCents);
        setIncerto(null);
      } else if (e instanceof ApiError && e.status > 0 && e.status < 500) {
        setErroLocal(ERRO_LABEL[codigo] ?? codigo ?? "Não foi possível concluir a venda.");
        setIncerto(null);
      } else {
        setIncerto({
          payload: montarPayload(requestIdRef.current, unitCents),
          rotulo: "Não foi possível confirmar o resultado da venda.",
        });
      }
    } finally {
      setEnviando(false);
    }
  };

  const verificarResultado = async () => {
    if (!incerto || enviando) return;
    setEnviando(true);
    try {
      const r = await api.comercioVender(characterId, incerto.payload);
      const unit = incerto.payload.expectedUnitCents ?? precoUnit ?? 0;
      await concluir(r, incerto.payload.requestId, unit);
    } catch (e) {
      const codigo = e instanceof ApiError ? e.message : "";
      if (e instanceof ApiError && e.status > 0 && e.status < 500) {
        setErroLocal(ERRO_LABEL[codigo] ?? codigo ?? "A operação não foi concluída.");
        setIncerto(null);
      } else {
        setErroLocal("Ainda sem confirmação — tente verificar novamente em instantes.");
      }
    } finally {
      setEnviando(false);
    }
  };

  if (equipado) {
    return (
      <section className="cartao cartao-destaque">
        <h4>Vender para loja</h4>
        <p className="meta">Item equipado não pode ser vendido — desequipe-o antes.</p>
        <button className="secundario" onClick={aoFechar}>Fechar</button>
      </section>
    );
  }
  if (precoUnit === null) {
    return (
      <section className="cartao cartao-destaque">
        <h4>Vender para loja</h4>
        <p className="meta">Este item não tem valor registrado — a loja não pode cotar a recompra.</p>
        <button className="secundario" onClick={aoFechar}>Fechar</button>
      </section>
    );
  }

  return (
    <section className="cartao cartao-destaque" aria-label="Venda para loja">
      <h4>Vender para loja: {item.name}</h4>
      {reconfirmar !== null ? (
        <div role="alert">
          <p><strong>Valor atualizado.</strong> Confirme novamente com o novo valor.</p>
          <p>Novo valor unitário: <strong>{fmtMoeda(reconfirmar, "BRL")}</strong></p>
          <div className="linha">
            <button onClick={() => { const u = reconfirmar; setReconfirmar(null); requestIdRef.current = null; void submit(u); }} disabled={enviando}>
              Confirmar venda por {fmtMoeda(reconfirmar * qty, "BRL")}
            </button>
            <button className="secundario" onClick={() => setReconfirmar(null)}>Cancelar</button>
          </div>
        </div>
      ) : (
        <>
          {/* Confirmação explícita do valor antes do POST (WF-E / LB1) */}
          <div role="alertdialog" aria-label="Confirmar venda" aria-describedby="venda-resumo">
            <p id="venda-resumo">
              A loja oferece <strong>{fmtMoeda(precoUnit, "BRL")}</strong> por unidade de{" "}
              <strong>{item.name}</strong>. Você receberá o valor na sua conta e o item sairá do inventário.
            </p>
          </div>
          <label>
            Loja compradora
            <select value={shopIdEfetivo} onChange={(e) => setShopId(e.target.value)}>
              {lojasAbertas.length === 0 && <option value="">— nenhuma loja aberta —</option>}
              {lojasAbertas.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          {temMaisLojas && (
            <button type="button" className="secundario" disabled={carregandoMaisLojas}
              onClick={aoCarregarMaisLojas}>
              {carregandoMaisLojas ? "Carregando lojas…" : "Carregar mais lojas"}
            </button>
          )}
          <label>
            Quantidade (máx. {maxQty})
            <input type="number" min={1} max={maxQty} value={qty}
              onChange={(e) => setQty(Math.max(1, Math.min(maxQty, Number(e.target.value) || 1)))} />
          </label>
          <label>
            Conta que recebe
            <select value={accountIdEfetivo} onChange={(e) => setAccountId(e.target.value)}>
              <option value="">— escolha —</option>
              {contas.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({c.type}) — saldo {fmtMoeda(c.balanceCents, c.currency)}</option>
              ))}
            </select>
          </label>
          {erroContas ? (
            <div role="alert">
              <p className="erro">Não foi possível consultar suas contas: {erroContas}</p>
              <button type="button" className="secundario" onClick={aoRecarregarContas}>
                Tentar carregar contas novamente
              </button>
            </div>
          ) : contas.length === 0 ? (
            <p className="meta">Nenhuma conta financeira — crie uma no painel Patrimônio &gt; Dinheiro.</p>
          ) : null}
          <p><strong>Total estimado: {fmtMoeda(total, "BRL")}</strong> <span className="meta">(o servidor confirma o valor final)</span></p>
          {erroLocal && <p className="erro" role="alert">{erroLocal}</p>}
          {incerto && (
            <div className="cartao" role="alert">
              <p>{incerto.rotulo}</p>
              <div className="linha">
                <button onClick={() => void verificarResultado()} disabled={enviando}>
                  {enviando ? "Verificando…" : "Verificar resultado"}
                </button>
                <button className="secundario" onClick={aoFechar} disabled={enviando}>Fechar</button>
              </div>
            </div>
          )}
          {!incerto && (
            <div className="linha" aria-busy={enviando}>
              <button
                onClick={() => void submit(precoUnit)}
                disabled={enviando || !shopIdEfetivo || !accountIdEfetivo || lojasAbertas.length === 0}
              >
                {enviando ? "Processando…" : `Confirmar venda — ${fmtMoeda(total, "BRL")}`}
              </button>
              <button className="secundario" onClick={aoFechar} disabled={enviando}>Cancelar</button>
            </div>
          )}
        </>
      )}
    </section>
  );
}


/** Criação de loja — somente mestre; permissões são revalidadas no servidor. */
function CriarLojaForm({ campaignId, aoCancelar, aoCriada }: {
  campaignId: string; aoCancelar: () => void; aoCriada: () => void;
}) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("mercadoria");
  const [location, setLocation] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const criar = async () => {
    if (busy || !name.trim()) return;
    setBusy(true); setError(null);
    try {
      await api.criarLoja(campaignId, { name: name.trim(), category: category.trim() || undefined, location: location.trim() || undefined, description: description.trim() || undefined });
      aoCriada();
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível criar a loja."); }
    finally { setBusy(false); }
  };
  return (
    <div className="cartao">
      <label>Nome da loja<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></label>
      <label>Categoria<input value={category} onChange={(e) => setCategory(e.target.value)} maxLength={60} /></label>
      <label>Localização<input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={200} /></label>
      <label>Descrição<textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={2} /></label>
      {error && <p className="erro" role="alert">{error}</p>}
      <div className="linha">
        <button onClick={() => void criar()} disabled={busy || !name.trim()}>{busy ? "Criando…" : "Criar loja"}</button>
        <button className="secundario" onClick={aoCancelar} disabled={busy}>Cancelar</button>
      </div>
    </div>
  );
}

/** Edição de oferta, inclusive revenda recebida inativa pela LOJA-B. */
function OfertaGestao({ campaignId, shopId, oferta, aoSalvar }: {
  campaignId: string; shopId: string; oferta: OfertaComercio; aoSalvar: () => Promise<void>;
}) {
  const [name, setName] = useState(oferta.name);
  const [description, setDescription] = useState(oferta.description ?? "");
  const [category, setCategory] = useState(oferta.category ?? "");
  const [price, setPrice] = useState((oferta.priceCents / 100).toFixed(2));
  const [stock, setStock] = useState(oferta.stockQty === null ? "" : String(oferta.stockQty));
  const [active, setActive] = useState(oferta.isActive);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setName(oferta.name); setDescription(oferta.description ?? ""); setCategory(oferta.category ?? "");
    setPrice((oferta.priceCents / 100).toFixed(2));
    setStock(oferta.stockQty === null ? "" : String(oferta.stockQty));
    setActive(oferta.isActive);
  }, [oferta]);
  const salvar = async () => {
    const valor = Number(price.replace(",", "."));
    const quantidade = stock.trim() === "" ? null : Number(stock);
    if (busy || !name.trim() || !Number.isFinite(valor) || valor <= 0 ||
      (quantidade !== null && (!Number.isInteger(quantidade) || quantidade < 0))) {
      setError("Confira nome, preço positivo e estoque inteiro ou vazio para ilimitado."); return;
    }
    setBusy(true); setError(null);
    try {
      await api.atualizarOfertaLoja(campaignId, shopId, oferta.id, {
        name: name.trim(), category: category.trim() || null, description: description.trim(),
        priceCents: Math.round(valor * 100), currency: oferta.currency,
        stockQty: quantidade, isActive: active,
      });
      await aoSalvar();
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível salvar a oferta."); }
    finally { setBusy(false); }
  };
  return (
    <div className="cartao cartao-campanha">
      <div className="linha-entre">
        <strong>{oferta.isActive ? "Oferta publicada" : "Revenda pendente de revisão"}</strong>
        <label><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Publicada</label>
      </div>
      <label>Produto<input value={name} onChange={(e) => setName(e.target.value)} maxLength={160} /></label>
      <label>Categoria do produto<input value={category} onChange={(e) => setCategory(e.target.value)} maxLength={60} /></label>
      <label>Descrição<textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={2} /></label>
      <div className="linha">
        <label>Preço ({oferta.currency})<input type="number" min="0.01" step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        <label>Estoque (vazio = ilimitado)<input type="number" min="0" step="1" value={stock} onChange={(e) => setStock(e.target.value)} /></label>
      </div>
      {error && <p className="erro" role="alert">{error}</p>}
      <button onClick={() => void salvar()} disabled={busy}>{busy ? "Salvando…" : "Salvar oferta"}</button>
    </div>
  );
}

/** Administração usa as rotas e o ledger de loja já existentes; não cria saldo paralelo. */
function GestaoLoja({ loja: lojaInicial, campaignId, characterId, souMestre, aoVoltar, aoAtualizar }: {
  loja: LojaComercio; campaignId: string; characterId: string; souMestre: boolean;
  aoVoltar: () => void; aoAtualizar: () => Promise<void>;
}) {
  const [loja, setLoja] = useState(lojaInicial);
  const [name, setName] = useState(lojaInicial.name);
  const [category, setCategory] = useState(lojaInicial.category ?? "");
  const [location, setLocation] = useState(lojaInicial.location ?? "");
  const [description, setDescription] = useState(lojaInicial.description ?? "");
  const [ofertas, setOfertas] = useState<OfertaComercio[]>([]);
  const [paginacaoOfertas, setPaginacaoOfertas] = useState({ total: 0, limite: 20, offset: 0, temMais: false });
  const [carregandoOfertas, setCarregandoOfertas] = useState(false);
  const ofertasGestaoGeracao = useRef(0);
  const [accounts, setAccounts] = useState<ContaLoja[]>([]);
  const [catalog, setCatalog] = useState<Pick<ItemCatalogo, "id" | "name" | "category" | "description">[]>([]);
  const [catalogoSelecionado, setCatalogoSelecionado] = useState<Pick<ItemCatalogo, "id" | "name" | "category" | "description"> | null>(null);
  const [catalogoAberto, setCatalogoAberto] = useState(false);
  const [catalogoBusca, setCatalogoBusca] = useState("");
  const [catalogoCarregando, setCatalogoCarregando] = useState(false);
  const [catalogoErro, setCatalogoErro] = useState<string | null>(null);
  const [catalogoPaginacao, setCatalogoPaginacao] = useState({ limite: 30, offset: 0, temMais: false });
  const catalogoGeracao = useRef(0);
  const [members, setMembers] = useState<Membro[]>([]);
  const [membrosGestores, setMembrosGestores] = useState<Membro[]>([]);
  const [membrosBuscaAberta, setMembrosBuscaAberta] = useState(false);
  const [buscaMembros, setBuscaMembros] = useState("");
  const [paginacaoMembros, setPaginacaoMembros] = useState({ limite: 30, offset: 0, temMais: false });
  const [carregandoMembros, setCarregandoMembros] = useState(false);
  const [erroMembros, setErroMembros] = useState<string | null>(null);
  const membrosGeracao = useRef(0);
  const gestoresNomesGeracao = useRef(0);
  const gestaoMontadaRef = useRef(false);
  useEffect(() => {
    gestaoMontadaRef.current = true;
    return () => {
      gestaoMontadaRef.current = false;
      gestoresNomesGeracao.current += 1;
      catalogoGeracao.current += 1;
      membrosGeracao.current += 1;
    };
  }, []);
  const [membershipId, setMembershipId] = useState("");
  const [managerRole, setManagerRole] = useState<"gestor" | "proprietario">("gestor");
  const [accountName, setAccountName] = useState("Caixa da loja");
  const [accountBalance, setAccountBalance] = useState("0");
  const [accountType, setAccountType] = useState("especie");
  const [offerName, setOfferName] = useState("");
  const [offerCategory, setOfferCategory] = useState("");
  const [offerDescription, setOfferDescription] = useState("");
  const [offerPrice, setOfferPrice] = useState("");
  const [offerStock, setOfferStock] = useState("");
  const [offerTemplateId, setOfferTemplateId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const carregarOfertas = async (offset = 0, anexar = false) => {
    // Atualização da loja invalida qualquer página de uma lista anterior.
    const geracao = anexar ? ofertasGestaoGeracao.current : ++ofertasGestaoGeracao.current;
    setCarregandoOfertas(true);
    try {
      const r = await api.comercioOfertasLoja(campaignId, characterId, lojaInicial.id, {
        limite: 20, offset, incluirInativas: true,
      });
      if (geracao !== ofertasGestaoGeracao.current) return;
      setOfertas((atuais) => {
        if (!anexar) return r.ofertas;
        const ids = new Set(atuais.map((oferta) => oferta.id));
        return [...atuais, ...r.ofertas.filter((oferta) => !ids.has(oferta.id))];
      });
      setPaginacaoOfertas(r.paginacao);
    } catch (e) {
      if (geracao === ofertasGestaoGeracao.current) {
        setError(e instanceof Error ? e.message : "Não foi possível carregar as ofertas da loja.");
      }
    } finally {
      if (geracao === ofertasGestaoGeracao.current) setCarregandoOfertas(false);
    }
  };

  const carregarCatalogo = useCallback(async (offset = 0, anexar = false) => {
    const geracao = anexar ? catalogoGeracao.current : ++catalogoGeracao.current;
    setCatalogoCarregando(true);
    setCatalogoErro(null);
    try {
      const resposta = await api.buscarItensCatalogo(campaignId, {
        busca: catalogoBusca.trim() || undefined,
        limite: 30,
        offset,
      });
      if (geracao !== catalogoGeracao.current) return;
      setCatalog((atuais) => {
        if (!anexar) return resposta.itens;
        const ids = new Set(atuais.map((item) => item.id));
        return [...atuais, ...resposta.itens.filter((item) => !ids.has(item.id))];
      });
      setCatalogoPaginacao(resposta.paginacao);
    } catch (e) {
      if (geracao === catalogoGeracao.current) {
        setCatalogoErro(e instanceof Error ? e.message : "Não foi possível consultar o catálogo.");
      }
    } finally {
      if (geracao === catalogoGeracao.current) setCatalogoCarregando(false);
    }
  }, [campaignId, catalogoBusca]);

  useEffect(() => {
    if (!catalogoAberto) return;
    const temporizador = window.setTimeout(() => void carregarCatalogo(0, false), 200);
    return () => window.clearTimeout(temporizador);
  }, [catalogoAberto, catalogoBusca, carregarCatalogo]);

  const carregarMembros = useCallback(async (offset = 0, anexar = false) => {
    const geracao = anexar ? membrosGeracao.current : ++membrosGeracao.current;
    setCarregandoMembros(true);
    setErroMembros(null);
    try {
      const resposta = await api.buscarMembros(campaignId, {
        busca: buscaMembros.trim() || undefined,
        limite: 30,
        offset,
        somenteElegiveis: true,
      });
      if (geracao !== membrosGeracao.current) return;
      setMembers((atuais) => {
        if (!anexar) return resposta.membros;
        const ids = new Set(atuais.map((membro) => membro.membershipId));
        return [...atuais, ...resposta.membros.filter((membro) => !ids.has(membro.membershipId))];
      });
      setPaginacaoMembros(resposta.paginacao ?? { limite: 30, offset: 0, temMais: false });
    } catch (e) {
      if (geracao === membrosGeracao.current) {
        setErroMembros(e instanceof Error ? e.message : "Não foi possível consultar os participantes.");
      }
    } finally {
      if (geracao === membrosGeracao.current) setCarregandoMembros(false);
    }
  }, [campaignId, buscaMembros]);

  useEffect(() => {
    if (!membrosBuscaAberta) return;
    const temporizador = window.setTimeout(() => void carregarMembros(0, false), 250);
    return () => window.clearTimeout(temporizador);
  }, [membrosBuscaAberta, buscaMembros, carregarMembros]);

  const carregarNomesGestores = useCallback(async (ids: string[]) => {
    if (!gestaoMontadaRef.current) return;
    const geracao = ++gestoresNomesGeracao.current;
    const unicos = [...new Set(ids)].filter(Boolean);
    if (!unicos.length) {
      if (gestaoMontadaRef.current && geracao === gestoresNomesGeracao.current) setMembrosGestores([]);
      return;
    }
    try {
      const respostas = await Promise.all(
        Array.from({ length: Math.ceil(unicos.length / 100) }, (_, i) =>
          api.buscarMembros(campaignId, { ids: unicos.slice(i * 100, (i + 1) * 100) }),
        ),
      );
      if (!gestaoMontadaRef.current || geracao !== gestoresNomesGeracao.current) return;
      setMembrosGestores(respostas.flatMap((resposta) => resposta.membros));
    } catch {
      // A gestão continua funcional mesmo quando a etiqueta nominal falha;
      // o membershipId segue disponível para identificar o vínculo.
      if (gestaoMontadaRef.current && geracao === gestoresNomesGeracao.current) {
        setMembrosGestores([]);
      }
    }
  }, [campaignId]);

  const atualizar = async () => {
    try {
      const [{ loja: atual }, { contas }] = await Promise.all([
        api.comercioLoja(campaignId, characterId, lojaInicial.id),
        api.listarContasLoja(campaignId, lojaInicial.id),
      ]);
      await carregarOfertas(0, false);
      if (atual) {
        setLoja(atual); setName(atual.name); setCategory(atual.category ?? "");
        setLocation(atual.location ?? ""); setDescription(atual.description ?? "");
        if (souMestre) await carregarNomesGestores((atual.gestores ?? []).map((gestor) => gestor.membershipId));
      }
      setAccounts(contas);
      await aoAtualizar();
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível atualizar a gestão."); }
  };

  useEffect(() => {
    let ativo = true;
    const geracao = ++ofertasGestaoGeracao.current;
    void Promise.all([
      api.listarContasLoja(campaignId, lojaInicial.id).then((r) => { if (ativo) setAccounts(r.contas); }),
      api.comercioOfertasLoja(campaignId, characterId, lojaInicial.id, { limite: 20, offset: 0, incluirInativas: true })
        .then((r) => {
          if (ativo && geracao === ofertasGestaoGeracao.current) {
            setOfertas(r.ofertas);
            setPaginacaoOfertas(r.paginacao);
          }
        }),
      souMestre ? carregarNomesGestores((lojaInicial.gestores ?? []).map((gestor) => gestor.membershipId)) : Promise.resolve(),
    ]).catch((e) => { if (ativo) setError(e instanceof Error ? e.message : "Não foi possível carregar a gestão."); });
    return () => {
      ativo = false;
      if (ofertasGestaoGeracao.current === geracao) ofertasGestaoGeracao.current += 1;
    };
  }, [campaignId, characterId, lojaInicial.id, souMestre, carregarNomesGestores]);

  const salvarLoja = async () => {
    if (busy || !name.trim()) return;
    setBusy(true); setError(null);
    try {
      await api.atualizarLoja(campaignId, loja.id, { name: name.trim(), category: category.trim(), location: location.trim(), description: description.trim() });
      await atualizar();
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível salvar a loja."); }
    finally { setBusy(false); }
  };
  const alterarEstado = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await api.atualizarLoja(campaignId, loja.id, { isOpen: !loja.isOpen }); await atualizar(); }
    catch (e) { setError(e instanceof Error ? e.message : "Não foi possível alterar o estado da loja."); }
    finally { setBusy(false); }
  };
  const criarOferta = async () => {
    const valor = Number(offerPrice.replace(",", "."));
    const quantidade = offerStock.trim() === "" ? null : Number(offerStock);
    if (busy || !offerName.trim() || !Number.isFinite(valor) || valor <= 0 ||
      (quantidade !== null && (!Number.isInteger(quantidade) || quantidade < 0))) {
      setError("Confira nome, preço positivo e estoque inteiro ou vazio para ilimitado."); return;
    }
    setBusy(true); setError(null);
    try {
      await api.criarOfertaLoja(campaignId, loja.id, {
        name: offerName.trim(), category: offerCategory.trim() || null,
        description: offerDescription.trim() || undefined,
        priceCents: Math.round(valor * 100), currency: "BRL", stockQty: quantidade,
        itemTemplateId: offerTemplateId || undefined,
      });
      setOfferName(""); setOfferCategory(""); setOfferDescription(""); setOfferPrice(""); setOfferStock("");
      setOfferTemplateId(""); setCatalogoSelecionado(null); setCatalogoBusca(""); setCatalogoAberto(false);
      await atualizar();
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível criar a oferta."); }
    finally { setBusy(false); }
  };
  const criarConta = async () => {
    const saldo = Number(accountBalance.replace(",", "."));
    if (busy || !accountName.trim() || !Number.isFinite(saldo)) { setError("Informe nome e saldo inicial válido."); return; }
    setBusy(true); setError(null);
    try {
      const temCaixaAtual = accounts.some((a) => (a.data as Record<string, unknown>)?.papel === "caixa");
      await api.criarContaLoja(campaignId, loja.id, {
        type: accountType, name: accountName.trim(), balanceReais: saldo,
        papel: temCaixaAtual ? "reserva" : "caixa",
      });
      setAccountName(temCaixaAtual ? "Reserva da loja" : "Caixa da loja"); setAccountBalance("0");
      await atualizar();
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível criar a conta da loja."); }
    finally { setBusy(false); }
  };
  const adicionarGestor = async () => {
    if (busy || !membershipId) return;
    setBusy(true); setError(null);
    try { await api.adicionarGestorLoja(campaignId, loja.id, { membershipId, role: managerRole }); setMembershipId(""); await atualizar(); }
    catch (e) { setError(e instanceof Error ? e.message : "Não foi possível vincular o gestor."); }
    finally { setBusy(false); }
  };
  const removerGestor = async (managerId: string) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await api.removerGestorLoja(campaignId, loja.id, managerId); await atualizar(); }
    catch (e) { setError(e instanceof Error ? e.message : "Não foi possível remover o gestor."); }
    finally { setBusy(false); }
  };

  const gestores = loja.gestores ?? [];
  const membrosDisponiveis = members.filter((m) => m.status === "ativo" && m.role !== "mestre"
    && !gestores.some((g) => g.membershipId === m.membershipId));
  const membroSelecionado = [...members, ...membrosGestores].find((m) => m.membershipId === membershipId);
  const temCaixa = accounts.some((a) => (a.data as Record<string, unknown>)?.papel === "caixa");

  return (
    <div>
      <div className="linha-entre">
        <h3>Gerenciar: {loja.name}</h3>
        <button className="secundario" onClick={aoVoltar}>Voltar às lojas</button>
      </div>
      <div className="cartao cartao-campanha">
        <h4>Dados da loja</h4>
        <label>Nome<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></label>
        <label>Categoria<input value={category} onChange={(e) => setCategory(e.target.value)} maxLength={60} /></label>
        <label>Localização<input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={200} /></label>
        <label>Descrição<textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={2000} rows={2} /></label>
        <div className="linha">
          <button onClick={() => void salvarLoja()} disabled={busy || !name.trim()}>Salvar dados</button>
          <button className="secundario" onClick={() => void alterarEstado()} disabled={busy}>{loja.isOpen ? "Fechar loja" : "Abrir loja"}</button>
        </div>
      </div>
      <div className="cartao cartao-campanha">
        <h4>Caixa e contas da loja</h4>
        {accounts.length === 0 ? <p className="meta">Nenhuma conta criada.</p> : (
          <ul>{accounts.map((a) => <li key={a.id}><strong>{a.name}</strong> · {a.type} · {a.currency} {(a.balanceCents / 100).toFixed(2)} · {String((a.data as Record<string, unknown>)?.papel ?? "conta")}</li>)}</ul>
        )}
        <div className="linha">
          <label>Nome da conta<input value={accountName} onChange={(e) => setAccountName(e.target.value)} maxLength={120} /></label>
          <label>Tipo<select value={accountType} onChange={(e) => setAccountType(e.target.value)}>
            <option value="especie">Dinheiro</option><option value="banco">Banco</option><option value="pix">PIX</option><option value="outro">Outro</option>
          </select></label>
          <label>Saldo inicial (R$)<input type="number" step="0.01" value={accountBalance} onChange={(e) => setAccountBalance(e.target.value)} /></label>
        </div>
        <button onClick={() => void criarConta()} disabled={busy || !accountName.trim()}>{temCaixa ? "Adicionar conta reserva" : "Criar caixa da loja"}</button>
        <p className="meta">O saldo inicial é registrado no histórico financeiro da loja.</p>
      </div>
      <div className="cartao cartao-campanha">
        <h4>Catálogo e estoque</h4>
        {!catalogoAberto ? (
          <button type="button" className="secundario" onClick={() => setCatalogoAberto(true)} disabled={busy}>
            Buscar item no catálogo (opcional)
          </button>
        ) : (
          <div className="cartao">
            <label>Buscar item existente
              <input
                aria-label="Buscar item no catálogo"
                value={catalogoBusca}
                onChange={(e) => {
                  // Invalida imediatamente qualquer consulta da busca anterior.
                  // A próxima consulta só começa após o debounce do useEffect.
                  catalogoGeracao.current += 1;
                  setCatalogoCarregando(false);
                  setCatalogoErro(null);
                  setCatalog([]);
                  setCatalogoPaginacao({ limite: 30, offset: 0, temMais: false });
                  setCatalogoBusca(e.target.value);
                }}
                maxLength={120}
                placeholder="Nome ou categoria do item"
              />
            </label>
            <label>Vincular item do catálogo (opcional)
              <select value={offerTemplateId} onChange={(e) => {
                const id = e.target.value;
                setOfferTemplateId(id);
                if (!id) { setCatalogoSelecionado(null); return; }
                const item = catalog.find((x) => x.id === id)
                  ?? (catalogoSelecionado?.id === id ? catalogoSelecionado : null);
                if (item) {
                  setCatalogoSelecionado(item);
                  setOfferName(item.name);
                  setOfferCategory(item.category ?? "");
                  setOfferDescription(item.description ?? "");
                }
              }}>
                <option value="">Item livre — sem vínculo com catálogo</option>
                {catalogoSelecionado && !catalog.some((item) => item.id === catalogoSelecionado.id) && (
                  <option value={catalogoSelecionado.id}>{catalogoSelecionado.name}</option>
                )}
                {catalog.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            {catalogoCarregando && <p className="meta" role="status">Consultando catálogo…</p>}
            {catalogoErro && (
              <div role="alert" className="estado-feedback estado-erro">
                <p>{catalogoErro}</p>
                <button type="button" className="secundario" onClick={() => void carregarCatalogo()}>
                  Tentar novamente
                </button>
              </div>
            )}
            {!catalogoCarregando && catalogoBusca.trim() && catalog.length === 0 && !catalogoErro && (
              <p className="meta">Nenhum item encontrado para essa busca.</p>
            )}
            {catalogoPaginacao.temMais && (
              <button type="button" className="secundario" disabled={catalogoCarregando}
                onClick={() => void carregarCatalogo(catalogoPaginacao.offset + catalogoPaginacao.limite, true)}>
                {catalogoCarregando ? "Carregando…" : "Carregar mais itens"}
              </button>
            )}
            <button type="button" className="secundario" onClick={() => setCatalogoAberto(false)}>
              Fechar busca do catálogo
            </button>
          </div>
        )}
        <label>Nome da oferta<input value={offerName} onChange={(e) => setOfferName(e.target.value)} maxLength={160} /></label>
        <label>Categoria do produto<input value={offerCategory} onChange={(e) => setOfferCategory(e.target.value)} maxLength={60} list="categorias-itens-loja" /></label>
        <datalist id="categorias-itens-loja">
          {CATEGORIAS_PRODUTO_PADRAO.map((c) => <option key={c} value={c} />)}
          {Array.from(new Set(catalog.map((item) => item.category?.trim()).filter((c): c is string => !!c)))
            .filter((c) => !CATEGORIAS_PRODUTO_PADRAO.includes(c)).map((c) => <option key={c} value={c} />)}
        </datalist>
        <label>Descrição<textarea value={offerDescription} onChange={(e) => setOfferDescription(e.target.value)} maxLength={2000} rows={2} /></label>
        <div className="linha">
          <label>Preço (R$)<input type="number" min="0.01" step="0.01" value={offerPrice} onChange={(e) => setOfferPrice(e.target.value)} /></label>
          <label>Estoque (vazio = ilimitado)<input type="number" min="0" step="1" value={offerStock} onChange={(e) => setOfferStock(e.target.value)} /></label>
        </div>
        <button onClick={() => void criarOferta()} disabled={busy || !offerName.trim()}>Publicar oferta</button>
        <div className="cartao">
          <strong>Ofertas desta loja</strong>
          {ofertas.length === 0 ? <p className="meta">Nenhuma oferta cadastrada.</p> : (
            ofertas.map((oferta) => <OfertaGestao key={oferta.id} campaignId={campaignId} shopId={loja.id} oferta={oferta} aoSalvar={atualizar} />)
          )}
          {paginacaoOfertas.temMais && (
            <button className="secundario" disabled={carregandoOfertas}
              onClick={() => void carregarOfertas(paginacaoOfertas.offset + paginacaoOfertas.limite, true)}>
              {carregandoOfertas ? "Carregando…" : "Carregar mais ofertas"}
            </button>
          )}
        </div>
      </div>
      {souMestre && (
        <div className="cartao cartao-campanha">
          <h4>Responsáveis pela loja</h4>
          {gestores.length === 0 ? <p className="meta">Nenhum responsável vinculado.</p> : (
            <ul>{gestores.map((g) => {
              const m = membrosGestores.find((x) => x.membershipId === g.membershipId);
              return <li key={g.id} className="linha-entre"><span>{m?.displayName || m?.username || g.membershipId} · {g.role}</span><button className="secundario" onClick={() => void removerGestor(g.id)} disabled={busy}>Remover</button></li>;
            })}</ul>
          )}
          {!membrosBuscaAberta ? (
            <button type="button" className="secundario" onClick={() => setMembrosBuscaAberta(true)} disabled={busy}>
              Buscar participante para adicionar
            </button>
          ) : (
            <div className="cartao">
              <label>Buscar participante
                <input value={buscaMembros} onChange={(e) => {
                  // Não permita que resposta de uma busca anterior apareça
                  // ou seja selecionada durante a janela do debounce.
                  membrosGeracao.current += 1;
                  setCarregandoMembros(false);
                  setErroMembros(null);
                  setMembers([]);
                  setPaginacaoMembros({ limite: 30, offset: 0, temMais: false });
                  setMembershipId("");
                  setBuscaMembros(e.target.value);
                }}
                  maxLength={120} placeholder="Nome ou usuário" aria-label="Buscar participante da campanha" />
              </label>
              <div className="linha">
                <label>Jogador<select value={membershipId} onChange={(e) => setMembershipId(e.target.value)}>
                  <option value="">Selecionar membro ativo</option>
                  {membroSelecionado && !membrosDisponiveis.some((m) => m.membershipId === membroSelecionado.membershipId) && (
                    <option value={membroSelecionado.membershipId}>{membroSelecionado.displayName || membroSelecionado.username}</option>
                  )}
                  {membrosDisponiveis.map((m) => <option key={m.membershipId} value={m.membershipId}>{m.displayName || m.username}</option>)}
                </select></label>
                <label>Função<select value={managerRole} onChange={(e) => setManagerRole(e.target.value as "gestor" | "proprietario")}>
                  <option value="gestor">Gestor</option><option value="proprietario">Proprietário</option>
                </select></label>
                <button onClick={() => void adicionarGestor()} disabled={busy || !membershipId}>Vincular responsável</button>
              </div>
              {carregandoMembros && <p className="meta" role="status">Buscando participantes…</p>}
              {erroMembros && (
                <div role="alert" className="estado-feedback estado-erro">
                  <p>{erroMembros}</p>
                  <button type="button" className="secundario" onClick={() => void carregarMembros()}>
                    Tentar novamente
                  </button>
                </div>
              )}
              {!carregandoMembros && buscaMembros.trim() && membrosDisponiveis.length === 0 && !erroMembros && (
                <p className="meta">Nenhum participante disponível encontrado.</p>
              )}
              {paginacaoMembros.temMais && (
                <button type="button" className="secundario" disabled={carregandoMembros}
                  onClick={() => void carregarMembros(paginacaoMembros.offset + paginacaoMembros.limite, true)}>
                  {carregandoMembros ? "Carregando…" : "Carregar mais participantes"}
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {error && <p className="erro" role="alert">{error}</p>}
    </div>
  );
}
