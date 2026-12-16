// =========================================================================
// 1. CONFIGURAÇÃO GLOBAL E ESTADO DA APLICAÇÃO
// =========================================================================

// Endereço do Web App publicado no Google Apps Script (substitua pela sua URL .../exec)
const API_URL = 'https://script.google.com/macros/s/AKfycbwfA4KUwHAZsK3RSK9MowY5uLtu2DDuhuvm9AmDrFh_vtdIOviUDOYG7ApK_gGqmJyD/exec';

// Armazena os dados do operador autenticado (matrícula, pin, nome e perfil) na memória
let sessaoAtual = null;

// Objeto central que guarda todos os dados sincronizados com a planilha Google
let appData = {
  veiculos: {},       // Dicionário indexado pela placa (ex: appData.veiculos['RJY7H40']) para busca instantânea
  listaVeiculos: [],  // Lista (array) com todos os veículos para preencher dropdowns, gráficos e tabelas
  motoristas: {},     // Dicionário indexado pela matrícula do motorista (ex: appData.motoristas['1001'])
  historico: [],      // Lista das movimentações registradas (mais recentes no topo)
  kmTotalRodado: 0    // Soma total dos quilômetros rodados calculados nos retornos
};

// Guarda o tipo de movimentação selecionado atualmente no formulário ('SAÍDA' ou 'ENTRADA')
let movimentoSelecionado = 'SAÍDA';

// Guarda o fluxo de vídeo da câmera traseira para podermos desligar a lente ao fechar o scanner
let mediaStream = null;

// Instâncias dos gráficos do Chart.js (guardadas para destruir e redesenhar ao atualizar dados ou tema)
let chartTipoInst = null;
let chartStatusInst = null;

// =========================================================================
// 2. RELÓGIO EM TEMPO REAL, TEMA E INICIALIZAÇÃO DA PÁGINA
// =========================================================================

// Atualiza o relógio digital no topo do cartão da portaria a cada 1.000 milissegundos (1 segundo)
setInterval(() => {
  // Busca o elemento HTML do relógio pelo ID
  const el = document.getElementById('clock-now');
  // Se o elemento existir na tela, escreve a hora atual no formato HH:MM
  if (el) {
    el.innerText = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  }
}, 1000);

// Aguarda todo o HTML ser carregado antes de aplicar o tema, conectar eventos e checar o login
document.addEventListener('DOMContentLoaded', () => {
  aplicarTemaSalvo();     // Restaura a preferência de tema (Light ou Dark) salva no navegador
  bindEvents();           // Conecta todos os cliques e digitações às suas respectivas funções
  verificarSessaoSalva(); // Verifica se o operador já estava logado antes de recarregar a página
});

// Lê a preferência de tema no localStorage e aplica no carregamento inicial
function aplicarTemaSalvo() {
  // Busca o tema salvo ('light' ou 'dark'); se nunca foi alterado, assume 'dark' por padrão
  const tema = localStorage.getItem('ellca_gate_theme') || 'dark';
  const isLight = tema === 'light';
  // Adiciona ou remove a classe .light-theme no <body> para trocar todas as variáveis CSS
  document.body.classList.toggle('light-theme', isLight);
  // Atualiza o ícone do botão no cabeçalho (🌙 para ir pro escuro, ☀️ para ir pro claro)
  const icon = document.getElementById('theme-icon');
  if (icon) icon.innerText = isLight ? '🌙' : '☀️';
}

// Alterna entre o tema Claro (Light) e Escuro (Dark) ao clicar no botão do cabeçalho
function alternarTema() {
  // Inverte o estado atual da classe .light-theme no <body>
  const isLight = !document.body.classList.contains('light-theme');
  document.body.classList.toggle('light-theme', isLight);
  // Salva a escolha no localStorage para lembrar mesmo se o navegador for fechado
  localStorage.setItem('ellca_gate_theme', isLight ? 'light' : 'dark');
  // Atualiza o emoji do botão no cabeçalho
  document.getElementById('theme-icon').innerText = isLight ? '🌙' : '☀️';

  // Redesenha os gráficos do Chart.js para ajustar a cor dos textos das legendas ao novo tema
  if (appData.listaVeiculos.length > 0) {
    renderDashboard();
  }
}

