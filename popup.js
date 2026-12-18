// No WhatsApp Jumping - popup: prender/apagar y cuántos saltos te ahorraste
const interruptor = document.getElementById('activa');
const contador = document.getElementById('contador');

async function pintar() {
  const { activa = true, saltosEvitados = 0, ultimoMetodo } = await chrome.storage.local.get(['activa', 'saltosEvitados', 'ultimoMetodo']);
  interruptor.checked = activa;
  contador.textContent = saltosEvitados
    ? `Saltos evitados: ${saltosEvitados}` + (ultimoMetodo ? ` (el último se abrió ${ultimoMetodo})` : '')
    : 'Tocá cualquier link de WhatsApp y se abre en tu pestaña de siempre.';
}

interruptor.addEventListener('change', () => chrome.storage.local.set({ activa: interruptor.checked }));
pintar();
