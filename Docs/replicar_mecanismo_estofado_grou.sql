-- ============================================================================
-- REPLICAR PREÇOS DOS MECANISMOS DO ESTOFADO GROU (G0 -> G1 até G8)
-- ============================================================================
-- Seguro para rodar direto no SQL Editor do Supabase (Produção):
-- - Não depende de IDs fixos (localiza por marca, descrição e nome do tecido).
-- - Idempotente: não duplica registros se for executado mais de uma vez.
-- - Insere exatamente 24 registros (3 mecanismos x 8 tecidos: G1 a G8)
--   com o mesmo valor de G0 (1.294,38 / 2.211,30 / 3.126,60).
-- ============================================================================

BEGIN;

-- 1. Garantir que a sequência do ID de pi.modulo_tecido esteja sincronizada
SELECT setval(
    pg_get_serial_sequence('pi.modulo_tecido', 'id'),
    COALESCE((SELECT MAX(id) FROM pi.modulo_tecido), 0) + 1,
    false
);

-- 2. Replicar o preço ativo de G0 dos mecanismos do ESTOFADO GROU para G1 até G8
INSERT INTO pi.modulo_tecido (
    id_modulo,
    id_tecido,
    valor_tecido,
    codigo_modulo_tecido,
    dt_ultima_revisao,
    fl_ativo,
    data_hora_inativacao
)
SELECT
    mt_g0.id_modulo,
    t_dest.id AS id_tecido,
    mt_g0.valor_tecido,
    mt_g0.codigo_modulo_tecido,
    mt_g0.dt_ultima_revisao,
    true AS fl_ativo,
    NULL AS data_hora_inativacao
FROM pi.modulo_tecido mt_g0
JOIN pi.modulo m ON m.id = mt_g0.id_modulo
JOIN pi.marca ma ON ma.id = m.id_marca
JOIN pi.tecido t_g0 ON t_g0.id = mt_g0.id_tecido
CROSS JOIN pi.tecido t_dest
WHERE UPPER(TRIM(ma.nome)) = 'ESTOFADO GROU'
  AND UPPER(TRIM(m.descricao)) IN ('MECANISMO 1 ASS', 'MECANISMO 2 ASS', 'MECANISMO 3 ASS')
  AND UPPER(TRIM(t_g0.nome)) = 'G0'
  AND mt_g0.fl_ativo = true
  AND UPPER(TRIM(t_dest.nome)) IN ('G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8')
  AND NOT EXISTS (
      SELECT 1
      FROM pi.modulo_tecido mt_ex
      WHERE mt_ex.id_modulo = mt_g0.id_modulo
        AND mt_ex.id_tecido = t_dest.id
        AND mt_ex.fl_ativo = true
  );

-- 3. Conferência do resultado
SELECT
    ma.nome AS marca,
    m.id AS id_modulo,
    m.descricao,
    count(mt.id) AS total_tecidos_ativos,
    string_agg(t.nome || ': ' || mt.valor_tecido, ', ' ORDER BY t.id) AS precos_ativos
FROM pi.modulo m
JOIN pi.marca ma ON ma.id = m.id_marca
JOIN pi.modulo_tecido mt ON mt.id_modulo = m.id AND mt.fl_ativo = true
JOIN pi.tecido t ON t.id = mt.id_tecido
WHERE UPPER(TRIM(ma.nome)) = 'ESTOFADO GROU'
  AND UPPER(TRIM(m.descricao)) IN ('MECANISMO 1 ASS', 'MECANISMO 2 ASS', 'MECANISMO 3 ASS')
GROUP BY ma.nome, m.id, m.descricao
ORDER BY m.id;

COMMIT;
