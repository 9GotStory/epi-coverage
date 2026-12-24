# Technical Specifications (Spec)

## 1. สถาปัตยกรรมระบบ (System Architecture)

- **Frontend:** React (SPA)
- **Backend/API:** Google Apps Script (GAS)
- **Database:** Google Sheets
- **Hosting:** Cloudflare Pages (build ล่าสุดก่อนย้ายโครงสร้าง)

ระบบกำลังย้ายไป Cloudflare Worker ตัวเดียวที่ให้บริการทั้งหน้าเว็บและ `/api/*` โดยใช้ D1 เป็นฐานข้อมูล ([ADR-0016](adr/0016-cloudflare-workers-and-d1-platform.md)) ปัจจุบัน Worker มี `/api/health` การเข้าสู่ระบบ การลงทะเบียน Session การจัดการผู้ใช้ การจัดการสถานบริการ การอ่าน Coverage Goal การอ่าน สร้างค่าเริ่มต้น คัดลอก บันทึก และแนะนำค่าของ Vaccine Rules การนำเข้า การอ่านรายชื่อเด็กและรายการปีงบประมาณ และการอ่าน Audit Log (§3.1) งานอื่นทั้งหมดยังเรียก GAS ตามเอกสารนี้จนกว่า ticket ของงานนั้นจะย้าย GAS ไม่รู้จัก Session ของ Worker งานที่ต้องเข้าสู่ระบบและยังไม่ย้ายจึงใช้ไม่ได้ในแอปที่รันจาก `main` และ staging ส่วน Pages + GAS เดิมไม่ได้รับผลกระทบ

## 2. Technology Stack (Frontend)

- **Framework:** Vite + React (TypeScript 100%)
- **UI & Styling:** Tailwind CSS v4 + Shadcn UI
- **State Management & API Fetching:** `@tanstack/react-query` (ทำ Caching และ Auto-retry)
- **Table Data:** `@tanstack/react-table` (รองรับ Virtualization ป้องกันเบราว์เซอร์ค้าง)
- **Data Visualization:** `recharts` (สำหรับทำ Dashboard ระดับ สสอ.)
- **Excel Parsing (Import):** `xlsx` (SheetJS) — Worker อ่านไฟล์ที่นำเข้า browser ใช้โค้ดเดียวกัน (`src/shared/import/`) เพื่อแสดงตัวอย่างเท่านั้น
- **Excel Export:** `xlsx` (SheetJS) — ใช้ไลบรารีเดียวกันในการ Export รายชื่อออกเป็นไฟล์ .xlsx
- **PDF Export:** `jspdf` + `jspdf-autotable` — สร้าง PDF รายชื่อส่ง อสม.
- **Authentication:** Google OAuth 2.0 (Authorization Code + PKCE) ที่ Worker ทำเองทั้งหมด ฝั่ง browser ไม่มีไลบรารีหรือ script ของ Google

## 3. Architecture & Code Best Practices

### 3.1 ความปลอดภัย (Security & API Protection)

