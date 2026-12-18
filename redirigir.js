// No WhatsApp Jumping - página intermedia. Llega acá el link original (en el hash) y se lo pasa al
// service worker, que decide a qué pestaña llevarlo.
// Sin decodificar: el texto del mensaje viene codificado y así se mantiene intacto
const original = location.hash.slice(1);

chrome.runtime.sendMessage(
  // history.length > 1: el link se abrió en una pestaña que ya tenía una página antes
  { tipo: 'abrir', url: original, hayHistorial: history.length > 1 },
  (respuesta) => {
    if (respuesta?.accion === 'volver') history.back();
    else if (respuesta?.accion === 'original') {
      // Algo falló: abrimos WhatsApp Web normal para que no te quedes sin nada
      location.replace('https://web.whatsapp.com/');
    }
  }
);
