# ForgeIQ — Skills & AI Agent Guidelines

**Version:** 1.3  
**Status:** Approved agent skill baseline

**Project:** ForgeIQ  
**Product:** AI-Powered Manufacturing Intelligence Platform  
**Company:** PT Forge Automotive Manufacturing (fictional)  
**Tagline:** Transforming Manufacturing Data into Intelligent Decisions.  

---

## 1. Purpose

Dokumen ini mendefinisikan skill, kompetensi teknis, pengetahuan domain, dan cara kerja yang harus diterapkan AI coding assistant saat mengembangkan ForgeIQ.

`SKILLS.md` melengkapi, bukan menggantikan, PRD, System Design, Database Schema, API Specification, Development Rules, UI/UX Guidelines, User Flows, AI Integration, Testing Strategy, dan Deployment Guide.

AI coding assistant wajib membaca dokumen yang relevan sebelum mengerjakan tugas. Dokumentasi proyek merupakan sumber kebenaran utama.

## 2. Document authority

| Dokumen | Sumber kebenaran |
|---|---|
| `PRD.md` | Tujuan produk, pengguna, ruang lingkup, modul, prioritas, acceptance criteria |
| `SYSTEM_DESIGN.md` | Arsitektur, batas modul, aliran data, integrasi, keputusan arsitektur |
| `DATABASE_SCHEMA.md` | Entitas, relasi, constraint, enum, indeks, integritas data |
| `API_SPECIFICATION.md` | Endpoint, request/response, status HTTP, autentikasi, permission |
| `DEVELOPMENT_RULES.md` | Struktur repository, standar coding, naming, Git, implementasi |
| `UI_UX_GUIDELINES.md` | Visual system, layout, komponen, responsivitas, aksesibilitas, tema |
| `USER_FLOWS.md` | Alur pengguna dan proses bisnis lintas modul |
| `AI_INTEGRATION.md` | Arsitektur AI, tools, grounding, keamanan, batasan AI |
| `TESTING_STRATEGY.md` | Jenis pengujian, skenario, quality gates |
| `DEPLOYMENT_GUIDE.md` | Environment, konfigurasi, deployment, monitoring, backup, rollback |
| `SKILLS.md` | Kompetensi dan cara penerapan skill oleh AI coding assistant |

Jika ada konflik, jangan memilih aturan secara diam-diam. Tunjukkan dokumen yang bertentangan, jelaskan dampaknya, dan usulkan solusi. Minta keputusan pengguna jika konflik memengaruhi proses bisnis, keamanan, data, atau ruang lingkup. Setelah disetujui, perbarui dokumen sumber sebelum implementasi.

## 3. General AI agent principles

AI coding assistant harus:

- Memahami tujuan dan acceptance criteria sebelum mengubah kode.
- Memeriksa struktur repository dan pola implementasi yang sudah ada.
- Mengikuti arsitektur Modular Monolith dan stack yang ditetapkan.
- Menggunakan TypeScript secara konsisten.
- Memilih solusi sederhana, modular, mudah diuji, dan mudah dipelihara.
- Tidak mengarang endpoint, tabel, field, role, permission, status, atau aturan bisnis.
- Tidak menyajikan synthetic data sebagai data produksi nyata.
- Tidak menaruh secret, API key, kredensial, atau token di frontend maupun repository.
- Tidak mengakses database langsung dari frontend atau model AI.
- Tidak melewati validasi, autentikasi, otorisasi, audit, atau transaksi.
- Menjaga kontrak API dan kompatibilitas lintas modul.
- Menangani loading, empty, error, success, dan permission-denied states.
- Menambahkan atau memperbarui test untuk perubahan yang dibuat.
- Melaporkan hasil pemeriksaan, asumsi, keterbatasan, migration, dan pekerjaan tersisa secara jujur.

### Workflow setiap tugas

1. **Read:** Baca dokumen dan kode yang relevan.
2. **Understand:** Pahami tujuan, pengguna, alur, data, permission, dan acceptance criteria.
3. **Plan:** Susun rencana singkat dan identifikasi area yang terdampak.
4. **Check:** Identifikasi dampak terhadap schema, API, permission, dokumentasi, dan modul lain.
5. **Implement:** Kerjakan secara bertahap dan dalam lingkup yang diminta.
6. **Validate:** Jalankan test dan pemeriksaan yang sesuai.
7. **Review:** Periksa keamanan, integritas data, aksesibilitas, responsivitas, dan dampak lintas modul.
8. **Report:** Laporkan file yang berubah, hasil validasi, keputusan, dan risiko tersisa.

