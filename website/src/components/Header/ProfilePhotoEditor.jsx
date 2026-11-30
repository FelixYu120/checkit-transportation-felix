import React, { useEffect, useRef, useState } from 'react';
import { getProfilePhotoCrop, validateProfilePhoto } from './ProfilePhoto.js';
import styles from './ProfileModal.module.css';

const clamp = value => Math.min(1, Math.max(0, value));
// Saved photos already contain the avatar crop; reopening must preserve its full frame.
const initialCrop = isSavedPhoto => ({ zoom: 1, offsetX: 0.5, offsetY: 0.5, frameRatio: isSavedPhoto ? 1 : 0.8 });

export default function ProfilePhotoEditor({ file, isSavedPhoto = false, busy, loading = false, onChoose, onRemove, hasPhoto, onSave, onCancel }) {
  const [loadedImage, setImage] = useState(null);
  const [loadError, setError] = useState(null);
  const image = loadedImage?.file === file ? loadedImage : null;
  const error = loadError && loadError.file === file ? loadError.message : '';
  const [crop, setCrop] = useState(() => initialCrop(isSavedPhoto));
  const stageRef = useRef(null);
  const drag = useRef(null);
  const pointers = useRef(new Map());

  useEffect(() => {
    if (!file) return;
    let active = true;
    let url;
    const load = async () => {
      try {
        validateProfilePhoto(file);
        url = URL.createObjectURL(file);
        const picture = new Image();
        picture.src = url;
        await picture.decode();
        if (!picture.naturalWidth || !picture.naturalHeight) throw new Error('Empty image');
        if (active) {
          pointers.current.clear(); drag.current = null;
          setCrop(initialCrop(isSavedPhoto));
          setError(null);
          setImage({ file, url, width: picture.naturalWidth, height: picture.naturalHeight });
        }
      } catch { if (active) setError({ file, message: 'This photo could not be opened. Choose another image.' }); }
    };
    void load();
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [file, isSavedPhoto]);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !image || busy) return;
    const zoomWithWheel = event => {
      if (!event.deltaY) return;
      event.preventDefault();
      pointers.current.clear(); drag.current = null;
      setCrop(value => ({ ...value, zoom: Math.min(3, Math.max(1, Math.round((value.zoom + (event.deltaY < 0 ? 0.1 : -0.1)) * 100) / 100)) }));
    };
    stage.addEventListener('wheel', zoomWithWheel, { passive: false });
    return () => stage.removeEventListener('wheel', zoomWithWheel);
  }, [image, busy]);

  const beginGesture = (element, selection) => {
    const active = [...pointers.current.values()];
    const rect = element.getBoundingClientRect();
    const size = rect.width * Math.min(image.width, image.height) * selection.frameRatio / image.width;
    if (active.length === 2) {
      drag.current = { kind: 'pinch', crop: selection, size,
        left: rect.left + (rect.width - size) / 2, top: rect.top + (rect.height - size) / 2,
        x: (active[0].x + active[1].x) / 2, y: (active[0].y + active[1].y) / 2,
        distance: Math.max(1, Math.hypot(active[1].x - active[0].x, active[1].y - active[0].y)) };
    } else {
      drag.current = active.length ? { kind: 'pan', crop: selection, size, ...active[0] } : null;
    }
  };
  const startDrag = event => {
    if (busy || !image || event.button !== 0) return;
    if (!pointers.current.has(event.pointerId) && pointers.current.size >= 2) return;
    event.preventDefault();
    event.currentTarget.focus();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    beginGesture(event.currentTarget, crop);
  };
  const moveDrag = event => {
    const start = drag.current;
    if (!start || busy || !image || !pointers.current.has(event.pointerId) || !start.size) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const source = getProfilePhotoCrop(image.width, image.height, start.crop);
    if (start.kind === 'pinch') {
      const [first, second] = [...pointers.current.values()];
      if (!first || !second) return;
      const distance = Math.hypot(second.x - first.x, second.y - first.y);
      const zoom = Math.min(3, Math.max(1, start.crop.zoom * distance / start.distance));
      const size = getProfilePhotoCrop(image.width, image.height, { ...start.crop, zoom }).size;
      const anchorX = source.x + (start.x - start.left) / start.size * source.size;
      const anchorY = source.y + (start.y - start.top) / start.size * source.size;
      setCrop({ ...start.crop, zoom,
        offsetX: image.width > size ? clamp((anchorX - ((first.x + second.x) / 2 - start.left) / start.size * size) / (image.width - size)) : 0.5,
        offsetY: image.height > size ? clamp((anchorY - ((first.y + second.y) / 2 - start.top) / start.size * size) / (image.height - size)) : 0.5,
      });
      return;
    }
    setCrop({ ...start.crop,
      offsetX: image.width > source.size ? clamp(start.crop.offsetX - (event.clientX - start.x) * source.size / start.size / (image.width - source.size)) : 0.5,
      offsetY: image.height > source.size ? clamp(start.crop.offsetY - (event.clientY - start.y) * source.size / start.size / (image.height - source.size)) : 0.5,
    });
  };
  const endDrag = event => {
    if (!pointers.current.has(event.pointerId)) return;
    if (event.type === 'pointercancel') {
      if (drag.current) setCrop(drag.current.crop);
      pointers.current.clear(); drag.current = null;
      return;
    }
    pointers.current.delete(event.pointerId);
    beginGesture(event.currentTarget, crop);
  };
  const moveWithKeys = event => {
    if (busy || !image || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    const amount = event.shiftKey ? 0.1 : 0.03;
    setCrop(value => ({ ...value,
      offsetX: clamp(value.offsetX + (event.key === 'ArrowLeft' ? amount : event.key === 'ArrowRight' ? -amount : 0)),
      offsetY: clamp(value.offsetY + (event.key === 'ArrowUp' ? amount : event.key === 'ArrowDown' ? -amount : 0)),
    }));
  };
  const source = image ? getProfilePhotoCrop(image.width, image.height, crop) : null;
  const frameSize = image ? Math.min(image.width, image.height) * crop.frameRatio : 0;

  return <section className={styles.photoEditor} aria-label="Adjust profile photo" aria-busy={busy || loading}>
    {error ? <p className={styles.errorMessage} role="alert">{error}</p> : image ? <>
      <div ref={stageRef} className={styles.cropPreview} role="img" aria-label="Photo with circular crop guide" tabIndex={busy ? -1 : 0}
        style={{ aspectRatio: `${image.width} / ${image.height}`, '--crop-width': `${360 * Math.min(1, image.width / image.height)}px` }}
        onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag}
        onLostPointerCapture={endDrag} onKeyDown={moveWithKeys}>
        <img src={image.url} alt="" draggable={false} style={{
          width: `${crop.zoom * 100}%`, height: `${crop.zoom * 100}%`,
          left: `${((image.width - frameSize) / 2 - source.x * crop.zoom) / image.width * 100}%`,
          top: `${((image.height - frameSize) / 2 - source.y * crop.zoom) / image.height * 100}%`,
        }} />
        <span className={styles.cropGuide} aria-hidden="true" style={{ width: `${frameSize / image.width * 100}%`, height: `${frameSize / image.height * 100}%` }} />
      </div>
      <p className={styles.photoHint}>Drag to reposition.</p>
      <label className={styles.zoomControl}><span>Zoom</span>
        <input aria-label="Photo zoom" type="range" min="1" max="3" step="0.05" value={crop.zoom} disabled={busy}
          onChange={event => {
            pointers.current.clear(); drag.current = null;
            const zoom = Number(event.target.value);
            setCrop(value => ({ ...value, zoom }));
          }} />
        <output>{Math.round(crop.zoom * 100)}%</output>
      </label>
    </> : loading || file ? <p className={styles.photoHint} role="status">Loading photo…</p> : <div className={styles.photoEmpty}>
      <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" /><circle cx="12" cy="13" r="4" /></svg>
    </div>}
    {onChoose && <div className={styles.photoSourceActions}>
      <button className={styles.photoButton} type="button" onClick={onChoose} disabled={busy}>{hasPhoto || file ? 'Change photo' : 'Choose photo'}</button>
      {hasPhoto && onRemove && <button className={styles.photoRemove} type="button" onClick={onRemove} disabled={busy}>Remove</button>}
      <p className={styles.photoHint}>JPG, PNG, or WebP · Up to 5 MB.</p>
    </div>}
    <div className={styles.cropActions}>
      <button className={styles.photoRemove} type="button" onClick={onCancel} disabled={busy}>Cancel</button>
      <button className={styles.photoButton} type="button" onClick={() => onSave(crop)} disabled={busy || !image || Boolean(error)}>
        {busy ? 'Saving…' : 'Save photo'}
      </button>
    </div>
  </section>;
}
