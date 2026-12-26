const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const hint = document.getElementById('hint');
const HINTS = {
  en: 'Drag a box over the QR code on screen — press Esc to cancel',
  fa: 'کادر را روی کد QR بکشید (برای لغو Esc بزنید)',
  ru: 'Выделите QR-код на экране — Esc для отмены',
  zh: '框选屏幕上的二维码区域 — 按 Esc 取消'
};

let bgImage = null;
let dragging = false;
let startX = 0;
let startY = 0;
let endX = 0;
let endY = 0;

function draw() {
  if (!bgImage) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(bgImage, 0, 0, w, h);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.fillRect(0, 0, w, h);

  if (dragging) {
    const scaleX = w / window.innerWidth;
    const scaleY = h / window.innerHeight;
    const x = Math.min(startX, endX) * scaleX;
    const y = Math.min(startY, endY) * scaleY;
    const rw = Math.abs(endX - startX) * scaleX;
    const rh = Math.abs(endY - startY) * scaleY;
    if (rw >= 2 && rh >= 2) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, rw, rh);
      ctx.clip();
      ctx.drawImage(bgImage, 0, 0, w, h);
      ctx.restore();
      ctx.strokeStyle = '#f15150';
      ctx.lineWidth = Math.max(2, Math.round(scaleX * 2));
      ctx.strokeRect(x, y, rw, rh);
    }
  }
}

window.snipBridge.onInit(({ dataUrl, lang }) => {
  hint.textContent = HINTS[lang] || HINTS.en;
  const img = new Image();
  img.onload = () => {
    bgImage = img;
    canvas.width = img.naturalWidth || Math.round(window.innerWidth * window.devicePixelRatio);
    canvas.height = img.naturalHeight || Math.round(window.innerHeight * window.devicePixelRatio);
    draw();
  };
  img.src = dataUrl;
});

window.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    window.snipBridge.cancel();
  }
});

canvas.addEventListener('mousedown', e => {
  if (!bgImage) return;
  dragging = true;
  startX = endX = e.clientX;
  startY = endY = e.clientY;
  draw();
});

canvas.addEventListener('mousemove', e => {
  if (!dragging) return;
  endX = e.clientX;
  endY = e.clientY;
  draw();
});

canvas.addEventListener('mouseup', e => {
  if (!dragging || !bgImage) return;
  dragging = false;
  endX = e.clientX;
  endY = e.clientY;

  const boxW = Math.abs(endX - startX);
  const boxH = Math.abs(endY - startY);
  const scaleX = canvas.width / window.innerWidth;
  const scaleY = canvas.height / window.innerHeight;

  if (boxW < 12 || boxH < 12) {
    // Full screen scan fallback on simple click
    window.snipBridge.done(bgImage.src);
    return;
  }

  const sx = Math.max(0, Math.round(Math.min(startX, endX) * scaleX));
  const sy = Math.max(0, Math.round(Math.min(startY, endY) * scaleY));
  const sw = Math.min(canvas.width - sx, Math.round(boxW * scaleX));
  const sh = Math.min(canvas.height - sy, Math.round(boxH * scaleY));

  const out = document.createElement('canvas');
  out.width = Math.max(1, sw);
  out.height = Math.max(1, sh);
  out.getContext('2d').drawImage(bgImage, sx, sy, sw, sh, 0, 0, out.width, out.height);
  window.snipBridge.done(out.toDataURL('image/png'));
});
