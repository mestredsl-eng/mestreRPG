import { useCallback, useEffect, useState, type FormEvent } from "react";

type Faccao = { id: string; name: string; status: string };
type Propriedade = { id: string; tipo?: string; status?: string };
type Personagem = { id: string; name: string; status: string; isNpc: boolean };
type Staff = { id: string; characterId: string; characterName: string; functionKey: string | null; status: string };
type Task = { id: string; title: string; instructions: string; status: string; priority: number; assignedStaffId: string | null };
type Grant = { id: string; staffId: string; scope: string; targetId: string; status: string; reason: string | null };
type Detalhe = { equipe?: Staff[]; tarefas?: Task[]; acessos?: Grant[] };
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
  const [personagens, setPersonagens] = useState<Personagem[]>([]);
  const [detalhes, setDetalhes] = useState<Record<string, Detalhe>>({});
  const [novoMembro, setNovoMembro] = useState<Record<string, { characterId: string; functionKey: string }>>({});
  const [novaTarefa, setNovaTarefa] = useState<Record<string, { title: string; instructions: string; assignedStaffId: string }>>({});
  const [novoAcesso, setNovoAcesso] = useState<Record<string, { staffId: string; scope: string; targetId: string }>>({});
  const [form, setForm] = useState({ factionId: "", propertyId: "", codename: "", purpose: "", category: "", secrecy: "restrita" });
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setCarregando(true);
    setErro(null);
    try {
      const [lista, fs, ps, cs] = await Promise.all([
        requisicao<{ instalacoes: Instalacao[] }>(campaignId, "instalacoes-experimentais"),
        requisicao<{ faccoes: Faccao[] }>(campaignId, "faccoes?limite=100"),
        requisicao<{ propriedades: Propriedade[] }>(campaignId, "properties"),
        requisicao<{ personagens: Personagem[] }>(campaignId, "characters?limite=100"),
      ]);
      setInstalacoes(lista.instalacoes);
      setFaccoes(fs.faccoes.filter((f) => f.status === "ativa"));
      setPropriedades(ps.propriedades);
      setPersonagens(cs.personagens.filter((p) => p.status === "aprovada" || p.status === "reaberta"));
      const novosDetalhes = await Promise.all(lista.instalacoes.map(async (item) => {
        const detalhe = await requisicao<Detalhe>(campaignId, `instalacoes-experimentais/${encodeURIComponent(item.id)}/visao`);
        return [item.id, detalhe] as const;
      }));
      setDetalhes(Object.fromEntries(novosDetalhes));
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

  const adicionarMembro = async (item: Instalacao) => {
    const form = novoMembro[item.id];
    if (!form?.characterId) return;
    setErro(null);
    try {
      await requisicao(campaignId, `instalacoes-experimentais/${encodeURIComponent(item.id)}/equipe`, {
        method: "POST", body: JSON.stringify({ characterId: form.characterId, functionKey: form.functionKey.trim() || null, requestId: crypto.randomUUID() }),
      });
      setNovoMembro((v) => ({ ...v, [item.id]: { characterId: "", functionKey: "" } }));
      await carregar();
    } catch (e) { setErro(e instanceof Error ? e.message : "Falha ao adicionar equipe"); }
  };

  const criarTarefa = async (item: Instalacao) => {
    const form = novaTarefa[item.id];
    if (!form?.title.trim() || !form.instructions.trim()) return;
    setErro(null);
    try {
      await requisicao(campaignId, `instalacoes-experimentais/${encodeURIComponent(item.id)}/tarefas`, {
        method: "POST", body: JSON.stringify({ title: form.title.trim(), instructions: form.instructions.trim(), assignedStaffId: form.assignedStaffId || null, requestId: crypto.randomUUID() }),
      });
      setNovaTarefa((v) => ({ ...v, [item.id]: { title: "", instructions: "", assignedStaffId: "" } }));
      await carregar();
    } catch (e) { setErro(e instanceof Error ? e.message : "Falha ao criar tarefa"); }
  };

  const concederAcesso = async (item: Instalacao) => {
    const form = novoAcesso[item.id];
    if (!form?.staffId) return;
    setErro(null);
    try {
      await requisicao(campaignId, `instalacoes-experimentais/${encodeURIComponent(item.id)}/acessos`, {
        method: "POST", body: JSON.stringify({ staffId: form.staffId, scope: form.scope, ...(form.scope === "existencia" ? { targetId: "__existencia__" } : form.scope === "tarefa" ? { targetId: form.targetId || "__all__" } : { targetId: "__all__" }) }),
      });
      setNovoAcesso((v) => ({ ...v, [item.id]: { ...form, targetId: "" } }));
      await carregar();
    } catch (e) { setErro(e instanceof Error ? e.message : "Falha ao conceder acesso"); }
  };

  const revogarAcesso = async (item: Instalacao, grantId: string) => {
    setErro(null);
    try {
      await requisicao(campaignId, `instalacoes-experimentais/${encodeURIComponent(item.id)}/acessos/${encodeURIComponent(grantId)}/revogar`, { method: "POST", body: JSON.stringify({ reason: "Revogado pelo painel do Mestre" }) });
      await carregar();
    } catch (e) { setErro(e instanceof Error ? e.message : "Falha ao revogar acesso"); }
  };

  const alterarStatusEquipe = async (item: Instalacao, staffId: string, status: string) => {
    setErro(null);
    try {
      await requisicao(campaignId, `instalacoes-experimentais/${encodeURIComponent(item.id)}/equipe/${encodeURIComponent(staffId)}`, { method: "PATCH", body: JSON.stringify({ status }) });
      await carregar();
    } catch (e) { setErro(e instanceof Error ? e.message : "Falha ao alterar equipe"); }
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
                {propriedades.map((p) => <option key={p.id} value={p.id}>{p.tipo ?? p.id}</option>)}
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
                <details className="detalhes-instalacao">
                  <summary>Equipe, tarefas e permissões</summary>
                  <div className="formulario">
                    <h4>Equipe ativa</h4>
                    {(detalhes[item.id]?.equipe ?? []).map((staff) => <div className="linha-entre" key={staff.id}>
                      <span>{staff.characterName} · {staff.functionKey || "Sem função"} · {staff.status}</span>
                      {staff.status === "ativo"
                        ? <button className="mini perigo" type="button" onClick={() => void alterarStatusEquipe(item, staff.id, "suspenso")}>Suspender</button>
                        : staff.status === "suspenso"
                          ? <button className="mini" type="button" onClick={() => void alterarStatusEquipe(item, staff.id, "ativo")}>Reativar</button>
                          : <span className="meta">Vínculo encerrado</span>}
                    </div>)}
                    <div className="grade-2">
                      <label>Personagem<select value={novoMembro[item.id]?.characterId ?? ""} onChange={(e) => setNovoMembro((v) => ({ ...v, [item.id]: { characterId: e.target.value, functionKey: v[item.id]?.functionKey ?? "" } }))}><option value="">Selecione…</option>{personagens.map((p) => <option key={p.id} value={p.id}>{p.name}{p.isNpc ? " (NPC)" : ""}</option>)}</select></label>
                      <label>Função<input value={novoMembro[item.id]?.functionKey ?? ""} maxLength={80} onChange={(e) => setNovoMembro((v) => ({ ...v, [item.id]: { characterId: v[item.id]?.characterId ?? "", functionKey: e.target.value } }))} /></label>
                    </div>
                    <button type="button" className="mini" disabled={!novoMembro[item.id]?.characterId} onClick={() => void adicionarMembro(item)}>Adicionar à equipe</button>
                    <h4>Tarefas</h4>
                    {(detalhes[item.id]?.tarefas ?? []).map((task) => <div className="linha-entre" key={task.id}>
                      <span>{task.title} · {task.status} · prioridade {task.priority}</span>
                      {task.status !== "concluida" && task.status !== "cancelada" && <select aria-label={`Status da tarefa ${task.title}`} value={task.status} onChange={(e) => void requisicao(campaignId, `instalacoes-experimentais/${encodeURIComponent(item.id)}/tarefas/${encodeURIComponent(task.id)}`, { method: "PATCH", body: JSON.stringify({ status: e.target.value }) }).then(carregar).catch((e) => setErro(e instanceof Error ? e.message : "Falha ao alterar tarefa"))}>
                        {task.status === "pendente" && <option value="pendente" disabled>Pendente</option>}<option value="em_andamento">Em andamento</option><option value="bloqueada">Bloqueada</option><option value="concluida">Concluída</option><option value="cancelada">Cancelada</option>
                      </select>}
                    </div>)}
                    <label>Título<input maxLength={160} value={novaTarefa[item.id]?.title ?? ""} onChange={(e) => setNovaTarefa((v) => ({ ...v, [item.id]: { title: e.target.value, instructions: v[item.id]?.instructions ?? "", assignedStaffId: v[item.id]?.assignedStaffId ?? "" } }))} /></label>
                    <label>Instruções<textarea rows={2} maxLength={4000} value={novaTarefa[item.id]?.instructions ?? ""} onChange={(e) => setNovaTarefa((v) => ({ ...v, [item.id]: { title: v[item.id]?.title ?? "", instructions: e.target.value, assignedStaffId: v[item.id]?.assignedStaffId ?? "" } }))} /></label>
                    <label>Responsável<select value={novaTarefa[item.id]?.assignedStaffId ?? ""} onChange={(e) => setNovaTarefa((v) => ({ ...v, [item.id]: { title: v[item.id]?.title ?? "", instructions: v[item.id]?.instructions ?? "", assignedStaffId: e.target.value } }))}><option value="">Sem responsável</option>{(detalhes[item.id]?.equipe ?? []).map((staff) => <option key={staff.id} value={staff.id}>{staff.characterName}</option>)}</select></label>
                    <button type="button" className="mini" disabled={!novaTarefa[item.id]?.title.trim() || !novaTarefa[item.id]?.instructions.trim()} onClick={() => void criarTarefa(item)}>Criar tarefa</button>
                    <h4>Concessões de acesso</h4>
                    {(detalhes[item.id]?.acessos ?? []).map((grant) => <div className="linha-entre" key={grant.id}><span>{grant.scope} · {grant.targetId} · {grant.status}</span>{grant.status === "ativa" && <button type="button" className="mini perigo" onClick={() => void revogarAcesso(item, grant.id)}>Revogar</button>}</div>)}
                    <div className="grade-2">
                      <label>Membro da equipe<select value={novoAcesso[item.id]?.staffId ?? ""} onChange={(e) => setNovoAcesso((v) => ({ ...v, [item.id]: { staffId: e.target.value, scope: v[item.id]?.scope ?? "existencia", targetId: v[item.id]?.targetId ?? "" } }))}><option value="">Selecione…</option>{(detalhes[item.id]?.equipe ?? []).map((staff) => <option key={staff.id} value={staff.id}>{staff.characterName}</option>)}</select></label>
                      <label>Escopo<select value={novoAcesso[item.id]?.scope ?? "existencia"} onChange={(e) => setNovoAcesso((v) => ({ ...v, [item.id]: { staffId: v[item.id]?.staffId ?? "", scope: e.target.value, targetId: v[item.id]?.targetId ?? "" } }))}>{["existencia","localizacao","tarefa","equipe","recursos","finalidade","sujeitos"].map((scope) => <option key={scope} value={scope}>{scope}</option>)}</select></label>
                    </div>
                    {novoAcesso[item.id]?.scope === "tarefa" && <label>Tarefa específica<select value={novoAcesso[item.id]?.targetId ?? ""} onChange={(e) => setNovoAcesso((v) => ({ ...v, [item.id]: { staffId: v[item.id]?.staffId ?? "", scope: "tarefa", targetId: e.target.value } }))}><option value="">Todas as tarefas</option>{(detalhes[item.id]?.tarefas ?? []).map((task) => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label>}
                    <button type="button" className="mini" disabled={!novoAcesso[item.id]?.staffId} onClick={() => void concederAcesso(item)}>Conceder acesso</button>
                  </div>
                </details>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
