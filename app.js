// COLE AQUI A URL DO SEU WEB APP DO APPS SCRIPT (.../exec)
const API_URL = 'https://script.google.com/macros/s/AKfycbwfA4KUwHAZsK3RSK9MowY5uLtu2DDuhuvm9AmDrFh_vtdIOviUDOYG7ApK_gGqmJyD/exec';

let sessaoAtual = null;
let appData = { veiculos: {}, listaVeiculos: [], motoristas: {}, historico: [], kmTotalRodado: 0 };
let movimentoSelecionado = 'SAÍDA';
let mediaStream = null;
let chartTipoInst = null;
let chartStatusInst = null;

setInterval(() => {
  const el = document.getElementById('clock-now');
  if (el) el.innerText = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}, 1000);

document.addEventListener('DOMContentLoaded', () => {
  aplicarTemaSalvo();
  bindEvents();
  verificarSessaoSalva();
});

// ==========================================================
// GERENCIAMENTO DE TEMA (LIGHT / DARK)
// ==========================================================
function aplicarTemaSalvo() {
  const tema = localStorage.getItem('ellca_gate_theme') || 'dark';
  const isLight = tema === 'light';
  document.body.classList.toggle('light-theme', isLight);
  const icon = document.getElementById('theme-icon');
  if (icon) icon.innerText = isLight ? '🌙' : '☀️';
}

function alternarTema() {
  const isLight = !document.body.classList.contains('light-theme');
  document.body.classList.toggle('light-theme', isLight);
  localStorage.setItem('ellca_gate_theme', isLight ? 'light' : 'dark');
  document.getElementById('theme-icon').innerText = isLight ? '🌙' : '☀️';

  if (appData.listaVeiculos.length > 0) {
    renderDashboard();
  }
}

// ==========================================================
// NAVEGAÇÃO ENTRE ABAS (Portaria / Dashboard / Frota)
// ==========================================================
function abrirAba(tab) {
  document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.remove('active'));
  const target = document.getElementById('view-' + tab);
  if (target) target.classList.add('active');
  document.querySelectorAll(`[data-tab="${tab}"]`).forEach(b => b.classList.add('active'));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function bindEvents() {
  document.getElementById('login-form').addEventListener('submit', fazerLogin);
  document.getElementById('btn-logout').addEventListener('click', fazerLogout);
  document.getElementById('btn-theme').addEventListener('click', alternarTema);

  document.querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => abrirAba(btn.getAttribute('data-tab')));
  });

  document.getElementById('select-placa').addEventListener('change', onSelectPlaca);
  document.getElementById('btn-saida').addEventListener('click', () => setMovimento('SAÍDA'));
  document.getElementById('btn-entrada').addEventListener('click', () => setMovimento('ENTRADA'));
  document.getElementById('input-matricula').addEventListener('input', onInputMatricula);
  document.getElementById('btn-enviar').addEventListener('click', enviarRegistro);
  document.getElementById('btn-refresh').addEventListener('click', atualizarDados);
  document.getElementById('filtro-frota').addEventListener('input', renderTabelaFrota);

  document.getElementById('btn-open-camera').addEventListener('click', abrirCamera);
  document.getElementById('btn-close-camera').addEventListener('click', fecharCamera);
  document.getElementById('btn-capture-ocr').addEventListener('click', capturarELerPlaca);
}

// ==========================================================
// AUTENTICAÇÃO PERSISTENTE (Usuário + Senha Matrícula)
// ==========================================================
async function verificarSessaoSalva() {
  const salva = localStorage.getItem('ellca_gate_auth_v5');
  if (!salva) return;

  try {
    const creds = JSON.parse(salva);
    const res = await chamarAPI({ acao: 'login', login: creds.login, senha: creds.senha });
    if (res.sucesso) {
      liberarApp(creds, res.usuario, res.dados);
    } else {
      localStorage.removeItem('ellca_gate_auth_v5');
    }
  } catch (e) {
    localStorage.removeItem('ellca_gate_auth_v5');
  }
}

async function fazerLogin(e) {
  e.preventDefault();
  const login = document.getElementById('login-usuario').value.trim().toLowerCase();
  const senha = document.getElementById('login-senha').value.trim();
  const btn = document.getElementById('btn-login');
  const errEl = document.getElementById('login-error');

  errEl.style.display = 'none';
  btn.disabled = true;
  btn.innerText = 'Validando acesso...';

  try {
    const res = await chamarAPI({ acao: 'login', login, senha });
    if (!res.sucesso) throw new Error(res.mensagem);

    const creds = { login, senha };
    localStorage.setItem('ellca_gate_auth_v5', JSON.stringify(creds));
    liberarApp(creds, res.usuario, res.dados);
  } catch (err) {
    errEl.innerText = err.message;
    errEl.style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.innerText = 'Entrar no Sistema';
  }
}

