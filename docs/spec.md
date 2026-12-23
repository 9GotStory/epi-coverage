# Technical Specifications (Spec)

## 1. สถาปัตยกรรมระบบ (System Architecture)

- **Frontend:** React (SPA)
- **Backend/API:** Google Apps Script (GAS)
- **Database:** Google Sheets
- **Hosting:** Cloudflare Pages (build ล่าสุดก่อนย้ายโครงสร้าง)

ระบบกำลังย้ายไป Cloudflare Worker ตัวเดียวที่ให้บริการทั้งหน้าเว็บและ `/api/*` โดยใช้ D1 เป็นฐานข้อมูล ([ADR-0016](adr/0016-cloudflare-workers-and-d1-platform.md)) ปัจจุบัน Worker มีเฉพาะ `/api/health` งานอื่นทั้งหมดยังเรียก GAS ตามเอกสารนี้จนกว่า ticket ของงานนั้นจะย้าย

## 2. Technology Stack (Frontend)

- **Framework:** Vite + React (TypeScript 100%)
- **UI & Styling:** Tailwind CSS v4 + Shadcn UI
- **State Management & API Fetching:** `@tanstack/react-query` (ทำ Caching และ Auto-retry)
- **Table Data:** `@tanstack/react-table` (รองรับ Virtualization ป้องกันเบราว์เซอร์ค้าง)
- **Data Visualization:** `recharts` (สำหรับทำ Dashboard ระดับ สสอ.)
- **Excel Parsing (Import):** `xlsx` (SheetJS) — อ่านไฟล์ฝั่ง Browser
- **Excel Export:** `xlsx` (SheetJS) — ใช้ไลบรารีเดียวกันในการ Export รายชื่อออกเป็นไฟล์ .xlsx
- **PDF Export:** `jspdf` + `jspdf-autotable` — สร้าง PDF รายชื่อส่ง อสม.
- **Authentication:** `@react-oauth/google`

## 3. Architecture & Code Best Practices

### 3.1 ความปลอดภัย (Security & API Protection)

