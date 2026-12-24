// Xử lý ảnh cho 6 ô ảnh Thiên hà của phòng:
// - Ảnh mặc định: emoji + nền màu giống trang quản lý ảnh cũ (🌸🌙⭐💌🎀🌷).
// - Ảnh người dùng chọn: cắt vuông giữa ảnh → 512×512 → JPEG quality ~0.85
//   → giảm chất lượng dần nếu dataURL vượt ~1,5 MB (giới hạn backend).

export const DEFAULT_ICONS = ['🌸', '🌙', '⭐', '💌', '🎀', '🌷'];
export const DEFAULT_COLORS = ['#ffd1e8', '#cfe0ff', '#fff0c2', '#e6d1ff', '#ffdcd1', '#d1fff0'];
export const SLOT_COUNT = 6;
export const IMAGE_SIZE = 512;
export const DEFAULT_QUALITY = 0.85;
export const MAX_DATA_URL_LENGTH = Math.floor(1.5 * 1024 * 1024); // 1.572.864 ký tự ≈ 1,5 MB
export const MAX_INPUT_BYTES = 25 * 1024 * 1024; // chặn file quá lớn trước khi decode

export class ImageError extends Error {
  constructor(message, code = 'image') {
    super(message);
    this.name = 'ImageError';
    this.code = code;
  }
}

let defaultCache = null;

function renderDefaultEmoji(index) {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  if (!g) return '';
  g.scale(2, 2);
  g.fillStyle = '#ffffff';
  g.fillRect(0, 0, 128, 128);
  g.fillStyle = DEFAULT_COLORS[index] || '#ffd1e8';
  g.fillRect(8, 8, 112, 112);
  g.font = "64px 'Segoe UI Emoji', 'Apple Color Emoji', 'Noto Color Emoji', 'Segoe UI Symbol', serif";
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(DEFAULT_ICONS[index] || '', 64, 68);
  try {
    return c.toDataURL('image/png');
  } catch {
    return '';
  }
}

/** 6 ảnh mặc định dạng dataURL PNG (tạo 1 lần, cache trong RAM). */
export function defaultPhotoUrls() {
  if (!defaultCache) defaultCache = DEFAULT_ICONS.map((_, i) => renderDefaultEmoji(i));
  return defaultCache;
}

function loadImageElement(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new ImageError('Không đọc được ảnh này. Hãy chọn ảnh JPG, PNG hoặc WebP.', 'decode'));
    img.src = url;
  });
}

/**
 * Nén ảnh về vuông 512×512 JPEG.
 * @param {File|Blob} file
 * @returns {Promise<{dataUrl:string, quality:number, size:number, bytes:number}>}
 */
export async function compressImageToJpegDataUrl(
  file,
  { size = IMAGE_SIZE, quality = DEFAULT_QUALITY, maxLength = MAX_DATA_URL_LENGTH } = {}
) {
  if (!file) throw new ImageError('Không có tệp ảnh nào được chọn.', 'no_file');
  if (!/^image\//i.test(file.type || '')) {
    throw new ImageError('Tệp đã chọn không phải là ảnh. Hãy chọn ảnh JPG, PNG hoặc WebP.', 'not_image');
  }
  if (file.size > MAX_INPUT_BYTES) {
    throw new ImageError('Ảnh quá lớn (trên 25 MB). Hãy chọn ảnh nhỏ hơn.', 'too_big');
  }

  const url = URL.createObjectURL(file);
  let img;
  try {
    img = await loadImageElement(url);
  } finally {
    URL.revokeObjectURL(url);
  }

  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) throw new ImageError('Ảnh không có kích thước hợp lệ.', 'empty');

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ImageError('Trình duyệt không hỗ trợ xử lý ảnh (canvas).', 'canvas');

  // Nền trắng: JPEG không có kênh alpha, tránh ảnh PNG trong suốt bị đen.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Cắt vuông ở giữa ảnh gốc.
  const m = Math.min(w, h);
  const sx = (w - m) / 2;
  const sy = (h - m) / 2;
  ctx.drawImage(img, sx, sy, m, m, 0, 0, size, size);

  let q = quality;
  let dataUrl = '';
  try {
    dataUrl = canvas.toDataURL('image/jpeg', q);
  } catch {
    throw new ImageError('Không xử lý được ảnh này. Hãy thử ảnh khác.', 'encode');
  }
  while (dataUrl.length > maxLength && q > 0.45) {
    q = Math.max(0.4, q - 0.08);
    try {
      dataUrl = canvas.toDataURL('image/jpeg', q);
    } catch {
      break;
    }
  }
  if (!dataUrl || !dataUrl.startsWith('data:image/jpeg')) {
    throw new ImageError('Không xử lý được ảnh này. Hãy thử ảnh khác.', 'encode');
  }
  if (dataUrl.length > maxLength) {
    throw new ImageError('Ảnh sau khi nén vẫn vượt quá 1,5 MB. Hãy chọn ảnh khác nhỏ hơn.', 'too_large');
  }
  return { dataUrl, quality: q, size, bytes: dataUrl.length };
}
