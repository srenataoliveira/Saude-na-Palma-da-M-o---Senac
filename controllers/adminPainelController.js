const Agendamento = require('../models/Agendamento');

// GET /admin/painel?inicio=YYYY-MM-DD&fim=YYYY-MM-DD
//
// Números do painel administrativo. A agregação é feita aqui e não no front:
// a tela não precisa receber a lista inteira para somar, e o dado que sai
// daqui já vem sem identificação de paciente.
async function obterPainel(req, res) {
  try {
    const { inicio, fim } = req.query;

    const DATA_REGEX = /^\d{4}-\d{2}-\d{2}$/;

    if (inicio && !DATA_REGEX.test(String(inicio))) {
      return res.status(400).json({ error: 'Data inicial inválida' });
    }

    if (fim && !DATA_REGEX.test(String(fim))) {
      return res.status(400).json({ error: 'Data final inválida' });
    }

    if (inicio && fim && String(inicio) > String(fim)) {
      return res.status(400).json({
        error: 'A data inicial deve ser anterior ou igual à data final'
      });
    }

    const registros = await Agendamento.getParaPainel({ inicio, fim });

    const porClinica = new Map();
    const porStatus = new Map();
    const porData = new Map();

    for (const registro of registros) {
      const clinica = registro.clinica || 'Sem clínica';
      const status = registro.status || 'Agendado';
      const data = String(registro.data_consulta).slice(0, 10);

      porClinica.set(clinica, (porClinica.get(clinica) || 0) + 1);
      porStatus.set(status, (porStatus.get(status) || 0) + 1);
      porData.set(data, (porData.get(data) || 0) + 1);
    }

    const total = registros.length;
    const cancelados = porStatus.get('Cancelado') || 0;

    return res.json({
      total,
      cancelados,
      agendados: porStatus.get('Agendado') || 0,
      concluidos: porStatus.get('Concluido') || 0,
      taxaCancelamento: total > 0 ? Number(((cancelados / total) * 100).toFixed(1)) : 0,
      porClinica: [...porClinica.entries()]
        .map(([clinica, quantidade]) => ({ clinica, quantidade }))
        .sort((a, b) => b.quantidade - a.quantidade),
      porStatus: [...porStatus.entries()]
        .map(([status, quantidade]) => ({ status, quantidade }))
        .sort((a, b) => b.quantidade - a.quantidade),
      porData: [...porData.entries()]
        .map(([data, quantidade]) => ({ data, quantidade }))
        .sort((a, b) => a.data.localeCompare(b.data))
    });
  } catch (error) {
    console.error('Erro ao montar o painel:', error.name);
    return res.status(500).json({ error: 'Não foi possível carregar o painel' });
  }
}

module.exports = { obterPainel };