function liberarApp(creds, usuario, dados) {
  sessaoAtual = { ...creds, ...usuario };
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('app-shell').style.display = 'block';
  // Exibe na tela o Nome_Exibicao da planilha (ex: Rodrigo Lopes) + Perfil
  document.getElementById('user-badge-info').innerText = `${usuario.nomeExibicao} • ${usuario.perfil}`;
  aplicarDadosNaTela(dados);
}

function fazerLogout() {
  fecharCamera();
  sessaoAtual = null;
  localStorage.removeItem('ellca_gate_auth_v5');
  document.getElementById('login-senha').value = '';
  document.getElementById('app-shell').style.display = 'none';
  document.getElementById('login-screen').style.display = 'flex';
}

async function chamarAPI(payload) {
  const resp = await fetch(API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(payload)
  });
  return await resp.json();
}

async function atualizarDados() {
  if (!sessaoAtual) return;
  try {
    const res = await chamarAPI({ acao: 'dados', login: sessaoAtual.login, senha: sessaoAtual.senha });
    if (res.sucesso) {
      aplicarDadosNaTela(res.dados);
      showAlert('Dados sincronizados com a planilha.', 'success');
    }
  } catch (err) {
    showAlert('Erro ao sincronizar dados.', 'error');
  }
}

function aplicarDadosNaTela(data) {
  appData = data;

  const sel = document.getElementById('select-placa');
  const valorAtual = sel.value;
  sel.innerHTML = '<option value="">-- Selecione ou leia pela câmera --</option>';

  data.listaVeiculos.forEach(v => {
    const opt = document.createElement('option');
    opt.value = v.placa;
    opt.textContent = `${v.placa} • ${v.modelo} (${v.equipamento})`;
    sel.appendChild(opt);
  });

  const datalistMot = document.getElementById('lista-motoristas');
  datalistMot.innerHTML = '';
  Object.values(data.motoristas)
    .filter(m => m.status === 'ATIVO')
    .sort((a, b) => a.nome.localeCompare(b.nome))
    .forEach(m => {
      const opt = document.createElement('option');
      opt.value = `${m.matricula} - ${m.nome}`;
      datalistMot.appendChild(opt);
    });

  const urlParams = new URLSearchParams(window.location.search);
  const placaUrl = (urlParams.get('placa') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (placaUrl && appData.veiculos[placaUrl]) {
    sel.value = placaUrl;
    onSelectPlaca();
  } else if (valorAtual && appData.veiculos[valorAtual]) {
    sel.value = valorAtual;
    onSelectPlaca();
  }

  renderRecentList();
  renderDashboard();
  renderTabelaFrota();
}

// ==========================================================
// CÂMERA + OCR DE PLACAS
// ==========================================================
async function abrirCamera() {
  if (!sessaoAtual) return;
  const panel = document.getElementById('camera-panel');
  const video = document.getElementById('camera-video');
  const status = document.getElementById('ocr-status');

  panel.style.display = 'block';
  status.innerText = 'Iniciando câmera traseira...';

  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
    video.srcObject = mediaStream;
    status.innerText = 'Enquadre a placa no retângulo azul e toque em Capturar';
  } catch (err) {
    status.innerText = 'Erro ao acessar câmera. Verifique a permissão HTTPS.';
  }
}

function fecharCamera() {
  if (mediaStream) {
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
  }
  document.getElementById('camera-panel').style.display = 'none';
}

async function capturarELerPlaca() {
  const video = document.getElementById('camera-video');
  const canvas = document.getElementById('camera-canvas');
  const status = document.getElementById('ocr-status');
  const btnCap = document.getElementById('btn-capture-ocr');

  if (!video.videoWidth) return;

  btnCap.disabled = true;
  status.innerText = 'Processando imagem e lendo placa (OCR)...';

  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const cropW = Math.floor(vw * 0.78);
  const cropH = Math.floor(vh * 0.38);
  const cropX = Math.floor((vw - cropW) / 2);
  const cropY = Math.floor((vh - cropH) / 2);

  canvas.width = cropW;
  canvas.height = cropH;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

  const imgData = ctx.getImageData(0, 0, cropW, cropH);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const contrast = gray > 125 ? 255 : 0;
    d[i] = d[i + 1] = d[i + 2] = contrast;
  }
  ctx.putImageData(imgData, 0, 0);

  try {
    const result = await Tesseract.recognize(canvas, 'eng', {
      tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    });

    const textoLimpo = (result.data.text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    const placaEncontrada = encontrarPlacaNaFrota(textoLimpo);

    if (placaEncontrada) {
      document.getElementById('select-placa').value = placaEncontrada;
      onSelectPlaca();
      fecharCamera();
      showAlert(`Placa ${placaEncontrada} identificada pela câmera!`, 'success');
    } else {
      status.innerText = `Lido: "${textoLimpo || 'nada'}". Aproxime mais da placa e tente novamente.`;
    }
  } catch (err) {
    status.innerText = 'Falha na leitura OCR. Tente novamente.';
  } finally {
    btnCap.disabled = false;
  }
}

