-- ============================================================================
-- 006 — Ajustes da pré-triagem depois da devolutiva da professora
--
-- O que este seed faz:
--
-- 1. DESATIVA a pergunta "Há quanto tempo esses sintomas começaram?" e a
--    "Descreva os sintomas que você está sentindo e há quanto tempo começaram."
--
--    Motivo: a partir da versão com IA, a duração passou a ser um campo próprio
--    (duracao_dias) e a descrição livre tem um campo próprio (descricao).
--    Manter as duas perguntas de texto fazia a mesma informação ser pedida
--    três vezes na mesma tela.
--
--    NÃO apagamos as linhas: o histórico de triagens já registradas continua
--    apontando para elas. Desativar preserva o passado e limpa o presente.
--
-- 2. Mantém intacta a "Há quantos dias os sintomas começaram?" da categoria
--    Sintomas respiratórios, que fica como registro histórico do formato
--    antigo. Ela sai da tela pelo mesmo mecanismo (ver abaixo).
--
-- Idempotente: pode rodar mais de uma vez sem erro.
-- ============================================================================

-- ─── 1. Estrutura: marcar perguntas desativadas ─────────────────────────────

ALTER TABLE perguntas_categoria
  ADD COLUMN IF NOT EXISTS ativa BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN perguntas_categoria.ativa IS
  'false = pergunta fora da tela, mas preservada para o histórico de triagens.';

-- ─── 2. Desativar as perguntas de duração em texto ──────────────────────────
-- A duração agora é o campo numérico duracao_dias.

UPDATE perguntas_categoria
SET ativa = false
WHERE ativa = true
  AND (
    texto_pergunta ILIKE 'Há quanto tempo esses sintomas começaram%'
    OR texto_pergunta ILIKE 'Ha quanto tempo esses sintomas começaram%'
  );

-- A categoria "Outros sintomas" pedia a descrição e a duração num único campo.
-- Como os dois já existem em campos próprios (descricao e duracao_dias),
-- a pergunta também sai da tela.
UPDATE perguntas_categoria
SET ativa = false
WHERE ativa = true
  AND texto_pergunta ILIKE 'Descreva os sintomas que você está sentindo e há quanto tempo%';

-- ─── 3. Conferência ─────────────────────────────────────────────────────────

DO $$
DECLARE
  desativadas integer;
  restantes   integer;
BEGIN
  SELECT COUNT(*) INTO desativadas FROM perguntas_categoria WHERE ativa = false;
  SELECT COUNT(*) INTO restantes   FROM perguntas_categoria WHERE ativa = true;

  RAISE NOTICE 'Perguntas desativadas: %', desativadas;
  RAISE NOTICE 'Perguntas ativas: %', restantes;
END $$;
