// Crop an image before it is uploaded: drag to position, zoom, rotate, choose a shape. The result is a JPEG file
// cut at the picture's own resolution (up to 2400 px on the long side), so nothing is enlarged or blurred.
import { useCallback, useEffect, useRef, useState } from 'react';
import Cropper from 'react-easy-crop';
import { RotateCcw, RotateCw, Crop, ZoomIn, ZoomOut } from 'lucide-react';
import { useI18n } from '../lib/i18n.jsx';
import { Modal, Spinner } from './ui.jsx';

const MAX_SIDE = 2400;
const load = (src) => new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = src; });

/** Cut `area` (pixels of the rotated picture) out of the image and return a JPEG Blob. */
async function cut(src, area, rotation) {
  const img = await load(src);
  const rad = (rotation * Math.PI) / 180;
  const sin = Math.abs(Math.sin(rad)); const cos = Math.abs(Math.cos(rad));
  const bw = img.naturalWidth * cos + img.naturalHeight * sin; const bh = img.naturalWidth * sin + img.naturalHeight * cos;
  const turned = document.createElement('canvas'); turned.width = Math.round(bw); turned.height = Math.round(bh);
  const t = turned.getContext('2d');
  t.fillStyle = '#ffffff'; t.fillRect(0, 0, turned.width, turned.height);
  t.translate(bw / 2, bh / 2); t.rotate(rad); t.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  const scale = Math.min(1, MAX_SIDE / Math.max(area.width, area.height));
  const out = document.createElement('canvas'); out.width = Math.max(1, Math.round(area.width * scale)); out.height = Math.max(1, Math.round(area.height * scale));
  const o = out.getContext('2d');
  o.imageSmoothingQuality = 'high';
  o.drawImage(turned, area.x, area.y, area.width, area.height, 0, 0, out.width, out.height);
  return new Promise((resolve) => out.toBlob(resolve, 'image/jpeg', 0.92));
}

/**
 * file: the chosen image. shapes: [{ key, km, en, aspect (number) | null for free }]; the first is selected.
 * onDone(File) with the cropped picture (or the original with "Use as is"); onCancel().
 * @typedef {{ key: string, km: string, en: string, aspect: number|null }} Shape
 * @param {{ file: File, shapes?: Shape[], title?: import('react').ReactNode, onDone: (f: File) => void, onCancel: () => void }} props
 */
