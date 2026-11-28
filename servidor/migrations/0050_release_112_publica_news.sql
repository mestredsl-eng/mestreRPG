-- Registra a entrega v1.1.2 na Central de Novidades.
-- O ID estável + INSERT OR IGNORE tornam o seed seguro para reexecução.
INSERT OR IGNORE INTO novidades (
  id, titulo, resumo, conteudo, versao, categoria, estado,
  publicado_em, autor_id, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000113',
  'Mestre RPG 1.1.2 — Internet pública: sites, anúncios, perfis e pesquisa',
  'Sites e páginas publicáveis, anúncios e classificados com expiração, perfis públicos com ativação, pesquisa multi-escopo com paginação keyset, export/import do conteúdo público, patrocínio automático, live simulado com métricas e melhorias de acessibilidade.',
  'A versão 1.1.2 amplia a Internet diegética além de contas, contatos e conversas. Personagens elegíveis podem manter sites com páginas publicadas e navegáveis por outros personagens autorizados (W1/W3). A camada de publicações (W4/W5) permite postagem, edição e ciclo de vida com visibilidade por audiência. Anúncios e classificados (W6/W7/W8) entram com expiração derivada na leitura, anonimato restrito aos tipos previstos e contato pelo fluxo de contatos existente. Perfis públicos (W9/W10) têm ativação irreversível, avatar próprio e timeline com visibilidade correta — contatos nunca aparecem em busca ou agregados. A pesquisa (W2) cobre múltiplos escopos com paginação keyset após o filtro de visibilidade, devolvendo resultados realmente visíveis. O conteúdo público pode ser exportado e importado entre campanhas (D6) com referências opacas e deduplicação por linhagem. Patrocínios automáticos (acordos bilaterais com liquidação no ledger financeiro e sweeper de data-alvo) e lives simuladas com métricas completam a camada social. Na progressão, a compra de nível ganha estorno auditado com trava de nível-alvo e validação de pré-requisitos, e o XP passa a ser contabilizado por sessão (#386). No VTT, o mestre pode definir HP manual em tokens sem ficha, projetado somente após o filtro de destinatário (#259). A interface passa a sinalizar o estado de conexão e a última sincronização da campanha (#285). Na ficha do personagem, a criação abre direto a edição e as abas de Equipamento/Armazém e Patrimônio ganham semântica ARIA completa de tablist, filtro de eventos socket por ficha e âncora de navegação até o painel Patrimônio. O boot agora reconhece o esquema do banco de forma fail-closed, verificando a identidade por replay real das migrações (#391). Toda escrita sensível revalida titularidade, arquivamento e morte dentro da transação, e o backup/restore cobre perfis e patrocínios com validação de integridade.',
  '1.1.2',
  'novidade',
  'publicada',
  CAST(strftime('%s','now') AS INTEGER) * 1000,
  NULL,
  CAST(strftime('%s','now') AS INTEGER) * 1000,
  CAST(strftime('%s','now') AS INTEGER) * 1000
);
