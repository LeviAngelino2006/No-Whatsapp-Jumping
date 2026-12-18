// No WhatsApp Jumping - service worker
// Idea: una regla de declarativeNetRequest desvía los links de WhatsApp (wa.me, api.whatsapp.com/send,
// chat.whatsapp.com) a una página propia ANTES de que carguen. Así nunca llega a ejecutarse la página
// intermedia de WhatsApp, que es la que intenta abrir la app de escritorio. Después llevamos el chat
// a la pestaña de WhatsApp Web que ya estaba abierta.

const WHATSAPP_WEB = 'https://web.whatsapp.com/';

// Una regla por tipo de link (Chrome limita el tamaño de cada filtro, así que no van juntos):
// wa.me/<número> o wa.me/?text=..., api.whatsapp.com/send?..., chat.whatsapp.com/<código de grupo>.
// Otros links (catálogos, códigos QR de empresas) se dejan pasar: WhatsApp Web no los entiende.
const FILTROS = [
  '^https?://(www\\.)?wa\\.me/[0-9]*/?(\\?|$)',
  '^https?://(www\\.)?api\\.whatsapp\\.com/send/?(\\?|$)',
  '^https?://chat\\.whatsapp\\.com/(invite/)?[A-Za-z0-9]+/?(\\?|$)'
];
const IDS = FILTROS.map((_, i) => i + 1);

async function leerConfig() {
  const { activa = true, saltosEvitados = 0 } = await chrome.storage.local.get(['activa', 'saltosEvitados']);
  return { activa, saltosEvitados };
}

async function aplicarRegla() {
  const { activa } = await leerConfig();
  const addRules = activa ? FILTROS.map((filtro, i) => ({
    id: IDS[i],
    priority: 1,
    action: {
      type: 'redirect',
      // \0 es la URL original completa: viaja en el hash para que la página la pueda leer
      redirect: { regexSubstitution: chrome.runtime.getURL('redirigir.html') + '#\\0' }
    },
    condition: { regexFilter: filtro, resourceTypes: ['main_frame'] }
  })) : [];
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds: IDS, addRules });
}

chrome.runtime.onInstalled.addListener(aplicarRegla);
chrome.runtime.onStartup.addListener(aplicarRegla);
chrome.storage.onChanged.addListener((cambios) => { if (cambios.activa) aplicarRegla(); });

// Traduce el link original a la dirección equivalente dentro de WhatsApp Web
function convertir(original) {
  const url = new URL(original);
  if (url.hostname === 'chat.whatsapp.com') {
    const codigo = url.pathname.split('/').filter(Boolean).pop();
    return `${WHATSAPP_WEB}accept?code=${encodeURIComponent(codigo)}`;
  }
  // encodeURIComponent (y no URLSearchParams) para que los espacios queden como %20 y no como "+"
  const partes = [];
  const telefono = url.hostname.endsWith('wa.me')
    ? url.pathname.replace(/\D/g, '')
    : (url.searchParams.get('phone') || '').replace(/\D/g, '');
  if (telefono) partes.push(`phone=${telefono}`);
  const texto = url.searchParams.get('text');
  if (texto) partes.push(`text=${encodeURIComponent(texto)}`);
  return `${WHATSAPP_WEB}send?${partes.join('&')}`;
}

// Se ejecuta DENTRO de la pestaña de WhatsApp Web. Mete un link invisible y simula un click.
// Si WhatsApp lo maneja, abre el chat sin recargar y cancela la navegación (defaultPrevented).
// Nuestro "guardia" escucha al final de todo: anota si WhatsApp lo agarró y, por las dudas,
// cancela la navegación él también para que nunca se abra una pestaña de más.
function clickEnlaceInterno(enlace) {
  const filas = document.querySelectorAll('#main [role="row"]');
  const zonas = [filas[filas.length - 1], document.querySelector('#main'),
    document.querySelector('#side'), document.querySelector('#app')].filter(Boolean);

  for (const zona of zonas) {
    const a = document.createElement('a');
    a.href = enlace;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.cssText = 'position:absolute;width:1px;height:1px;opacity:0;overflow:hidden';
    let manejado = false;
    const guardia = (e) => { manejado = e.defaultPrevented; e.preventDefault(); };
    window.addEventListener('click', guardia);
    zona.appendChild(a);
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
    window.removeEventListener('click', guardia);
    a.remove();
    if (manejado) return true;
  }
  return false;
}

async function abrirSinRecargar(pestanaWa, original) {
  if (pestanaWa.status !== 'complete') return false;
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: pestanaWa.id }, func: clickEnlaceInterno, args: [original]
    });
    return result === true;
  } catch {
    return false; // por ejemplo, si la pestaña todavía no terminó de cargar
  }
}

async function llevarAWhatsApp(original, tabOrigen, hayHistorial) {
  const destino = convertir(original);
  const [pestanaWa] = await chrome.tabs.query({ url: `${WHATSAPP_WEB}*` });
  const { saltosEvitados } = await leerConfig();
  await chrome.storage.local.set({ saltosEvitados: saltosEvitados + 1 });

  if (pestanaWa) {
    // Hay un WhatsApp abierto: primero intentamos abrir el chat sin recargar; si no se puede, recargamos
    const sinRecargar = await abrirSinRecargar(pestanaWa, original);
    if (sinRecargar) await chrome.tabs.update(pestanaWa.id, { active: true });
    else await chrome.tabs.update(pestanaWa.id, { url: destino, active: true });
    await chrome.windows.update(pestanaWa.windowId, { focused: true });
    await chrome.storage.local.set({ ultimoMetodo: sinRecargar ? 'sin recargar' : 'recargando' });
  } else if (!hayHistorial) {
    // No hay WhatsApp abierto y el link abrió una pestaña nueva: la reusamos
    await chrome.tabs.update(tabOrigen.id, { url: destino });
    return 'nada';
  } else {
    // No hay WhatsApp abierto pero el link reemplazó la página que estabas viendo
    await chrome.tabs.create({ url: destino, index: tabOrigen.index + 1 });
  }

  // La pestaña del link sobra: si era nueva se cierra, si no vuelve a la página anterior
  if (hayHistorial) return 'volver';
  await chrome.tabs.remove(tabOrigen.id);
  return 'nada';
}

chrome.runtime.onMessage.addListener((mensaje, remitente, responder) => {
  if (mensaje.tipo === 'abrir' && remitente.tab) {
    llevarAWhatsApp(mensaje.url, remitente.tab, mensaje.hayHistorial)
      .then((accion) => responder({ accion }))
      .catch(() => responder({ accion: 'original' }));
    return true; // respuesta asincrónica
  }
});
