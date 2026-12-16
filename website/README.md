# Situs unduhan TableFree

Svelte + Vite. Situs statis tidak membutuhkan server aplikasi, API key, analytics, atau font eksternal. Aset kepiting berasal dari SVG TableFree di root repo dan disalin ke bundel oleh Vite.

- Node.js 24: `npm ci`, `npm test`, `npm run dev`.
- Build: `npm run build`, hasil di `dist/`. Jalankan `npm run preview` untuk menguji hasil.
- URL project GitHub Pages memakai base `/TableFree/`.
- Situs membaca rilis stabil terakhir dari GitHub. Aset installer perlu cocok dengan nama versi dan platform; aset yang belum diterbitkan tidak dibuatkan link unduh palsu. Saat API tidak bisa diakses, halaman GitHub Releases tetap bisa dibuka langsung.
- Checksum diambil dari aset resmi `SHA256SUMS.txt` pada rilis yang sama.
