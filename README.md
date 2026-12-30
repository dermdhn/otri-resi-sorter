# otri-resi-sorter
Aplikasi Web ini dibuat guna memudahkan menyortir barang.

Aplikasi ini mengurutkan label resi (SPX, J&T, SiCepat) berdasarkan **nama barang** dan **qty**,
lalu menghasilkan PDF baru yang sudah terurut dan siap dicetak.

## Portal Gudang Otri
Halaman utama situs (`/`, sumbernya `src/portal.html`) adalah portal berisi tautan ke empat aplikasi gudang:
Sortir Resi (`/sortir-resi`), Kartu Stok (warehouse-otri.vercel.app), Jadwal Packer (otripacker.pages.dev),
dan Gabung Picklist (gabung-picklist.pages.dev).
Tampilannya ubin berisi ikon dan nama aplikasi saja: satu baris di PC, 2x2 di layar sedang, bertumpuk di HP.
Untuk menambah atau mengubah aplikasi, edit daftar `<ul class="tiles">` di `src/portal.html`, lalu `npm run build`.
Kalau jumlah ubin berubah, sesuaikan juga jumlah kolom `.tiles` di bagian CSS file yang sama.
Sortir Resi punya tombol **Portal** untuk kembali, yang hanya tampil saat dibuka dari situs.

## Cara pakai
1. Buka `dist/sortir-resi.html` dengan Chrome atau Edge (cukup double-click, bisa offline).
2. Tarik satu atau beberapa PDF resi ke kotak di layar, atau klik **Pilih file PDF**.
3. Klik **Unduh PDF terurut**, atau **Unduh terpisah per ekspedisi** untuk satu file per ekspedisi.

Tombol **Mode gelap** di kanan atas mengganti tema, dan pilihannya diingat di browser itu.

## Aturan urutan
- Ekspedisi (SPX, lalu J&T, lalu SiCepat), bisa dimatikan lewat "Pisahkan per ekspedisi".
- Nama barang (A sampai Z), lalu qty barang. Qty 1, 2, 3, 4, dan seterusnya selalu jadi kelompok terpisah.
- Pilihan "Urutkan kelompok menurut" mengganti urutan nama menjadi terbanyak dulu, dan diingat di browser itu:
  - Total pcs barang: jumlah pcs satu barang di semua resi yang dicetak, dihitung per ekspedisi kalau
    "Pisahkan per ekspedisi" dicentang. Semua qty dari barang yang sama tetap berdekatan.
  - Qty per resi: resi dengan isi terbanyak lebih dulu.
  - Jumlah resi: kelompok dengan resi terbanyak lebih dulu.
- Pesanan yang sama tapi dengan FREE GIFT dipisah dari yang tanpa FREE GIFT. Untuk menggabungkannya,
  centang "Gabungkan pesanan yang bedanya hanya FREE GIFT".
- Pesanan campuran (lebih dari satu jenis barang) diletakkan di akhir tiap ekspedisi.
- Di dalam satu kelompok, resi tetap mengikuti urutan aslinya.

## Nomor pick dan riwayat
- Nomor pick (mis. `PICK-000707158`) dibaca dari bagian bawah tiap resi. Nomor ini tampil di daftar file,
  ringkasan, tabel resi, CSV, dan rekap cetak, dan bisa dipakai untuk mencari.
- Panel "Nomor pick yang dicetak" memilih pick mana yang ikut masuk PDF hasil.
- Setiap kali PDF terurut diunduh, riwayatnya tercatat: waktu, nomor pick, jumlah resi, file, dan daftar
  nomor resi. Buka lewat tombol **Riwayat** di kanan atas.
- Kalau resi yang dimuat sudah pernah dicetak, atau satu nomor resi muncul lebih dari sekali di file yang
  dimuat, aplikasi memberi peringatan dan resinya masuk tab **Perlu dicek**.
- Riwayat tersimpan di database Supabase (proyek `otri-resi-sorter`, region Singapura), jadi semua PC
  melihat riwayat yang sama, baik dari Vercel maupun dari file HTML yang dibuka langsung (perlu internet).
- Kalau PC sedang offline saat mengunduh, catatannya disimpan sementara di browser dan dikirim otomatis
  saat koneksi kembali. Kalau server tidak terjangkau, aplikasi memberi tahu bahwa pengecekan resi yang
  sudah dicetak dari PC lain tidak bisa dilakukan.
- Tanpa login: siapa pun yang membuka situs bisa melihat dan menghapus riwayat. Database hanya menyimpan
  nomor resi, nomor pick, ekspedisi, jumlah, dan nama file (tanpa nama, alamat, atau telepon pembeli).
  Tabelnya tertutup; browser hanya bisa memanggil fungsi `simpan_riwayat`, `cek_resi`, `daftar_riwayat`,
  `resi_riwayat`, dan `hapus_riwayat`, yang membatasi ukuran dan isi data.

## Resi terpotong atau halaman kosong
Halaman tanpa nomor resi (lanjutan resi, termasuk halaman kosong) tidak pernah dilewati: halaman itu
selalu ikut ke resi sebelumnya dan tersortir bersamanya. Kalau di halaman lanjutan ada baris barang,
barangnya ikut dihitung untuk pengelompokan. Resi yang Total Qty-nya tidak cocok dengan jumlah barang yang
terbaca muncul di tab **Perlu dicek**.

## Pengembangan
```
npm install
npm run build      # menghasilkan dist/sortir-resi.html (satu file mandiri)
npm test -- <file.pdf ...>
node test/synthetic.mjs <file.pdf>   # uji resi terpotong + halaman kosong
node test/urutan.mjs                 # uji pilihan urutan kelompok, tanpa PDF
```
Kode: `src/parser.js` (membaca dan mengelompokkan resi), `src/app.js` (antarmuka), `src/index.html`, `src/style.css`.
Library: pdf.js 3.11 (membaca teks PDF) dan pdf-lib 1.17 (menyusun PDF hasil), di-inline ke dalam file HTML.
Arah tampilan ada di `DESIGN.md`. Untuk pekerjaan UI dengan Claude Code, aturan antislop di `.claude/skills/` ikut dipakai (lihat `CLAUDE.md`).
