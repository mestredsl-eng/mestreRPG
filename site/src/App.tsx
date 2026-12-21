import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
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
    if (id === "novidades") atualizarNaoLidas();
  }, [atualizarNaoLidas]);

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

  // Ao navegar por teclado ou selecionar uma aba que está fora da janela
  // horizontal (especialmente no mobile), manter a aba ativa enquadrada.
  // O foco sozinho não é suficiente em todos os navegadores quando a
  // tablist é atualizada pelo estado controlado do componente da campanha.
  useEffect(() => {
    const ativa = navegacaoCampanha?.ativa;
    const nav = topoNavRef.current;
    if (!campanhaAberta || !ativa || !nav) return;
    const abaAtiva = nav.querySelector<HTMLElement>(`#aba-${CSS.escape(ativa)}`);
    abaAtiva?.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "auto" });
  }, [campanhaAberta, navegacaoCampanha?.ativa, navegacaoCampanha?.abas.length]);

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

  return (
    <>
      <header className="topo">
        <span className="marca"><IconeInterface nome="simbolo" /><span>Mestre RPG</span></span>
        <div className="topo-nav-shell">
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
                <div
                  className="topo-nav-primaria topo-grupo abas topo-nav-campanha"
                  role="tablist"
                  aria-label="Seções da campanha"
                  onKeyDown={(e) => {
                    const ids = navegacaoCampanha.abas.map((item) => item.id);
                    const atual = ids.indexOf(navegacaoCampanha.ativa);
                    let proximo = -1;
                    if (e.key === "ArrowRight") proximo = (atual + 1) % ids.length;
                    else if (e.key === "ArrowLeft") proximo = (atual - 1 + ids.length) % ids.length;
                    else if (e.key === "Home") proximo = 0;
                    else if (e.key === "End") proximo = ids.length - 1;
                    else return;
                    e.preventDefault();
                    const alvo = ids[proximo];
                    navegacaoCampanha.selecionar(alvo);
                    requestAnimationFrame(() => document.getElementById(`aba-${alvo}`)?.focus());
                  }}
                >
                  {navegacaoCampanha.abas.map((item) => (
                    <button
                      key={item.id}
                      id={`aba-${item.id}`}
                      type="button"
                      role="tab"
                      aria-selected={navegacaoCampanha.ativa === item.id}
                      aria-controls={`painel-${item.id}`}
                      tabIndex={navegacaoCampanha.ativa === item.id ? 0 : -1}
                      className={navegacaoCampanha.ativa === item.id ? "ativo" : "secundario"}
                      onClick={() => navegacaoCampanha.selecionar(item.id)}
                    ><IconeInterface nome={item.icone} />{item.rotulo}</button>
                  ))}
                </div>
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
