/** La reemplaza scripts/build.mjs con el valor de la variable de entorno API_URL. */
declare const API_URL: string;

export const environment = {
  production: true,
  apiUrl: API_URL,
};
