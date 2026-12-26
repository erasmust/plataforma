/**
 * Pages that draw the frame around them, in their layout or themselves: the landing, the
 * student area, and the pages it shares with other people (catalogue and
 * account security). Only real routes: an unknown address below them keeps the
 * public header of the root layout.
 */
export function bringsOwnFrame(pathname: string): boolean {
  return (
    pathname === "/" ||
    /^\/estudiante(\/|$)/.test(pathname) ||
    /^\/catalogo(\/[^/]+){0,2}\/?$/.test(pathname) ||
    /^\/cuenta\/seguridad\/?$/.test(pathname)
  );
}
