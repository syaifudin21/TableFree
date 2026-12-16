# TableFree Web Lokal · 0.4.3

[Unduh TableFree](https://syaifudin21.github.io/TableFree/) · [Rilis GitHub](https://github.com/syaifudin21/TableFree/releases)

Klien lokal untuk PostgreSQL dan Redis. Browser terhubung ke server TableFree di komputer ini; kredensial tidak dikirim ke layanan hosting. Jangan menjalankan server ini sebagai layanan publik atau meneruskan portnya ke jaringan.

## Jalankan

Memerlukan Node.js 24. Dari folder proyek, jalankan `npm ci` untuk memasang dependensi, lalu `npm start`. Buka `http://127.0.0.1:17321`. Bila port sudah dipakai, tentukan port loopback lain dengan `PORT=17322 npm start`.

## Alur kerja

- **Koneksi** membuka workspace baru. Setelah membuka satu tabel, klik tabel lain untuk membuat tab tanpa membuang draf. Jika tabel tujuan sudah terbuka di koneksi itu, TableFree mengaktifkan tabnya tanpa duplikasi. Panel kiri berisi satu item per koneksi dan mengingat tab terakhir yang aktif di setiap koneksi. **Tes koneksi** memeriksa kredensial tanpa membuka tab. **Simpan profil** menyimpan pengaturan tanpa membuka koneksi. Gunakan menu **Koneksi tersimpan** untuk membuka kembali, mengedit, atau menghapus profil. Profil lokal tersimpan di folder privat folder data privat aplikasi dan tidak mencakup kata sandi, passphrase, atau isi kunci SSH.
- **Tambah database** membuka tab baru ke database PostgreSQL lain pada server yang sama, atau indeks Redis yang dimasukkan sendiri.
- **PostgreSQL:** pilih tabel dengan primary key lalu klik ganda sel yang bisa diedit. Enter menampung perubahan, Escape membatalkan edit sel, dan **⌘S** atau tombol **Simpan** mengirim perubahan dalam satu transaksi. Konflik perubahan ditolak tanpa menyimpan sebagian. Untuk menambah banyak baris, klik **Tambah baris**, pilih jumlahnya, lalu isi sel draf. Sel **DEFAULT** menggunakan nilai bawaan PostgreSQL, sedangkan **NULL** adalah nilai SQL NULL. Untuk hapus massal, klik baris, gunakan **⌘/Ctrl+klik** untuk menambah atau melepas pilihan, atau **Shift+klik** untuk memilih rentang di halaman yang sama; lalu klik **Hapus terpilih**; gunakan tombol urungkan per baris bila diperlukan. Tambah, edit, dan hapus dalam satu tabel dikirim bersama dengan **⌘S** atau **Simpan**, maksimal 100 baris dan 1.000 nilai per transaksi. Hapus dan edit membutuhkan primary key yang didukung; fitur mengikuti izin dan aturan PostgreSQL. Sebelum menyimpan, tekan **⌘Z** di grid atau klik **Urungkan** untuk membatalkan tindakan draf terakhir; ulangi untuk beberapa tindakan. Saat mengetik di sel, ⌘Z tetap berfungsi sebagai undo teks. Riwayat draf dihapus setelah ⌘S berhasil. Editor SQL tetap baca saja.
- **Filter dan halaman PostgreSQL:** pilih **Filter** (⌘F) setelah membuka tabel. **Kolom** mendukung beberapa kondisi yang semuanya harus cocok. **Raw SQL** menerima satu kondisi, misalnya `status = 'active' AND total >= 100`, dengan atau tanpa awalan `WHERE`; bukan perintah SQL lengkap, fungsi, atau subkueri. Di bilah paling bawah, pilih 25, 50, 100, 250, atau 500 baris per halaman. Filter dan perubahan ukuran halaman mulai dari halaman pertama. Aplikasi membaca satu baris tambahan untuk menentukan apakah ada halaman berikutnya tanpa menghitung seluruh tabel. Mengubah data saat berpindah halaman bisa menggeser hasil.
- **Functions:** jika PostgreSQL memiliki fungsi yang dapat dilihat, bagian **Functions** muncul di panel objek. Klik fungsi untuk membaca dan menyalin definisi SQL tanpa menjalankannya. Kondisi lipat panel diingat saat pindah tabel atau tab dalam koneksi yang sama.
- **Redis:** penjelajah key, tipe, TTL, dan pratinjau string. Edit sel tidak berlaku untuk Redis.
- **Tema** mengikuti sistem atau dapat dipilih Terang/Gelap. **⌘K** untuk mencari objek. **⌘Space** opsional bila tidak dipakai Spotlight.
- Untuk SSH, verifikasi fingerprint host secara independen. Kunci SSH dipilih dari file lokal dan hanya dipakai dalam memori. Jika TLS dimatikan saat melalui SSH, ruas SSH bastion ke database tidak dilindungi TLS oleh aplikasi.

Gunakan akun database dengan hak minimum. Jalankan `npm test` untuk pengujian aplikasi; tes terhadap database harus memakai fixture lokal, bukan produksi.


## Diagnostik koneksi

Gunakan **Diagnostik** di toolbar atau formulir koneksi untuk mengecek sambungan browser ke server lokal. Coba **Tes koneksi** untuk menguji database tanpa membuka tab. Bila gagal, catat ID **Ref** yang tampil. Server menulis kejadian diagnostik ke output standar/galat (ke file log lokal jika dijalankan oleh Dot). Log browser yang belum sampai ke server dikirim ketika server dapat dihubungi lagi. Tidak ada kata sandi, kunci SSH, alamat database, pengguna, atau kueri dalam log diagnostik.


## Keymap dan Pengaturan

Buka tombol **Keymap** atau **⌘,** untuk melihat pintasan Workspace, Editor SQL, Data Tabel, dan Navigasi & Panel. Pintasan bisa diubah, dinonaktifkan, atau dikembalikan ke bawaan. Dialog Pengaturan juga memuat tema, ukuran halaman bawaan, visibilitas panel, opsi ⌘Space, dan versi aplikasi.

Jika browser mengambil pintasan, klik **Perintah** untuk menjalankan aksi yang sama. Perintah yang sama bisa bermakna berbeda menurut fokus: misalnya **⌘F** mencari teks dalam editor SQL dan membuka filter saat fokus kembali ke tabel. **⌘P** membuka pencarian objek dan perintah. **⌘⇧Spasi** membuka daftar perintah sebagai alternatif.

Editor menerima SELECT baca-saja, maksimal 20 statement per kali. Process List hanya menampilkan dan bisa membatalkan kueri dari halaman TableFree ini, bukan sesi database lain. Pratinjau SQL menunjukkan pernyataan dan parameter sebelum Simpan tanpa menulis ke database. Ekspor CSV mengikuti filter, tidak menyertakan draf, dan dibatasi hingga 5.000 baris atau 8 MiB. Panel split adalah cuplikan hasil baca-saja. Pintasan clipboard mungkin memunculkan izin browser.

Referensi keymap: [TablePlus Shortcut Keys](https://tableplus.com/docs/utilities/shortcut-keys) dan [TablePlus Keymap](https://tableplus.com/docs/preferences/keymap).


## Struktur tabel dan log aktivitas

- Tab **Struktur** memakai metadata PostgreSQL asli. Pemilik tabel dapat menyiapkan perubahan kolom: tambah, ganti nama, ubah tipe, ubah nullable, atau hapus. **⌘S** membuka pratinjau SQL; **Terapkan struktur** mengirim semua perubahan sebagai satu transaksi. Penghapusan kolom meminta konfirmasi khusus dan tidak menjalankan CASCADE. Draf baris dan draf struktur tidak dicampur.
- **+ Tabel** membuka formulir tabel baru, dengan skema yang mengizinkan CREATE, tipe kolom, nullable, dan primary key opsional. Pratinjau SQL tersedia sebelum menekan **Buat tabel**.
- Panel **Log aktivitas** di bawah data menunjukkan waktu, operasi, durasi, dan hasil untuk koneksi aktif. Tidak menyimpan SQL, kredensial, atau isi baris. **⌘⌃C** menampilkan atau menyembunyikan panel; **Diagnostik** tetap tersedia terpisah.


## Tampilan koneksi

TableFree membuka daftar koneksi saat dimulai. Panel kiri menampilkan merek, versi, serta pilihan semua koneksi atau terakhir dipakai. Di panel kanan, gunakan pencarian, buat kelompok, atau pilih PostgreSQL dan Redis melalui kartu mesin database. Panel **Koneksi tersimpan** dapat dicari berdasarkan nama, host, kelompok, atau lingkungan. Atur kelompok dan label lingkungan di formulir koneksi; label ini hanya penanda visual, bukan pengaturan izin, dan disimpan di browser. Profil koneksi tetap tersimpan di Mac tanpa kata sandi atau isi kunci SSH. Ikon TableFree dipakai di header, layar koneksi, dan tab browser.

## Aplikasi desktop dan rilis GitHub

Gunakan Node.js 24. Jalankan `npm ci`, lalu `npm run desktop` untuk membuka TableFree sebagai jendela desktop. `npm start` tetap menjalankan versi web lokal.

Desktop menjalankan server internal hanya di `127.0.0.1:17853`. Permintaan selain dari jendela desktop ditolak. Profil koneksi tersimpan di direktori data pengguna aplikasi Electron milik akun sistem operasi; mode desktop tidak menyalin profil, sesi, atau preferensi dari web lokal. Kata sandi dan kunci SSH tidak disimpan ke profil.

Untuk membuat paket secara manual pada platform target:

- **macOS Apple Silicon:** `npm run dist:mac -- --arm64`.
- **macOS Intel:** `npm run dist:mac -- --x64` pada Mac Intel.
- **Windows x64:** `npm run dist:win -- --x64` pada Windows.
- **Linux x64 (Debian, Ubuntu):** `npm run dist:linux` pada Linux x86-64. Paket `.deb` berarsitektur `amd64`. Pasang lewat `sudo apt install ./TableFree-<versi>-linux-amd64.deb` (ganti `<versi>`), lalu buka **TableFree** dari menu aplikasi atau jalankan `tablefree`. Gunakan akun pengguna biasa; sandbox Electron tetap aktif.

Sumber ikon adalah SVG kepiting asli. Jalankan `npm run build:icon` untuk mengubah formatnya menjadi PNG persegi transparan untuk packaging, tanpa crop atau mengganti artwork. Hasil build berada di `dist/` dan tidak disimpan di Git.

Di macOS, lampu jendela merah/kuning/hijau menyatu dengan bilah kerja; seret ruang kosong pada bilah untuk memindahkan jendela.

Untuk rilis, sesuaikan versi `package.json`, lockfile dan meta versi web pada `index.html`, lalu push tag yang sesuai, misalnya `v0.4.2` atau `0.4.2`. GitHub Actions membuat dua DMG (Apple Silicon dan Intel), EXE Windows x64, dan DEB Debian/Ubuntu x64. GitHub Releases baru diterbitkan setelah semua paket lolos tes dan smoke test. Setiap rilis menyertakan `SHA256SUMS.txt`. Build dari perubahan workflow di `main` atau **Run workflow** hanya menghasilkan artefak uji; tidak menerbitkan rilis.

Paket macOS memakai tanda tangan ad-hoc dan belum dinotariskan Apple. Paket Windows belum ditandatangani Authenticode. Sistem operasi dapat menampilkan peringatan atau menolak membukanya sesuai kebijakan perangkat. Jangan nonaktifkan perlindungan sistem; unduh hanya dari rilis tepercaya dan cocokkan SHA-256.
