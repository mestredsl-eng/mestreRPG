-- Registra a entrega v1.1.3 na Central de Novidades.
-- O ID estável + INSERT OR IGNORE tornam o seed seguro para reexecução.
INSERT OR IGNORE INTO novidades (
  id, titulo, resumo, conteudo, versao, categoria, estado,
  publicado_em, autor_id, created_at, updated_at
) VALUES (
  '00000000-0000-4000-8000-000000000114',
  'Mestre RPG 1.1.3 — Território, fiscal público, folha privada e imóveis',
  'Relógio de mundo com mandato temporal, lugares e deslocamentos, fiscal público por território (erário, tributos, despesas e orçamento no ledger), folha privada de empregados com pro-rata e pagamento atômico, e registros de imóveis com transferência CAS e gates de lastro civil.',
  'A versão 1.1.3 aprofunda a camada territorial e econômica da campanha (issue #411, migrações 0069–0073). O relógio de mundo passa a carregar mandato temporal nos vínculos de órgão e serviço público, com vigência revalidada dentro de cada transação de mutação. A camada NAV ganha lugares do mundo com arquivamento, pedidos de deslocamento com eventos civis próprios e condução de veículos vinculada a personagem. O fiscal público (F6) traz erário por território, tributos, cobranças, despesas e orçamento — toda movimentação é perna no ledger financeiro existente, sem livro paralelo; competência com cargos de arrecadação e gasto, estorno de despesa com liberação de dotação e preflight fail-closed no migrate. A folha privada (F6d) gera obrigações salariais em ciclos de mundo (7/15/30 dias), com pro-rata no desligamento, pagamento atômico que prefere a conta pix do empregado e self-scope para consulta pelo trabalhador. Na camada civil, a tabela de imóveis registra titularidade exclusiva (personagem ou empresa), transferência com compare-and-swap anti-dupla-venda, locação manual e eventos públicos de domínio; campos civis sensíveis passam a exigir lastro processual ou override de mestre justificado e auditado, decisões de indeferimento exigem motivo, dados restritos são classificados por papel e registros civis ganham sinalização consultiva de possível duplicata.',
  '1.1.3',
  'novidade',
  'publicada',
  CAST(strftime('%s','now') AS INTEGER) * 1000,
  NULL,
  CAST(strftime('%s','now') AS INTEGER) * 1000,
  CAST(strftime('%s','now') AS INTEGER) * 1000
);