- **Session Verification:** ฝั่ง React ได้รับ access token จาก Google (implicit flow ไม่ใช่ ID Token) และส่งให้ GAS ครั้งเดียวตอนเข้าสู่ระบบ (`loginWithGoogle`) GAS ยืนยัน token กับ Google ตามข้อ "ตรวจผู้รับของ Google token" ด้านล่าง แล้วออก `session_id` (UUID อายุ 24 ชั่วโมง, [`schema.md`](schema.md) §8) ให้ผู้ใช้ที่ Approval Status เป็น `approved` คำขอหลังจากนั้นส่ง `session_id` ใน body เป็น `auth_token` ทุกครั้ง GAS ตรวจว่าเซสชันมีอยู่และยังไม่หมดอายุ แล้วอ่าน Role, Approval Status และสังกัดจากแถวใน `Users` ของคำขอนั้นเอง ไม่เชื่อค่าที่ browser ส่งมา Google token ไม่ถูกส่งซ้ำและไม่ถูกเก็บในรูปที่ใช้งานได้
- **Environment Variables:** เก็บ URL ของ GAS Web App และ Client ID ของ Google ไว้ในไฟล์ `.env` เสมอ ห้าม Hardcode และต้องเพิ่ม `.env` ไว้ใน `.gitignore` ทุกครั้ง ฝั่ง GAS เก็บ Client ID เดียวกันใน Script Property `GOOGLE_CLIENT_ID` ไม่อยู่ในซอร์ส
- **ตรวจผู้รับของ Google token (`loginWithGoogle`, `createUser`):** ทั้งสอง action เป็น public และรับ Google access token เซิร์ฟเวอร์ถาม `oauth2.googleapis.com/tokeninfo` ก่อนว่า `aud` ของ token ตรงกับ `GOOGLE_CLIENT_ID` แล้วจึงอ่านตัวตนจาก `userinfo` เพราะ access token ของ Google ใช้กับ `userinfo` ได้ไม่ว่าออกให้แอปใด token ส่งใน body หรือ header เท่านั้น ไม่อยู่ใน URL Fail closed: ถ้ายังไม่ได้ตั้ง `GOOGLE_CLIENT_ID` ทั้งการเข้าสู่ระบบและการลงทะเบียนถูกปฏิเสธทุกคำขอ โดยไม่ส่ง token ไปที่ใด จึงต้องตั้ง property นี้ก่อน deploy backend `createUser` รับเฉพาะ token กับ `hoscode` ตัวตน, `id`, Role และ Approval Status เป็นของเซิร์ฟเวอร์ ([`features.md`](features.md) §1) ฝั่ง browser ถือ token ไว้ในหน่วยความจำเท่านั้นระหว่าง First-time Setup ไม่เขียนลง storage
- **GAS Deployment Settings:** ตั้งค่า Web App ดังนี้: `Execute as: Me (owner)` และ `Who has access: Anyone` เพื่อให้ API รับ Request จากฝั่ง React ได้ (การตรวจสอบสิทธิ์ทำผ่าน `session_id` ตามข้อ Session Verification)
- **Session Token ฝั่ง Browser (คำวินิจฉัย Issue #80):** Frontend เก็บ session token ใน `localStorage` เพื่อรักษาสถานะล็อกอินข้ามการรีเฟรช — ต้นทางเสี่ยงคือ XSS ที่ขโมย token ได้ ปัจจุบันไม่พบ vector XSS (React escaping ทุกจุด render) และทางเลือกที่ป้องกันได้ดีกว่ายังใช้ไม่ได้ในสถาปัตยกรรมนี้: `ContentService` ของ GAS ตั้ง `Set-Cookie` (httpOnly) ไม่ได้ ส่วนการเก็บในหน่วยความจำอย่างเดียวบังคับให้ล็อกอินใหม่ทุกครั้งที่รีเฟรชหน้า จึงยอมรับความเสี่ยงนี้ไว้ — หากภายหลังย้ายออกจาก GAS หรือพบ vector XSS ให้รีวินิจฉัยเป็น httpOnly cookie หรือ token แบบ memory-only ทันที
- **API รับเฉพาะ POST (Issue #156):** ทุก action เรียกผ่าน `doPost` เท่านั้น `doGet` ตอบ `status` 405 คงที่ทุกครั้ง โดยไม่ตรวจ token ไม่ dispatch action และไม่เปิด spreadsheet (fail closed) GET ที่มาถึง backend คือ POST ที่ Google ตอบ redirect แล้ว browser ตามไปโดยไม่มี body Frontend จึงถือ 405 เป็น Lost Response ([`CONTEXT.md`](../CONTEXT.md) §50) ไม่ใช่ session หมดอายุ ส่วน 401 หมายถึงปัญหา session จริงเท่านั้นและพาออกจากระบบ ไม่ใช้ `redirect: 'manual'`/`'error'` หรือ `response.redirected` เพราะทุกคำตอบของ Apps Script Content Service ถูก redirect ไป `script.googleusercontent.com`
- **Facility Breakdown เฉพาะผู้เข้าสู่ระบบ (Issue #200):** `getDashboardSummaries` และ `getDashboardSummariesMultiYear` ยังเป็น public action แต่ server ตัด `facilityBreakdownV1/V2` ออกตอนอ่านเมื่อไม่มี token และตอบ 401 (Session End, [`CONTEXT.md`](../CONTEXT.md) §51) เมื่อ token ใช้ไม่ได้ ฝั่ง browser ล้าง query cache เมื่อสถานะเข้าสู่ระบบเปลี่ยน รายละเอียดและเหตุผลอยู่ใน [ADR-0014](adr/0014-facility-breakdown-is-not-public.md)

- **OpenData Read API / CORS Boundary:** Frontend อ่านข้อมูลรวม HDC OpenData ผ่าน GAS action `getOpenData` เท่านั้น ซึ่งอ่าน `opendata_cache` (รวม fallback ของ Backend ตามสัญญาเดิม) ห้ามเรียก MOPH OpenData โดยตรงจาก Browser เพราะติดข้อจำกัด CORS ผู้เรียกปัจจุบันคือแผงอ้างอิง HDC บนหน้า `/dashboard` ตาม [`features.md`](features.md) §3.5; การตรวจสอบคำขอและสิทธิ์ให้ยึดตาม Backend Router ที่ใช้งานจริง การดึง OpenData เพื่อซิงค์เป็นความรับผิดชอบของ GAS ไม่ใช่หน้าที่ของ Frontend
- **OpenData Sync (Rate-limit-aware):** การซิงค์ MOPH/HDC OpenData เป็นความรับผิดชอบของ Backend (GAS) ซึ่งดึงข้อมูลจาก MOPH OpenData โดยตรง แบบ fail-closed และคำนึงถึง rate limit ของต้นทาง — คำขอทุก dataset/FY pair เป็นแบบ sequential พร้อม pacing ระหว่างคู่ และ bounded transient retry (เฉพาะ 429 / 5xx) คู่ที่ล้มเหลวจะคง last-known-good cache ไว้ และ source ของการเรียก (manual/trigger) ถูกบันทึกใน sanitized sync audit เดิม — เหตุผลและข้อจำกัดโดยละเอียดอยู่ที่ [ADR-0004](adr/0004-rate-limit-safe-moph-opendata-sync.md)

### 3.2 ประสิทธิภาพ (Performance & Scalability)

- **Batch Processing:**
  - การบันทึกข้อมูลลง Google Sheets ผ่าน GAS ต้องจัดกลุ่มข้อมูลเป็น Array 2 มิติ และใช้คำสั่ง `setValues()` เพียงครั้งเดียว
  - หลีกเลี่ยงการใช้ `setValue()` ภายในลูปเด็ดขาด เพื่อป้องกันปัญหา Time-out (เกิน 6 นาที)
- **Data Formatting:**
  - การจัดการข้อมูลประเภท "รหัสสถานบริการ" (`hoscode`, `bcg_hospcode`, ฯลฯ) ที่มีเลข 0 นำหน้า
  - ฝั่ง Frontend จะแปลงข้อมูลเป็น String ทันทีตอนอ่านจาก Excel
  - ฝั่ง GAS จะใช้คำสั่ง `range.setNumberFormat("@")` (Plain Text format) ก่อน `setValues()` เสมอ เป็น Best Practice ของ Google API

### 3.3 โครงสร้างโค้ด (Code Structure)

- นำหลักการ **Feature-Sliced Design (FSD)** มาใช้ในการจัดโครงสร้างโปรเจกต์ React (`src/client/app/`, `pages/`, `widgets/`, `features/`, `shared/`):
  - `src/client/features/auth` (จัดการ Login, OAuth, สิทธิ์ผู้ใช้งาน)
  - `src/client/features/vaccine-1yr` (EPI Tracking วัคซีน 1 ปี — มุมมองที่ 1 และ 2)
  - `src/client/features/vaccine-2yr` (EPI Tracking วัคซีน 2 ปี — มุมมองที่ 1 และ 2)
  - `src/client/features/vaccine-3yr` (EPI Tracking วัคซีน 3 ปี — มุมมองที่ 1 และ 2)
  - `src/client/features/vaccine-5yr` (EPI Tracking วัคซีน 5 ปี — มุมมองที่ 1 และ 2)
  - `src/client/features/upload` (จัดการการนำเข้าไฟล์ Excel/JSON, Import Preflight, Batch Sync และ Import Undo)
  - `src/client/features/admin` (จัดการผู้ใช้, หน่วยบริการ, Vaccine Rules Engine และ Audit Logs)
- ขอบเขตเลเยอร์ FSD ดังกล่าวช่วยแยกความรับผิดชอบของแต่ละกลุ่มอายุและงานระบบอย่างเป็นระเบียบโดยไม่พึ่งพา GAS/backend โดยตรง