// Centraliza todos os ouvintes de eventos (cliques, envios de formulário e digitação)
function bindEvents() {
  // Captura o envio do formulário de login (bloqueando o recarregamento padrão da página)
  document.getElementById('login-form').addEventListener('submit', fazerLogin);

  // Captura o clique no botão "Sair" no topo direito para bloquear o sistema novamente
  document.getElementById('btn-logout').addEventListener('click', fazerLogout);

  // Captura o clique no botão de alternância de tema (Light / Dark)
  document.getElementById('btn-theme').addEventListener('click', alternarTema);

  // Configura a troca de abas (Portaria, Dashboard, Frota) tanto no menu Desktop quanto no Mobile
  document.querySelectorAll('[data-tab]').forEach(btn => {
    btn.addEventListener('click', () => {
      // Lê o nome da aba armazenado no atributo data-tab do botão clicado
      const tab = btn.getAttribute('data-tab');
      // Remove a classe 'active' de todas as seções de tela (escondendo todas)
      document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
      // Remove o destaque visual 'active' de todos os botões de navegação
      document.querySelectorAll('[data-tab]').forEach(b => b.classList.remove('active'));
      // Exibe apenas a seção correspondente à aba clicada
      document.getElementById('view-' + tab).classList.add('active');
      // Destaca o botão correspondente tanto na barra superior quanto na inferior
      document.querySelectorAll(`[data-tab="${tab}"]`).forEach(b => b.classList.add('active'));
    });
  });

  // Quando o operador escolhe uma placa manualmente no dropdown
  document.getElementById('select-placa').addEventListener('change', onSelectPlaca);

  // Botões grandes de escolha entre SAÍDA DA BASE e RETORNO / ENTRADA
  document.getElementById('btn-saida').addEventListener('click', () => setMovimento('SAÍDA'));
  document.getElementById('btn-entrada').addEventListener('click', () => setMovimento('ENTRADA'));

  // Dispara a busca do nome do motorista em tempo real conforme a matrícula é digitada
  document.getElementById('input-matricula').addEventListener('input', onInputMatricula);

  // Botão principal que valida e envia a movimentação para a planilha
  document.getElementById('btn-enviar').addEventListener('click', enviarRegistro);

  // Botão "Atualizar" no cartão de últimas bipagens para sincronizar dados manualmente
  document.getElementById('btn-refresh').addEventListener('click', atualizarDados);

  // Campo de busca rápida na aba "Frota & Prazos"
  document.getElementById('filtro-frota').addEventListener('input', renderTabelaFrota);

  // Botões do módulo de câmera OCR (Abrir câmera, Fechar câmera e Capturar foto)
  document.getElementById('btn-open-camera').addEventListener('click', abrirCamera);
  document.getElementById('btn-close-camera').addEventListener('click', fecharCamera);
  document.getElementById('btn-capture-ocr').addEventListener('click', capturarELerPlaca);
}

// =========================================================================
// 3. AUTENTICAÇÃO, SESSÃO E COMUNICAÇÃO COM A API (GOOGLE APPS SCRIPT)
// =========================================================================

// Verifica no sessionStorage se há uma sessão ativa antes de exigir login novamente
async function verificarSessaoSalva() {
  // Recupera as credenciais salvas temporariamente na aba do navegador
  const salva = sessionStorage.getItem('ellca_gate_auth');
  // Se não houver nada salvo, permanece na tela de login
  if (!salva) return;

  try {
    // Converte o texto JSON salvo de volta para objeto { matricula, pin }
    const creds = JSON.parse(salva);
    // Revalida na planilha se o usuário continua ATIVO e se o PIN ainda confere
    const res = await chamarAPI({ acao: 'login', matricula: creds.matricula, pin: creds.pin });
    if (res.sucesso) {
      // Se válido, desbloqueia o sistema e carrega os dados
      liberarApp(creds, res.usuario, res.dados);
    } else {
      // Se foi bloqueado na planilha, limpa a sessão
      sessionStorage.removeItem('ellca_gate_auth');
    }
  } catch (e) {
    // Em caso de erro de rede ou dados corrompidos, limpa a sessão por segurança
    sessionStorage.removeItem('ellca_gate_auth');
  }
}