function encontrarPlacaNaFrota(textoOcr) {
  if (!textoOcr || textoOcr.length < 6) return null;
  const placasCadastradas = Object.keys(appData.veiculos);

  for (const placa of placasCadastradas) {
    if (textoOcr.includes(placa)) return placa;
  }

  const candidatos = [];
  for (let i = 0; i <= textoOcr.length - 7; i++) {
    candidatos.push(textoOcr.substring(i, i + 7));
  }
  if (textoOcr.length === 6) candidatos.push(textoOcr);

  let melhorPlaca = null;
  let menorDistancia = 2;

  for (const cand of candidatos) {
    for (const placa of placasCadastradas) {
      const dist = levenshtein(cand, placa);
      if (dist < menorDistancia) {
        menorDistancia = dist;
        melhorPlaca = placa;
      }
    }
  }
  return melhorPlaca;
}

function levenshtein(a, b) {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 0; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      m[i][j] = a[i - 1] === b[j - 1]
        ? m[i - 1][j - 1]
        : Math.min(m[i - 1][j - 1] + 1, m[i][j - 1] + 1, m[i - 1][j] + 1);
    }
  }
  return m[a.length][b.length];
}

// ==========================================================
// REGRAS DE NEGÓCIO, MOTORISTA & ENVIO DIRETO AO DASHBOARD
// ==========================================================
function onSelectPlaca() {
  const placa = document.getElementById('select-placa').value;
  const card = document.getElementById('vehicle-card');
  if (!placa || !appData.veiculos[placa]) {
    card.style.display = 'none';
    return;
  }

  const v = appData.veiculos[placa];
  card.style.display = 'block';
  document.getElementById('v-placa').innerText = v.placa;
  document.getElementById('v-modelo').innerText = `${v.modelo} (${v.tipo})`;
  document.getElementById('v-equipamento').innerText = v.equipamento || '-';
  document.getElementById('v-ult-km').innerText = v.ultimoKm ? `${v.ultimoKm.toLocaleString('pt-BR')} km` : 'Sem registro';
  document.getElementById('v-ult-mot').innerText = v.ultimoMotorista;

  const badge = document.getElementById('v-status-badge');
  if (v.ultimoMovimento === 'SAÍDA') {
    badge.innerText = 'EM CAMPO • SUGERIDO: ENTRADA';
    badge.className = 'status-pill pill-campo';
    setMovimento('ENTRADA');
  } else {
    badge.innerText = 'NO PÁTIO • SUGERIDO: SAÍDA';
    badge.className = 'status-pill pill-base';
    setMovimento('SAÍDA');
  }

  const alertaEl = document.getElementById('v-alerta-venc');
  const avisos = [];
  if (isVencido(v.tacografo)) avisos.push(`Tacógrafo (${v.tacografo})`);
  if (isVencido(v.ensaioEletrico)) avisos.push(`Ensaio Elétrico (${v.ensaioEletrico})`);
  if (isVencido(v.ensaioAcustico)) avisos.push(`Ensaio Acústico (${v.ensaioAcustico})`);

  if (avisos.length > 0) {
    alertaEl.style.display = 'block';
    alertaEl.innerText = 'Vencimento detectado: ' + avisos.join(' | ');
  } else {
    alertaEl.style.display = 'none';
  }
}

function isVencido(dataStr) {
  if (!dataStr || dataStr === 'N/A' || !dataStr.includes('/')) return false;
  const [d, m, y] = dataStr.split('/').map(Number);
  return new Date(y, m - 1, d) < new Date();
}

function setMovimento(tipo) {
  movimentoSelecionado = tipo;
  document.getElementById('btn-saida').className = 'mov-option' + (tipo === 'SAÍDA' ? ' selected-saida' : '');
  document.getElementById('btn-entrada').className = 'mov-option' + (tipo === 'ENTRADA' ? ' selected-entrada' : '');
}

