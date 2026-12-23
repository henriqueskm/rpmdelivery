export const $ = id => document.getElementById(id);
export const esc = t =>
  String(t).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
export const MIN = 60000,
  calmo = matchMedia("(prefers-reduced-motion: reduce)").matches;
export const temMouse = matchMedia("(hover: hover) and (pointer: fine)").matches;
export const celular = () => innerWidth <= 760;
