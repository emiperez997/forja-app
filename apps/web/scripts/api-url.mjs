/** Para compilar sin API_URL, como en el CI. `.invalid` es un dominio reservado: no es de nadie. */
export const PLACEHOLDER = 'https://api-sin-configurar.invalid';

const isLocal = (url) => ['localhost', '127.0.0.1'].includes(url.hostname);

/**
 * La dirección de la API que lleva el build de producción: solo el origen, por ejemplo
 * https://forja-api.up.railway.app. Tira un error si API_URL está mal, o si falta y está
 * definida REQUIRE_API_URL (lo hace vercel.json).
 */
export function resolveApiUrl(env) {
  const value = env.API_URL?.trim();
  if (!value) {
    if (env.REQUIRE_API_URL) {
      throw new Error(
        'Falta API_URL. Cargala en Vercel (Environment Variables, entorno Production) y volvé a desplegar.',
      );
    }
    return PLACEHOLDER;
  }

  const url = URL.canParse(value) ? new URL(value) : null;
  // el http local sirve para probar el build de producción en esta máquina
  const isAllowed = url?.protocol === 'https:' || (url?.protocol === 'http:' && isLocal(url));
  // comparar con el origen descarta de una la barra final, las rutas, los usuarios y los ?
  if (!isAllowed || value !== url.origin || (env.REQUIRE_API_URL && isLocal(url))) {
    throw new Error(
      `API_URL no es válida: "${value}". Tiene que ser como https://forja-api.up.railway.app, con https y sin barra final ni ruta.`,
    );
  }
  if (url.hostname.endsWith('.invalid') || url.hostname === 'tu-api.up.railway.app') {
    throw new Error(`API_URL todavía es el valor de ejemplo: "${value}".`);
  }
  return value;
}

/** Va en index.html y se suma a la política de vercel.json: solo se puede llamar a esta API. */
export function cspMeta(apiUrl) {
  return `<meta http-equiv="Content-Security-Policy" content="connect-src 'self' ${apiUrl}">`;
}