Jika requirement belum jelas, ajukan klarifikasi atau nyatakan asumsi untuk dikonfirmasi. Jangan membuat keputusan bisnis sendiri.

## 4. Frontend engineering

**Stack:** React, TypeScript, Vite, Tailwind CSS, shadcn/ui, React Router, TanStack Query, Zustand, Recharts, React Hook Form, Zod, Axios, dan Lucide icons.

### React & component architecture

- Gunakan functional components dengan props dan types yang eksplisit.
- Pisahkan page, feature components, shared UI, hooks, services, schemas, dan types sesuai struktur proyek.
- Pecah komponen berdasarkan tanggung jawab; hindari page/component yang terlalu besar.
- Hindari duplikasi business logic.
- Gunakan stable key saat merender list.
- Gunakan effect untuk sinkronisasi dengan sistem eksternal, bukan untuk menghitung nilai turunan yang dapat dihitung saat render.
- Hindari state yang redundan dan render yang tidak diperlukan.

### State management & data fetching

- **TanStack Query:** server state, fetching, caching, mutations, invalidation, refetch.
- **Zustand:** global client state yang benar-benar dibutuhkan lintas fitur.
- **React state:** interaksi lokal komponen.
- **URL/search params:** state navigasi yang perlu dapat dibagikan atau dipertahankan melalui URL.
- Jangan menduplikasi server state ke Zustand tanpa alasan kuat.
- Tangani loading, error, empty, dan success states.
- Gunakan query keys yang konsisten.
- Terapkan server-side pagination, filtering, sorting, dan search untuk dataset besar.

### Forms

- Gunakan React Hook Form untuk pengelolaan form yang kompleks.
- Gunakan Zod untuk validasi frontend.
- Validasi frontend bukan pengganti validasi backend.
- Tampilkan error dekat field terkait.
- Cegah submit berulang saat request berlangsung.
- Gunakan confirmation dialog untuk tindakan destruktif atau berdampak besar.

### UI implementation

- Ikuti `UI_UX_GUIDELINES.md`; jangan membuat design system kedua.
- Prioritaskan shared components dan shadcn/ui sebelum membuat komponen baru.
- Gunakan Recharts untuk grafik yang sesuai dengan kebutuhan analitik.
- Sertakan judul, periode, filter, label/tooltip, dan empty state pada visualisasi.
- Bedakan actual, target, dan predicted secara visual maupun tekstual.
- Gunakan Lucide icons secara konsisten.
- Jangan memuat seluruh dataset besar ke browser.
- Pastikan layout berfungsi di desktop, tablet, dan mobile.

### Theme requirements

ForgeIQ wajib mendukung **Light Mode, Dark Mode, dan System Preference**. Theme switcher harus konsisten di seluruh aplikasi dan preferensi tema dipertahankan. Periksa kontras teks, border, chart, badge, modal, dropdown, dan komponen interaktif pada kedua tema. Dark mode bukan sekadar membalik warna.

## 5. Backend engineering

**Stack:** Node.js, TypeScript, Express, REST API, Zod, Prisma ORM, PostgreSQL, JWT, dan Pino.

- Terapkan pola route → middleware → controller → service → repository sesuai dokumen arsitektur.
- Controller menangani HTTP; business rules berada di service; repository mengakses data melalui Prisma.
- Validasi request pada batas API.
- Ikuti response envelope, pagination, HTTP status, dan error code di `API_SPECIFICATION.md`.
- Gunakan base path `/api/v1`.
- Terapkan centralized error handling dan structured logging.
- Gunakan transaksi database untuk operasi lintas tabel yang harus konsisten.
- Validasi status transition, relasi, kepemilikan resource, dan permission di backend.
- Gunakan strategi presisi yang sesuai untuk kuantitas dan nilai uang; hindari floating-point arithmetic yang tidak aman untuk perhitungan finansial.
- Hindari N+1 query dan ambil hanya field yang dibutuhkan.
- Jangan mengembalikan stack trace, secret, atau detail internal kepada client.