// Executada quando o operador preenche Matrícula + PIN e clica em "Entrar no Sistema"
async function fazerLogin(e) {
  // Impede que o formulário recarregue a página HTML
  e.preventDefault();

  // Lê os valores digitados nos campos de login removendo espaços extras
  const matricula = document.getElementById('login-matricula').value.trim();
  const pin = document.getElementById('login-pin').value.trim();
  const btn = document.getElementById('btn-login');
  const errEl = document.getElementById('login-error');

  // Esconde mensagens de erro anteriores e trava o botão durante a consulta
  errEl.style.display = 'none';
  btn.disabled = true;
  btn.innerText = 'Validando acesso...';

  try {
    // Envia matrícula e PIN para a aba Usuarios_Acesso via Apps Script
    const res = await chamarAPI({ acao: 'login', matricula, pin });
    // Se a planilha retornar sucesso: false, dispara o erro com a mensagem do servidor
    if (!res.sucesso) throw new Error(res.mensagem);

    // Salva as credenciais na sessão da aba atual (expira ao fechar o navegador)
    const creds = { matricula, pin };
    sessionStorage.setItem('ellca_gate_auth', JSON.stringify(creds));

    // Oculta a tela de bloqueio e exibe o sistema completo
    liberarApp(creds, res.usuario, res.dados);
  } catch (err) {
    // Exibe a mensagem de erro (ex: "Matrícula ou PIN inválidos") na caixa vermelha
    errEl.innerText = err.message;
    errEl.style.display = 'block';
  } finally {
    // Restaura o botão de login independentemente de sucesso ou falha
    btn.disabled = false;
    btn.innerText = 'Entrar no Sistema';
  }
}

// Desbloqueia a interface principal e injeta os dados iniciais na tela
function liberarApp(creds, usuario, dados) {
  // Combina credenciais e dados do perfil na variável global de sessão
  sessaoAtual = { ...creds, ...usuario };
  // Esconde a camada de login
  document.getElementById('login-screen').style.display = 'none';
  // Exibe o contêiner principal do aplicativo
  document.getElementById('app-shell').style.display = 'block';
  // Atualiza o cabeçalho com o nome e o perfil do usuário logado
  document.getElementById('user-badge-info').innerText = `${usuario.nome} • ${usuario.perfil}`;
  // Preenche selects, gráficos e tabelas com os dados vindos da planilha
  aplicarDadosNaTela(dados);
}

// Encerra a sessão, desliga a câmera (se estiver aberta) e volta para a tela de login
function fazerLogout() {
  fecharCamera();                                // Garante que a câmera traseira seja desligada
  sessaoAtual = null;                            // Limpa o usuário da memória
  sessionStorage.removeItem('ellca_gate_auth');  // Remove a sessão armazenada no navegador
  document.getElementById('login-pin').value = ''; // Limpa o campo de senha por segurança
  document.getElementById('app-shell').style.display = 'none';   // Esconde o app
  document.getElementById('login-screen').style.display = 'flex'; // Mostra o bloqueio de login
}

// Função utilitária central para enviar requisições POST ao Google Apps Script sem bloqueio de CORS
async function chamarAPI(payload) {
  const resp = await fetch(API_URL, {
    method: 'POST',
    // Usa text/plain para evitar preflight CORS (OPTIONS) no GitHub Pages -> Google Apps Script
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    // Converte o objeto JavaScript em texto JSON para o Code.gs ler via JSON.parse
    body: JSON.stringify(payload)
  });
  // Converte a resposta JSON do servidor de volta para objeto JavaScript
  return await resp.json();
}

// Busca os dados mais recentes da planilha quando o operador clica em "Atualizar"
async function atualizarDados() {
  // Segurança extra: não executa se não houver usuário autenticado
  if (!sessaoAtual) return;
  try {
    const res = await chamarAPI({
      acao: 'dados',
      matricula: sessaoAtual.matricula,
      pin: sessaoAtual.pin
    });
    if (res.sucesso) {
      aplicarDadosNaTela(res.dados);
      showAlert('Dados sincronizados com a planilha.', 'success');
    }
  } catch (err) {
    showAlert('Erro ao sincronizar dados com o servidor.', 'error');
  }
}

