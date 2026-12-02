export const MAX_CHAT_FILES = 4;
export const MAX_CHAT_FILE_BYTES = 2.5 * 1024 * 1024;
export const MAX_CHAT_TEXT_BYTES = 128 * 1024;

const typesByExtension = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  pdf: 'application/pdf',
  txt: 'text/plain',
  md: 'text/plain',
  csv: 'text/plain',
  json: 'text/plain',
  vs1: 'text/plain',
};

export function describeChatFile(file) {
  const extension = file.name.split('.').pop().toLowerCase();
  const type = Object.hasOwn(typesByExtension, extension) ? typesByExtension[extension] :
    ['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'text/plain'].find(type => type === file.type);
  if (!type) throw new Error('Formato no admitido. Usa PNG, JPEG, WebP, PDF o un archivo de texto.');
  if (file.size === 0) throw new Error('El archivo está vacío.');
  if (type === 'text/plain' && file.size > MAX_CHAT_TEXT_BYTES) {
    throw new Error('Cada archivo de texto puede ocupar hasta 128 KiB.');
  }
  return { file, type, name: (file.name || 'Adjunto').slice(0, 160) };
}

export async function readChatFile({ file, type, name }) {
  if (type === 'text/plain') {
    const data = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    if (data.includes('\0')) throw new Error('El adjunto debe contener texto UTF-8.');
    return { name, type, data };
  }
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',', 2)[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  return { name, type, data };
}