- **การเข้าสู่ระบบ ([ADR-0017](adr/0017-google-sign-in-and-cookie-session.md)):** ปุ่มเข้าสู่ระบบเปิด `GET /api/auth/google` Worker สร้าง `state` กับ PKCE verifier เก็บใน cookie `__Host-epi_signin` (`HttpOnly` อายุ 10 นาที ใช้ครั้งเดียว) แล้วพาไป Google ขากลับที่ `/api/auth/google/callback` Worker ตรวจ `state` ก่อน แลก code ด้วย client secret อ่านโปรไฟล์ครั้งเดียว แล้วทิ้ง token browser ไม่เคยได้รับ Google token และไม่มี token หรือ digest ของ token เก็บอยู่ที่ใด Fail closed: ถ้ายังไม่ได้ตั้ง `GOOGLE_CLIENT_ID` หรือ `GOOGLE_CLIENT_SECRET` ทุกคนเข้าสู่ระบบไม่ได้ เมื่อสำเร็จพากลับหน้าเดิมที่อยู่ในแอปนี้เท่านั้น เมื่อไม่สำเร็จพาไป `/login?signin=<สาเหตุ>` (รายการใน `src/shared/auth.ts`) หรือ `/pending`
- **การลงทะเบียน (Issue #240):** เมื่อ Google ยืนยันตัวตนแล้วแต่ยังไม่มีบัญชี Worker เก็บตัวตนนั้นไว้ในตาราง `registrations` ([`schema.md`](schema.md) §8.1) 10 นาที ให้ browser ถือเพียงรหัสสุ่มใน cookie `__Host-epi_registration` (`HttpOnly`) แล้วพาไป `/setup` เก็บใน D1 ได้เพราะผ่าน Google แล้วและมีได้หนึ่งแถวต่อบัญชี Google จึงไม่ขัดกับข้อที่ ADR-0017 ไม่เก็บการเข้าสู่ระบบที่ยังไม่ผ่าน Google ลง D1 `GET /api/registration` ตอบรายการสถานบริการ หรือ `{ "registration": null }` เมื่อไม่มีการลงทะเบียนค้างอยู่ `POST /api/registration` รับเฉพาะ `{ "hoscode" }` แล้วเขียนผู้ใช้ เหตุการณ์ `create_user` และลบแถวที่เก็บไว้ใน transaction เดียว สำเร็จตอบ `204` ปฏิเสธด้วย `400` (`UNKNOWN_FACILITY`) หรือ `409` (`REGISTRATION_ENDED`, `ALREADY_REGISTERED`)
- **Session:** cookie `__Host-epi_session` (`HttpOnly`, `Secure`, `SameSite=Lax`, 24 ชั่วโมง ไม่ต่ออายุ) เก็บรหัสสุ่ม 256 bit D1 เก็บเฉพาะ SHA-256 ของรหัส ([`schema.md`](schema.md) §8) ทุกคำขอ Worker อ่าน Role, Approval Status และสังกัดจาก D1 เอง ไม่เชื่อค่าที่ browser ส่งมา `GET /api/session` ตอบ `{ "user": null }` เมื่อ browser ไม่มี Session และตอบ `401` พร้อมลบ cookie เมื่อ Session ใช้ไม่ได้แล้ว `DELETE /api/session` คือออกจากระบบ browser ถามซ้ำทุกครั้งที่ผู้ใช้กลับมาที่แท็บหรือหน้าต่างนั้น
- **สิทธิ์ของแต่ละ route (Issue #241):** `src/worker/access.ts` ตรวจทุกคำขอ route ที่ต้องเข้าสู่ระบบตอบ `401` ทั้งเมื่อไม่มี Session และเมื่อ Session ใช้ไม่ได้แล้ว เพราะมีเฉพาะหน้าที่รู้จักผู้ใช้แล้วเท่านั้นที่เรียก Role ไม่พอตอบ `403` (`FORBIDDEN`) และยังอยู่ในระบบ
- **การจัดการผู้ใช้ (Issue #241, [ADR-0013](adr/0013-superadmin-alone-manages-roles.md)):** เฉพาะ `admin` และ `superadmin` `GET /api/users` ตอบผู้ใช้ทุกคนโดยไม่มี `google_id` `PATCH /api/users/:id` รับ `status`, `role`, `hoscode` ช่องที่ไม่ส่ง ว่าง หรือ `null` คงค่าเดิม เขียนผู้ใช้และเหตุการณ์ใน Audit Log (`update_user_status`, `update_user_facility`) ใน transaction เดียว และตรวจใน transaction นั้นอีกครั้งว่าสิทธิ์ของผู้เปลี่ยนและ Role ของแถวยังเหมือนตอนตัดสิน superadmin สองคนจึงระงับกันเองพร้อมกันจนไม่เหลือใครไม่ได้ สำเร็จตอบ `204` ปฏิเสธด้วย `400` (`INVALID_CHANGE`, `UNKNOWN_FACILITY`), `403` (`ROLE_NEEDS_SUPERADMIN`, `OWN_ACCOUNT`, `SUPERADMIN_ONLY`), `404` (`USER_NOT_FOUND`) หรือ `409` (`ACCOUNT_CHANGED`)
- **การอ่าน Audit Log (Issue #241):** `GET /api/audit-log` เฉพาะ `admin` และ `superadmin` เรียงใหม่ไปเก่าตาม `timestamp` ไม่ตอบ IP และ User-Agent เพราะไม่มีหน้าใดแสดง
- **สถานบริการ (Issue #242):** `GET /api/facilities` ตอบสถานบริการทั้งหมดแก่ผู้ใช้ที่เข้าสู่ระบบทุก Role การเปลี่ยนแปลงเฉพาะ `admin` และ `superadmin` `PUT /api/facilities/:hoscode` รับ `{ "hosname" }` เพิ่มสถานบริการ หรือถ้ามีรหัสนี้แล้วเปลี่ยนชื่อและเปิดใช้งาน จึงส่งซ้ำได้อย่างปลอดภัย รหัสต้องเป็นตัวเลข 5 หลัก `PATCH /api/facilities/:hoscode` รับ `{ "is_active" }` เปิดหรือปิดใช้งาน ทั้งสองเขียนเหตุการณ์ใน Audit Log (`add_facility`, `update_facility`) ใน transaction เดียวกัน สำเร็จตอบ `204` ปฏิเสธด้วย `400` (`INVALID_FACILITY`) หรือ `404` (`FACILITY_NOT_FOUND`)
- **Coverage Goal (Issue #242, [`CONTEXT.md`](../CONTEXT.md) §55):** `GET /api/coverage-goals` เป็น public เพราะ `/dashboard` เป็นสาธารณะ ([ADR-0014](adr/0014-facility-breakdown-is-not-public.md)) ตอบทุกแถวของ `coverage_goals` ([`schema.md`](schema.md) §7) browser เลือกค่าที่ใช้เอง ([`features.md`](features.md) §3.5) ไม่มี route สำหรับแก้ไข
- **Vaccine Rules (Issue #243, [`CONTEXT.md`](../CONTEXT.md) §19):** `GET /api/vaccine-rules/:fiscalYear/:ageGroup` เป็น public เหมือน `getVaccineRules` ของ GAS ตอบกฎทั้งหมดของปีและกลุ่มอายุนั้นตามลำดับที่เก็บ รวมกฎที่ปิดใช้งาน ไม่ตอบผู้แก้ไขและเวลาแก้ไข การเขียนเฉพาะ `admin` และ `superadmin` `POST /api/vaccine-rules/:fiscalYear/defaults` รับ `{ "replace" }` เขียนกฎค่าเริ่มต้น (`src/worker/defaultVaccineRules.ts`) ถ้า `replace` เป็น `true` จะลบกฎเดิมทั้งปีก่อน `POST /api/vaccine-rules/:fiscalYear/clone` รับ `{ "from" }` คัดลอกกฎของปี `from` มายังปีนี้โดยไม่เปลี่ยนปีต้นทาง ทั้งสองเขียนกฎทั้งปีและเหตุการณ์ใน Audit Log (`seed_vaccine_rules`, `clone_vaccine_rules`) ใน transaction เดียว และตรวจใน transaction นั้นว่าปีปลายทางยังไม่มีกฎ (ยกเว้นเมื่อ `replace`) สำเร็จตอบ `204` ปฏิเสธด้วย `400` (`INVALID_VACCINE_RULES_REQUEST`), `404` (`NO_RULES_TO_CLONE`) หรือ `409` (`RULES_EXIST`)
- **การบันทึก Vaccine Rules (Issue #244):** `PUT /api/vaccine-rules/:fiscalYear/:ageGroup` เฉพาะ `admin` และ `superadmin` รับ `{ "rules", "deleted_rule_ids" }` คือกฎทั้งชุดของปีและกลุ่มอายุตามที่จะเป็นหลังบันทึก และรหัสของกฎที่จะลบ ลบชุดเดิม เขียนชุดใหม่ตามลำดับในคำขอ และเขียนเหตุการณ์ `batch_save_rules` ใน transaction เดียว ใน transaction นั้นตรวจว่ากฎที่เก็บไว้ยังเหมือนตอนที่อ่านมาตัดสิน การตรวจและค่าที่คงไว้เมื่อไม่ส่งดู [`schema.md`](schema.md) §9 สำเร็จตอบ `204` ปฏิเสธทั้งคำขอด้วย `400` (`INVALID_VACCINE_RULES_REQUEST`) เมื่อค่าผิด หรือ `409` (`RULES_CHANGED`) เมื่อคำขอไม่รู้จักกฎที่คนอื่นเพิ่มหรือลบไปแล้ว หรือมีคนเขียนระหว่างที่ตัดสิน เหตุผลที่เกี่ยวกับกฎข้อเดียวระบุ `rule_id` ของกฎนั้น การแก้กฎเดิมที่คนอื่นบันทึกไว้หลังจากหน้านี้อ่านไม่ถูกตรวจ ค่าที่บันทึกทีหลังชนะเหมือน GAS
- **การแนะนำค่าของ Vaccine Rules (Issue #246):** `POST /api/vaccine-rules/suggestions` เฉพาะ `admin` และ `superadmin` รับ `{ "rules": [{ "rule_id", "required_fields", "branch_alt_fields" }] }` ของกลุ่มอายุเดียว ซึ่งรวมฉบับร่างที่ยังไม่บันทึกได้ ตอบ `{ "suggestions" }` หนึ่งรายการต่อกฎตามลำดับเดิม มี `target_age_months` (`null` เมื่อไม่รู้จักคอลัมน์ใดเลย) และ `date_checks` คำนวณจากคอลัมน์เข็มของกฎในคำขอกับตารางอายุค่าเริ่มต้นใน `src/worker/defaultVaccineRules.ts` เท่านั้น เหมือน `suggestRuleTargetAges` และ `suggestRuleDateChecks` ของ GAS ยกเว้นอายุเป้าหมายของกฎที่มีทั้ง `je1_date` และ `je2_date` (Issue #281, [`features.md`](features.md) §3.6) ไม่ใช้รายชื่อเด็กหรือกฎที่เก็บไว้ และไม่เขียนอะไร เป็น `POST` ทั้งที่ไม่เปลี่ยนข้อมูล ต่างจาก [ADR-0018](adr/0018-rest-api.md) ข้อ 1 เพราะส่งกฎทั้งชุดในคำขอ คำขอที่อ่านไม่ได้ตอบ `400` (`INVALID_VACCINE_RULES_REQUEST`)
- **รายชื่อเด็ก (Issue #245, [`CONTEXT.md`](../CONTEXT.md) §2, §30):** `GET /api/epi-records/:fiscalYear/:ageGroup` ตอบ `{ "records", "as_of" }` แก่ผู้ใช้ที่เข้าสู่ระบบทุก Role เฉพาะ Active Record ตามลำดับที่เก็บ `as_of` คือ As-of Date (§31) หรือ `null` ก่อนการนำเข้าครั้งแรก ขอบเขตหน่วยบริการตัดสินที่ Worker เท่านั้น: `admin`, `superadmin` และผู้ใช้ที่สังกัด `00588` เห็นทั้งอำเภอ หรือเฉพาะหน่วยบริการใน `?hoscode=` (`00588` คือทั้งอำเภอ) ผู้ใช้อื่นได้เฉพาะหน่วยบริการของตนเสมอไม่ว่าจะขออะไร ปฏิเสธด้วย `400` (`INVALID_EPI_RECORDS_REQUEST`) หรือ `403` (`NO_FACILITY`) เมื่อบัญชีไม่มีสังกัด หน้าเว็บส่งรหัสสังกัดของผู้ใช้เองเสมอ การประเมินตาม Vaccine Rules ทำใน browser
- **การนำเข้าและการย้อนการนำเข้า (Issue #247, #248, #249, [ADR-0020](adr/0020-import-and-import-undo-are-one-transaction.md)):** เฉพาะ `admin` และ `superadmin` จำกัด 20 คำขอต่อนาทีต่อผู้ใช้ (`429` `TOO_MANY_IMPORT_REQUESTS`) คำขอใหญ่ได้ไม่เกิน 10 MB (`413` `IMPORT_FILE_TOO_LARGE`) ทุกคำตอบ ข้อผิดพลาด และ log มีได้เฉพาะจำนวนและรหัสหน่วยบริการ
  - `POST /api/imports/:fiscalYear/:ageGroup/preflight` รับ form ที่มี `file` และ `mode` (`merge` เป็นค่าเริ่มต้น หรือ `sync` คือ Full-File Sync) ตอบผลตรวจ `fingerprint` และ `progress` ไม่เขียนอะไร `progress` คือจำนวน Batch และ Import Undo ที่เคยแตะหน่วยบริการในไฟล์ของกลุ่มอายุและปีนั้น
  - `PUT /api/imports/:fiscalYear/:ageGroup/:batchId` รับ form ที่มี `file`, `mode`, `fingerprint`, `progress` และตัวเลขที่พิมพ์ (`existing_children`, `outside_cohort`) `:batchId` คือ UUID ที่ browser สร้างเป็นรหัสอ้างอิง ตอบ Batch ที่เขียน หรือ Batch เดิมถ้ารหัสนี้เคยนำเข้าไฟล์นี้แล้ว
  - `GET /api/imports/:fiscalYear/:ageGroup` ตอบประวัติ Batch ใหม่สุดก่อน
  - `GET /api/imports/:fiscalYear/:ageGroup/undo` ตอบตัวอย่าง Import Undo (Issue #249, [ADR-0009](adr/0009-import-undo-is-exact-or-refused.md)) ของ Batch ล่าสุด: `eligible` เป็น `true` พร้อมจำนวนที่จะเปลี่ยนรายหน่วยบริการ หรือ `false` พร้อม `refusal` ไม่เขียนอะไร
  - `POST /api/imports/:fiscalYear/:ageGroup/:batchId/undo` ไม่มี body ย้อน Batch นั้นใน transaction เดียว ปฏิเสธด้วยรหัสเดียวกับ `refusal`: `404` (`NO_BATCH`) หรือ `409` (`ALREADY_UNDONE`, `NEWER_IMPORT`, `UPDATED_EXISTING`, `RECORDS_DIFFER`) ไม่ต้องส่งตัวเลขจากตัวอย่าง เพราะจำนวนที่ย้อนเท่ากับที่ Batch บันทึกไว้เสมอ
  - การตรวจและการยืนยันปฏิเสธด้วย `400` (`INVALID_IMPORT_REQUEST` หรือ `INVALID_IMPORT_FILE` ซึ่ง `message` เป็นเหตุผลภาษาไทยสำหรับผู้นำเข้า) หรือ `409` (`DIFFERENT_FILE`, `REFERENCE_USED`, `TYPED_NUMBER_MISMATCH`, `STALE_PREFLIGHT` เมื่อ `progress` ไม่ใช่ค่าปัจจุบันแล้ว)
- **รายการปีงบประมาณ (Issue #245):** `GET /api/fiscal-years` เป็น public เหมือน `getAvailableYears` ของ GAS ตอบปีงบประมาณปัจจุบันตามวันปฏิทินไทย รวมกับทุกปีที่มี Active Record หรือ Vaccine Rules เรียงใหม่ไปเก่า
- **Secrets:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` และ `FIRST_SUPERADMIN_EMAIL` เป็น Worker secret ([`deployment.md`](deployment.md)) ในเครื่องอยู่ใน `.dev.vars` ส่วน URL ของ GAS อยู่ใน `.env` (`VITE_GAS_API_URL`) ห้าม hardcode และห้าม commit ทั้งสองไฟล์
- **superadmin คนแรก:** ถ้าตาราง `users` ว่าง บัญชี Google ที่อีเมลยืนยันแล้วและตรงกับ `FIRST_SUPERADMIN_EMAIL` จะเป็น `superadmin` สถานะ `approved` สังกัด `00588` ตอนเข้าสู่ระบบ production ไม่มีค่านี้ เพราะผู้ใช้มาจากการย้ายข้อมูล
- **คำขอที่เปลี่ยนข้อมูล:** ทุกคำขอที่ไม่ใช่ `GET`/`HEAD`/`OPTIONS` ต้องมี `Origin` ตรงกับ origin ของแอปทุกตัวอักษร ไม่เช่นนั้นตอบ `403`
- **Content Security Policy:** หน้าเว็บใช้ `public/_headers` ให้ script มาจาก origin ของแอปเท่านั้น ไม่มี inline และไม่มี `eval` และเรียกได้เฉพาะ origin ของแอป คำตอบของ `/api/*` ตั้ง header ใน `src/worker/protections.ts` และเป็น `Cache-Control: no-store` เสมอ
- **Rate limit:** การเข้าสู่ระบบ 20 คำขอต่อนาทีต่อ IP (หนึ่งครั้งใช้สองคำขอ)
- **GAS Deployment Settings:** ตั้งค่า Web App ดังนี้: `Execute as: Me (owner)` และ `Who has access: Anyone` เพื่อให้ API รับ Request จากฝั่ง React ได้ (GAS ตรวจสิทธิ์ด้วย `session_id` ในชีต `sessions` ของตัวเอง ซึ่งแอปจาก `main` ไม่ส่งแล้ว)
- **IP และ User-Agent ใน Audit Log:** Worker อ่านจากคำขอเอง ไม่รับจาก browser
- **REST API ([ADR-0018](adr/0018-rest-api.md)):** `GET` อ่าน method อื่นเปลี่ยนข้อมูล ใช้ HTTP status จริง ข้อผิดพลาดเป็น `{ "error": { "code", "message" } }` `401` แปลว่า Session End ([`CONTEXT.md`](../CONTEXT.md) §51) อย่างเดียว ส่วนการไม่ได้รับคำตอบจาก Worker (เครือข่ายขัดข้อง คำตอบขาด หรือไม่ใช่ JSON ของ Worker) เป็น Lost Response (§50) ไม่ใช่ Session End
- **การเข้าสู่ระบบของ Pages + GAS เดิม (จนกว่าจะถูกลบ):** browser ส่ง Google access token ให้ action `loginWithGoogle` หรือ `createUser` GAS ถาม `oauth2.googleapis.com/tokeninfo` ก่อนว่า `aud` ตรงกับ Script Property `GOOGLE_CLIENT_ID` แล้วจึงอ่าน `userinfo` Fail closed: ถ้ายังไม่ได้ตั้ง property นี้ การเข้าสู่ระบบและการลงทะเบียนถูกปฏิเสธทุกคำขอ จึงต้องตั้งก่อน deploy backend จากนั้นออก `session_id` อายุ 24 ชั่วโมงในชีต `sessions` ([`schema.md`](schema.md) §8) ซึ่ง browser เก็บใน `localStorage` ตามคำวินิจฉัย Issue #80
- **GAS backend จนกว่าจะถูกลบ (Issue #156):** ทุก action เรียกผ่าน `doPost` เท่านั้น `doGet` ตอบ `status` 405 คงที่ทุกครั้ง (fail closed) `fetchApi` ฝั่ง browser ไม่ส่ง token และไม่ถือคำตอบใดของ GAS รวมถึง 401 เป็น Session End
- **Facility Breakdown เฉพาะผู้เข้าสู่ระบบ (Issue #200):** `getDashboardSummaries` และ `getDashboardSummariesMultiYear` ยังเป็น public action แต่ server ตัด `facilityBreakdownV1/V2` ออกตอนอ่านเมื่อไม่มี token และตอบ 401 (Session End, [`CONTEXT.md`](../CONTEXT.md) §51) เมื่อ token ใช้ไม่ได้ ฝั่ง browser ล้าง query cache เมื่อสถานะเข้าสู่ระบบเปลี่ยน รายละเอียดและเหตุผลอยู่ใน [ADR-0014](adr/0014-facility-breakdown-is-not-public.md)

- **OpenData Read API / CORS Boundary:** Frontend อ่านข้อมูลรวม HDC OpenData ผ่าน GAS action `getOpenData` เท่านั้น ซึ่งอ่าน `opendata_cache` (รวม fallback ของ Backend ตามสัญญาเดิม) ห้ามเรียก MOPH OpenData โดยตรงจาก Browser เพราะติดข้อจำกัด CORS ผู้เรียกปัจจุบันคือแผงอ้างอิง HDC บนหน้า `/dashboard` ตาม [`features.md`](features.md) §3.5; การตรวจสอบคำขอและสิทธิ์ให้ยึดตาม Backend Router ที่ใช้งานจริง การดึง OpenData เพื่อซิงค์เป็นความรับผิดชอบของ GAS ไม่ใช่หน้าที่ของ Frontend
- **OpenData Sync (Rate-limit-aware):** การซิงค์ MOPH/HDC OpenData เป็นความรับผิดชอบของ Backend (GAS) ซึ่งดึงข้อมูลจาก MOPH OpenData โดยตรง แบบ fail-closed และคำนึงถึง rate limit ของต้นทาง — คำขอทุก dataset/FY pair เป็นแบบ sequential พร้อม pacing ระหว่างคู่ และ bounded transient retry (เฉพาะ 429 / 5xx) คู่ที่ล้มเหลวจะคง last-known-good cache ไว้ และ source ของการเรียก (manual/trigger) ถูกบันทึกใน sanitized sync audit เดิม — เหตุผลและข้อจำกัดโดยละเอียดอยู่ที่ [ADR-0004](adr/0004-rate-limit-safe-moph-opendata-sync.md)

### 3.2 ประสิทธิภาพ (Performance & Scalability)

- **Batch Processing:**
  - การบันทึกข้อมูลลง Google Sheets ผ่าน GAS ต้องจัดกลุ่มข้อมูลเป็น Array 2 มิติ และใช้คำสั่ง `setValues()` เพียงครั้งเดียว
  - หลีกเลี่ยงการใช้ `setValue()` ภายในลูปเด็ดขาด เพื่อป้องกันปัญหา Time-out (เกิน 6 นาที)
- **Data Formatting:**
  - การจัดการข้อมูลประเภท "รหัสสถานบริการ" (`hoscode`, `bcg_hospcode`, ฯลฯ) ที่มีเลข 0 นำหน้า
  - แปลงเป็น String ทันทีที่อ่านจากไฟล์ (`src/shared/import/`) ก่อนตรวจหรือเขียน
  - ฝั่ง GAS จะใช้คำสั่ง `range.setNumberFormat("@")` (Plain Text format) ก่อน `setValues()` เสมอ เป็น Best Practice ของ Google API

### 3.3 โครงสร้างโค้ด (Code Structure)

- นำหลักการ **Feature-Sliced Design (FSD)** มาใช้ในการจัดโครงสร้างโปรเจกต์ React (`src/client/app/`, `pages/`, `widgets/`, `features/`, `shared/`):
  - `src/client/features/auth` (หน้าเข้าสู่ระบบ หน้าลงทะเบียนครั้งแรก และหน้ารออนุมัติ)
  - `src/client/features/vaccine-1yr` (EPI Tracking วัคซีน 1 ปี — มุมมองที่ 1 และ 2)
  - `src/client/features/vaccine-2yr` (EPI Tracking วัคซีน 2 ปี — มุมมองที่ 1 และ 2)
  - `src/client/features/vaccine-3yr` (EPI Tracking วัคซีน 3 ปี — มุมมองที่ 1 และ 2)
  - `src/client/features/vaccine-5yr` (EPI Tracking วัคซีน 5 ปี — มุมมองที่ 1 และ 2)
  - `src/client/features/upload` (จัดการการนำเข้าไฟล์ Excel/JSON, Import Preflight, Batch Sync และ Import Undo)
  - `src/client/features/admin` (จัดการผู้ใช้, หน่วยบริการ, Vaccine Rules Engine และ Audit Logs)
- ขอบเขตเลเยอร์ FSD ดังกล่าวช่วยแยกความรับผิดชอบของแต่ละกลุ่มอายุและงานระบบอย่างเป็นระเบียบโดยไม่พึ่งพา GAS/backend โดยตรง
