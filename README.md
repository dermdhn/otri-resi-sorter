# otri-resi-sorter
Aplikasi Web ini dibuat guna memudahkan menyortir barang.

Aplikasi ini mengurutkan label resi (SPX, J&T, SiCepat) berdasarkan **nama barang** dan **qty**,
lalu menghasilkan PDF baru yang sudah terurut dan siap dicetak.

## Cara pakai
1. Buka `dist/sortir-resi.html` dengan Chrome atau Edge (cukup double-click, bisa offline).
2. Tarik & lepas satu atau beberapa PDF resi.
3. Klik **Unduh PDF terurut**, atau **Unduh PDF per ekspedisi** untuk satu file per ekspedisi.

## Aturan urutan
- Ekspedisi (SPX → J&T → SiCepat), bisa dimatikan lewat "Pisahkan per ekspedisi".
- Nama barang (A–Z), lalu qty barang. **Qty 1, 2, 3, 4, … selalu jadi grup terpisah.**
- Pesanan yang sama tapi dengan FREE GIFT dipisah dari yang tanpa FREE GIFT. Untuk menggabungkannya,
  centang "Gabungkan yang beda hanya di FREE GIFT".
- Pesanan campuran (lebih dari 1 jenis barang) diletakkan di akhir tiap ekspedisi.
- Di dalam satu grup, resi tetap mengikuti urutan aslinya.

## Resi terpotong / halaman kosong
Halaman tanpa nomor resi (lanjutan resi, termasuk halaman kosong) **tidak pernah dilewati**: halaman itu
selalu ikut ke resi sebelumnya dan tersortir bersamanya. Kalau di halaman lanjutan ada baris barang,
barangnya ikut dihitung untuk pengelompokan. Resi yang Total Qty-nya tidak cocok dengan jumlah barang yang
terbaca muncul di tab **Perlu dicek**.

## Pengembangan
```
npm install
npm run build      # menghasilkan dist/sortir-resi.html (satu file mandiri)
npm test -- <file.pdf ...>
node test/synthetic.mjs <file.pdf>   # uji resi terpotong + halaman kosong
```
Kode: `src/parser.js` (membaca & mengelompokkan resi), `src/app.js` (antarmuka), `src/index.html`, `src/style.css`.
Library: pdf.js 3.11 (membaca teks PDF) dan pdf-lib 1.17 (menyusun PDF hasil), di-inline ke dalam file HTML.
