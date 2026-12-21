// Privé-opslag (Vercel Blob): één logbestand en per gedeelde foto een JPEG. Weinig schrijfacties, want het gratis plan telt die.
import { put, get, del, BlobPreconditionFailedError } from '@vercel/blob';
const LOG = 'log.json', opt = { access: 'private', addRandomSuffix: false };
const read = async () => { const r = await get(LOG, { access: 'private', useCache: false }); return r?.statusCode === 200 ? { etag: r.blob.etag, data: await new Response(r.stream).json() } : { data: null }; };
const empty = () => ({ visits: [], photos: [] });
export const store = {
  async log() { return (await read()).data || empty(); },
  /** Leest, past aan en schrijft; schreef iemand anders net, dan opnieuw. fn geeft false = niets te bewaren. */
  async update(fn) {
    for (let i = 0; ; i++) {
      const { etag, data } = await read(), log = data || empty(), out = fn(log); if (out === false) return out;
      try { await put(LOG, JSON.stringify(log), { ...opt, contentType: 'application/json', ...(etag ? { ifMatch: etag } : { allowOverwrite: false }) }); return out; }
      catch (e) { const clash = e instanceof BlobPreconditionFailedError || (!etag && /already exists/i.test(e?.message)); if (!clash || i >= 5) throw e; await new Promise((r) => setTimeout(r, 60 + Math.random() * 200 * (i + 1))); }
    }
  },
  putPhoto: (path, bytes) => put(path, Buffer.from(bytes), { ...opt, allowOverwrite: true, contentType: 'image/jpeg' }),
  async getPhoto(path) { const r = await get(path, { access: 'private', useCache: false }); return r?.statusCode === 200 ? r.stream : null; },
  delPhotos: (paths) => (paths.length ? del(paths) : null),
};
