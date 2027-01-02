import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { AuthProvider, useAuth } from "./auth";
import { api, type ConviteGuildaPreview, type HealthStatus } from "./api";
import Login from "./paginas/Login";
import { ProvedorNotificacoes, useNotificar } from "./Notificacoes";
import { getSocket } from "./socket";
import IconeInterface, { type NomeIconeInterface } from "./IconeInterface";
import { aplicarPreferenciasVisuais, limparPreferenciasVisuais, preferenciasVisuaisDe } from "./visualUsuario";
import type { NavegacaoCampanha } from "./paginas/Campanha";

// Telas secundárias são carregadas sob demanda para reduzir o JavaScript
// necessário no primeiro acesso. O estado e a navegação continuam no Shell.
const Admin = lazy(() => import("./paginas/Admin"));
const Conta = lazy(() => import("./paginas/Conta"));
const Campanhas = lazy(() => import("./paginas/Campanhas"));
const Campanha = lazy(() => import("./paginas/Campanha"));
const Convite = lazy(() => import("./paginas/Convite"));
const ConviteCadastro = lazy(() => import("./paginas/ConviteCadastro"));
const Acervo = lazy(() => import("./paginas/Acervo"));
const Guildas = lazy(() => import("./paginas/Guildas"));
const Novidades = lazy(() => import("./paginas/Novidades"));
type Aba = "painel" | "campanhas" | "acervo" | "novidades" | "guildas" | "admin" | "conta";

/** Protótipo #132 — ordem fixa da nav primária (spec TG 7271393350 §1). */
const NAV_PRIMARIA: { id: Aba; rotulo: string; icone: NomeIconeInterface }[] = [
  { id: "painel", rotulo: "Painel", icone: "painel" },
  { id: "campanhas", rotulo: "Campanhas", icone: "campanhas" },
  { id: "acervo", rotulo: "Acervo", icone: "acervo" },
  { id: "novidades", rotulo: "Novidades", icone: "novidades" },
  { id: "guildas", rotulo: "Guildas", icone: "guildas" },
];

type ItemCategoriaCampanha = { id: string; rotulo: string; icone: NomeIconeInterface };
type CategoriaCampanha = {
  id: string;
  rotulo: string;
  icone: NomeIconeInterface;
  itens: ItemCategoriaCampanha[];
};

const GRUPOS_CAMPANHA: {
  id: string;
  rotulo: string;
  icone: NomeIconeInterface;
  ids: string[];
}[] = [
  { id: "jogo", rotulo: "Jogo", icone: "mesa", ids: ["mesa", "diario", "historico"] },
  { id: "campanha", rotulo: "Campanha", icone: "campanhas", ids: ["info", "arquivos"] },
  { id: "personagens", rotulo: "Personagens", icone: "personagens", ids: ["personagens", "fichas", "xp"] },
  { id: "mundo", rotulo: "Mundo", icone: "territorio", ids: ["orgaos", "territorio", "lugares", "mapa"] },
  { id: "atividades", rotulo: "Atividades", icone: "trabalho", ids: ["trabalho"] },
  { id: "gestao", rotulo: "Gestão", icone: "admin", ids: ["regras", "participantes", "convites", "instalacoes"] },
];

/**
 * Agrupa somente as abas que a própria Campanha publicou para o papel atual.
 * IDs novos não desaparecem: entram automaticamente em "Outros" até serem
 * classificados em um grupo explícito.
 */
function agruparAbasCampanha(abas: ItemCategoriaCampanha[]): CategoriaCampanha[] {
  const classificadas = new Set<string>();
  const grupos = GRUPOS_CAMPANHA.map((grupo) => {
    const itens = abas.filter((aba) => grupo.ids.includes(aba.id));
    // Ordenar itens conforme a ordem definida no grupo
    itens.sort((a, b) => grupo.ids.indexOf(a.id) - grupo.ids.indexOf(b.id));
    for (const item of itens) classificadas.add(item.id);
    return { id: grupo.id, rotulo: grupo.rotulo, icone: grupo.icone, itens };
  }).filter((grupo) => grupo.itens.length > 0);

  const outras = abas.filter((aba) => !classificadas.has(aba.id));
  if (outras.length > 0) {
    grupos.push({ id: "outros", rotulo: "Outros", icone: "campanhas", itens: outras });
  }
  return grupos;
}

