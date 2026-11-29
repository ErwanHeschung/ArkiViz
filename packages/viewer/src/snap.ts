import { getFontEmbedCSS, toSvg } from 'html-to-image';

/** A part of an element, in its CSS pixels from its top left corner. */
export interface Area {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Format = 'svg' | 'png' | 'copy';

/** PNG pixels per CSS pixel: sharp on slides and retina screens, under the browsers' canvas limit. */
export const scaleFor = (a: Area) => Math.min(4, 16384 / Math.max(a.w, a.h));

const PAINT = ['fill', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'fill-opacity', 'stroke-opacity', 'display', 'visibility'];

/** html-to-image copies an inline <svg> whole, without what the stylesheets give its shapes (fill, stroke): put that on the shapes while it copies. */
async function painted<T>(el: HTMLElement, copy: () => Promise<T>): Promise<T> {
  const parts = [...el.querySelectorAll<SVGElement>('svg *')];
  const before = parts.map((p) => p.getAttribute('style'));
  const paint = parts.map((p) => getComputedStyle(p)).map((cs) => PAINT.map((k) => [k, cs.getPropertyValue(k)] as const));
  parts.forEach((p, i) => paint[i]!.forEach(([k, v]) => p.style.setProperty(k, v)));
  try {
    return await copy();
  } finally {
    parts.forEach((p, i) => (before[i] == null ? p.removeAttribute('style') : p.setAttribute('style', before[i]!)));
  }
}

/** The fonts, inlined: fetched and encoded once, not on every export (the slow part). */
let fonts: Promise<string> | undefined;

/** The element (or an area of it) as an SVG: the page at 1:1, cropped by its viewBox, so it stays vector. */
async function svgOf(el: HTMLElement, a: Area): Promise<string> {
  fonts ??= getFontEmbedCSS(el);
  const fontEmbedCSS = await fonts;
  const url = await painted(el, () => toSvg(el, { backgroundColor: getComputedStyle(el).getPropertyValue('--panel'), fontEmbedCSS }));
  const W = el.clientWidth;
  const H = el.clientHeight;
  return decodeURIComponent(url.slice(url.indexOf(',') + 1))
    .replace(/width="[^"]*" height="[^"]*" viewBox="[^"]*"/, `width="${a.w}" height="${a.h}" viewBox="${a.x} ${a.y} ${a.w} ${a.h}"`)
    .replace('width="100%" height="100%"', `width="${W}" height="${H}"`); // a % would follow the cropped viewBox
}

/** The SVG drawn on a canvas at scale: text and lines are drawn at that size, not upscaled. */
async function pngOf(svg: string, a: Area): Promise<Blob> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const k = scaleFor(a);
  const c = document.createElement('canvas');
  c.width = Math.round(a.w * k);
  c.height = Math.round(a.h * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('the browser could not make the PNG'))), 'image/png'));
}

/** Downloads (or copies) the element, or the area of it, as the format asks. */
export async function snap(el: HTMLElement, as: Format, name: string, area?: Area) {
  const a = area ?? { x: 0, y: 0, w: el.clientWidth, h: el.clientHeight };
  if (as === 'copy') {
    // Written at once, with the PNG still a promise: Safari only allows it within the user's click.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': svgOf(el, a).then((svg) => pngOf(svg, a)) })]);
    return;
  }
  const svg = await svgOf(el, a);
  const blob = as === 'svg' ? new Blob([svg], { type: 'image/svg+xml' }) : await pngOf(svg, a);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `${name}.${as}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
