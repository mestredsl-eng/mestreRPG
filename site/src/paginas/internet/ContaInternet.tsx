// Conta diegética do personagem — opt-in F2 com gate do servidor.
import { useEffect, useState, type FormEvent } from "react";
import type { AdaptadorInternet } from "./adaptador";
import type { ContaInternet } from "./tipos";
import { Carregando, ErroRetry, Vazio } from "./estados";

const ERROS: Record<string, string> = {
  "Handle já em uso": "Este @usuário já está sendo usado nesta campanha. Escolha outro.",
  "Personagem já possui conta": "Este personagem já tem uma conta na Internet.",
  "Personagem não elegível para Internet": "Para criar a conta, o personagem precisa ter pelo menos 1 ponto em Computador/Tecnologia (ou equivalente configurado) e um celular ou notebook no patrimônio.",
  "Conta não autorizada": "Somente o titular do personagem pode criar a conta.",
  "Personagem arquivado": "Personagens arquivados não podem criar uma conta.",
};

export default function ContaInternet({ adaptador, aoAbrirPerfis }: { adaptador: AdaptadorInternet; aoAbrirPerfis?: () => void }) {
  const [conta, setConta] = useState<ContaInternet | null | undefined>(undefined);
  const [erro, setErro] = useState(false);
  const [tentativa, setTentativa] = useState(0);
  const [handle, setHandle] = useState("");
  const [nomeExibicao, setNomeExibicao] = useState("");
  const [erroCriacao, setErroCriacao] = useState<string | null>(null);
  const [criando, setCriando] = useState(false);

  useEffect(() => {
    let vivo = true;
    setErro(false);
    adaptador.obterConta()
      .then((c) => { if (vivo) setConta(c); })
      .catch(() => { if (vivo) { setConta(null); setErro(true); } });
    return () => { vivo = false; };
  }, [adaptador, tentativa]);

  const criar = async (e: FormEvent) => {
    e.preventDefault();
    const h = handle.trim().toLowerCase().replace(/^@/, "");
    if (!/^[a-z0-9._-]{3,24}$/.test(h)) {
      setErroCriacao("Use de 3 a 24 caracteres: letras sem acento, números, ponto, hífen ou sublinhado.");
      return;
    }
    setCriando(true);
    setErroCriacao(null);
    try {
      const nova = await adaptador.criarConta(h, nomeExibicao.trim() || undefined);
      setConta(nova);
    } catch (e) {
      const mensagem = e instanceof Error ? e.message : "";
      setErroCriacao(ERROS[mensagem] ?? mensagem ?? "Não foi possível criar a conta. Confira os requisitos e tente novamente.");
    } finally {
      setCriando(false);
    }
  };

  if (erro) {
    return <ErroRetry mensagem="Não foi possível carregar sua conta." aoTentar={() => setTentativa((t) => t + 1)} />;
  }
  if (conta === undefined) return <Carregando rotulo="Carregando conta…" />;

  if (conta === null) {
    return (
      <section className="cartao" aria-label="Criar conta na Internet">
        <h2>Conta na Internet</h2>
        <Vazio
          titulo="Este personagem ainda não tem conta"
          dica="A conta é opcional. Para criá-la, o personagem precisa ter 1 ponto em Computador/Tecnologia (ou equivalente da campanha) e um celular ou notebook no patrimônio."
        />
        <form className="formulario" onSubmit={(e) => void criar(e)}>
          <label>
            @Usuário do personagem
            <input
              value={handle}
              onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/^@/, ""))}
              placeholder="ex.: ada.exe"
              minLength={3}
              maxLength={24}
              pattern="[a-z0-9._\-]{3,24}"
              autoComplete="off"
              required
              disabled={criando}
            />
          </label>
          <label>
            Nome exibido (opcional)
            <input
              value={nomeExibicao}
              onChange={(e) => setNomeExibicao(e.target.value)}
              maxLength={60}
              placeholder="Vazio = nome do personagem"
              disabled={criando}
            />
          </label>
          <p className="meta">Cada personagem pode ter uma conta. O @usuário precisa ser único na campanha e não pode ser trocado por esta tela.</p>
          {erroCriacao && <p className="erro" role="alert">{erroCriacao}</p>}
          <button type="submit" disabled={criando || !handle.trim()}>{criando ? "Criando conta…" : "Criar conta na Internet"}</button>
        </form>
      </section>
    );
  }

  return (
    <section className="cartao" aria-label="Sua conta na Internet">
      <h2>Sua conta</h2>
      <dl className="internet-conta-dados">
        <div><dt>Usuário</dt><dd>@{conta.handle}</dd></div>
        <div><dt>Personagem</dt><dd>{conta.nomePersonagem}</dd></div>
      </dl>
      <p className="meta">
        Sua conta está vinculada a este personagem. O perfil público é opcional e sua ativação é permanente; você poderá revisar o aviso antes de confirmar.
      </p>
      {aoAbrirPerfis && (
        <button type="button" onClick={aoAbrirPerfis}>
          Criar perfil público
        </button>
      )}
    </section>
  );
}