export default function ImageCropper({ file, shapes = [{ key: 'free', km: 'សេរី', en: 'Free', aspect: null }], title, onDone, onCancel }) {
  const { L } = useI18n();
  const [src, setSrc] = useState(null);
  const [natural, setNatural] = useState(null);
  const [crop, setCrop] = useState({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(1);
  const [turns, setTurns] = useState(0); // quarter turns
  const [tilt, setTilt] = useState(0);   // small straightening, degrees
  const rotation = turns * 90 + tilt;
  const [shape, setShape] = useState(shapes[0].key);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const area = useRef(null);

  useEffect(() => {
    // `alive` guards against a stale load: in development React sets this up twice, and the first picture address is
    // revoked while it is still loading — its failure must not be reported as an unreadable picture.
    let alive = true;
    const url = URL.createObjectURL(file);
    setSrc(url); setNatural(null); setError(null);
    load(url)
      .then((img) => { if (alive) setNatural({ w: img.naturalWidth, h: img.naturalHeight }); })
      .catch(() => { if (alive) setError(L('មិនអាចអានរូបភាពនេះបានទេ', 'This picture could not be read.')); });
    // Release the address a little later, so a load still in flight finishes quietly instead of failing in the console.
    return () => { alive = false; setTimeout(() => URL.revokeObjectURL(url), 5000); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);
  const current = shapes.find((s) => s.key === shape) || shapes[0];
  // Free shape: start from the whole picture (as turned).
  const freeAspect = natural ? (turns % 2 === 0 ? natural.w / natural.h : natural.h / natural.w) : 1;
  const aspect = current.aspect ?? freeAspect;
  const onComplete = useCallback((_, px) => { area.current = px; }, []);

  const done = async () => {
    if (!area.current) return;
    setBusy(true);
    try {
      const blob = await cut(src, area.current, rotation);
      const name = `${(file.name || 'picture').replace(/\.[^.]+$/, '')}.jpg`;
      onDone(new File([blob], name, { type: 'image/jpeg' }));
    } catch { setError(L('មិនអាចកាត់រូបភាពបានទេ', 'The picture could not be cropped.')); } finally { setBusy(false); }
  };
  const turn = (dir) => { setTurns((t) => (t + dir + 4) % 4); setCrop({ x: 0, y: 0 }); };

  return (
    <Modal wide title={title || L('កាត់រូបភាព', 'Crop the picture')} onClose={onCancel}
      footer={<>
        <button type="button" className="nstc-btn" onClick={() => onDone(file)}>{L('ប្រើរូបដើម', 'Use as is')}</button>
        <span style={{ flex: 1 }} />
        <button type="button" className="nstc-btn" onClick={onCancel}>{L('បោះបង់', 'Cancel')}</button>
        <button type="button" className="nstc-btn nstc-btn--primary" onClick={done} disabled={busy || !!error} aria-busy={busy}>{busy ? <Spinner /> : <Crop />}{L('កាត់', 'Crop')}</button>
      </>}>
      {error ? <div className="form-error" role="alert">{error}</div> : (
        <div className="cropper">
          <div className="cropper__stage">
            {src && natural && <Cropper image={src} crop={crop} zoom={zoom} rotation={rotation} aspect={aspect} minZoom={1} maxZoom={6} zoomSpeed={0.2}
              onCropChange={setCrop} onZoomChange={setZoom} onCropComplete={onComplete} objectFit="contain" showGrid />}
          </div>
          <div className="cropper__tools">
            {shapes.length > 1 && (
              <div className="seg" role="group" aria-label={L('រាង', 'Shape')}>
                {shapes.map((s) => <button key={s.key} type="button" className={shape === s.key ? 'is-on' : ''} aria-pressed={shape === s.key} onClick={() => setShape(s.key)}>{L(s.km, s.en)}</button>)}
              </div>
            )}
            <label className="cropper__zoom">
              <ZoomOut size={16} aria-hidden="true" />
              <input type="range" min="1" max="6" step="0.01" value={zoom} onChange={(e) => setZoom(Number(e.target.value))} aria-label={L('ពង្រីក', 'Zoom')} />
              <ZoomIn size={16} aria-hidden="true" />
            </label>
            <div className="row-actions">
              <button type="button" className="nstc-btn nstc-btn--sm" onClick={() => turn(-1)} aria-label={L('បង្វិលទៅឆ្វេង', 'Rotate left')}><RotateCcw /></button>
              <button type="button" className="nstc-btn nstc-btn--sm" onClick={() => turn(1)} aria-label={L('បង្វិលទៅស្ដាំ', 'Rotate right')}><RotateCw /></button>
              <label className="cropper__fine">{L('តម្រង់', 'Straighten')}
                <input type="range" min="-15" max="15" step="0.5" value={tilt} onChange={(e) => setTilt(Number(e.target.value))} aria-label={L('តម្រង់រូបភាព', 'Straighten the picture')} />
              </label>
            </div>
          </div>
          <p className="nstc-field__hint">{L('អូសរូបភាពដើម្បីតម្រឹម ប្រើកង់កណ្ដុរ ឬរបារដើម្បីពង្រីក។', 'Drag the picture to position it; use the mouse wheel or the slider to zoom.')}</p>
        </div>
      )}
    </Modal>
  );
}

/** Picture frames used by the system. */
export const PHOTO_SHAPES = [
  { key: 'id', km: 'រូបថតប័ណ្ណ ៣×៤', en: 'ID photo 3:4', aspect: 3 / 4 },
  { key: 'id46', km: 'រូបថត ៤×៦', en: 'Photo 4×6', aspect: 4 / 6 },
  { key: 'square', km: 'ការ៉េ', en: 'Square', aspect: 1 },
  { key: 'free', km: 'សេរី', en: 'Free', aspect: null },
];
export const DOCUMENT_SHAPES = [
  { key: 'free', km: 'សេរី', en: 'Free', aspect: null },
  { key: 'passport', km: 'ទំព័រលិខិតឆ្លងដែន', en: 'Passport page', aspect: 125 / 88 },
  { key: 'a4', km: 'A4 បញ្ឈរ', en: 'A4 portrait', aspect: 210 / 297 },
];
export const MEDIA_SHAPES = [
  { key: 'free', km: 'សេរី', en: 'Free', aspect: null },
  { key: 'wide', km: '១៦:៩', en: '16:9', aspect: 16 / 9 },
  { key: 'photo', km: '៤:៣', en: '4:3', aspect: 4 / 3 },
  { key: 'square', km: 'ការ៉េ', en: 'Square', aspect: 1 },
];

/**
 * A file box that opens the cropper for pictures (PDFs and other files pass straight through).
 * onFile(File | null) receives the result.
 * @param {{ id?: string, accept?: string, shapes?: Shape[], title?: import('react').ReactNode, onFile: (f: File|null) => void, className?: string,
 *   disabled?: boolean, ariaLabel?: string, children?: import('react').ReactNode }} props
 */
export function CropFileInput({ id, accept = 'image/png,image/jpeg,image/webp', shapes, title, onFile, className = 'nstc-input', disabled, ariaLabel, children }) {
  const [pending, setPending] = useState(null);
  const ref = useRef(null);
  const field = (
    <input ref={ref} id={id} type="file" accept={accept} className={children ? 'sr-only' : className} disabled={disabled} aria-label={ariaLabel}
      onChange={(e) => {
        const f = e.target.files?.[0] || null;
        if (f && /^image\/(png|jpeg|webp)$/.test(f.type)) setPending(f); else onFile(f);
        if (children) e.target.value = '';
      }} />
  );
  return (
    <>
      {/* With children, the picker looks like a button: <CropFileInput ...>Change photo</CropFileInput> */}
      {children ? <label className={className}>{children}{field}</label> : field}
      {pending && <ImageCropper file={pending} shapes={shapes} title={title}
        onDone={(f) => { setPending(null); onFile(f); }}
        onCancel={() => { setPending(null); if (ref.current) ref.current.value = ''; onFile(null); }} />}
    </>
  );
}
