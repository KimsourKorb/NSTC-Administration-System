// One side of an ID card drawn as SVG: the artwork with each detail at its place. It uses the same typefaces and the
// same measurements (points on the printed card) as the PDF, so what is shown is what is printed.
// With `onChange` the details can be dragged, or moved with the arrow keys, to set the layout.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { useI18n, CARD_FIELD } from '../lib/i18n.jsx';

const MM = 72 / 25.4;
const FAMILY = { moul: "'Card Moul', 'Moul', serif", siemreap: "'Card Siemreap', 'Kantumruy Pro', sans-serif", latin: "'Card Latin', 'Arial Narrow', sans-serif" };
const KH_DIGITS = '០១២៣៤៥៦៧៨៩';
export const khDigits = (v) => String(v ?? '').replace(/\d/g, (d) => KH_DIGITS[d]);
/** Stand-in details for designing a card. */
export const SAMPLE_CARD = { card_no: '123', sport: 'ប្រភេទកីឡា', role: 'តួនាទី', name_km: 'គោត្តនាម នាម', name_latin: 'LATIN NAME', dob: '០១ មករា ២០០០' };
const round = (v) => Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000;

/**
 * @param {{ design: any, side: string, layout?: any, values?: Record<string, string>, texts?: Record<string, string>,
 *   photoUrl?: string|null, selected?: string|null, onSelect?: (key: string|null) => void, onChange?: (key: string, pos: { x: number, y: number }) => void, className?: string }} props
 */