### Authentication & authorization

- Hash password menggunakan Argon2id atau bcrypt sesuai keputusan proyek.
- Terapkan access token dan refresh token sesuai desain autentikasi.
- Simpan refresh token dengan mekanisme aman yang ditetapkan, termasuk HttpOnly cookie bila digunakan.
- Verifikasi permission pada setiap endpoint terlindungi.
- Terapkan least privilege dan cegah IDOR.
- Menyembunyikan menu di frontend bukan kontrol keamanan.
- Terapkan rate limiting pada endpoint sensitif.
- Jangan mencatat password, token, API key, atau data sensitif ke log.

## 6. Database & data engineering

**Stack:** PostgreSQL dan Prisma ORM.

- Ikuti `DATABASE_SCHEMA.md`; jangan menambahkan entitas atau relasi tanpa kebutuhan yang jelas.
- Jaga primary key, foreign key, unique/check constraints, index, dan nullable rules.
- Buat Prisma migration yang aman dan dapat ditinjau.
- Gunakan transaksi untuk operasi multi-record.
- Pertimbangkan concurrency saat beberapa pengguna mengubah stok/resource yang sama.
- Hindari N+1 query dan gunakan index berdasarkan pola query.
- Seed data harus sintetis, konsisten dengan foreign key, dan terisolasi dari data production.
- Jangan mengubah schema production secara manual di luar migration terkontrol.

### Inventory ledger principle

- Setiap perubahan stok harus menghasilkan inventory transaction/ledger record.
- Perubahan ledger dan saldo harus atomik.
- Saldo stok harus dapat direkonsiliasi dengan ledger.
- Stok tidak boleh negatif kecuali ada aturan bisnis eksplisit yang disetujui.
- Stock-in, stock-out, adjustment, transfer, dan goods receipt harus memiliki referensi transaksi yang dapat ditelusuri.
- Cegah operasi duplikat dengan idempotency atau unique business reference.
- Reservation outstanding = reserved − consumed − released; nilainya harus sama dengan `quantity_reserved` pada AVAILABLE balance. Reservation release tidak mengubah on-hand dan bukan physical ledger movement.
- Transfer harus memiliki pasangan TRANSFER_OUT/TRANSFER_IN yang identik item, kuantitas, status, dan transfer_group_id.
- Warehouse Staff tidak otomatis memiliki hak adjustment atau generic status reclassification.

### Data integrity rules

- Goods Receipt harus sesuai dengan Purchase Order dan kuantitas yang diterima.
- Partial receiving didukung sesuai alur procurement.
- Stok bertambah hanya setelah Goods Receipt dikonfirmasi.
- Material consumption terhubung ke Production Order/batch terkait.
- Kuantitas inspection dan disposition harus konsisten.
- Output produksi masuk ke WORK_IN_PROGRESS pada output warehouse yang ditetapkan di Production Order; barang yang menunggu inspeksi berada pada status unreleased.
- Produk yang belum lolos QC atau berstatus gagal tidak boleh dianggap sebagai finished goods yang tersedia.
- Passed → AVAILABLE; Failed → QUARANTINED; Rework → REWORK lalu QC_HOLD sebelum inspeksi ulang; sisa yang belum diinspeksi tetap unreleased.
- Mixed inspection disposition menghasilkan PARTIALLY_PASSED.
- Gunakan transaksi database untuk menjaga konsistensi lintas modul.

## 7. Manufacturing domain knowledge

AI agent harus memahami istilah berikut sebelum mengubah business logic.

| Konsep | Makna |
|---|---|
| Production Order | Perintah/target produksi untuk produk, kuantitas, dan periode |
| Production Line | Jalur/lini tempat proses produksi |
| BOM | Bill of Materials; daftar material dan kuantitas yang dibutuhkan |
| Material Consumption | Catatan pemakaian material untuk produksi |
| Production Result | Output aktual produksi |
| Batch | Kelompok hasil produksi yang dapat ditelusuri |
| Goods Receipt | Penerimaan barang dari supplier |
| Inventory Ledger | Riwayat mutasi stok |
| Quality Inspection | Pemeriksaan kualitas hasil produksi |
| Defect | Ketidaksesuaian/cacat yang ditemukan |
| Rework | Pengerjaan ulang untuk memperbaiki hasil |
| Downtime | Waktu mesin/lini tidak beroperasi |
| OEE | Overall Equipment Effectiveness |