/**
 * Usa o rótulo como alvo de rolagem quando ele está realmente visível.
 * No mobile, o texto do botão "Voltar às campanhas" é reduzido a 1×1px
 * por acessibilidade visual; nesse caso, o próprio botão/ícone é o alvo.
 */
function alvoVisualNav(botao: HTMLButtonElement): HTMLElement {
  const rotulo = botao.querySelector<HTMLElement>("span:not(.contador-nao-lidas)");
  if (!rotulo) return botao;
  const estilo = window.getComputedStyle(rotulo);
  const retangulo = rotulo.getBoundingClientRect();
  if (
    estilo.display === "none" ||
    estilo.visibility === "hidden" ||
    retangulo.width <= 1 ||
    retangulo.height <= 1
  ) {
    return botao;
  }
  return rotulo;
}

/** Botão "Menu" do topo no mobile (≤640px) — abre o painel com toda a nav. */

function Painel() {
  const { estado } = useAuth();
  const usuario = estado.status === "autenticado" ? estado.usuario : null;
  const [info, setInfo] = useState<HealthStatus | null>(null);
  const [online, setOnline] = useState(false);

  useEffect(() => {
    let ativo = true;
    const checar = async () => {
      try {
        const dados = await api.health();
        if (!ativo) return;
        setInfo(dados);
        setOnline(true);
      } catch {
        if (ativo) setOnline(false);
      }
    };
    void checar();
    const intervalo = setInterval(checar, 10_000);
    return () => {
      ativo = false;
      clearInterval(intervalo);
    };
  }, []);

  return (
    <>
      <section className="cartao">
        <h2>Olá{usuario?.displayName ? `, ${usuario.displayName}` : usuario ? `, ${usuario.username}` : ""}</h2>
        <p>
          {online ? "● Servidor online" : "○ Servidor offline"}
          {info ? ` — ${info.servico}` : ""}
        </p>
      </section>
      <section className="cartao">
        <h2>O que já está no ar</h2>
        <p>
          Campanhas com convites e papéis, fichas personalizáveis por sistema de
          regras, mesa em tempo real com chat e dados D4–D20, desafios do mestre,
          diário, histórico com restauração, biblioteca de arquivos e financeiro
          da campanha — tudo persistente e sincronizado.
        </p>
      </section>
    </>
  );
}

/** Gatilho de diagnóstico: `/?__erro=1` força erro de renderização para testar o ErrorBoundary. */
function ErroProposital(): never {
  throw new Error("erro de renderização proposital (diagnóstico)");
}

/** Tela de aceite de convite interno de guilda (/?conviteGuilda=...). */
function AceiteConviteGuilda({ codigo, aoConcluir, aoSair }: { codigo: string; aoConcluir: () => void; aoSair: () => void }) {
  const [preview, setPreview] = useState<ConviteGuildaPreview | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aceitando, setAceitando] = useState(false);
  const [resultado, setResultado] = useState<string | null>(null);
  const aceitou = useRef(false);

  useEffect(() => {
    let ativo = true;
    api.obterConviteGuilda(codigo)
      .then((r) => { if (ativo) setPreview(r.convite); })
      .catch((e) => { if (ativo) setErro(e instanceof Error ? e.message : "Convite inválido"); });
    return () => { ativo = false; };
  }, [codigo]);

  const aceitar = async () => {
    // nunca aceitar automaticamente nem em cliques repetidos
    if (aceitando || aceitou.current) return;
    aceitou.current = true;
    setAceitando(true);
    setErro(null);
    try {
      const r = await api.aceitarConviteGuilda(codigo);
      setResultado(`Você entrou na guilda como ${r.papel === "gm" ? "GM" : "membro"}.`);
      setTimeout(aoConcluir, 1200);
    } catch (e) {
      aceitou.current = false;
      setErro(e instanceof Error ? e.message : "Erro ao aceitar convite");
    } finally {
      setAceitando(false);
    }
  };

  const invalido = erro && !preview;
  return (
    <main className="container container-estreito">
      <h1>Convite de guilda</h1>
      {invalido && (
        <section className="cartao">
          <p className="erro">{erro}</p>
          <button className="secundario" onClick={aoSair}>Ir para o painel</button>
        </section>
      )}
      {!erro && !preview && <section className="cartao"><p>Verificando convite…</p></section>}
      {preview && !resultado && (
        <section className="cartao">
          <h2>{preview.guilda.nome}</h2>
          <p className="meta">
            Convite para entrar como <strong>membro</strong>
            {preview.usosRestantes >= 0 ? ` · ${preview.usosRestantes} uso${preview.usosRestantes === 1 ? "" : "s"} restante${preview.usosRestantes === 1 ? "" : "s"}` : ""}
            {` · válido até ${new Date(preview.expiraEm).toLocaleString("pt-BR")}`}
          </p>
          {preview.status !== "ativo" && <p className="erro">Este convite está {preview.status}.</p>}
          {erro && <p className="erro">{erro}</p>}
          <div className="linha">
            {preview.status === "ativo" ? (
              <button onClick={() => void aceitar()} disabled={aceitando}>
                {aceitando ? "Entrando…" : "Aceitar convite"}
              </button>
            ) : null}
            <button className="secundario" onClick={aoSair}>Ir para o painel</button>
          </div>
        </section>
      )}
      {resultado && (
        <section className="cartao">
          <p className="online">{resultado}</p>
        </section>
      )}
    </main>
  );
}

