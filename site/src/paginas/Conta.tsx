import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../auth";
import { useNotificar } from "../Notificacoes";
import { api, type SessaoConta, type VinculoConta } from "../api";
import PreferenciasVisuais from "./PreferenciasVisuais";

function descreverNavegador(userAgent: string | null): string {
  if (!userAgent) return "Dispositivo desconhecido";
  const ua = userAgent;
  let navegador = "Navegador";
  if (ua.includes("Edg/")) navegador = "Edge";
  else if (ua.includes("OPR/") || ua.includes("Opera")) navegador = "Opera";
  else if (ua.includes("Firefox/")) navegador = "Firefox";
  else if (ua.includes("Chrome/")) navegador = "Chrome";
  else if (ua.includes("Safari/") && !ua.includes("Chrome")) navegador = "Safari";
  let sistema = "";
  if (ua.includes("Windows")) sistema = "Windows";
  else if (ua.includes("Android")) sistema = "Android";
  else if (ua.includes("iPhone") || ua.includes("iPad")) sistema = "iOS";
  else if (ua.includes("Mac OS")) sistema = "macOS";
  else if (ua.includes("Linux")) sistema = "Linux";
  return sistema ? `${navegador} · ${sistema}` : navegador;
}

export default function Conta() {
  const { estado, sair, recarregar } = useAuth();
  const usuario = estado.status === "autenticado" ? estado.usuario : null;
  const [senhaAtual, setSenhaAtual] = useState("");
  const [novaSenha, setNovaSenha] = useState("");
  const [confirmacao, setConfirmacao] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [sessoes, setSessoes] = useState<SessaoConta[] | null>(null);
  const [erroSessoes, setErroSessoes] = useState<string | null>(null);
  const [revogando, setRevogando] = useState<string | null>(null);
  const [vinculos, setVinculos] = useState<VinculoConta[] | null>(null);
  const [usernameVinculo, setUsernameVinculo] = useState("");
  const [codigoVinculo, setCodigoVinculo] = useState("");
  const [conviteVinculoCriado, setConviteVinculoCriado] = useState<{ codigo: string; expiraEm: string; username: string } | null>(null);
  const [carregandoVinculos, setCarregandoVinculos] = useState(false);
  const [criandoVinculo, setCriandoVinculo] = useState(false);
  const [aceitandoVinculo, setAceitandoVinculo] = useState(false);
  const [revogandoVinculo, setRevogandoVinculo] = useState<string | null>(null);
  const [erroVinculo, setErroVinculo] = useState<string | null>(null);
  const { notificar } = useNotificar();

  const carregarSessoes = useCallback(async () => {
    try {
      const r = await api.listarSessoesAuth();
      setSessoes(r.sessoes);
      setErroSessoes(null);
    } catch {
      setErroSessoes("Não foi possível carregar as sessões.");
    }
  }, []);

  const carregarVinculos = useCallback(async () => {
    setCarregandoVinculos(true);
    try {
      const r = await api.listarVinculosContas();
      setVinculos(r.vinculos);
      setErroVinculo(null);
    } catch (err) {
      setErroVinculo(err instanceof Error ? err.message : "Não foi possível carregar os vínculos.");
    } finally {
      setCarregandoVinculos(false);
    }
  }, []);

  useEffect(() => {
    void carregarSessoes();
    void carregarVinculos();
  }, [carregarSessoes, carregarVinculos]);

  const criarConviteVinculo = async (e: FormEvent) => {
    e.preventDefault();
    setErroVinculo(null);
    setCriandoVinculo(true);
    try {
      const r = await api.criarConviteVinculoConta(usernameVinculo.trim());
      setConviteVinculoCriado({
        codigo: r.convite.codigo,
        expiraEm: r.convite.expiraEm,
        username: r.convite.destinatario.username,
      });
      setUsernameVinculo("");
      notificar("Convite de vínculo criado. Envie o código à outra conta para ela aceitar.", "sucesso");
      await carregarVinculos();
    } catch (err) {
      setErroVinculo(err instanceof Error ? err.message : "Não foi possível criar o convite.");
    } finally {
      setCriandoVinculo(false);
    }
  };

  const aceitarConviteVinculo = async (e: FormEvent) => {
    e.preventDefault();
    setErroVinculo(null);
    setAceitandoVinculo(true);
    try {
      await api.aceitarVinculoConta(codigoVinculo.trim());
      setCodigoVinculo("");
      setConviteVinculoCriado(null);
      notificar("Contas vinculadas. As propostas novas de XP aplicarão o limite compartilhado.", "sucesso");
      await carregarVinculos();
    } catch (err) {
      setErroVinculo(err instanceof Error ? err.message : "Não foi possível aceitar o convite.");
    } finally {
      setAceitandoVinculo(false);
    }
  };

  const revogarVinculo = async (vinculo: VinculoConta) => {
    const convitePendente = vinculo.status === "pendente";
    const recusar = convitePendente && vinculo.souDestinatario;
    const acao = recusar ? "Recusar convite" : convitePendente ? "Cancelar convite" : "Revogar vínculo";
    const confirmacao = recusar
      ? `Recusar o convite de ${vinculo.outraConta?.username ?? "a outra conta"}? Nenhum vínculo será ativado.`
      : convitePendente
        ? `Cancelar o convite enviado para ${vinculo.outraConta?.username ?? "a outra conta"}?`
        : `Revogar o vínculo com ${vinculo.outraConta?.username ?? "a outra conta"}? Propostas de XP já congeladas não serão alteradas; o vínculo deixará de valer para novas propostas.`;
    if (!window.confirm(confirmacao)) return;
    setRevogandoVinculo(vinculo.id);
    setErroVinculo(null);
    try {
      await api.revogarVinculoConta(vinculo.id);
      notificar(
        recusar ? "Convite recusado. As contas continuam separadas."
          : convitePendente ? "Convite cancelado. Nenhum vínculo foi ativado."
            : "Vínculo revogado. Novas propostas usarão as contas separadamente.",
        "sucesso",
      );
      await carregarVinculos();
    } catch (err) {
      setErroVinculo(err instanceof Error ? err.message : `Não foi possível executar: ${acao.toLowerCase()}.`);
    } finally {
      setRevogandoVinculo(null);
    }
  };

  const copiarCodigoVinculo = async () => {
    if (!conviteVinculoCriado) return;
    try {
      await navigator.clipboard.writeText(conviteVinculoCriado.codigo);
      notificar("Código copiado.", "sucesso");
    } catch {
      notificar("Não foi possível copiar automaticamente. Selecione e copie o código exibido.", "aviso");
    }
  };

  const trocarSenha = async (e: FormEvent) => {
    e.preventDefault();
    setErro(null);
    if (novaSenha !== confirmacao) {
      setErro("A confirmação não confere com a nova senha");
      return;
    }
    try {
      await api.changePassword(senhaAtual, novaSenha);
      setSenhaAtual("");
      setNovaSenha("");
      setConfirmacao("");
      notificar("Senha alterada com sucesso.", "sucesso");
    } catch (err) {
      setErro(err instanceof Error ? err.message : "Erro ao alterar senha");
    }
  };

  const encerrarSessao = async (s: SessaoConta) => {
    if (s.atual) return;
    if (!window.confirm(`Encerrar a sessão "${descreverNavegador(s.userAgent)}" de ${s.ip ?? "IP desconhecido"}? O dispositivo será desconectado.`)) return;
    setRevogando(s.id);
    try {
      await api.revogarSessaoAuth(s.id);
      notificar("Sessão encerrada.", "sucesso");
      await carregarSessoes();
    } catch (err) {
      notificar(err instanceof Error ? err.message : "Erro ao encerrar sessão.", "erro");
    } finally {
      setRevogando(null);
    }
  };

  return (
    <>
      <section className="cartao">
        <h2>Sua conta</h2>
        {usuario && (
          <table className="tabela">
            <tbody>
              <tr><th>Usuário</th><td>{usuario.username}</td></tr>
              <tr><th>Nome</th><td>{usuario.displayName ?? "—"}</td></tr>
              <tr><th>E-mail</th><td>{usuario.email ?? "—"}</td></tr>
              <tr><th>Papel</th><td>{usuario.adminPrincipal ? "Administrador principal" : usuario.isAdmin ? "Administrador" : "Usuário"}</td></tr>
              {(usuario.guildas ?? []).length > 0 && (
                <tr>
                  <th>Guildas</th>
                  <td>{(usuario.guildas ?? []).map((g) => `${g.role === "gm" ? "GM" : "Membro"} — ${g.nome}`).join(" · ")}</td>
                </tr>
              )}
            </tbody>
          </table>
        )}
        <div className="linha">
          <button className="secundario" onClick={() => void recarregar()}>Atualizar</button>
          <button className="perigo" onClick={() => void sair()}>Sair</button>
        </div>
      </section>

      <section className="cartao">
        <h2>Contas vinculadas — proteção anti-farm de XP</h2>
        <p className="dica">
          Vincule outra conta somente quando as duas forem suas ou houver consentimento da outra pessoa.
          O aceite precisa ser feito entrando na segunda conta. O vínculo é global à conta: vale para propostas
          novas de XP em todas as campanhas em que ambas participem e compartilha somente o limite de uma ficha
          premiada por grupo. Ele não libera acesso às campanhas, personagens ou dados privados da outra conta.
          Convites podem ser recusados/cancelados e vínculos ativos podem ser revogados; propostas já congeladas
          não são alteradas.
        </p>
        <form className="formulario" onSubmit={(e) => void criarConviteVinculo(e)}>
          <label>
            Username da outra conta
            <input
              value={usernameVinculo}
              onChange={(e) => setUsernameVinculo(e.target.value)}
              minLength={3}
              maxLength={40}
              autoComplete="off"
              placeholder="username"
              required
            />
          </label>
          <button type="submit" disabled={criandoVinculo || !usernameVinculo.trim()}>
            {criandoVinculo ? "Criando convite…" : "Criar convite de vínculo"}
          </button>
        </form>

        {conviteVinculoCriado && (
          <div className="registro-cartao">
            <strong>Convite criado para {conviteVinculoCriado.username}</strong>
            <p className="dica">
              Este código aparece apenas agora. Copie e envie à outra conta; ela deve entrar e aceitá-lo
              na própria página Conta. Expira em {new Date(conviteVinculoCriado.expiraEm).toLocaleString("pt-BR")}.
            </p>
            <label>
              Código de uso único
              <textarea readOnly rows={3} value={conviteVinculoCriado.codigo} />
            </label>
            <div className="linha">
              <button type="button" className="secundario" onClick={() => void copiarCodigoVinculo()}>Copiar código</button>
              <button type="button" className="secundario" onClick={() => setConviteVinculoCriado(null)}>Ocultar código</button>
            </div>
          </div>
        )}

        <form className="formulario" onSubmit={(e) => void aceitarConviteVinculo(e)}>
          <label>
            Código recebido da outra conta
            <input
              value={codigoVinculo}
              onChange={(e) => setCodigoVinculo(e.target.value)}
              minLength={32}
              maxLength={100}
              autoComplete="off"
              placeholder="Cole aqui o código de convite"
              required
            />
          </label>
          <button type="submit" className="secundario" disabled={aceitandoVinculo || codigoVinculo.trim().length < 32}>
            {aceitandoVinculo ? "Aceitando…" : "Aceitar convite nesta conta"}
          </button>
        </form>

        {erroVinculo && <p className="erro">{erroVinculo}</p>}
        {carregandoVinculos && <p className="dica">Carregando vínculos…</p>}
        {vinculos !== null && vinculos.length === 0 && !carregandoVinculos && (
          <p className="dica">Nenhum vínculo entre contas.</p>
        )}
        {vinculos !== null && vinculos.length > 0 && (
          <div className="lista-vinculos-conta">
            {vinculos.map((vinculo) => (
              <div className="registro-cartao" key={vinculo.id}>
                <div className="registro-campo">
                  <span className="registro-rotulo">Conta vinculada</span>
                  <strong>{vinculo.outraConta?.displayName || vinculo.outraConta?.username || "Conta"}</strong>
                  {vinculo.outraConta?.displayName && <span className="dica">@{vinculo.outraConta.username}</span>}
                </div>
                <div className="registro-campo">
                  <span className="registro-rotulo">Estado</span>
                  <span>{vinculo.status === "ativo" ? "Ativo" : vinculo.status === "pendente" ? "Aguardando aceite" : vinculo.status === "expirado" ? "Expirado" : "Revogado"}</span>
                </div>
                <div className="registro-campo">
                  <span className="registro-rotulo">Expira em</span>
                  <span>{new Date(vinculo.expiraEm).toLocaleString("pt-BR")}</span>
                </div>
                {vinculo.status === "pendente" && (
                  <p className="dica">{vinculo.souDestinatario ? "Aceite este convite usando o código recebido." : "O convite foi enviado; a outra conta precisa aceitar."}</p>
                )}
                {(vinculo.status === "ativo" || vinculo.status === "pendente") && (
                  <div className="registro-acoes">
                    <button
                      type="button"
                      className="mini secundario"
                      disabled={revogandoVinculo === vinculo.id}
                      onClick={() => void revogarVinculo(vinculo)}
                    >
                      {revogandoVinculo === vinculo.id
                        ? vinculo.status === "pendente"
                          ? vinculo.souDestinatario ? "Recusando…" : "Cancelando…"
                          : "Revogando…"
                        : vinculo.status === "pendente"
                          ? vinculo.souDestinatario ? "Recusar convite" : "Cancelar convite"
                          : "Revogar vínculo"}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
        <div className="linha">
          <button type="button" className="secundario" onClick={() => void carregarVinculos()}>Atualizar vínculos</button>
        </div>
      </section>

      <section className="cartao">
        <h2>Sessões ativas</h2>
        {erroSessoes && <p className="erro">{erroSessoes}</p>}
        {sessoes === null && !erroSessoes && <p className="dica">Carregando…</p>}
        {sessoes !== null && sessoes.length === 0 && <p className="dica">Nenhuma sessão ativa.</p>}
        {sessoes !== null && sessoes.length > 0 && (
          <>
          <table className="tabela tabela-responsiva">
            <thead>
              <tr><th>Dispositivo</th><th>IP</th><th>Criada em</th><th>Expira em</th><th /></tr>
            </thead>
            <tbody>
              {sessoes.map((s) => (
                <tr key={s.id}>
                  <td>
                    {descreverNavegador(s.userAgent)}
                    {s.atual && <span className="badge badge-ativa">esta sessão</span>}
                  </td>
                  <td>{s.ip ?? "—"}</td>
                  <td>{new Date(s.createdAt).toLocaleString("pt-BR")}</td>
                  <td>{new Date(s.expiresAt).toLocaleString("pt-BR")}</td>
                  <td>
                    {!s.atual && (
                      <button
                        type="button"
                        className="secundario"
                        disabled={revogando === s.id}
                        onClick={() => void encerrarSessao(s)}
                      >
                        {revogando === s.id ? "Encerrando…" : "Encerrar"}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="cartoes-registro">
            {sessoes.map((s) => (
              <div key={s.id} className="registro-cartao">
                <div className="registro-campo">
                  <span className="registro-rotulo">Dispositivo</span>
                  <span>
                    {descreverNavegador(s.userAgent)}
                    {s.atual && <> <span className="badge badge-ativa">esta sessão</span></>}
                  </span>
                </div>
                <div className="registro-campo"><span className="registro-rotulo">IP</span><span>{s.ip ?? "—"}</span></div>
                <div className="registro-campo"><span className="registro-rotulo">Criada em</span><span>{new Date(s.createdAt).toLocaleString("pt-BR")}</span></div>
                <div className="registro-campo"><span className="registro-rotulo">Expira em</span><span>{new Date(s.expiresAt).toLocaleString("pt-BR")}</span></div>
                {!s.atual && (
                  <div className="registro-acoes">
                    <button
                      type="button"
                      className="mini secundario"
                      disabled={revogando === s.id}
                      onClick={() => void encerrarSessao(s)}
                    >
                      {revogando === s.id ? "Encerrando…" : "Encerrar"}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          </>
        )}
      </section>

      {usuario && <PreferenciasVisuais usuario={usuario} recarregar={recarregar} />}

      <section className="cartao">
        <h2>Alterar senha</h2>
        <form className="formulario" onSubmit={trocarSenha}>
          <label>Senha atual<input type="password" value={senhaAtual} onChange={(e) => setSenhaAtual(e.target.value)} required autoComplete="current-password" /></label>
          <label>Nova senha<input type="password" value={novaSenha} onChange={(e) => setNovaSenha(e.target.value)} required minLength={8} autoComplete="new-password" /></label>
          <label>Confirmar nova senha<input type="password" value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} required minLength={8} autoComplete="new-password" /></label>
          {erro && <p className="erro">{erro}</p>}
          <button type="submit">Alterar senha</button>
        </form>
      </section>
    </>
  );
}
