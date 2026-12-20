/**
 * Bounded body readers for the Pages Functions.
 *
 * `request.json()` and `request.formData()` buffer whatever the caller sent,
 * so an oversized or endless body costs memory and CPU before the handler can
 * reject it. The router caps urlencoded form posts at 16 KB; these helpers use
 * the same ceiling and enforce it first on the declared length and again while
 * the stream is read (a chunked request has no Content-Length).
 */

export const MAX_JSON_BODY_BYTES = 16 * 1024;

function join(chunks, size) {
  const out = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function limitFor(maxBytes) {
  const limit = Number(maxBytes);
  return Number.isFinite(limit) && limit > 0 ? limit : MAX_JSON_BODY_BYTES;
}

async function readBodyText(request, maxBytes) {
  const limit = limitFor(maxBytes);
  const declared = Number(request.headers.get('Content-Length') || '');
  if (Number.isFinite(declared) && declared > limit) return { tooLarge: true };
  if (!request.body) return { invalid: true };

  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => {});
        return { tooLarge: true };
      }
      chunks.push(value);
    }
  } catch {
    return { invalid: true };
  }

  try {
    return { text: new TextDecoder().decode(join(chunks, size)) };
  } catch {
    return { invalid: true };
  }
}

/**
 * Resolve to `{ body }` on success, `{ tooLarge: true }` past the limit, or
 * `{ invalid: true }` for a missing, unreadable or non-JSON body.
 */
export async function readJsonBody(request, maxBytes = MAX_JSON_BODY_BYTES) {
  const parsed = await readBodyText(request, maxBytes);
  if (parsed.tooLarge || parsed.invalid) return parsed;
  if (!parsed.text.trim()) return { invalid: true };
  try {
    return { body: JSON.parse(parsed.text) };
  } catch {
    return { invalid: true };
  }
}

/**
 * Bounded reader for an `application/x-www-form-urlencoded` body. The router
 * checks the content type before calling this, and reads the stream itself so
 * a chunked post cannot skip the size ceiling.
 */
export async function readFormData(request, maxBytes = MAX_JSON_BODY_BYTES) {
  const parsed = await readBodyText(request, maxBytes);
  if (parsed.tooLarge || parsed.invalid) return parsed;
  return { form: new URLSearchParams(parsed.text) };
}