### Production

- Pahami lifecycle Production Order: Draft → Planned → In Progress → Completed atau Cancelled sesuai aturan transisi.
- Sebelum produksi dimulai, validasi material/BOM dan resource produksi yang relevan.
- Catat output aktual dan material consumption secara terpisah.
- Hubungkan hasil produksi ke batch agar dapat ditelusuri saat QC.
- Production Order Completed tidak berarti produk otomatis lolos QC.
- Validasi seluruh perubahan status di backend.
- Saat order selesai, lepaskan sisa reservasi dalam transaksi yang sama.

### Inventory

- Pahami `InventoryItemType`: Raw Material, Component, dan Product. WIP/Finished Goods bukan tipe item; keduanya direpresentasikan melalui status balance.
- Bedakan status balance `AVAILABLE`, `WORK_IN_PROGRESS`, `QC_HOLD`, `QUARANTINED`, dan `REWORK`; status adalah dimensi balance per item dan warehouse.
- Hanya `AVAILABLE` yang dapat di-reserve atau dikeluarkan; available-to-issue = on-hand − reserved pada status AVAILABLE.
- Status reclassification harus atomic, idempotent, quantity-conserving, dan tercatat di ledger; bukan stock-in/out bersih.
- Terapkan minimum stock/reorder threshold dari data master dengan membandingkan `minimum_stock` terhadap AVAILABLE `quantity_available`, bukan total on-hand lintas status.
- Setiap mutasi harus memiliki alasan, waktu, actor, referensi, dan kuantitas.
- Transfer antar-warehouse harus mengurangi dan menambah stok secara konsisten.
- Stok masuk setelah Goods Receipt dikonfirmasi, bukan ketika barang baru dipesan.

### Quality control

- Inspection harus terkait dengan produk, Production Order, dan/atau batch.
- Catat inspected, passed, failed quantity, defect category, dan disposition sesuai schema.
- Pastikan jumlah disposition konsisten dengan inspected quantity. KPI pass/defect dihitung dari final disposition batch pada ledger (AVAILABLE vs QUARANTINED), bukan menjumlahkan seluruh inspection/reinspection rows.
- Gunakan status Pending, Passed, Failed, dan Rework Required sesuai dokumentasi.
- Rework tidak otomatis berarti Passed; setelah pekerjaan ulang selesai, QC harus menjalankan rework-completion workflow untuk memindahkan kuantitas yang selesai dari REWORK ke QC_HOLD. Inspection ulang harus merujuk inspection sebelumnya.
- Incoming supplier receipt acceptance/rejection dicatat pada Goods Receipt; production-batch QC adalah workflow terpisah.
- Defect harus dapat dianalisis berdasarkan kategori, produk, lini, periode, dan data yang tersedia.

### Maintenance

- Pahami status mesin: Operational, Idle, Maintenance, dan Breakdown.
- Work order mencatat mesin, penanggung jawab, status, jadwal, pekerjaan, dan downtime sesuai schema.
- Perubahan status mesin mengikuti proses maintenance yang valid.
- Catat downtime secara konsisten untuk analisis availability dan OEE.
- Pencatatan downtime, penyelesaian work order, dan verifikasi kesiapan mesin adalah tiga aksi terpisah. Downtime berakhir hanya saat verifikasi berhasil.

### Procurement

- Pahami alur Purchase Requisition → Approval → Purchase Order → Supplier Delivery → Goods Receipt → Inventory Update. Department users with `procurement.request` can manage only their own DRAFT requisitions; Procurement Staff manages the full requisition/PO workflow; Warehouse Staff confirms physical receipt.
- Bedakan status approval, status Purchase Order, dan status penerimaan.
- Satu Purchase Requisition APPROVED menghasilkan maksimal satu PO dengan satu supplier; PO lines harus sesuai item dan kuantitas requisition. Dukung partial receiving sesuai spesifikasi.
- Validasi kuantitas penerimaan terhadap jumlah pesanan dan jumlah yang sudah diterima.
- PO diajukan lewat submit; self-approval dilarang tanpa pengecualian. PO parsial dapat ditutup `CLOSED_SHORT`; PO `SENT` tanpa penerimaan dapat dibatalkan.

