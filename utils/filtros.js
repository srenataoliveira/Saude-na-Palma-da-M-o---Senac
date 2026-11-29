// Filtros e buscas das listagens públicas.
//
// Ficam aqui, e não dentro do controller, por dois motivos:
//   1. dá para testar sem subir banco nem servidor;
//   2. as três listagens (clínicas, especialidades, profissionais) usam
//      exatamente a mesma regra de comparação — e regra duplicada é regra
//      que uma hora diverge.

const MAX_BUSCA = 100;

// "Cardiologia" digitado pela pessoa vira ['cardiologia'].
// Também aceitamos a palavra inteira separada, para o caso de nome composto.
function normalizarTexto(valor) {
  return String(valor ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, ''); // remove acento: "Oftalmológia" = "oftalmologia"
}

// Monta o trecho de WHERE para "o nome contém este texto".
// Usamos ILIKE (case-insensitive) e unaccent quando a extensão existir,
// caindo para comparação simples se ela não estiver instalada.
function termoDeBusca(bruto) {
  const termo = normalizarTexto(bruto).slice(0, MAX_BUSCA);

  if (!termo) return null;

  // Escapa os curingas do LIKE: quem digita "%" não deve virar "todos".
  return termo.replace(/[\\%_]/g, '\\$&');
}

// Verifica se um identificador de especialidade foi informado.
// Devolve o valor aparado, ou null quando não há filtro.
function filtroEspecialidade(bruto) {
  if (bruto === undefined || bruto === null) return null;

  const valor = String(bruto).trim();

  return valor === '' ? null : valor;
}

module.exports = {
  MAX_BUSCA,
  normalizarTexto,
  termoDeBusca,
  filtroEspecialidade
};
