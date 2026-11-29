-- Migração 003 (OBRIGATÓRIA para a triagem nova).
--
-- A seed 005 já aplicava estas colunas no banco de demonstração. Isso era
-- frágil: seed é dado, migration é estrutura. Quem clonasse o repositório e
-- rodasse só as migrations ficava com um banco em que a rota de conversa
-- grava e a rota clássica não.
--
-- Efeito:
--   * intensidade          (0 a 10)  -> "coleta de sintomas, intensidade"
--   * duracao_dias         (dias)    -> "duração"
--   * descricao            (texto)   -> relato livre vindo da conversa
--   * especialidades_recomendadas    -> o que a IA sugeriu
--
-- Seguro para rodar mais de uma vez (IF NOT EXISTS) e seguro para rodar
-- depois da seed 005: as colunas já existem e nada é perdido.

ALTER TABLE historico_triagem_paciente
  ADD COLUMN IF NOT EXISTS intensidade INTEGER,
  ADD COLUMN IF NOT EXISTS duracao_dias INTEGER,
  ADD COLUMN IF NOT EXISTS descricao TEXT,
  ADD COLUMN IF NOT EXISTS especialidades_recomendadas UUID[];

-- Regras de faixa no banco, não só no código.
-- (ADD CONSTRAINT não tem IF NOT EXISTS em versões antigas; por isso o bloco.)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_intensidade_faixa'
  ) THEN
    ALTER TABLE historico_triagem_paciente
      ADD CONSTRAINT ck_intensidade_faixa
      CHECK (intensidade IS NULL OR intensidade BETWEEN 0 AND 10);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_duracao_dias'
  ) THEN
    ALTER TABLE historico_triagem_paciente
      ADD CONSTRAINT ck_duracao_dias
      CHECK (duracao_dias IS NULL OR duracao_dias BETWEEN 0 AND 365);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'ck_descricao_tamanho'
  ) THEN
    ALTER TABLE historico_triagem_paciente
      ADD CONSTRAINT ck_descricao_tamanho
      CHECK (descricao IS NULL OR length(descricao) <= 600);
  END IF;
END $$;
