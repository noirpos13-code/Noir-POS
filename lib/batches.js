// Stok per tanggal expired (batch). Semua fungsi dipakai di dalam transaksi `t` (db.tx).
// products.stock selalu = jumlah semua batch; products.expiry_date = tanggal expired terdekat (untuk filter/peringatan).
const FEFO = "ORDER BY CASE WHEN expiry_date='' THEN 1 ELSE 0 END, expiry_date, id";   // yang paling dekat expired dijual lebih dulu

// Tambah qty ke batch (produk, tanggal expired); dibuat bila belum ada. expiry kosong = tanpa expired.
async function addQty(t, storeId, productId, expiry, qty) {
  expiry = expiry || '';
  const now = Date.now();
  const r = await t.q('UPDATE stock_batches SET qty=qty+$1, updated_at=$2 WHERE product_id=$3 AND expiry_date=$4 RETURNING id', [qty, now, productId, expiry]);
  if (!r.length) await t.q('INSERT INTO stock_batches (store_id,product_id,expiry_date,qty,created_at,updated_at) VALUES ($1,$2,$3,$4,$5,$5)', [storeId, productId, expiry, qty, now]);
}

// Kurangi dari satu batch tertentu. Mengembalikan false bila qty tidak cukup.
async function takeBatch(t, batchId, qty) {
  const r = await t.q('UPDATE stock_batches SET qty=qty-$1, updated_at=$2 WHERE id=$3 AND qty>=$1 RETURNING id', [qty, Date.now(), batchId]);
  return r.length > 0;
}

// Kurangi qty memakai urutan FEFO. Mengembalikan [{expiry, qty}] atau null bila total stok tidak cukup.
async function takeFefo(t, productId, qty) {
  const rows = await t.q(`SELECT id,expiry_date,qty FROM stock_batches WHERE product_id=$1 AND qty>0 ${FEFO}`, [productId]);
  let need = qty; const taken = [];
  for (const b of rows) {
    if (need <= 0) break;
    const n = Math.min(need, b.qty);
    if (!(await takeBatch(t, b.id, n))) return null;
    taken.push({ expiry: b.expiry_date, qty: n }); need -= n;
  }
  return need > 0 ? null : taken;
}

// Hitung ulang stok total & expired terdekat produk dari batch-nya. Mengembalikan stok total.
async function sync(t, productId) {
  await t.q('DELETE FROM stock_batches WHERE product_id=$1 AND qty<=0', [productId]);
  const r = (await t.q("SELECT COALESCE(SUM(qty),0) AS n, MIN(CASE WHEN expiry_date<>'' THEN expiry_date END) AS e FROM stock_batches WHERE product_id=$1", [productId]))[0];
  await t.q('UPDATE products SET stock=$1, expiry_date=$2, updated_at=$3 WHERE id=$4', [Number(r.n), r.e || null, Date.now(), productId]);
  return Number(r.n);
}

module.exports = { addQty, takeBatch, takeFefo, sync, FEFO };
