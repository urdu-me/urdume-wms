const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-. $/+%';
const ENCODINGS = [
  0x034, 0x121, 0x061, 0x160, 0x031, 0x130, 0x070, 0x025, 0x124, 0x064,
  0x109, 0x049, 0x148, 0x019, 0x118, 0x058, 0x00D, 0x10C, 0x04C, 0x01C,
  0x103, 0x043, 0x142, 0x013, 0x112, 0x052, 0x007, 0x106, 0x046, 0x016,
  0x181, 0x0C1, 0x1C0, 0x091, 0x190, 0x0D0, 0x085, 0x184, 0x0C4, 0x0A8,
  0x0A2, 0x08A, 0x02A
];
const ASTERISK = 0x094;
const WIDE = 3;
const NARROW = 1;

function charCode(ch) {
  return ch === '*' ? ASTERISK : ENCODINGS[ALPHABET.indexOf(ch)];
}

/**
 * Gera um código de barras Code 39 (alfanumérico, sem checksum) em SVG.
 * Aceita letras maiúsculas, números e - . espaço $ / + %
 */
export function code39SVG(rawValue) {
  const value = String(rawValue == null ? '' : rawValue).toUpperCase();
  const chars = value.split('');
  const valid = chars.length > 0 && chars.every(c => ALPHABET.includes(c));
  const safe = valid ? value : 'SEM-CODIGO';
  const seq = ['*', ...safe.split(''), '*'];
  const rects = [];
  let x = 0;
  const gap = 1;
  for (const ch of seq) {
    const code = charCode(ch);
    if (code == null) continue;
    for (let i = 0; i < 9; i++) {
      const wide = (code >> (8 - i)) & 1;
      const w = wide ? WIDE : NARROW;
      if (i % 2 === 0) rects.push(`<rect x="${x}" y="0" width="${w}" height="30"/>`);
      x += w;
    }
    x += gap;
  }
  const width = Math.max(1, x - gap);
  return `<svg class="barcode-svg" viewBox="0 0 ${width} 30" preserveAspectRatio="none" role="img" aria-label="Código de barras ${rawValue ? escapeXml(value) : ''}" shape-rendering="crispEdges" fill="currentColor" xmlns="http://www.w3.org/2000/svg">${rects.join('')}</svg>`;
}

function escapeXml(s) {
  return String(s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
}

export function palletCodeValid(code) {
  const v = String(code || '').toUpperCase();
  return /^[A-Z0-9\-. $/+%]+$/.test(v) && v.length > 0 && v.length <= 40;
}
