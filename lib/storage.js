// Penyimpanan gambar: Vercel Blob (bila dikonfigurasi) atau database (cadangan / pengembangan lokal).
// Nilai kolom gambar: base64 (disimpan di database) ATAU "blob:<url>" (disimpan di Vercel Blob).
// Gambar lama yang ada di database tetap terbaca; bila Blob gagal, gambar otomatis disimpan di database.
const MAGIC = 'blob:';
let client = null;
// Aktif bila ada token baca-tulis, atau store terhubung (BLOB_STORE_ID; autentikasi OIDC ditangani SDK otomatis di Vercel).
const enabled = () => !!(process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID);
const access = () => (String(process.env.BLOB_ACCESS || 'private').toLowerCase() === 'public' ? 'public' : 'private');   // harus sama dengan jenis store Blob
const sdk = async () => client || (client = await import('@vercel/blob'));
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' };
const isBlob = (v) => typeof v === 'string' && v.startsWith(MAGIC);

// img = { data: base64, mime } -> nilai untuk disimpan di kolom *_data
async function pack(kind, id, img) {
  if (!img) return null;
  if (!enabled()) return img.data;
  try {
    const b = await sdk();
    const r = await b.put(`kasirku/${kind}/${id || 'x'}.${EXT[img.mime] || 'img'}`, Buffer.from(img.data, 'base64'), { access: access(), contentType: img.mime, addRandomSuffix: true });
    return MAGIC + r.url;
  } catch (e) {
    console.error('Blob put gagal, gambar disimpan di database:', e.message);
    return img.data;
  }
}
// nilai kolom -> Buffer (atau null)
async function unpack(value) {
  if (!value) return null;
  if (!isBlob(value)) return Buffer.from(value, 'base64');
  try {
    const b = await sdk();
    const f = await b.get(value.slice(MAGIC.length), { access: access() });
    if (!f || !f.stream) return null;
    return Buffer.from(await new Response(f.stream).arrayBuffer());
  } catch (e) { console.error('Blob get gagal:', e.message); return null; }
}
// hapus file lama dari Blob (abaikan kegagalan)
async function remove(value) {
  if (!isBlob(value)) return;
  try { await (await sdk()).del(value.slice(MAGIC.length)); } catch (e) { console.error('Blob del gagal:', e.message); }
}
module.exports = { enabled, access, pack, unpack, remove, isBlob, _setClient: (c) => { client = c; } };
