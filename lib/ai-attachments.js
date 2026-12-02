const { fail } = require("./security");

const MAX_FILES = 4;
const MAX_BYTES = 2.5 * 1024 * 1024;
const BASE64 = /^[a-z0-9+/]+={0,2}$/i;
const DATA_URL = /^data:(image\/(?:png|jpeg|webp)|application\/pdf);base64,(.+)$/;
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const PDF_TYPES = ["application/pdf"];
const GEMINI_PART_FIELDS = ["text", "thought", "thoughtSignature", "functionCall", "functionResponse", "inlineData"];

function validateAttachments(messages, google) {
  let count = 0;
  let byteCount = 0;
  let hasPdf = false;

  function addFile(type, base64, expected) {
    if (typeof type !== "string" || typeof base64 !== "string" ||
        !expected.includes(type) || base64.length % 4 || !BASE64.test(base64)) {
      fail(400, "El adjunto debe ser una imagen o un PDF codificado en el mensaje.");
    }
    const prefix = Buffer.from(base64.slice(0, 16), "base64");
    const validSignature = {
      "image/png": prefix.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")),
      "image/jpeg": prefix.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex")),
      "image/webp": prefix.toString("ascii", 0, 4) === "RIFF" && prefix.toString("ascii", 8, 12) === "WEBP",
      "application/pdf": prefix.toString("ascii", 0, 5) === "%PDF-",
    };
    if (!validSignature[type]) fail(400, "El contenido del adjunto no coincide con su formato.");
    count++;
    byteCount += (base64.length / 4) * 3 - (base64.endsWith("==") ? 2 : (base64.endsWith("=") ? 1 : 0));
    if (count > MAX_FILES || byteCount > MAX_BYTES) fail(413, "Los adjuntos pueden ocupar hasta 2.5 MiB en total.");
    hasPdf ||= type === "application/pdf";
  }

  for (const message of messages) {
    if (google) {
      if (!Array.isArray(message?.parts)) fail(400, "Formato de mensaje no permitido.");
      for (const part of message.parts) {
        if (!part || Object.keys(part).some(key =>
          !GEMINI_PART_FIELDS.includes(key))) {
          fail(400, "Formato de mensaje no permitido.");
        }
        if (!Object.hasOwn(part, "inlineData")) continue;
        const data = part.inlineData;
        if (message.role !== "user" || !data || Object.keys(part).length !== 1 ||
          Object.keys(data).some(key => !["mimeType", "data"].includes(key))) {
          fail(400, "Los adjuntos deben pertenecer al mensaje del usuario.");
        }
        addFile(data.mimeType, data.data, [...IMAGE_TYPES, ...PDF_TYPES]);
      }
    } else {
      if (!message) fail(400, "Formato de mensaje no permitido.");
      if (message.content == null || typeof message.content === "string") continue;
      if (message.role !== "user" || !Array.isArray(message.content)) {
        fail(400, "Los adjuntos deben pertenecer al mensaje del usuario.");
      }
      for (const part of message.content) {
        if (part?.type === "text" && typeof part.text === "string") continue;
        const isPdf = part?.type === "file";
        const file = isPdf ? part.file : part?.image_url;
        if (!(isPdf || part?.type === "image_url") || !file ||
          Object.keys(part).some(key => key !== "type" && key !== (isPdf ? "file" : "image_url")) ||
          Object.keys(file).some(key => !(isPdf ? ["filename", "file_data"] : ["url", "detail"]).includes(key)) ||
          (isPdf && (typeof file.filename !== "string" || file.filename.length > 160))) {
          fail(400, "Formato de adjunto no permitido.");
        }
        const url = isPdf ? file.file_data : file.url;
        const [, type, data] = typeof url === "string" ? url.match(DATA_URL) || [] : [];
        addFile(type, data, isPdf ? PDF_TYPES : IMAGE_TYPES);
      }
    }
  }
  return { hasFiles: count > 0, hasPdf };
}

module.exports = { validateAttachments };