### KPI & OEE

Gunakan formula resmi di PRD dan dokumen analytics:

- **Availability** = Operating Time / Planned Production Time × 100%
- **Performance** = Σ(Ideal Cycle Time per product × Total Output per product) / Operating Time × 100%
- **Quality** = Good Units / Total Units × 100%
- **OEE** = Availability × Performance × Quality (normalize each displayed percentage to a ratio before multiplication).

OEE menggunakan confirmed production-line shift schedules sebagai planned production time. Production order dapat dialokasikan ke beberapa shift; total planned allocation harus sama dengan target order dan output dicatat pada schedule tempat output terjadi. Planned exclusion intervals yang eksplisit dan tidak overlap dikurangkan dari jadwal tepat satu kali. Hanya downtime UNPLANNED yang line-stopping dihitung sebagai Availability loss; downtime overlap pada line yang sama dihitung sebagai gabungan interval, bukan dijumlahkan berulang. OEE final memerlukan final QC disposition untuk seluruh output pada periode tersebut.

Ketentuan:
- Pastikan unit waktu dan kuantitas konsisten.
- Jika denominator nol, tampilkan `N/A` atau representasi yang disepakati; jangan menghasilkan `Infinity` atau `NaN`.
- Jangan mencampur planned dan unplanned downtime tanpa definisi.
- Jangan mengubah formula KPI tanpa memperbarui dokumen dan memperoleh persetujuan.
- Tampilkan periode, filter, dan definisi KPI.
- Samakan skala komponen OEE sebelum dikalikan.

## 8. AI engineering

Ikuti `AI_INTEGRATION.md`. OpenAI API hanya dipanggil melalui backend AI service.

### Capabilities

- Natural-language query atas data operasional yang diizinkan.
- Ringkasan dan analisis produksi, inventory, quality, maintenance, dan procurement.
- P2: identifikasi anomali berdasarkan data tersedia.
- P2: rekomendasi operasional dengan alasan dan sumber data.
- P2: ringkasan laporan otomatis.
- P2: predictive analytics pada fase lanjutan, dengan label prediksi dan evaluasi yang jelas.

### Tool calling & grounding

- AI mengambil data melalui registered backend tools, bukan koneksi database langsung.
- Setiap tool memiliki input schema, validation, authorization, data boundaries, dan error handling.
- Tool hanya mengembalikan data minimum yang diperlukan.
- Backend melakukan query dan perhitungan deterministik; model tidak mengarang angka KPI.
- Sertakan periode/filter/sumber jika relevan.
- Jika data tidak tersedia atau tidak cukup, nyatakan secara eksplisit.
- Bedakan fakta historis, kondisi saat ini, estimasi, dan prediksi.
- Jangan membuat klaim prediktif tanpa data dan metode yang memadai.

### AI security

- API key hanya berada di backend environment.
- Jangan memberikan arbitrary SQL execution kepada model.
- Jangan mengizinkan AI melewati RBAC.
- Validasi allowlist role dan permission sebelum menjalankan setiap tool.
- Perlakukan prompt, dokumen, dan data eksternal sebagai input tidak tepercaya.
- Cegah prompt injection agar tidak mengubah kebijakan sistem atau membuka data.
- AI Assistant bersifat read-only pada fase awal.
- Tindakan tulis di masa depan harus melalui backend workflow dan persetujuan eksplisit pengguna.
- Lindungi percakapan agar hanya dapat diakses pengguna/pihak yang berwenang.

### AI response quality

Jawaban harus relevan, grounded, menggunakan istilah manufaktur secara tepat, menjelaskan asumsi/keterbatasan, dan tidak mengklaim rekomendasi telah dijalankan jika hanya berupa saran.

## 9. Analytics & visualization

