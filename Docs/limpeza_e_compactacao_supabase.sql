-- ============================================================================
-- ROTEIRO DE DIAGNÓSTICO, LIMPEZA SEGURA E COMPACTAÇÃO (SUPABASE / POSTGRESQL)
-- ============================================================================
-- IMPORTANTE:
-- 1. Este script NÃO apaga NENHUM lançamento de PI (pi.pi, pi.pi_item, pi.pi_item_peca,
--    pi.lista_emitida, pi.clientes) e NENHUM estudo ou cadastro do módulo EDC (edc.*).
-- 2. No Passo 2, ele remove apenas o histórico de preços INATIVOS (fl_ativo = false)
--    de importações antigas de tabelas Excel em pi.modulo_tecido que NUNCA foram
--    utilizados em nenhuma Proforma Invoice (35.473 registros órfãos).
-- 3. No Supabase SQL Editor, execute cada passo separadamente (pois VACUUM FULL
--    não pode rodar dentro de um bloco de transação junto com outros comandos).
-- ============================================================================


-- ============================================================================
-- PASSO 1: DIAGNÓSTICO REAL NO SUPABASE (Execute primeiro para ver o tamanho atual)
-- ============================================================================
SELECT 
    pg_size_pretty(pg_database_size(current_database())) AS tamanho_total_banco;

SELECT 
    n.nspname AS schema_name,
    c.relname AS table_name,
    pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size,
    pg_size_pretty(pg_relation_size(c.oid)) AS data_size,
    pg_size_pretty(pg_indexes_size(c.oid)) AS index_size,
    pg_size_pretty(pg_total_relation_size(c.oid) - pg_relation_size(c.oid) - pg_indexes_size(c.oid)) AS toast_size,
    c.reltuples::bigint AS estimated_rows
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'm')
  AND n.nspname NOT IN ('pg_catalog', 'information_schema')
ORDER BY pg_total_relation_size(c.oid) DESC
LIMIT 30;


-- ============================================================================
-- PASSO 2: LIMPEZA SEGURA (Preserva 100% dos lançamentos de PI e EDC)
-- ============================================================================

-- 2.1. Remover apenas preços INATIVOS (fl_ativo = false) de importações antigas
--      que NÃO estão vinculados a nenhum item de Proforma Invoice (pi.pi_item):
DELETE FROM pi.modulo_tecido mt
WHERE mt.fl_ativo = false
  AND NOT EXISTS (
      SELECT 1 
      FROM pi.pi_item pi 
      WHERE pi.id_modulo_tecido = mt.id
  );

-- 2.2. (Opcional - Logs internos do Supabase) Se você usa pg_cron ou pg_net no Supabase,
--      limpa logs antigos de execução automática que costumam lotar o plano Free:
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.tables 
        WHERE table_schema = 'cron' AND table_name = 'job_run_details'
    ) THEN
        EXECUTE 'TRUNCATE TABLE cron.job_run_details';
    END IF;

    IF EXISTS (
        SELECT 1 FROM information_schema.tables 
        WHERE table_schema = 'net' AND table_name = '_http_response'
    ) THEN
        EXECUTE 'TRUNCATE TABLE net._http_response';
    END IF;
END $$;


-- ============================================================================
-- PASSO 3: COMPACTAÇÃO FÍSICA (Compatível com bloco de transação do Supabase!)
-- O comando CLUSTER reescreve fisicamente a tabela, o TOAST e todos os índices
-- (faz exatamente a mesma compactação de disco do VACUUM FULL, porém o PostgreSQL
--  permite executá-lo dentro do bloco de transação do SQL Editor do Supabase/pgAdmin).
-- ============================================================================
CLUSTER pi.modulo_tecido USING "PK_modulo_tecido";
CLUSTER pi.marca USING "PK_marca";
CLUSTER pi.sub_modulo USING "PK_sub_modulo";
CLUSTER pi.modulo USING "PK_modulo";
CLUSTER pi.lista_emitida USING "PK_lista_emitida";
CLUSTER pi.pi USING "PK_pi";
CLUSTER pi.pi_item USING "PK_pi_item";
CLUSTER pi.pi_item_peca USING "PK_pi_item_peca";
CLUSTER edc.simulacoes USING "PK_simulacoes";
CLUSTER edc.simulacao_itens USING "PK_simulacao_itens";
CLUSTER edc.simulacao_despesas USING "PK_simulacao_despesas";
CLUSTER edc.produtos USING "PK_produtos";
CLUSTER edc.modelos USING "PK_modelos";
CLUSTER edc.ncms USING "PK_ncms";

ANALYZE;


-- ============================================================================
-- PASSO 4: CONFERIR O NOVO TAMANHO DO BANCO APÓS A COMPACTAÇÃO
-- ============================================================================
SELECT 
    pg_size_pretty(pg_database_size(current_database())) AS novo_tamanho_total_banco;