// Distribui os dados recebidos da planilha para todos os componentes visuais
function aplicarDadosNaTela(data) {
  appData = data;
  const sel = document.getElementById('select-placa');
  // Guarda a placa que estava selecionada antes da atualização (se houver)
  const valorAtual = sel.value;

  // Reinicia as opções do dropdown de placas
  sel.innerHTML = '<option value="">-- Selecione ou leia pela câmera --</option>';

  // Adiciona cada veículo cadastrado exibindo apenas Placa • Modelo (Equipamento), sem equipe fixa
  data.listaVeiculos.forEach(v => {
    const opt = document.createElement('option');
    opt.value = v.placa;
    opt.textContent = `${v.placa} • ${v.modelo} (${v.equipamento})`;
    sel.appendChild(opt);
  });

  // Verifica se o link foi aberto via QR Code com parâmetro na URL (ex: ?placa=RJY7H40)
  const urlParams = new URLSearchParams(window.location.search);
  const placaUrl = (urlParams.get('placa') || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

  if (placaUrl && appData.veiculos[placaUrl]) {
    // Se veio placa válida na URL do QR Code, seleciona automaticamente
    sel.value = placaUrl;
    onSelectPlaca();
  } else if (valorAtual && appData.veiculos[valorAtual]) {
    // Caso contrário, mantém a seleção anterior do operador
    sel.value = valorAtual;
    onSelectPlaca();
  }

  // Atualiza as três áreas visuais do aplicativo
  renderRecentList();  // Feed das últimas 6 bipagens
  renderDashboard();   // KPIs, gráficos e tabela histórica
  renderTabelaFrota(); // Tabela completa de status e vencimentos
}

// =========================================================================
// 4. MÓDULO DE CÂMERA TRASEIRA + RECONHECIMENTO DE PLACA (OCR)
// =========================================================================

// Liga a câmera traseira do celular e exibe a mira de enquadramento
async function abrirCamera() {
  // Bloqueio de segurança: impede abrir a câmera se não estiver logado
  if (!sessaoAtual) return;

  const panel = document.getElementById('camera-panel');
  const video = document.getElementById('camera-video');
  const status = document.getElementById('ocr-status');

  // Exibe o contêiner da câmera na tela
  panel.style.display = 'block';
  status.innerText = 'Iniciando câmera traseira...';

  try {
    // Solicita acesso à câmera traseira ('environment') em resolução HD sem áudio
    mediaStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
    // Conecta o fluxo de vídeo da câmera ao elemento <video> do HTML
    video.srcObject = mediaStream;
    status.innerText = 'Enquadre a placa no retângulo azul e toque em Capturar';
  } catch (err) {
    // Caso o usuário negue permissão ou abra fora de HTTPS
    status.innerText = 'Erro ao acessar câmera. Verifique a permissão HTTPS do navegador.';
  }
}

// Desliga o sensor da câmera para economizar bateria e esconde o painel
function fecharCamera() {
  if (mediaStream) {
    // Percorre todas as faixas de vídeo ativas e encerra cada uma
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
  }
  document.getElementById('camera-panel').style.display = 'none';
}

// Congela o frame atual da mira, aplica filtro de alto contraste e lê os caracteres via Tesseract.js
async function capturarELerPlaca() {
  const video = document.getElementById('camera-video');
  const canvas = document.getElementById('camera-canvas');
  const status = document.getElementById('ocr-status');
  const btnCap = document.getElementById('btn-capture-ocr');

  // Aguarda até que o vídeo tenha dimensões reais carregadas
  if (!video.videoWidth) return;

  // Trava o botão enquanto o OCR processa a imagem
  btnCap.disabled = true;
  status.innerText = 'Processando imagem e lendo placa (OCR)...';

  // Calcula as coordenadas de recorte (crop) correspondentes ao retângulo azul central
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const cropW = Math.floor(vw * 0.78);          // 78% da largura do vídeo
  const cropH = Math.floor(vh * 0.38);          // 38% da altura do vídeo
  const cropX = Math.floor((vw - cropW) / 2);   // Centralizado horizontalmente
  const cropY = Math.floor((vh - cropH) / 2);   // Centralizado verticalmente

  // Ajusta o tamanho do <canvas> oculto para o tamanho exato do recorte
  canvas.width = cropW;
  canvas.height = cropH;
  const ctx = canvas.getContext('2d');

  // Desenha no canvas apenas a área recortada da placa (ignora o resto do caminhão/cenário)
  ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

  // Pré-processamento de imagem: converte para preto e branco puro (alto contraste)
  const imgData = ctx.getImageData(0, 0, cropW, cropH);
  const d = imgData.data;
  for (let i = 0; i < d.length; i += 4) {
    // Calcula a luminância em escala de cinza de cada pixel (R, G, B)
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    // Binariza: pixels claros viram branco puro (255) e escuros viram preto puro (0)
    const contrast = gray > 125 ? 255 : 0;
    d[i] = d[i + 1] = d[i + 2] = contrast;
  }
  // Aplica a imagem tratada de volta no canvas
  ctx.putImageData(imgData, 0, 0);

  try {
    // Executa o motor OCR Tesseract restringindo o alfabeto apenas a letras maiúsculas e números
    const result = await Tesseract.recognize(canvas, 'eng', {
      tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
    });

    // Remove espaços, quebras de linha e símbolos da leitura bruta
    const textoLimpo = (result.data.text || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

    // Compara o texto lido com as placas reais cadastradas na frota ELLCA
    const placaEncontrada = encontrarPlacaNaFrota(textoLimpo);

    if (placaEncontrada) {
      // Seleciona a placa encontrada no dropdown, carrega os dados do caminhão e fecha a câmera
      document.getElementById('select-placa').value = placaEncontrada;
      onSelectPlaca();
      fecharCamera();
      showAlert(`Placa ${placaEncontrada} identificada pela câmera!`, 'success');
    } else {
      // Informa o que foi lido caso o ângulo ou iluminação tenha atrapalhado
      status.innerText = `Lido: "${textoLimpo || 'nada'}". Aproxime mais da placa e tente novamente.`;
    }
  } catch (err) {
    status.innerText = 'Falha na leitura OCR. Tente novamente.';
  } finally {
    btnCap.disabled = false;
  }
}

// Inteligência de cruzamento: busca a placa lida na base cadastrada com tolerância a 1 dígito trocado
function encontrarPlacaNaFrota(textoOcr) {
  // Ignora leituras muito curtas (placas brasileiras têm 7 caracteres)
  if (!textoOcr || textoOcr.length < 6) return null;

  // Lista com todas as placas reais da aba Cadastro_Veiculo
  const placasCadastradas = Object.keys(appData.veiculos);

  // Passo 1: Verifica se alguma placa cadastrada aparece exatamente dentro do texto lido
  for (const placa of placasCadastradas) {
    if (textoOcr.includes(placa)) return placa;
  }

  // Passo 2: Fatia o texto lido em blocos de 7 caracteres para testar aproximação (fuzzy matching)
  const candidatos = [];
  for (let i = 0; i <= textoOcr.length - 7; i++) {
    candidatos.push(textoOcr.substring(i, i + 7));
  }
  if (textoOcr.length === 6) candidatos.push(textoOcr);

  let melhorPlaca = null;
  let menorDistancia = 2; // Tolera no máximo 1 caractere diferente (ex: '0' lido como 'O' ou '8' como 'B')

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

// Algoritmo clássico de Distância de Levenshtein (mede quantos caracteres diferem entre duas strings)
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

// =========================================================================
// 5. REGRAS DE NEGÓCIO DA PORTARIA (VEÍCULO, KM, MOTORISTA E ENVIO)
// =========================================================================

// Preenche o cartão resumo do caminhão (sem vincular equipe fixa) e sugere Entrada ou Saída
function onSelectPlaca() {
  const placa = document.getElementById('select-placa').value;
  const card = document.getElementById('vehicle-card');

  // Se nenhuma placa válida estiver selecionada, esconde o cartão resumo
  if (!placa || !appData.veiculos[placa]) {
    card.style.display = 'none';
    return;
  }

  // Recupera os dados físicos e o último histórico do veículo selecionado
  const v = appData.veiculos[placa];
  card.style.display = 'block';

  // Injeta placa, modelo/categoria, equipamento, último KM e último motorista no cartão
  document.getElementById('v-placa').innerText = v.placa;
  document.getElementById('v-modelo').innerText = `${v.modelo} (${v.tipo})`;
  document.getElementById('v-equipamento').innerText = v.equipamento || '-';
  document.getElementById('v-ult-km').innerText = v.ultimoKm ? `${v.ultimoKm.toLocaleString('pt-BR')} km` : 'Sem registro';
  document.getElementById('v-ult-mot').innerText = v.ultimoMotorista;

  // Lógica inteligente: se o último registro foi SAÍDA, sugere ENTRADA (e vice-versa)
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

  // Verifica se tacógrafo, ensaio elétrico ou ensaio acústico estão vencidos hoje
  const alertaEl = document.getElementById('v-alerta-venc');
  const avisos = [];
  if (isVencido(v.tacografo)) avisos.push(`Tacógrafo (${v.tacografo})`);
  if (isVencido(v.ensaioEletrico)) avisos.push(`Ensaio Elétrico (${v.ensaioEletrico})`);
  if (isVencido(v.ensaioAcustico)) avisos.push(`Ensaio Acústico (${v.ensaioAcustico})`);

  // Se houver algum documento vencido, exibe o alerta amarelo dentro do cartão do veículo
  if (avisos.length > 0) {
    alertaEl.style.display = 'block';
    alertaEl.innerText = 'Vencimento detectado: ' + avisos.join(' | ');
  } else {
    alertaEl.style.display = 'none';
  }
}

// Converte data no formato 'dd/MM/yyyy' e verifica se já passou da data atual
function isVencido(dataStr) {
  if (!dataStr || dataStr === 'N/A' || !dataStr.includes('/')) return false;
  const [d, m, y] = dataStr.split('/').map(Number);
  return new Date(y, m - 1, d) < new Date();
}

// Alterna visualmente entre os botões "SAÍDA DA BASE" e "RETORNO / ENTRADA"
function setMovimento(tipo) {
  movimentoSelecionado = tipo;
  document.getElementById('btn-saida').className = 'mov-option' + (tipo === 'SAÍDA' ? ' selected-saida' : '');
  document.getElementById('btn-entrada').className = 'mov-option' + (tipo === 'ENTRADA' ? ' selected-entrada' : '');
}

// Busca o nome e CNH do motorista em tempo real conforme o porteiro digita a matrícula
function onInputMatricula() {
  const mat = document.getElementById('input-matricula').value.trim();
  const box = document.getElementById('driver-box');

  if (appData.motoristas[mat]) {
    // Se a matrícula existir na aba Cadastro_Motorista, exibe nome e categoria da CNH
    const m = appData.motoristas[mat];
    box.style.display = 'flex';
    document.getElementById('driver-name').innerText = m.nome;
    document.getElementById('driver-cnh').innerText = `CNH ${m.cnh} • ${m.status}`;
  } else if (mat.length >= 2) {
    // Se tiver 2+ dígitos mas não estiver na base, avisa que será gravado como avulso
    box.style.display = 'flex';
    document.getElementById('driver-name').innerText = 'Matrícula não cadastrada (registro avulso)';
    document.getElementById('driver-cnh').innerText = 'Cadastrar em Cadastro_Motorista';
  } else {
    // Esconde a caixa se o campo estiver vazio
    box.style.display = 'none';
  }
}

// Valida os campos, envia para o Google Apps Script (incluindo a equipe opcional digitada) e atualiza a tela
async function enviarRegistro() {
  if (!sessaoAtual) return;

  const placa = document.getElementById('select-placa').value;
  const km = document.getElementById('input-km').value;
  const mat = document.getElementById('input-matricula').value.trim();
  // Lê o número/nome da equipe digitado opcionalmente pelo porteiro e converte para maiúsculas
  const equipeInformada = document.getElementById('input-equipe').value.trim().toUpperCase();
  const obs = document.getElementById('input-obs').value.trim();

  // Validações obrigatórias antes de chamar o servidor (equipe e observação são opcionais)
  if (!placa) return showAlert('Selecione ou leia a placa do caminhão.', 'error');
  if (!km) return showAlert('Informe o hodômetro (KM).', 'error');
  if (!mat) return showAlert('Informe a matrícula do motorista.', 'error');

  const v = appData.veiculos[placa];
  const motObj = appData.motoristas[mat];
  const nomeMotorista = motObj ? motObj.nome : `Matrícula ${mat}`;

  // Trava o botão para evitar cliques duplos e registros duplicados
  const btn = document.getElementById('btn-enviar');
  btn.disabled = true;
  btn.innerText = 'Salvando na planilha...';

  try {
    // Envia todos os dados junto com as credenciais do porteiro logado (para auditoria)
    const res = await chamarAPI({
      acao: 'registrar',
      authMatricula: sessaoAtual.matricula,
      authPin: sessaoAtual.pin,
      placa: placa,
      equipe: equipeInformada || '-', // Grava a equipe digitada pelo porteiro ou '-' se deixado em branco
      modelo: v.modelo,
      tipo: movimentoSelecionado,
      km: km,
      matricula: mat,
      motorista: nomeMotorista,
      obs: obs
    });

    // Se o servidor bloquear (ex: KM menor que o anterior ou duas saídas seguidas), exibe o erro
    if (!res.sucesso) throw new Error(res.mensagem);

    // Exibe confirmação verde, limpa KM/Equipe/Observação e atualiza dashboard e feed na hora
    showAlert(res.mensagem, 'success');
    document.getElementById('input-km').value = '';
    document.getElementById('input-equipe').value = '';
    document.getElementById('input-obs').value = '';
    aplicarDadosNaTela(res.dadosAtualizados);
  } catch (err) {
    showAlert(err.message, 'error');
  } finally {
    btn.disabled = false;
    btn.innerText = 'Confirmar Registro';
  }
}

// Exibe mensagens temporárias (6 segundos) de sucesso ou erro no topo do formulário
function showAlert(msg, type) {
  const el = document.getElementById('alert-msg');
  el.className = 'alert-box ' + (type === 'error' ? 'alert-error' : 'alert-success');
  el.innerText = msg;
  el.style.display = 'block';
  setTimeout(() => { el.style.display = 'none'; }, 6000);
}

// =========================================================================
// 6. RENDERIZAÇÃO DO FEED LATERAL, DASHBOARD E TABELA DA FROTA
// =========================================================================

// Monta os cartões das últimas 6 movimentações na coluna lateral da Portaria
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

// Calcula os KPIs, desenha os 2 gráficos (adaptados ao tema Light/Dark) e preenche o histórico
function renderDashboard() {
  const lista = appData.listaVeiculos;
  // Conta quantos veículos tiveram 'SAÍDA' como última movimentação
  const emCampo = lista.filter(v => v.ultimoMovimento === 'SAÍDA').length;
  // O restante está na garagem/pátio
  const naBase = lista.length - emCampo;
  // Detecta o tema atual para ajustar a cor das fontes nos gráficos do Chart.js
  const isLight = document.body.classList.contains('light-theme');
  const corTextoGrafico = isLight ? '#475569' : '#94a3b8';

  // Atualiza os 4 cartões numéricos no topo do Dashboard
  document.getElementById('kpi-total').innerText = lista.length;
  document.getElementById('kpi-campo').innerText = emCampo;
  document.getElementById('kpi-base').innerText = naBase;
  document.getElementById('kpi-km').innerText = appData.kmTotalRodado.toLocaleString('pt-BR') + ' km';

  // Agrupa a quantidade de veículos por categoria (CAMINHÃO PESADO, 3/4, LEVE, UTILITÁRIO)
  const tipos = {};
  lista.forEach(v => { tipos[v.tipo] = (tipos[v.tipo] || 0) + 1; });

  // Destrói o gráfico anterior antes de criar o atualizado (evita sobreposição no canvas)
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

  // Gráfico de Rosca comparando veículos No Pátio vs Em Campo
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

  // Preenche a tabela completa de histórico de movimentações (incluindo a Equipe Informada)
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

// Filtra e renderiza a tabela geral da frota com status atual e prazos de vencimento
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