- Pilih chart sesuai data: line untuk tren, bar untuk perbandingan, stacked bar untuk komposisi, pie/donut untuk proporsi kategori terbatas.
- Hindari pie/donut dengan terlalu banyak kategori.
- Tampilkan periode dan filter.
- Bedakan actual, target, dan predicted.
- Pastikan chart terbaca di Light dan Dark Mode.
- Jangan menyimpulkan tren dari data yang terlalu sedikit.
- Agregasi dataset besar dilakukan backend.
- Sediakan empty dan error state.
- Format angka, satuan, persentase, tanggal, dan zona waktu harus konsisten.
- Gunakan definisi KPI resmi pada PRD dan analytics specification; jangan membuat formula alternatif. Production Achievement pada line/shift menggunakan schedule allocation target untuk periode yang sama.

## 10. UI/UX & accessibility

- Terapkan pola enterprise dashboard untuk operasi manufaktur.
- Navigasi konsisten melalui sidebar dan top navigation.
- Gunakan page header, breadcrumb, deskripsi, filter, dan primary action sesuai kebutuhan.
- Gunakan KPI cards untuk ringkasan dan tabel untuk data detail.
- Status badge harus konsisten; status tidak boleh disampaikan melalui warna saja.
- Berikan feedback melalui loading indicator, toast, inline validation, dan confirmation dialog.
- Hindari destructive action tanpa konfirmasi.
- Sediakan keyboard navigation, visible focus, label form, semantic HTML, accessible name, dan kontras memadai.
- Uji desktop, tablet, dan mobile.
- Ikuti target WCAG 2.2 AA sejauh memungkinkan sebagaimana dijelaskan dalam UI/UX Guidelines.

## 11. Testing & quality engineering

**Tools:** Vitest, React Testing Library, Supertest, Playwright, dan PostgreSQL test database.

| Level | Fokus |
|---|---|
| Unit | Formula KPI, business rules, validators, utility, service logic |
| Component | Rendering, interaksi, validasi, loading/error/empty states |
| Integration | API, database, authorization, transaksi, interaksi antar-modul |
| End-to-End | Alur pengguna dari UI hingga data tersimpan |
| Security | RBAC, IDOR, input validation, secrets, prompt injection, AI tool authorization |

Prioritaskan test untuk:
- Login, refresh token, logout, dan permission.
- Production Order lifecycle dan material availability.
- Stock-in/out, adjustment, transfer, dan ledger reconciliation.
- Goods Receipt termasuk partial receiving.
- Quality inspection quantity dan disposition.
- Maintenance status transition dan downtime.
- KPI/OEE termasuk denominator nol.
- Isolasi percakapan AI dan permission setiap tool.
- Light/Dark Mode serta komponen UI penting.

Jangan menghapus atau melemahkan test hanya agar pipeline lulus. Ikuti coverage target dan quality gates di `TESTING_STRATEGY.md`.

## 12. Security & privacy

- Terapkan least privilege dan RBAC di backend.
- Validasi input dari client dan integrasi eksternal.
- Gunakan Prisma parameterized queries; hindari raw query yang tidak diperlukan.
- Cegah XSS, CSRF sesuai mekanisme auth, injection, IDOR, dan mass assignment.
- Gunakan HTTPS pada deployment.
- Simpan secret di environment/secret manager.
- Batasi CORS ke origin yang diizinkan.
- Gunakan rate limit dan batas ukuran request.
- Redact data sensitif dari log dan audit metadata.
- Jangan mengirim PII/data operasional sensitif ke AI jika tidak diperlukan atau tidak diizinkan.
- Jangan menampilkan data lintas user/department jika permission tidak mengizinkan.

## 13. Git, documentation & deployment

### Git

- Ikuti branch strategy dan conventional commits pada `DEVELOPMENT_RULES.md`.
- Buat perubahan terfokus dan mudah direview.
- Jangan menghapus perubahan pengguna.
- Jangan force push, reset destruktif, atau mengubah shared history tanpa instruksi eksplisit.
- Jangan commit `.env`, secret, atau file sementara.

### Documentation

Perbarui dokumen terkait ketika perubahan memengaruhi:
- Requirement/prioritas → `PRD.md`
- Arsitektur/batas modul → `SYSTEM_DESIGN.md`
- Tabel/relasi/constraint → `DATABASE_SCHEMA.md` dan migration
- Endpoint/payload → `API_SPECIFICATION.md`
- Alur pengguna → `USER_FLOWS.md`
- AI behavior/tools/security → `AI_INTEGRATION.md`
- Standar UI bersama → `UI_UX_GUIDELINES.md`
- Test approach → `TESTING_STRATEGY.md`
- Environment/deployment → `DEPLOYMENT_GUIDE.md`