function resolverMotorista(textoDigitado) {
  const limpo = (textoDigitado || '').trim();
  if (!limpo) return null;

  const possivelMat = limpo.split('-')[0].trim();
  if (appData.motoristas[possivelMat]) {
    return appData.motoristas[possivelMat];
  }

  if (appData.motoristas[limpo]) {
    return appData.motoristas[limpo];
  }

  const buscaUpper = limpo.toUpperCase();
  const encontrado = Object.values(appData.motoristas).find(
    m => m.nome.toUpperCase() === buscaUpper
  );
  return encontrado || null;
}

function onInputMatricula() {
  const valor = document.getElementById('input-matricula').value.trim();
  const box = document.getElementById('driver-box');
  const motObj = resolverMotorista(valor);

  if (motObj) {
    box.style.display = 'flex';
    document.getElementById('driver-name').innerText = `${motObj.matricula} • ${motObj.nome}`;
    document.getElementById('driver-cnh').innerText = motObj.cnh ? `CNH ${motObj.cnh} • ${motObj.status}` : motObj.status;
  } else if (valor.length >= 2) {
    box.style.display = 'flex';
    document.getElementById('driver-name').innerText = 'Selecione na lista ou confira a matrícula';
    document.getElementById('driver-cnh').innerText = 'Registro avulso';
  } else {
    box.style.display = 'none';
  }
}