export default function CardCanvas({ design, side, layout, values = SAMPLE_CARD, texts = {}, photoUrl, selected, onSelect, onChange, className = '' }) {
  const { L } = useI18n();
  const svg = useRef(null);
  const nodes = useRef({});
  const drag = useRef(null);
  const [boxes, setBoxes] = useState(/** @type {Record<string, any>} */ ({}));
  const [fontsReady, setFontsReady] = useState(0);
  const W = design.card_width_mm * MM; const H = design.card_height_mm * MM;
  const fields = (layout || design.layout)[side];
  const editable = Boolean(onChange);
  const hasArt = side === 'front' ? design.has_front : design.has_back;
  const text = {
    number: values.card_no ? khDigits(values.card_no) : '', sport: values.sport, role: values.role, name_km: values.name_km, name_latin: values.name_latin, dob: values.dob,
    issue_line1: texts.issue_line1, issue_line2: texts.issue_line2, validity: texts.validity_text,
  };

  useEffect(() => { let alive = true; document.fonts?.ready.then(() => alive && setFontsReady((n) => n + 1)); return () => { alive = false; }; }, []);
  // Outline of the chosen detail (text is measured after it is drawn).
  useLayoutEffect(() => {
    if (!editable) return;
    const next = {};
    for (const [k, el] of Object.entries(nodes.current)) { if (el) { try { const b = el.getBBox(); next[k] = { x: b.x, y: b.y, w: b.width, h: b.height }; } catch { /* not rendered */ } } }
    setBoxes(next);
  }, [editable, fields, side, fontsReady, W, H, values, texts.issue_line1, texts.issue_line2, texts.validity_text]);

  const point = (e) => { const p = svg.current.createSVGPoint(); p.x = e.clientX; p.y = e.clientY; return p.matrixTransform(svg.current.getScreenCTM().inverse()); };
  const down = (key) => (e) => {
    if (!editable) return;
    e.preventDefault(); onSelect?.(key);
    const p = point(e); drag.current = { key, px: p.x, py: p.y, x: fields[key].x, y: fields[key].y };
    svg.current.setPointerCapture(e.pointerId);
  };
  const move = (e) => {
    const d = drag.current; if (!d) return;
    const p = point(e);
    onChange(d.key, { x: round(d.x + (p.x - d.px) / W), y: round(d.y + (p.y - d.py) / H) });
  };
  const up = (e) => { if (drag.current) { drag.current = null; svg.current.releasePointerCapture?.(e.pointerId); } };
  const key = (e) => {
    if (!editable || !selected || !fields[selected]) return;
    const step = e.shiftKey ? 0.01 : 0.002;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!delta) return;
    e.preventDefault();
    onChange(selected, { x: round(fields[selected].x + delta[0]), y: round(fields[selected].y + delta[1]) });
  };

  const ph = fields.photo;
  const qr = side === 'front' ? fields.qr : null;
  const clipId = `clip-${design.id}-${side}`;
  return (
    <svg ref={svg} className={`cardcanvas ${editable ? 'is-editable' : ''} ${className}`} viewBox={`0 0 ${W} ${H}`} role="img" tabIndex={editable ? 0 : undefined}
      aria-label={L(side === 'front' ? 'ផ្នែកខាងមុខនៃប័ណ្ណ' : 'ផ្នែកខាងក្រោយនៃប័ណ្ណ', side === 'front' ? 'Front of the card' : 'Back of the card')}
      onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key}>
      <rect width={W} height={H} fill="#ffffff" />
      {hasArt
        ? <image href={api.url(`/card-designs/${design.id}/artwork/${side}`, { v: design.updated_at })} width={W} height={H} preserveAspectRatio="none" />
        : <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={11} fill="#5b6573" fontFamily={FAMILY.siemreap}>{L('មិនទាន់មានរូបផ្ទៃប័ណ្ណ', 'No artwork uploaded yet')}</text>}
      {side === 'front' && ph?.show && (
        <g onPointerDown={down('photo')} style={editable ? { cursor: 'move' } : undefined}>
          <clipPath id={clipId}><rect x={ph.x * W} y={ph.y * H} width={ph.w * W} height={ph.h * H} /></clipPath>
          {photoUrl
            ? <image href={photoUrl} x={ph.x * W} y={ph.y * H} width={ph.w * W} height={ph.h * H} preserveAspectRatio="xMidYMin slice" clipPath={`url(#${clipId})`} />
            : editable && <>
              <rect x={ph.x * W} y={ph.y * H} width={ph.w * W} height={ph.h * H} fill="rgba(31,95,174,.18)" stroke="#1f5fae" strokeWidth={0.8} strokeDasharray="3 2" />
              <text x={(ph.x + ph.w / 2) * W} y={(ph.y + ph.h / 2) * H} textAnchor="middle" fontSize={9} fill="#1f5fae" fontFamily={FAMILY.siemreap}>{L(...CARD_FIELD.photo)}</text>
            </>}
          {editable && selected === 'photo' && <rect x={ph.x * W} y={ph.y * H} width={ph.w * W} height={ph.h * H} fill="none" stroke="#e6007e" strokeWidth={1.2} />}
        </g>
      )}
      {qr?.show && (
        // Where the person's check-in QR code is printed (the real code is made when the fronts are printed).
        <g onPointerDown={down('qr')} style={editable ? { cursor: 'move' } : undefined} aria-hidden="true">
          <rect x={qr.x * W} y={qr.y * H} width={qr.w * W} height={qr.w * W} fill="#ffffff" />
          {[[0, 0], [1, 0], [0, 1]].map(([cx, cy]) => {
            const s = qr.w * W; const m = s / 37; const ox = qr.x * W + 3 * m + cx * 24 * m; const oy = qr.y * H + 3 * m + cy * 24 * m;
            return <g key={`${cx}${cy}`}><rect x={ox} y={oy} width={7 * m} height={7 * m} fill="#000" /><rect x={ox + m} y={oy + m} width={5 * m} height={5 * m} fill="#fff" /><rect x={ox + 2 * m} y={oy + 2 * m} width={3 * m} height={3 * m} fill="#000" /></g>;
          })}
          <text x={(qr.x + qr.w / 2) * W} y={qr.y * H + qr.w * W * 0.62} textAnchor="middle" fontSize={qr.w * W * 0.16} fill="#5b6573" fontFamily={FAMILY.latin}>QR</text>
          {editable && selected === 'qr' && <rect x={qr.x * W} y={qr.y * H} width={qr.w * W} height={qr.w * W} fill="none" stroke="#e6007e" strokeWidth={1.2} />}
        </g>
      )}
      {Object.entries(fields).filter(([k, f]) => k !== 'photo' && k !== 'qr' && f.show).map(([k, f]) => {
        const value = text[k] || (editable ? L(...CARD_FIELD[k]) : '');
        if (!value) return null;
        const b = boxes[k];
        return (
          <g key={k} onPointerDown={down(k)} style={editable ? { cursor: 'move' } : undefined}>
            {editable && b && <rect x={b.x - 2} y={b.y - 1} width={b.w + 4} height={b.h + 2} fill={selected === k ? 'rgba(230,0,126,.10)' : 'transparent'} stroke={selected === k ? '#e6007e' : 'none'} strokeWidth={0.8} strokeDasharray="3 2" />}
            <text ref={(el) => { nodes.current[k] = el; }} x={f.x * W} y={f.y * H} fontSize={f.size} fontFamily={FAMILY[f.font] || FAMILY.siemreap} fill={f.color}
              textAnchor={f.align === 'center' ? 'middle' : f.align === 'right' ? 'end' : 'start'} stroke={f.bold ? f.color : 'none'} strokeWidth={f.bold ? f.size * 0.04 : 0}
              style={{ userSelect: 'none' }}>{`${f.prefix || ''}${value}`}</text>
          </g>
        );
      })}
    </svg>
  );
}