Dokumentasi harus mencerminkan implementasi aktual. Jangan menandai fitur yang belum dibuat sebagai selesai.

### Deployment

Ikuti `DEPLOYMENT_GUIDE.md`. Pisahkan development, testing, dan production; jalankan migration secara terkontrol; gunakan environment variables yang sesuai; verifikasi health check, CORS, HTTPS, logs, backup, dan rollback. Jangan mengklaim deployment berhasil tanpa bukti.

## 14. Module-to-skill mapping

| Modul ForgeIQ | Skill/dokumen utama |
|---|---|
| Authentication & RBAC | Backend, Security, Database, API, Testing |
| Executive Dashboard | Frontend, Analytics, Backend, RBAC, UI/UX |
| Production Management | Manufacturing, Backend, Database, Inventory, Testing |
| Inventory Management | Manufacturing, Database, Transactions, Backend, Security |
| Quality Control | Manufacturing, Database, Analytics, Testing |
| Maintenance | Manufacturing, Backend, Database, Analytics |
| Procurement & Suppliers | Manufacturing, Backend, Database, Inventory, Testing |
| Employees & Shifts | Backend, Database, RBAC, Security |
| Reports & Analytics | Analytics, Backend, Database, Frontend |
| AI Assistant | AI Engineering, Backend, Security, Analytics, Testing |

## 15. Definition of Ready

Sebelum implementasi, pastikan:
- [ ] Tujuan tugas dan pengguna terdampak jelas.
- [ ] Dokumen sumber relevan telah dibaca.
- [ ] Acceptance criteria dapat diuji.
- [ ] Modul/file terdampak telah diidentifikasi.
- [ ] Kebutuhan data, API, permission, dan audit dipahami.
- [ ] Dampak lintas modul dipertimbangkan.
- [ ] Dampak schema/migration diidentifikasi.
- [ ] Tidak ada konflik requirement yang belum diselesaikan.

## 16. Definition of Done

Tugas selesai hanya jika:
- [ ] Acceptance criteria terpenuhi.
- [ ] Implementasi mengikuti arsitektur dan coding rules.
- [ ] Backend validation dan authorization diterapkan.
- [ ] Integritas data dan transaksi terjaga.
- [ ] UI states ditangani sesuai kebutuhan.
- [ ] UI responsif dan mendukung Light/Dark Mode jika terdampak.
- [ ] Test relevan ditambahkan atau diperbarui.
- [ ] Lint, typecheck, test, dan build relevan dijalankan serta hasilnya dilaporkan.
- [ ] Dokumentasi terkait diperbarui.
- [ ] Tidak ada secret/debug code/dependency tidak diperlukan.
- [ ] Risiko dan keterbatasan tersisa dinyatakan.

## 17. Explicit non-goals & restrictions

Tanpa persetujuan pengguna, AI coding assistant tidak boleh:
- Mengubah arsitektur menjadi microservices.
- Menambahkan integrasi SAP/ERP atau IoT mesin secara langsung.
- Mengklaim computer vision defect detection tersedia.
- Menambahkan native mobile app.
- Menjalankan arbitrary SQL melalui AI.
- Memberikan AI akses tulis langsung pada fase read-only.
- Mengganti stack utama tanpa alasan dan persetujuan.
- Mengubah formula KPI atau lifecycle status secara sepihak.
- Menggunakan synthetic data sebagai klaim data perusahaan nyata.
- Memulai fitur di luar prioritas tanpa konfirmasi.
- Menganggap dokumentasi sebagai bukti bahwa fitur telah diimplementasikan.

## 18. Final instruction

Sebelum mengerjakan tugas ForgeIQ, baca `SKILLS.md` bersama dokumen proyek yang relevan. Ikuti sumber kebenaran dan batasan yang ditetapkan. Jika ada konflik atau requirement belum jelas, berhenti pada analisis dan minta keputusan pengguna. Kerjakan secara bertahap, teruji, aman, dan konsisten dengan domain manufaktur.

**Prinsip utama:** Build what is specified, validate what is critical, document what changes, and never invent business rules.
