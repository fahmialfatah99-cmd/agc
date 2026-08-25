# AI Agent Collaboration Environment (AACE)

Platform web multi-pengguna untuk membuat **tim AI agent dengan kepribadian berbeda** yang bekerja sama
menyelesaikan tugas — menulis kode, dokumen, riset — lengkap dengan chat real-time, workspace file bersama,
sistem tool ber-sandbox, dan memori jangka panjang.

![stack](https://img.shields.io/badge/Node.js-22-green) ![db](https://img.shields.io/badge/SQLite%20%7C%20Prisma-ORM-blue) ![realtime](https://img.shields.io/badge/Socket.IO-realtime-orange)

---

## ✨ Fitur

| Area | Implementasi |
|---|---|
| **Autentikasi** | Register/login/logout, JWT access token 15 menit + refresh token 7 hari di cookie `httpOnly` (rotasi & revokasi server-side), ubah password, reset password via token |
| **Multi-provider** | OpenAI, Anthropic, Google Gemini, Mistral, Cohere, OpenRouter, **custom OpenAI-compatible** (Ollama/LM Studio/vLLM) — semua lewat satu interface adapter dengan streaming SSE, timeout 120 dtk, retry exponential backoff (maks 3×) |
| **API Key aman** | Enkripsi AES-256-GCM (IV + auth tag terpisah), tidak pernah dikirim balik ke browser; fallback ke env var server |
| **Agent** | System prompt + parameter penuh (temperature/max tokens/top-p/penalties), preset kepribadian (9 template), tools per-agent, aktif/nonaktif, avatar DiceBear/fallback inisial |
| **Kolaborasi** | Orchestrator: **round-robin**, **moderator** (agent koordinator memilih pembicara berikutnya), **free-for-all**; budget `max_turns`; sinyal `[STOP]`; opsional agent-to-agent chaining |
| **Realtime** | Socket.IO: streaming token per karakter, status agent, event tool, task update, feed aktivitas |
| **Tools** | `list_files`, `read_file`, `write_file`, `execute_code` (sandbox Python 3.11 / Node 20, timeout & output cap, mode Docker terisolasi `--network none`), `web_search` (Serper, opsional). Protokol tool universal via *prompt parsing* sehingga bekerja di semua provider |
| **Workspace file** | Upload/download/edit/rename, file hasil agent otomatis terdaftar sebagai Artifact, proteksi path traversal |
| **Memory** | Short-term (jendela riwayat per agent) + long-term (auto-summarization percakapan panjang → disuntikkan ke prompt yang relevan via keyword scoring) |
| **Tasks** | Kanban 4 kolom, assign agent, eksekusi dengan tool penuh di thread khusus, laporan hasil tersimpan |
| **Dashboard aktivitas** | Log terstruktur semua aksi (chat/tool/file/task/error) + live tail |
| **Keamanan** | bcrypt (10 rounds), validasi Zod di semua input, rate limiting (global 600/menit, AI 60/menit, auth 30/15 menit), CORS ketat, batas upload 10 MB + allowlist tipe |

## 🏗️ Arsitektur

Modular monolith (satu proses Express + Socket.IO) dengan modul layanan yang dipisah tegas:

```
client/  React SPA (Vite + Tailwind + TanStack Query + Zustand)
   │  REST /api/*  +  Socket.IO (namespace default)
   ▼
server/src/
 ├─ routes/        HTTP layer (auth, projects, agents, providers,
 │                 conversations, messages, tasks, files, activity)
 ├─ middleware/    JWT auth, rate limit, error handler
 ├─ services/
 │   ├─ ai/        Provider adapters (interface seragam + registry)
 │   ├─ orchestrator.ts  Pemilihan giliran agent & state machine percakapan
 │   ├─ agentRunner.ts   Satu giliran agent: konteks → stream → tool loop → simpan
 │   ├─ tools.ts   Definisi tool + protokol universal prompt-parsing
 │   ├─ sandbox.ts Eksekusi kode (process mode / docker mode)
 │   ├─ memory.ts  Summarization & retrieval memori jangka panjang
 │   └─ bus.ts     Event emitter → Socket.IO broadcast
 └─ sockets/       Handshake JWT + join room per project
prisma/schema.prisma   User, ProviderConfig, Project, Agent, Conversation,
                       Message, Artifact, Task, MemoryEntry, ActivityLog
```

Alur kolaborasi contoh:

```
User ──▶ POST /messages ──▶ disimpan + broadcast
                              │
                    Orchestrator (mode dari project.settings)
                              │
              ┌───────────────┼───────────────┐
              ▼               ▼               ▼
         Agent A          Agent B         Agent C      (gilian bergantian,
     [stream token]   [stream token]   [stream token]    dibatasi max_turns)
              │               │
           tool loop       [STOP] ──▶ selesai
     (execute_code dll.)
```

### Keputusan stack & alasan
Spesifikasi awal menyarankan NestJS + PostgreSQL + Redis. Implementasi ini setara namun lebih ringkas:
- **Express + TypeScript modular monolith** — struktur layanan identik dengan rekomendasi tanpa overhead boilerplate dekorator.
- **SQLite via Prisma** — `docker compose up` benar-benar zero-config; migrasi sama-sama dikelola Prisma. Beralih ke PostgreSQL cukup ganti `provider = "postgresql"` + `DATABASE_URL`.
- **Rate limiter in-memory** dan **event bus in-process** — sesuai skala single-node; Redis adapter Socket.IO dapat ditambahkan tanpa mengubah kode klien (`REDIS_URL` sudah disiapkan di env).
- **Frontend SPA (Vite)** disajikan langsung oleh server pada produksi — satu kontainer, satu port.

## 🚀 Menjalankan

### Docker Compose (disarankan)

```bash
cp .env.example .env       # isi JWT_SECRET & ENCRYPTION_KEY (openssl rand -hex 32)
docker compose up --build
# buka http://localhost:4000  →  demo@aace.local / demo12345
```

Seed demo otomatis (`SEED_DEMO=true`) membuat 1 proyek berisi 3 agent (Koordinator/Riset/Coder).

### Development lokal

```bash
# terminal 1 — API
cd server && cp ../.env.example .env
npx prisma migrate dev
npm run dev                     # :4000

# terminal 2 — client (hot reload)
cd client && npm install
npm run dev                     # :5173, proxy /api & socket.io ke :4000
```

### Variabel environment penting

| Var | Keterangan |
|---|---|
| `JWT_SECRET` | Wajib di produksi. Kunci penandatanganan token |
| `ENCRYPTION_KEY` | Wajib. Hex 32-byte untuk AES-256-GCM API key pengguna |
| `DATABASE_URL` | Default `file:./dev.db` (SQLite) |
| `FILE_STORAGE_PATH` | Root penyimpanan workspace & upload |
| `SANDBOX_MODE` | `process` (default, ringan) atau `docker` (isolasi penuh, butuh docker socket) |
| `MAX_CODE_EXECUTION_TIMEOUT_MS` | Batas waktu sandbox, default 10000 |
| `OPENAI_API_KEY` … | Fallback kunci provider level-server (opsional; kunci per-user diprioritaskan) |
| `SERPER_API_KEY` | Mengaktifkan tool `web_search` |
| `SEED_DEMO` | `true` → buat akun demo saat boot pertama |

## 🔌 API Ringkas

Semua endpoint JSON, autentikasi `Authorization: Bearer <access>` kecuali register/login.
Dokumen interaktif dapat dieksplorasi lewat contoh curl berikut:

```
POST /api/auth/register | login | refresh | logout | logout-all | change-password
GET  /api/auth/me                PUT /api/auth/me
POST /api/auth/reset-password/request | confirm

GET/POST /api/projects            GET/PUT/DELETE /api/projects/:id
GET/POST /api/projects/:projectId/agents
GET/PUT/DELETE /api/agents/:id    POST /api/agents/:id/toggle
GET/POST /api/providers           DELETE /api/providers/:id    POST /api/providers/test

GET/POST /api/projects/:projectId/conversations
GET/DELETE /api/conversations/:id
GET/POST /api/conversations/:id/messages      POST /api/conversations/:id/agent-message

GET/POST /api/projects/:projectId/tasks
PUT/DELETE /api/tasks/:id   POST /api/tasks/:id/assign   POST /api/tasks/:id/execute

GET /api/projects/:projectId/files   POST /api/projects/:projectId/files/upload
GET /api/files/:id/download|content  PUT/DELETE /api/files/:id
GET /api/projects/:projectId/activity
GET /api/meta/agent-presets          GET /api/meta/model-catalog
```

**WebSocket events** (room `project:<id>`, handshake `auth.token`):
`conversation:new_message`, `message:token`, `agent:status_changed`,
`tool:execution_started|completed`, `task:updated`, `project:activity`, `project:files_updated`.

## 🧪 Pengujian

```bash
cd server && npm test
```

- **Unit**: enkripsi/dekripsi AES-256-GCM, parser protokol tool, ekspansi grup tool, keamanan path workspace, parsing settings.
- **Integrasi end-to-end**: menjalankan **mock LLM OpenAI-compatible lokal** lalu menguji lewat HTTP asli — registrasi → tambah provider terenkripsi → CRUD agent → chat group dengan **streaming + tool loop execute_code sungguhan** → artifact `write_file` ter-download → **round-robin dua agent** → eksekusi task sampai status `completed`.

## 👤 Panduan singkat pengguna

1. **Login** (atau daftar). Masuk ke proyek Demo.
2. Buka **⚙️ Providers**, tempel minimal satu API key (tombol **Test** memverifikasi koneksi).
3. Di proyek, klik **+ New agent** — mulai dari preset (mis. *Backend Developer*), atur model & tool.
4. Buat **conversation** group, pilih beberapa agent, kirim pesan. Respons mengalir token-demi-token;
   agent dapat membaca/menulis file dan menjalankan kode — blok `🔧 tool` muncul sebagai badge pada pesannya.
5. Atur gaya kolaborasi lewat ikon **🎛️** di sidebar agent (mode orkestrator, max turns, chaining antar agent).
6. Tab **Files** untuk mengunggah/mengedit/mengunduh artefak; tab **Tasks** untuk mendelegasikan pekerjaan
   (▶ Run mengeksekusi dengan tool penuh); tab **Activity** memantau semuanya secara live.

## ⚠️ Batasan & catatan desain

- **Streaming usage token**: beberapa provider (dan custom endpoint) tidak mengirim `usage` pada mode stream — kolom token bisa kosong; fallback non-stream selalu menyertakan usage.
- **Function calling native** tidak dipakai; spesifikasi mengizinkan *prompt parsing*. Protokol ```tool universal dipakai agar seluruh provider berperilaku identik. Model yang patuh instruksi (semua model populer) mendukungnya baik.
- **Sandbox process mode** menerapkan hard-timeout + SIGKILL + env minimal, tetapi bukan isolasi kernel. Untuk multi-tenant keras gunakan `SANDBOX_MODE=docker` (kontainer `--network none --memory 256m --read-only`).
- **Reset password** mencetak token ke log server (bundle self-hosted ini tidak memuat SMTP); integrasikan mailer bila diperlukan.
- **Embedding/pgvector** tidak dipakai; retrieval memori memakai keyword-overlap yang terbukti cukup untuk konteks tim kecil dan nol-dependensi infrastruktur.
- Rate limiter & cursor round-robin in-memory: untuk replika horizontal, tambahkan Redis (adapter Socket.IO + store bersama).

## 📁 Struktur repo

```
├── client/                  SPA React
│   └── src/{api,components,pages,stores,lib}
├── server/
│   ├── prisma/              schema + migrasi
│   ├── src/{routes,services,middleware,sockets}
│   └── test/                unit + integration (mock LLM)
├── Dockerfile               build multi-stage → runtime tunggal
├── docker-compose.yml
└── .env.example
```