async function enviarRegistro() {
  if (!sessaoAtual) return;
  const placa = document.getElementById('select-placa').value;
  const km = document.getElementById('input-km').value;
  const valorMotorista = document.getElementById('input-matricula').value.trim();
  const equipeInformada = document.getElementById('input-equipe').value.trim().toUpperCase();
  const obs = document.getElementById('input-obs').value.trim();

  if (!placa) return showAlert('Selecione ou leia a placa do veículo.', 'error');
  if (!km) return showAlert('Informe o hodômetro (KM).', 'error');
  if (!valorMotorista) return showAlert('Selecione ou informe o motorista.', 'error');

  const v = appData.veiculos[placa];
  const motObj = resolverMotorista(valorMotorista);
  const matriculaFinal = motObj ? motObj.matricula : valorMotorista;
  const nomeMotoristaFinal = motObj ? motObj.nome : valorMotorista;

  const btn = document.getElementById('btn-enviar');
  btn.disabled = true;
  btn.innerText = 'Gravando na planilha...';

  try {
    const res = await chamarAPI({
      acao: 'registrar',
      authLogin: sessaoAtual.login,
      authSenha: sessaoAtual.senha,
      placa: placa,
      equipe: equipeInformada || '-',
      modelo: v.modelo,
      tipo: movimentoSelecionado,
      km: km,
      matricula: matriculaFinal,
      motorista: nomeMotoristaFinal,
      obs: obs
    });
    if (!res.sucesso) throw new Error(res.mensagem);

    // Limpa os campos do formulário
    document.getElementById('input-km').value = '';
    document.getElementById('input-matricula').value = '';
    document.getElementById('driver-box').style.display = 'none';
    document.getElementById('input-equipe').value = '';
    document.getElementById('input-obs').value = '';

    // Alimenta todos os dados, KPIs, gráficos e tabelas com o retorno atualizado da planilha
    aplicarDadosNaTela(res.dadosAtualizados);

    // Vai direto para a tela do Dashboard e exibe a confirmação no topo
    abrirAba('dashboard');
    const dashAlert = document.getElementById('dash-alert-msg');
    if (dashAlert) {
      dashAlert.innerText = `${res.mensagem} • Planilha e Dashboard atualizados!`;
      dashAlert.style.display = 'block';
      setTimeout(() => { dashAlert.style.display = 'none'; }, 6000);
    }
  } catch (err) {
    showAlert(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerText = 'Confirmar Registro';
  }
}

function showAlert(msg, type) {
  const el = document.getElementById('alert-msg');
  el.className = 'alert-box ' + (type === 'error' ? 'alert-error' : 'alert-success');
  el.innerText = msg;
  el.style.display = 'block';
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  setTimeout(() => { el.style.display = 'none'; }, 6000);
}

function renderRecentList() {
  const container = document.getElementById('recent-list');
  const ultimos = appData.historico.slice(0, 6);
  if (!ultimos.length) {
    container.innerHTML = '<p style="color:var(--text-muted); font-size:13px;">Nenhuma movimentação registrada.</p>';
    return;
  }
  container.innerHTML = ultimos.map(h => `
    <div class="recent-item" style="border-left:4px solid ${h.tipo === 'SAÍDA' ? 'var(--warning)' : 'var(--success)'};">
      <div style="display:flex; justify-content:space-between; font-weight:700; font-size:13px;">
        <span>${h.placa}${h.equipe && h.equipe !== '-' ? ' • ' + h.equipe : ''}</span>
        <span style="color:${h.tipo === 'SAÍDA' ? 'var(--warning)' : 'var(--success)'}">${h.tipo}</span>
      </div>
      <div style="font-size:12px; color:var(--text-muted); margin-top:4px;">
        ${h.motorista} • <strong>${h.km.toLocaleString('pt-BR')} km</strong>
      </div>
      <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${h.dataHora} • Por: ${h.operador}</div>
    </div>
  `).join('');
}

function renderDashboard() {
  const lista = appData.listaVeiculos;
  const emCampo = lista.filter(v => v.ultimoMovimento === 'SAÍDA').length;
  const naBase = lista.length - emCampo;
  const isLight = document.body.classList.contains('light-theme');
  const corTextoGrafico = isLight ? '#475569' : '#94a3b8';

  document.getElementById('kpi-total').innerText = lista.length;
  document.getElementById('kpi-campo').innerText = emCampo;
  document.getElementById('kpi-base').innerText = naBase;
  document.getElementById('kpi-km').innerText = appData.kmTotalRodado.toLocaleString('pt-BR') + ' km';

  const tipos = {};
  lista.forEach(v => { tipos[v.tipo] = (tipos[v.tipo] || 0) + 1; });

  if (chartTipoInst) chartTipoInst.destroy();
  chartTipoInst = new Chart(document.getElementById('chartTipo'), {
    type: 'bar',
    data: {
      labels: Object.keys(tipos),
      datasets: [{ label: 'Veículos', data: Object.values(tipos), backgroundColor: '#3b82f6', borderRadius: 6 }]
    },
    options: {
      plugins: { legend: { display: false } },
      scales: {
        x: { ticks: { color: corTextoGrafico } },
        y: { ticks: { color: corTextoGrafico } }
      }
    }
  });

  if (chartStatusInst) chartStatusInst.destroy();
  chartStatusInst = new Chart(document.getElementById('chartStatus'), {
    type: 'doughnut',
    data: {
      labels: ['Na Base / Pátio', 'Em Campo'],
      datasets: [{ data: [naBase, emCampo], backgroundColor: ['#10b981', '#f59e0b'], borderWidth: 0 }]
    },
    options: {
      plugins: { legend: { labels: { color: isLight ? '#0f172a' : '#f1f5f9' } } }
    }
  });

  document.getElementById('tbody-historico').innerHTML = appData.historico.map(h => `
    <tr>
      <td>${h.dataHora}</td>
      <td><strong>${h.placa}</strong></td>
      <td>${h.equipe || '-'}</td>
      <td><span class="status-pill ${h.tipo === 'SAÍDA' ? 'pill-campo' : 'pill-base'}">${h.tipo}</span></td>
      <td>${h.km.toLocaleString('pt-BR')} km</td>
      <td>${h.kmRodado > 0 ? '+' + h.kmRodado.toLocaleString('pt-BR') + ' km' : '-'}</td>
      <td>${h.motorista}</td>
      <td style="color:var(--text-muted)">${h.operador}</td>
    </tr>
  `).join('');
}

function renderTabelaFrota() {
  const termo = (document.getElementById('filtro-frota').value || '').toUpperCase();
  const filtrados = appData.listaVeiculos.filter(v =>
    v.placa.includes(termo) || v.modelo.toUpperCase().includes(termo) || v.equipamento.toUpperCase().includes(termo)
  );

  document.getElementById('tbody-frota').innerHTML = filtrados.map(v => `
    <tr>
      <td><strong>${v.placa}</strong></td>
      <td>${v.modelo}</td>
      <td>${v.tipo}</td>
      <td>${v.equipamento}</td>
      <td><span class="status-pill ${v.ultimoMovimento === 'SAÍDA' ? 'pill-campo' : 'pill-base'}">${v.ultimoMovimento === 'SAÍDA' ? 'EM CAMPO' : 'NO PÁTIO'}</span></td>
      <td>${v.ultimoKm ? v.ultimoKm.toLocaleString('pt-BR') + ' km' : '-'}</td>
      <td style="color:${isVencido(v.tacografo) ? '#ef4444' : 'inherit'}">${v.tacografo}</td>
      <td style="color:${isVencido(v.ensaioEletrico) ? '#ef4444' : 'inherit'}">${v.ensaioEletrico}</td>
    </tr>
  `).join('');
}