function Shell() {
  const { estado, sair } = useAuth();
  const [aba, setAba] = useState<Aba>("painel");
  const [campanhaAberta, setCampanhaAberta] = useState<string | null>(null);
  const [navegacaoCampanha, setNavegacaoCampanha] = useState<NavegacaoCampanha | null>(null);
  const [categoriaAberta, setCategoriaAberta] = useState<string | null>(null);
  const focoAbaPendenteRef = useRef<string | null>(null);
  const topoNavShellRef = useRef<HTMLDivElement>(null);
  const topoNavRef = useRef<HTMLElement>(null);
  const [rolagemNav, setRolagemNav] = useState({ overflow: false, esquerda: false, direita: false });
  const publicarNavegacaoCampanha = useCallback((navegacao: NavegacaoCampanha | null) => {
    setNavegacaoCampanha(navegacao);
  }, []);
  const [naoLidas, setNaoLidas] = useState(0);
  // Incrementa a cada novidade:publicada — sinal para a aba Novidades
  // recarregar a lista sem sair da tela.
  const [novidadesVersao, setNovidadesVersao] = useState(0);
  const usuario = estado.status === "autenticado" ? estado.usuario : null;
  const ehConvite = window.location.pathname.startsWith("/convite");
  const forcarErro = new URLSearchParams(window.location.search).has("__erro");
  // Convite interno de guilda (/?conviteGuilda=...): o código opaco fica
  // na URL durante o login e só vira aceite após autenticação + clique
  // explícito — nunca é consumido pela simples visualização.
  const [codigoConviteGuilda, setCodigoConviteGuilda] = useState(() =>
    new URLSearchParams(window.location.search).get("conviteGuilda"));
  const limparConviteGuilda = useCallback(() => {
    window.history.replaceState({}, "", "/");
    setCodigoConviteGuilda(null);
  }, []);

  // Contador de novidades não lidas — uma consulta ao entrar/autenticar e
  // sob demanda após leituras (sem polling).
  const atualizarNaoLidas = useCallback(() => {
    api.novidadesNaoLidas()
      .then((r) => setNaoLidas(r.naoLidas))
      .catch(() => setNaoLidas(0));
  }, []);

  useEffect(() => {
    if (estado.status === "autenticado") atualizarNaoLidas();
    else setNaoLidas(0);
  }, [estado.status, atualizarNaoLidas]);

  // Preferências visuais da conta (Issue #132): aplica os tokens salvos
  // no <html> a cada mudança de sessão/usuário; no logout, limpa os
  // overrides para não vazar o tema de um usuário para outro.
  useEffect(() => {
    if (estado.status === "autenticado") {
      aplicarPreferenciasVisuais(preferenciasVisuaisDe(estado.usuario.preferences?.visual));
    } else if (estado.status === "anonimo") {
      limparPreferenciasVisuais();
    }
  }, [estado]);

  // Tempo real: toast + reconciliação do contador a cada publicação.
  // O contador é sempre reconsultado no servidor (novidadesNaoLidas) —
  // nunca incrementado localmente — e deduplicado por id:revisão.
  const { notificar } = useNotificar();
  useEffect(() => {
    if (estado.status !== "autenticado") return;
    const vistos = new Set<string>();
    const s = getSocket();
    const aoPublicar = (n: { id: string; titulo: string; revisao: string }) => {
      const chave = `${n.id}:${n.revisao}`;
      if (vistos.has(chave)) return;
      vistos.add(chave);
      // A deduplicação id:revisão acima é a autoridade deste evento;
      // não reaplicar a janela global baseada apenas no texto do toast.
      notificar(`Nova publicação: ${n.titulo}`, "info", { deduplicar: false });
      atualizarNaoLidas();
      setNovidadesVersao((v) => v + 1);
    };
    const aoConectar = () => atualizarNaoLidas();
    s.on("novidade:publicada", aoPublicar);
    s.on("connect", aoConectar);
    return () => {
      s.off("novidade:publicada", aoPublicar);
      s.off("connect", aoConectar);
    };
  }, [estado.status, notificar, atualizarNaoLidas]);

  // Protótipo #132 — helpers da nav reestruturada.
  const irPara = useCallback((id: Aba) => {
    setAba(id);
    setCampanhaAberta(null);
    setNavegacaoCampanha(null);
    setCategoriaAberta(null);
    if (id === "novidades") atualizarNaoLidas();
  }, [atualizarNaoLidas]);

  const categoriasCampanha = navegacaoCampanha
    ? agruparAbasCampanha(navegacaoCampanha.abas)
    : [];
  const categoriaAbaAtiva = navegacaoCampanha
    ? categoriasCampanha.find((categoria) =>
        categoria.itens.some((item) => item.id === navegacaoCampanha.ativa),
      ) ?? null
    : null;
  const categoriaAbertaAtual = categoriaAberta
    ? categoriasCampanha.find((categoria) => categoria.id === categoriaAberta) ?? null
    : null;

  // A aba atual só é publicada pelo efeito de Campanha depois da seleção.
  // Aguarda essa publicação antes de devolver o foco: um único rAF no clique
  // pode executar enquanto o Shell ainda renderiza a aba anterior.
  useLayoutEffect(() => {
    const id = focoAbaPendenteRef.current;
    if (!id) return;

    // Se a campanha mudou ou o papel removeu a seção pendente, descarte o foco
    // antigo. Não deixe uma seleção privilegiada sobreviver à perda de acesso.
    if (!navegacaoCampanha || !navegacaoCampanha.abas.some((item) => item.id === id)) {
      focoAbaPendenteRef.current = null;
      return;
    }
    if (navegacaoCampanha.ativa !== id) return;

    // Só focamos quando a seção permitida já está ativa e o botão existe.
    const alvo = document.getElementById(`aba-${id}`);
    if (!alvo) return;

    focoAbaPendenteRef.current = null;
    alvo.focus();
  }, [navegacaoCampanha?.ativa, navegacaoCampanha?.abas]);

  // O painel de categoria fecha ao clicar fora ou pressionar Esc. O foco
  // retorna ao gatilho que abriu o painel para não se perder no cabeçalho.
  useEffect(() => {
    if (!categoriaAbertaAtual) return;
    const aoClicarFora = (evento: PointerEvent) => {
      if (!topoNavShellRef.current?.contains(evento.target as Node)) {
        setCategoriaAberta(null);
      }
    };
    const aoTeclar = (evento: KeyboardEvent) => {
      if (evento.key !== "Escape") return;
      evento.preventDefault();
      const id = categoriaAbertaAtual.id;
      setCategoriaAberta(null);
      window.requestAnimationFrame(() => {
        document.getElementById(`categoria-${id}`)?.focus();
      });
    };
    document.addEventListener("pointerdown", aoClicarFora);
    document.addEventListener("keydown", aoTeclar);
    return () => {
      document.removeEventListener("pointerdown", aoClicarFora);
      document.removeEventListener("keydown", aoTeclar);
    };
  }, [categoriaAbertaAtual?.id]);

  // Zera a posição somente ao trocar entre a navegação global e uma
  // campanha. A quantidade de abas pode mudar depois, quando permissões e
  // dados da campanha terminam de carregar; isso não deve reiniciar o scroll.
  useLayoutEffect(() => {
    const nav = topoNavRef.current;
    if (nav) nav.scrollLeft = 0;
  }, [campanhaAberta]);

  // Mede limites e instala observadores sempre que a estrutura da navegação
  // muda, sem alterar a posição horizontal já escolhida pelo usuário.
  useLayoutEffect(() => {
    const nav = topoNavRef.current;
    if (!nav) return;

    const medir = () => {
      // Usa os próprios botões como limites reais do conteúdo. A largura
      // intrínseca do grupo/nav não é confiável quando a tablist é rolável
      // e seus filhos excedem a caixa em breakpoints intermediários.
      const botoes = [...nav.querySelectorAll<HTMLButtonElement>(".topo-grupo button")]
        .filter((botao) => botao.getClientRects().length > 0);
      // A homologação e a percepção visual usam o rótulo, não a caixa do
      // botão. Medir o mesmo elemento evita desativar a seta antes de o texto
      // inteiro estar dentro da janela horizontal.
      const alvos = botoes.map(alvoVisualNav);
      const navRect = nav.getBoundingClientRect();
      const limiteEsquerdo = navRect.left + nav.clientLeft;
      const limiteDireito = limiteEsquerdo + nav.clientWidth;
      const primeiroRect = alvos[0]?.getBoundingClientRect();
      const ultimoRect = alvos.at(-1)?.getBoundingClientRect();
      const esquerda = !!primeiroRect && primeiroRect.left < limiteEsquerdo - 1;
      const direita = !!ultimoRect && ultimoRect.right > limiteDireito + 1;
      const overflow = esquerda || direita;
      setRolagemNav((atual) => {
        const proximo = {
          overflow,
          esquerda,
          direita,
        };
        return atual.overflow === proximo.overflow &&
          atual.esquerda === proximo.esquerda &&
          atual.direita === proximo.direita
          ? atual
          : proximo;
      });
    };

    const observer = new ResizeObserver(medir);
    observer.observe(nav);
    for (const grupo of nav.querySelectorAll(".topo-grupo")) observer.observe(grupo);
    nav.addEventListener("scroll", medir, { passive: true });
    window.addEventListener("resize", medir);
    medir();

    return () => {
      observer.disconnect();
      nav.removeEventListener("scroll", medir);
      window.removeEventListener("resize", medir);
    };
  }, [campanhaAberta, navegacaoCampanha?.abas.length, usuario?.isAdmin]);

  // Ao navegar por teclado ou selecionar uma seção fora da janela
  // horizontal, mantém o botão da seção ativa enquadrado. Não rolar de volta
  // para o gatilho da categoria aqui: isso pode deslocar a seção ativa para
  // fora da viewport logo depois de o foco ser restaurado (regressão #509).
  useEffect(() => {
    const nav = topoNavRef.current;
    const ativa = navegacaoCampanha?.ativa;
    if (!campanhaAberta || !ativa || !nav) return;
    nav.querySelector<HTMLElement>(`#aba-${ativa}`)
      ?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
  }, [campanhaAberta, navegacaoCampanha?.ativa, navegacaoCampanha?.abas]);

  const rolarNav = (direcao: -1 | 1) => {
    const nav = topoNavRef.current;
    if (!nav) return;

    // As setas levam diretamente ao limite real do scrollport. Isso evita
    // depender do retângulo de um descendente (ícone/rótulo) que pode variar
    // entre breakpoints e garante que a última aba inteira fique acessível.
    const maximo = Math.max(0, nav.scrollWidth - nav.clientWidth);
    const destino = direcao > 0 ? maximo : 0;
    const comportamentoAnterior = nav.style.scrollBehavior;
    nav.style.scrollBehavior = "auto";
    nav.scrollLeft = destino;
    window.requestAnimationFrame(() => {
      nav.style.scrollBehavior = comportamentoAnterior;
    });
  };

  const iniciaisConta = (usuario?.displayName || usuario?.username || "•")
    .trim().split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "•";

  if (estado.status === "carregando") {
    return (
      <main className="container">
        <p>Carregando…</p>
      </main>
    );
  }
  // Anônimo em /convite?code=... → fluxo de cadastro/login de jogador
  // (o código permanece na URL e a tela de aceite assume após autenticar).
  if (estado.status === "anonimo") return ehConvite ? <ConviteCadastro /> : <Login />;

  // Tela de aceite de convite (link /convite?code=...)
  if (ehConvite) {
    return (
      <>
        <header className="topo">
          <span className="marca"><IconeInterface nome="simbolo" /><span>Mestre RPG</span></span>
          <nav><button className="sair" onClick={() => { window.location.href = "/"; }}>Painel</button></nav>
        </header>
        <Convite aoEntrar={() => { window.location.href = "/"; }} />
      </>
    );
  }

  // Aceite de convite interno de guilda — somente autenticado.
  // Anônimos caem no Login acima com o código preservado na URL.
  if (codigoConviteGuilda) {
    return (
      <AceiteConviteGuilda
        codigo={codigoConviteGuilda}
        aoConcluir={() => { limparConviteGuilda(); setAba("guildas"); }}
        aoSair={limparConviteGuilda}
      />
    );
  }

  // Protótipo #132 — larguras por contexto (spec §2): detalhe de
  // campanha segue fluido; listagens usam container-app; demais, leitura.
  const larguraMain = campanhaAberta
    ? "container container-largo"
    : aba === "campanhas" || aba === "acervo" || aba === "guildas"
      ? "container container-app"
      : "container";

  const botaoNav = (id: Aba, rotulo: string, icone: NomeIconeInterface) => (
    <button key={id} className={aba === id ? "ativo" : ""} onClick={() => irPara(id)}>
      <IconeInterface nome={icone} /><span>{rotulo}</span>
      {id === "novidades" && naoLidas > 0 && (
        <span className="contador-nao-lidas" aria-label={`${naoLidas} não lidas`}>{naoLidas}</span>
      )}
    </button>
  );

  const selecionarAbaComFoco = (id: string) => {
    if (navegacaoCampanha?.ativa === id) {
      // A aba já está montada; só precisamos esperar o submenu fechar.
      window.requestAnimationFrame(() => document.getElementById(`aba-${id}`)?.focus());
      return;
    }
    focoAbaPendenteRef.current = id;
    navegacaoCampanha?.selecionar(id);
  };

  const selecionarAbaCategoria = (id: string) => {
    setCategoriaAberta(null);
    selecionarAbaComFoco(id);
  };

  const moverAbaAtiva = (evento: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (!navegacaoCampanha || navegacaoCampanha.abas.length === 0) return;
    const ids = navegacaoCampanha.abas.map((item) => item.id);
    const atual = ids.indexOf(navegacaoCampanha.ativa);
    let proximo = -1;
    if (evento.key === "ArrowRight") proximo = (atual + 1) % ids.length;
    else if (evento.key === "ArrowLeft") proximo = (atual - 1 + ids.length) % ids.length;
    else if (evento.key === "Home") proximo = 0;
    else if (evento.key === "End") proximo = ids.length - 1;
    else return;
    evento.preventDefault();
    const alvo = ids[proximo];
    setCategoriaAberta(null);
    selecionarAbaComFoco(alvo);
  };

  const moverFocoNoGrupo = (evento: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(evento.key)) return;
    const botoes = [...evento.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    // A navegação por teclado parte do controle que realmente detém o foco.
    // event.target pode apontar para um descendente SVG/span em alguns browsers.
    const focoAtual = document.activeElement;
    const atual = focoAtual instanceof HTMLButtonElement ? botoes.indexOf(focoAtual) : -1;
    if (atual < 0 || botoes.length === 0) return;
    const proximo = evento.key === "Home"
      ? 0
      : evento.key === "End"
        ? botoes.length - 1
        : (atual + (evento.key === "ArrowRight" ? 1 : -1) + botoes.length) % botoes.length;
    evento.preventDefault();
    const proximoBotao = botoes[proximo];
    proximoBotao?.focus();
    proximoBotao?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };

  return (
    <>
      <header className="topo">
        <span className="marca"><IconeInterface nome="simbolo" /><span>Mestre RPG</span></span>
        <div className="topo-nav-shell" ref={topoNavShellRef}>
          {rolagemNav.overflow && (
            <button
              type="button"
              className="topo-nav-scroll-control"
              aria-label="Rolar navegação para a esquerda"
              aria-controls="topo-nav-conteudo"
              title="Rolar navegação para a esquerda"
              disabled={!rolagemNav.esquerda}
              onClick={() => rolarNav(-1)}
            ><span aria-hidden="true">←</span></button>
          )}
          <nav id="topo-nav-conteudo" ref={topoNavRef} className="topo-nav" aria-label={campanhaAberta ? "Navegação da campanha" : "Navegação principal"}>
            {campanhaAberta ? (
              <>
                <div className="topo-nav-back topo-grupo">
                  <button
                    type="button"
                    className="secundario"
                    aria-label="Voltar às campanhas"
                    title="Voltar às campanhas"
                    onClick={() => irPara("campanhas")}
                  ><IconeInterface nome="campanhas" /><span>Campanhas</span></button>
                </div>
                {navegacaoCampanha ? (
                  <>
                    <div className="topo-nav-primaria topo-grupo topo-nav-categorias" role="group" aria-label="Categorias da campanha" onKeyDown={moverFocoNoGrupo}>
                      {categoriasCampanha.map((categoria) => {
                        const aberta = categoriaAberta === categoria.id;
                        const ativa = categoriaAbaAtiva?.id === categoria.id;
                        return (
                          <button
                            key={categoria.id}
                            id={`categoria-${categoria.id}`}
                            type="button"
                            className={`topo-nav-categoria-trigger${ativa ? " ativo" : ""}${aberta ? " aberto" : ""}`}
                            aria-label={`Categoria ${categoria.rotulo}${ativa ? `; seção atual: ${navegacaoCampanha.abas.find((item) => item.id === navegacaoCampanha.ativa)?.rotulo ?? ""}` : ""}`}
                            aria-expanded={aberta}
                            aria-controls={aberta ? `topo-nav-submenu-${categoria.id}` : undefined}
                            onClick={() => setCategoriaAberta((atual) => atual === categoria.id ? null : categoria.id)}
                            onKeyDown={(evento) => {
                              if (evento.key !== "ArrowDown" && evento.key !== "ArrowUp") return;
                              evento.preventDefault();
                              const tecla = evento.key;
                              setCategoriaAberta(categoria.id);
                              // Aguarda a renderização do submenu sem criar um loop
                              // infinito caso a categoria seja fechada/trocada antes do foco.
                              let tentativas = 0;
                              const focarPrimeiroOuUltimoItem = () => {
                                tentativas += 1;
                                const gatilho = document.getElementById(`categoria-${categoria.id}`);
                                if (!gatilho || gatilho.getAttribute("aria-expanded") !== "true") return;
                                const itens = document.querySelectorAll<HTMLButtonElement>(
                                  `#topo-nav-submenu-${categoria.id} .topo-nav-submenu-itens > button`,
                                );
                                if (itens.length > 0) {
                                  const destino = tecla === "ArrowUp" ? itens.item(itens.length - 1) : itens.item(0);
                                  destino?.focus();
                                  return;
                                }
                                // O React normalmente publica o submenu no próximo frame.
                                // Três tentativas cobrem a atualização sem agendar frames indefinidamente.
                                if (tentativas < 3) requestAnimationFrame(focarPrimeiroOuUltimoItem);
                              };
                              requestAnimationFrame(focarPrimeiroOuUltimoItem);
                            }}
                          >
                            <IconeInterface nome={categoria.icone} />
                            <span className="topo-nav-categoria-nome">{categoria.rotulo}</span>
                            <span className="topo-nav-categoria-seta" aria-hidden="true">{aberta ? "▴" : "▾"}</span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="topo-nav-primaria topo-grupo abas topo-nav-campanha topo-nav-aba-atual" role="tablist" aria-label="Seções da campanha">
                      {(() => {
                        const atual = navegacaoCampanha.abas.find((item) => item.id === navegacaoCampanha.ativa);
                        return atual ? (
                          <button
                            key={atual.id}
                            id={`aba-${atual.id}`}
                            type="button"
                            role="tab"
                            aria-selected="true"
                            aria-controls={`painel-${atual.id}`}
                            tabIndex={0}
                            className="ativo"
                            title={`Seção atual: ${atual.rotulo}. Use as setas para navegar pelas seções.`}
                            onKeyDown={moverAbaAtiva}
                            onClick={() => navegacaoCampanha.selecionar(atual.id)}
                          ><IconeInterface nome={atual.icone} /><span>{atual.rotulo}</span></button>
                        ) : null;
                      })()}
                    </div>
                  </>
                ) : <span className="meta">Carregando campanha…</span>}
              </>
            ) : (
              <div className="topo-nav-primaria topo-grupo">
                {NAV_PRIMARIA.map((n) => botaoNav(n.id, n.rotulo, n.icone))}
              </div>
            )}
          </nav>
          {rolagemNav.overflow && (
            <button
              type="button"
              className="topo-nav-scroll-control"
              aria-label="Rolar navegação para a direita"
              aria-controls="topo-nav-conteudo"
              title="Rolar navegação para a direita"
              disabled={!rolagemNav.direita}
              onClick={() => rolarNav(1)}
            ><span aria-hidden="true">→</span></button>
          )}
          {categoriaAbertaAtual && (
            <section
              id={`topo-nav-submenu-${categoriaAbertaAtual.id}`}
              className="topo-nav-submenu"
              aria-label={`Seções da categoria ${categoriaAbertaAtual.rotulo}`}
            >
              <div className="topo-nav-submenu-cabecalho">
                <strong>{categoriaAbertaAtual.rotulo}</strong>
                <button
                  type="button"
                  className="topo-nav-submenu-fechar"
                  aria-label={`Fechar categoria ${categoriaAbertaAtual.rotulo}`}
                  onClick={() => {
                    const id = categoriaAbertaAtual.id;
                    setCategoriaAberta(null);
                    window.requestAnimationFrame(() => document.getElementById(`categoria-${id}`)?.focus());
                  }}
                >×</button>
              </div>
              <div
                className="topo-nav-submenu-itens"
                role="group"
                aria-label={`Seções de ${categoriaAbertaAtual.rotulo}`}
                onKeyDown={moverFocoNoGrupo}
              >
                {categoriaAbertaAtual.itens.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={navegacaoCampanha?.ativa === item.id ? "ativo" : "secundario"}
                    aria-current={navegacaoCampanha?.ativa === item.id ? "page" : undefined}
                    onClick={() => selecionarAbaCategoria(item.id)}
                  >
                    <IconeInterface nome={item.icone} />
                    <span>{item.rotulo}</span>
                    {navegacaoCampanha?.ativa === item.id && <span className="topo-nav-item-atual" aria-hidden="true"> Atual</span>}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
        <nav className="topo-nav-util topo-grupo" aria-label="Conta e saída">
          {!campanhaAberta && usuario?.isAdmin && (
            <button className={aba === "admin" ? "ativo" : ""} onClick={() => irPara("admin")} aria-label="Administração">
              <IconeInterface nome="admin" /><span>Administração</span>
            </button>
          )}
          <button
            className={`conta-avatar${aba === "conta" ? " ativo" : ""}`}
            onClick={() => irPara("conta")}
            aria-label="Conta"
            title="Conta"
          >
            <span className="avatar-iniciais" aria-hidden="true">{iniciaisConta}</span>
            <span className="conta-rotulo">Conta</span>
          </button>
          <button className="sair" onClick={() => void sair()} aria-label="Sair"><IconeInterface nome="sair" /><span>Sair</span></button>
        </nav>
      </header>
      <main className={larguraMain}>
        {forcarErro && <ErroProposital />}
        {aba === "painel" && <Painel />}
        {aba === "campanhas" && !campanhaAberta && <Campanhas aoAbrir={(id) => { setNavegacaoCampanha(null); setCampanhaAberta(id); }} />}
        {aba === "campanhas" && campanhaAberta && (
          <Campanha id={campanhaAberta} aoVoltar={() => irPara("campanhas")} aoAtualizarNavegacao={publicarNavegacaoCampanha} />
        )}
        {aba === "acervo" && <Acervo />}
        {aba === "novidades" && <Novidades aoMudarLeitura={atualizarNaoLidas} versao={novidadesVersao} />}
        {aba === "guildas" && <Guildas />}
        {aba === "admin" && usuario?.isAdmin && <Admin />}
        {aba === "conta" && <Conta />}
      </main>
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <ProvedorNotificacoes>
        <Suspense fallback={<main className="container"><p>Carregando módulo…</p></main>}>
          <Shell />
        </Suspense>
      </ProvedorNotificacoes>
    </AuthProvider>
  );
}
