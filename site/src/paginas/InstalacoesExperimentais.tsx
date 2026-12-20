import { useCallback, useEffect, useState, type FormEvent } from "react";

type Faccao = { id: string; name: string; status: string };
type Propriedade = { id: string; name?: string; nome?: string; type?: string; status?: string };
type Instalacao = {
  id: string; codename: string; purpose: string; category: string | null;
  status: "configurada" | "ativa" | "suspensa" | "encerrada";
  secrecy: string; factionId: string; propertyId: string; companyId: string | null;
  notes: string | null; createdAt: string | number;
};

async function requisicao<T>(campaignId: string, path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/campaigns/${encodeURIComponent(campaignId)}/${path}`, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) },
    ...init,
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((body as { erro?: string }).erro ?? `HTTP ${response.status}`);
  return body as T;
}

export default function InstalacoesExperimentais({ campaignId }: { campaignId: string }) {
  const [instalacoes, setInstalacoes] = useState<Instalacao[]>([]);
  const [faccoes, setFaccoes] = useState<Faccao[]>([]);
  const [propriedades, setPropriedades] = useState<Propriedade[]>([]);
  const [form, setForm] = useState({ factionId: "", propertyId: "", codename: "", purpose: "", category: "", secrecy: "restrita" });
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const [lista, fs, ps] = await Promise.all([
        requisicao<{ instalacoes: Instalacao[] }>(campaignId, "instalacoes-experimentais"),
        requisicao<{ faccoes: Faccao[] }>(campaignId, "faccoes?limite=100"),
        requisicao<{ propriedades: Propriedade[] }>(campaignId, "properties"),
      ]);
      setInstalacoes(lista.instalacoes);
      setFaccoes(fs.faccoes.filter((f) => f.status === "ativa"));
      setPropriedades(ps.propriedades);
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao carregar instalações");
    } finally {
      setCarregando(false);
    }
  }, [campaignId]);

  useEffect(() => { void carregar(); }, [carregar]);

  const criar = async (event: FormEvent) => {
    event.preventDefault();
    setSalvando(true);
    setErro(null);
    try {
      await requisicao(campaignId, "instalacoes-experimentais", {
        method: "POST",
        body: JSON.stringify({
          factionId: form.factionId, propertyId: form.propertyId,
          codename: form.codename.trim(), purpose: form.purpose.trim(),
          category: form.category.trim() || null, secrecy: form.secrecy,
          requestId: crypto.randomUUID(),
        }),
      });
      setForm({ factionId: "", propertyId: "", codename: "", purpose: "", category: "", secrecy: "restrita" });
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao criar instalação");
    } finally {
      setSalvando(false);
    }
  };

  const alterarStatus = async (item: Instalacao, status: string) => {
    setErro(null);
    try {
      await requisicao(campaignId, `instalacoes-experimentais/${encodeURIComponent(item.id)}/status`, {
        method: "PATCH", body: JSON.stringify({ status }),
      });
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao alterar status");
    }
  };

  return (
    <div className="pagina-instalacoes-experimentais">
      <section className="cartao">
        <div className="linha-entre">
          <div><h2>Instalações experimentais</h2><p className="meta">Gestão restrita ao Mestre. A existência e os detalhes não são publicados em canais gerais.</p></div>
          <button className="secundario" type="button" onClick={() => void carregar()} disabled={carregando}>Atualizar</button>
        </div>
        {erro && <p role="alert" className="mensagem-erro">{erro}</p>}
        <form className="formulario" onSubmit={criar}>
          <h3>Nova instalação</h3>
          <div className="grade-2">
            <label>Facção ativa
              <select required value={form.factionId} onChange={(e) => setForm((v) => ({ ...v, factionId: e.target.value }))}>
                <option value="">Selecione…</option>
                {faccoes.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
            </label>
            <label>Imóvel registrado
              <select required value={form.propertyId} onChange={(e) => setForm((v) => ({ ...v, propertyId: e.target.value }))}>
                <option value="">Selecione…</option>
                {propriedades.map((p) => <option key={p.id} value={p.id}>{p.name ?? p.nome ?? p.id}</option>)}
              </select>
            </label>
            <label>Codinome
              <input required maxLength={160} value={form.codename} onChange={(e) => setForm((v) => ({ ...v, codename: e.target.value }))} />
            </label>
            <label>Categoria
              <input maxLength={80} value={form.category} onChange={(e) => setForm((v) => ({ ...v, category: e.target.value }))} />
            </label>
            <label>Compartimentação
              <select value={form.secrecy} onChange={(e) => setForm((v) => ({ ...v, secrecy: e.target.value }))}>
                <option value="restrita">Restrita</option><option value="sigilosa">Sigilosa</option><option value="compartimentada">Compartimentada</option>
              </select>
            </label>
          </div>
          <label>Finalidade secreta
            <textarea required maxLength={5000} rows={3} value={form.purpose} onChange={(e) => setForm((v) => ({ ...v, purpose: e.target.value }))} />
          </label>
          <button type="submit" disabled={salvando || !faccoes.length || !propriedades.length}>{salvando ? "Salvando…" : "Criar instalação"}</button>
          {(!faccoes.length || !propriedades.length) && <p className="meta">É necessário ter ao menos uma facção ativa e um imóvel registrado na campanha.</p>}
        </form>
      </section>

      <section className="cartao">
        <h3>Registro de instalações</h3>
        {carregando ? <p>Carregando…</p> : instalacoes.length === 0 ? <p className="meta">Nenhuma instalação cadastrada.</p> : (
          <div className="lista-registros">
            {instalacoes.map((item) => (
              <article className="registro-cartao" key={item.id}>
                <div className="linha-entre">
                  <div><h3>{item.codename}</h3><p className="meta">{item.category || "Sem categoria"} · {item.secrecy}</p></div>
                  <strong>{item.status}</strong>
                </div>
                <p>{item.purpose}</p>
                <p className="meta">Facção: {item.factionId} · Imóvel: {item.propertyId}</p>
                <div className="linha">
                  {item.status === "configurada" && <button className="mini" type="button" onClick={() => void alterarStatus(item, "ativa")}>Ativar</button>}
                  {item.status === "ativa" && <button className="mini secundario" type="button" onClick={() => void alterarStatus(item, "suspensa")}>Suspender</button>}
                  {item.status === "suspensa" && <button className="mini" type="button" onClick={() => void alterarStatus(item, "ativa")}>Reativar</button>}
                  {item.status !== "encerrada" && <button className="mini perigo" type="button" onClick={() => void alterarStatus(item, "encerrada")}>Encerrar</button>}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
