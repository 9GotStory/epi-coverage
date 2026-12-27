# Technical Specifications (Spec)

## 1. สถาปัตยกรรมระบบ (System Architecture)

Cloudflare Worker ตัวเดียวให้บริการทั้งหน้าเว็บและ `/api/*` ([ADR-0016](adr/0016-cloudflare-workers-and-d1-platform.md)):

- **Frontend:** React (SPA)
- **Backend/API:** Cloudflare Worker (Hono)
- **Database:** Cloudflare D1 ([`schema.md`](schema.md))
- **Hosting:** Cloudflare Workers Static Assets ของ Worker ตัวเดียวกัน
- **งานตามเวลา:** Cron Trigger คำนวณ Dashboard Summary ของปีงบประมาณปัจจุบันใหม่ทุกวัน ซิงค์ HDC OpenData ทุกวัน และใน production สำรองฐานข้อมูลลง R2 ทุกสัปดาห์

แอปเรียกเฉพาะ `/api/*` ของ origin ตัวเอง staging และ production เป็น Worker คนละตัวและมีฐานข้อมูลของตัวเอง ([`deployment.md`](deployment.md))

## 2. Technology Stack

- **Framework:** Vite + React (TypeScript 100%)
- **UI & Styling:** Tailwind CSS v4 + Shadcn UI
- **State Management & API Fetching:** `@tanstack/react-query` (ทำ Caching และ Auto-retry)
- **Table Data:** `@tanstack/react-table` (รองรับ Virtualization ป้องกันเบราว์เซอร์ค้าง)
- **Data Visualization:** `recharts` (สำหรับทำ Dashboard ระดับ สสอ.)
- **Excel Parsing (Import):** `xlsx` (SheetJS) — Worker อ่านไฟล์ที่นำเข้า browser ใช้โค้ดเดียวกัน (`src/shared/import/`) เพื่อแสดงตัวอย่างเท่านั้น
- **ZIP เข้ารหัส (Import):** `@zip.js/zip.js` — เฉพาะ Worker (`src/worker/encryptedZip.ts`) รองรับทั้ง AES และ ZipCrypto browser ไม่มีรหัสผ่านและไม่ได้โหลดไลบรารีนี้
- **Excel Export:** `xlsx` (SheetJS) — ใช้ไลบรารีเดียวกันในการ Export รายชื่อออกเป็นไฟล์ .xlsx
- **PDF Export:** `jspdf` + `jspdf-autotable` — สร้าง PDF รายชื่อส่ง อสม.
- **Authentication:** Google OAuth 2.0 (Authorization Code + PKCE) ที่ Worker ทำเองทั้งหมด ฝั่ง browser ไม่มีไลบรารีหรือ script ของ Google
- **API:** `hono` บน Worker และ `zod` ตรวจคำขอกับคำตอบด้วย schema ชุดเดียวกันทั้งสองฝั่ง (`src/shared/`)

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
- **Vaccine Rules (Issue #243, [`CONTEXT.md`](../CONTEXT.md) §19):** `GET /api/vaccine-rules/:fiscalYear/:ageGroup` เป็น public ตอบกฎทั้งหมดของปีและกลุ่มอายุนั้นตามลำดับที่เก็บ รวมกฎที่ปิดใช้งาน ไม่ตอบผู้แก้ไขและเวลาแก้ไข การเขียนเฉพาะ `admin` และ `superadmin` `POST /api/vaccine-rules/:fiscalYear/defaults` รับ `{ "replace" }` เขียนกฎค่าเริ่มต้น (`src/worker/defaultVaccineRules.ts`) ถ้า `replace` เป็น `true` จะลบกฎเดิมทั้งปีก่อน `POST /api/vaccine-rules/:fiscalYear/clone` รับ `{ "from" }` คัดลอกกฎของปี `from` มายังปีนี้โดยไม่เปลี่ยนปีต้นทาง ทั้งสองเขียนกฎทั้งปีและเหตุการณ์ใน Audit Log (`seed_vaccine_rules`, `clone_vaccine_rules`) ใน transaction เดียว และตรวจใน transaction นั้นว่าปีปลายทางยังไม่มีกฎ (ยกเว้นเมื่อ `replace`) สำเร็จตอบ `204` ปฏิเสธด้วย `400` (`INVALID_VACCINE_RULES_REQUEST`), `404` (`NO_RULES_TO_CLONE`) หรือ `409` (`RULES_EXIST`)
- **การบันทึก Vaccine Rules (Issue #244):** `PUT /api/vaccine-rules/:fiscalYear/:ageGroup` เฉพาะ `admin` และ `superadmin` รับ `{ "rules", "deleted_rule_ids" }` คือกฎทั้งชุดของปีและกลุ่มอายุตามที่จะเป็นหลังบันทึก และรหัสของกฎที่จะลบ ลบชุดเดิม เขียนชุดใหม่ตามลำดับในคำขอ และเขียนเหตุการณ์ `batch_save_rules` ใน transaction เดียว ใน transaction นั้นตรวจว่ากฎที่เก็บไว้ยังเหมือนตอนที่อ่านมาตัดสิน การตรวจและค่าที่คงไว้เมื่อไม่ส่งดู [`schema.md`](schema.md) §9 สำเร็จตอบ `204` ปฏิเสธทั้งคำขอด้วย `400` (`INVALID_VACCINE_RULES_REQUEST`) เมื่อค่าผิด หรือ `409` (`RULES_CHANGED`) เมื่อคำขอไม่รู้จักกฎที่คนอื่นเพิ่มหรือลบไปแล้ว หรือมีคนเขียนระหว่างที่ตัดสิน เหตุผลที่เกี่ยวกับกฎข้อเดียวระบุ `rule_id` ของกฎนั้น การแก้กฎเดิมที่คนอื่นบันทึกไว้หลังจากหน้านี้อ่านไม่ถูกตรวจ ค่าที่บันทึกทีหลังชนะ
- **การแนะนำค่าของ Vaccine Rules (Issue #246):** `POST /api/vaccine-rules/suggestions` เฉพาะ `admin` และ `superadmin` รับ `{ "rules": [{ "rule_id", "required_fields", "branch_alt_fields" }] }` ของกลุ่มอายุเดียว ซึ่งรวมฉบับร่างที่ยังไม่บันทึกได้ ตอบ `{ "suggestions" }` หนึ่งรายการต่อกฎตามลำดับเดิม มี `target_age_months` (`null` เมื่อไม่รู้จักคอลัมน์ใดเลย) และ `date_checks` คำนวณจากคอลัมน์เข็มของกฎในคำขอกับตารางอายุค่าเริ่มต้นใน `src/worker/defaultVaccineRules.ts` เท่านั้น ([`features.md`](features.md) §3.6) ไม่ใช้รายชื่อเด็กหรือกฎที่เก็บไว้ และไม่เขียนอะไร เป็น `POST` ทั้งที่ไม่เปลี่ยนข้อมูล ต่างจาก [ADR-0018](adr/0018-rest-api.md) ข้อ 1 เพราะส่งกฎทั้งชุดในคำขอ คำขอที่อ่านไม่ได้ตอบ `400` (`INVALID_VACCINE_RULES_REQUEST`)
- **รายชื่อเด็ก (Issue #245, [`CONTEXT.md`](../CONTEXT.md) §2, §30):** `GET /api/epi-records/:fiscalYear/:ageGroup` ตอบ `{ "records", "as_of" }` แก่ผู้ใช้ที่เข้าสู่ระบบทุก Role เฉพาะ Active Record ตามลำดับที่เก็บ `as_of` คือ As-of Date (§31) หรือ `null` ก่อนการนำเข้าครั้งแรก ขอบเขตหน่วยบริการตัดสินที่ Worker เท่านั้น: `admin`, `superadmin` และผู้ใช้ที่สังกัด `00588` เห็นทั้งอำเภอ หรือเฉพาะหน่วยบริการใน `?hoscode=` (`00588` คือทั้งอำเภอ) ผู้ใช้อื่นได้เฉพาะหน่วยบริการของตนเสมอไม่ว่าจะขออะไร ปฏิเสธด้วย `400` (`INVALID_EPI_RECORDS_REQUEST`) หรือ `403` (`NO_FACILITY`) เมื่อบัญชีไม่มีสังกัด หน้าเว็บส่งรหัสสังกัดของผู้ใช้เองเสมอ การประเมินตาม Vaccine Rules ทำใน browser
- **การนำเข้าและการย้อนการนำเข้า (Issue #247, #248, #249, [ADR-0020](adr/0020-import-and-import-undo-are-one-transaction.md)):** เฉพาะ `admin` และ `superadmin` จำกัด 20 คำขอต่อนาทีต่อผู้ใช้ (`429` `TOO_MANY_IMPORT_REQUESTS`) คำขอใหญ่ได้ไม่เกิน 10 MB (`413` `IMPORT_FILE_TOO_LARGE`) ทุกคำตอบ ข้อผิดพลาด และ log มีได้เฉพาะจำนวนและรหัสหน่วยบริการ
  - `POST /api/imports/:fiscalYear/:ageGroup/preflight` รับ form ที่มี `file` และ `mode` (`merge` เป็นค่าเริ่มต้น หรือ `sync` คือ Full-File Sync) ตอบผลตรวจ `fingerprint` และ `progress` ไม่เขียนอะไร `progress` คือจำนวน Batch และ Import Undo ที่เคยแตะหน่วยบริการในไฟล์ของกลุ่มอายุและปีนั้น
  - `file` เป็น ZIP เข้ารหัสจาก HDC Data Exchange ได้ (Issue #250) Worker ถอดรหัสด้วย `HDC_ZIP_PASSWORD` แล้วตรวจไฟล์ข้างในเหมือนไฟล์อื่น ทั้งตอนตรวจและตอนยืนยัน `fingerprint` คิดจาก ZIP ที่ส่งมา ZIP ต้องเข้ารหัสและมีไฟล์ `.xlsx`, `.xls` หรือ `.json` เพียงไฟล์เดียวที่แตกแล้วไม่เกิน 10 MB นอกนั้น รวมถึงรหัสผ่านไม่ตรงและไฟล์เสียหาย ปฏิเสธด้วย `INVALID_IMPORT_FILE` โดยไม่บอกชื่อหรือเนื้อหาของไฟล์ข้างใน รหัสผ่านไม่ถูกเก็บใน D1 ไม่อยู่ใน log และไม่ถูกส่งให้ browser
  - `PUT /api/imports/:fiscalYear/:ageGroup/:batchId` รับ form ที่มี `file`, `mode`, `fingerprint`, `progress` และตัวเลขที่พิมพ์ (`existing_children`, `outside_cohort`) `:batchId` คือ UUID ที่ browser สร้างเป็นรหัสอ้างอิง ตอบ Batch ที่เขียน หรือ Batch เดิมถ้ารหัสนี้เคยนำเข้าไฟล์นี้แล้ว
  - `GET /api/imports/:fiscalYear/:ageGroup` ตอบประวัติ Batch ใหม่สุดก่อน
  - `GET /api/imports/:fiscalYear/:ageGroup/undo` ตอบตัวอย่าง Import Undo (Issue #249, [ADR-0009](adr/0009-import-undo-is-exact-or-refused.md)) ของ Batch ล่าสุด: `eligible` เป็น `true` พร้อมจำนวนที่จะเปลี่ยนรายหน่วยบริการ หรือ `false` พร้อม `refusal` ไม่เขียนอะไร
  - `POST /api/imports/:fiscalYear/:ageGroup/:batchId/undo` ไม่มี body ย้อน Batch นั้นใน transaction เดียว ปฏิเสธด้วยรหัสเดียวกับ `refusal`: `404` (`NO_BATCH`) หรือ `409` (`ALREADY_UNDONE`, `NEWER_IMPORT`, `UPDATED_EXISTING`, `RECORDS_DIFFER`) ไม่ต้องส่งตัวเลขจากตัวอย่าง เพราะจำนวนที่ย้อนเท่ากับที่ Batch บันทึกไว้เสมอ
  - การตรวจและการยืนยันปฏิเสธด้วย `400` (`INVALID_IMPORT_REQUEST` หรือ `INVALID_IMPORT_FILE` ซึ่ง `message` เป็นเหตุผลภาษาไทยสำหรับผู้นำเข้า) หรือ `409` (`DIFFERENT_FILE`, `REFERENCE_USED`, `TYPED_NUMBER_MISMATCH`, `STALE_PREFLIGHT` เมื่อ `progress` ไม่ใช่ค่าปัจจุบันแล้ว)
- **รายการปีงบประมาณ (Issue #245):** `GET /api/fiscal-years` เป็น public ตอบปีงบประมาณปัจจุบันตามวันปฏิทินไทย รวมกับทุกปีที่มี Active Record หรือ Vaccine Rules เรียงใหม่ไปเก่า
- **Dashboard Summary (Issue #251, #252, [`CONTEXT.md`](../CONTEXT.md) §44):** อ่านจาก `dashboard_summaries` ([`schema.md`](schema.md) §10) route ที่อ่านเป็น public เพราะ `/dashboard` เป็นสาธารณะ Worker คำนวณเองทั้งหมดด้วย engine ใน `src/shared/vaccine/` จากข้อมูลและกฎที่เก็บไว้ ณ วันปฏิทินไทย ไม่มี route ใดรับตัวเลขสรุป การนำเข้า การย้อนการนำเข้า และการเปลี่ยน Vaccine Rules ของปีปัจจุบันหรือปีถัดไปเขียนสรุปใน transaction ของตัวเอง
  - `GET /api/dashboard-summaries?fiscal_years=2568,2569&period=all` ใช้ทั้งหน้า `/dashboard` (ปีเดียว) และหน้าเปรียบเทียบ (หลายปี) `period` เป็น `all` (ค่าเริ่มต้น) หรือไตรมาส `1`–`4` ตอบไม่เกินหนึ่งสรุปต่อกลุ่มอายุและปี กลุ่มอายุที่ไม่มีสรุปไม่อยู่ในคำตอบ ปีหรือ `period` ที่ไม่ถูกต้องได้ `400` (`INVALID_SUMMARIES_REQUEST`)
  - `GET /api/dashboard-summaries/years` ตอบปีที่มีสรุปทั้งปีของแต่ละกลุ่มอายุ เรียงเก่าไปใหม่ ไม่มีข้อมูลรายหน่วยบริการจึงไม่ตรวจ Session
  - `POST /api/dashboard-summaries/:fiscalYear/regenerate` คือ Summary Regeneration ([`CONTEXT.md`](../CONTEXT.md) §45) เฉพาะ `admin` และ `superadmin` ไม่อ่าน body คำนวณทั้ง 4 กลุ่มอายุใหม่และเขียนพร้อมเหตุการณ์ `regenerate_dashboard_summaries` ใน transaction เดียว ส่งซ้ำได้อย่างปลอดภัย ตอบ `{ "fiscal_year", "age_groups", "computed_at" }` โดย `age_groups` คือกลุ่มอายุที่มีสรุปแล้ว กลุ่มอื่นไม่มี Active Record และสรุปเดิมถูกลบ ปีที่ไม่ถูกต้องได้ `400` (`INVALID_SUMMARIES_REQUEST`)
  - Cron Trigger ของ Worker (`cloudflare.config.ts`) เรียก `src/worker/dailySummaries.ts` ทุกวันเวลา 17:10 UTC คือ 00:10 น. ตามเวลาไทย ทำ Summary Regeneration เดียวกันให้ปีงบประมาณปัจจุบันปีเดียว (Issue #291) สำเร็จแล้วไม่เขียน Audit Log ล้มเหลวเขียน `regenerate_dashboard_summaries` ของ `SYSTEM` (`{"status":"failure","fiscal_year"}`) โดยไม่มีข้อมูลรายบุคคล สาเหตุอยู่ใน log ของ Worker
- **Secrets:** `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `HDC_ZIP_PASSWORD` และ `FIRST_SUPERADMIN_EMAIL` เป็น Worker secret ([`deployment.md`](deployment.md)) ในเครื่องอยู่ใน `.dev.vars` ห้าม hardcode และห้าม commit ไฟล์นี้
- **superadmin คนแรก:** ถ้าตาราง `users` ว่าง บัญชี Google ที่อีเมลยืนยันแล้วและตรงกับ `FIRST_SUPERADMIN_EMAIL` จะเป็น `superadmin` สถานะ `approved` สังกัด `00588` ตอนเข้าสู่ระบบ production ไม่มีค่านี้ เพราะผู้ใช้มาจากการย้ายข้อมูล
- **คำขอที่เปลี่ยนข้อมูล:** ทุกคำขอที่ไม่ใช่ `GET`/`HEAD`/`OPTIONS` ต้องมี `Origin` ตรงกับ origin ของแอปทุกตัวอักษร ไม่เช่นนั้นตอบ `403`
- **Content Security Policy:** หน้าเว็บใช้ `public/_headers` ให้ script มาจาก origin ของแอปเท่านั้น ไม่มี inline และไม่มี `eval` และเรียกได้เฉพาะ origin ของแอป คำตอบของ `/api/*` ตั้ง header ใน `src/worker/protections.ts` และเป็น `Cache-Control: no-store` เสมอ
- **Rate limit:** การเข้าสู่ระบบ 20 คำขอต่อนาทีต่อ IP (หนึ่งครั้งใช้สองคำขอ)
- **IP และ User-Agent ใน Audit Log:** Worker อ่านจากคำขอเอง ไม่รับจาก browser
- **REST API ([ADR-0018](adr/0018-rest-api.md)):** `GET` อ่าน method อื่นเปลี่ยนข้อมูล ใช้ HTTP status จริง ข้อผิดพลาดเป็น `{ "error": { "code", "message" } }` `401` แปลว่า Session End ([`CONTEXT.md`](../CONTEXT.md) §51) อย่างเดียว ส่วนการไม่ได้รับคำตอบจาก Worker (เครือข่ายขัดข้อง คำตอบขาด หรือไม่ใช่ JSON ของ Worker) เป็น Lost Response (§50) ไม่ใช่ Session End
- **Facility Breakdown เฉพาะผู้เข้าสู่ระบบ (Issue #200):** `GET /api/dashboard-summaries` ตอบผู้ที่ไม่มี Session เฉพาะฟิลด์ที่ `districtSummarySchema` (`src/shared/dashboardSummaries.ts`) ระบุว่าเป็นสาธารณะ ฟิลด์อื่นรวมถึง `facilityBreakdownV1/V2` ไม่ออกจาก Worker ผู้ที่มี Session ได้ทุกหน่วยบริการไม่ว่า Role ใด และ Session ที่ใช้ไม่ได้ได้ `401` (Session End, [`CONTEXT.md`](../CONTEXT.md) §51) โดยไม่มีสรุป ฝั่ง browser ล้าง query cache เมื่อสถานะเข้าสู่ระบบเปลี่ยน รายละเอียดและเหตุผลอยู่ใน [ADR-0014](adr/0014-facility-breakdown-is-not-public.md)

- **อ่าน HDC OpenData (Issue #253):** `GET /api/opendata/:fiscalYear/:table` ตอบ `{ "records": [...] }` คือแถวของอำเภอจาก `opendata_cache` ([`schema.md`](schema.md)) ตามที่ MOPH ส่งมา เป็น public เพราะเป็นข้อมูลรวมที่กระทรวงเผยแพร่เอง ([ADR-0014](adr/0014-facility-breakdown-is-not-public.md)) ผู้เรียกคือแผง HDC บน `/dashboard` ([`features.md`](features.md) §3.5) `table` คือ `s_epi1`, `s_epi2`, `s_epi3`, `s_epi5` หรือ `s_epi_complete` ชุดข้อมูลหรือปีที่ระบบไม่รู้จัก (ไม่อยู่ใน `GET /api/fiscal-years`) ได้ `400` (`INVALID_OPENDATA_REQUEST`) ยังไม่มีข้อมูลตอบรายการว่าง คำขออ่านนี้ไม่ทำให้เกิดคำขอไป MOPH ไม่ว่ากรณีใด และ browser ไม่ติดต่อ MOPH เอง
- **ซิงค์ HDC OpenData ([ADR-0004](adr/0004-rate-limit-safe-moph-opendata-sync.md)):** Cron Trigger ของ Worker (`cloudflare.config.ts`) เรียก `src/worker/openDataSync.ts` ทุกวันเวลา 19:00 UTC คือ 02:00 น. ตามเวลาไทย
  - ขอทีละชุดข้อมูลของทุกปีงบประมาณที่ระบบรู้จัก ปีใหม่ก่อน เว้น 2 วินาทีระหว่างชุด ลองซ้ำเฉพาะ `429` และ `5xx` รวมไม่เกิน 3 ครั้ง (รอ 5 แล้ว 10 วินาที) แต่ละคำขอรอไม่เกิน 30 วินาที และระบุชื่อระบบใน User-Agent
  - ชุดที่ดึงได้แทนที่แถวเดิมของชุดนั้นทั้งหมด พร้อมเหตุการณ์ `sync_opendata` หนึ่งรายการใน transaction เดียว ชุดที่ดึงไม่ได้คงแถวเดิมไว้ คำตอบ `2xx` ที่ไม่ใช่ JSON ตามสัญญา หรือแจ้งความผิดพลาดใน body ถือว่าดึงไม่ได้
  - Audit Log บอก `status` (`success`, `partial_success`, `upstream_failure` หรือ `commit_failure`) จำนวน และประเภทความล้มเหลวของแต่ละชุด ไม่คัดลอกคำตอบของ MOPH
  - Cloudflare ให้เวลาแต่ละรอบ 15 นาที เมื่อผ่านไป 12 นาทีจะไม่เริ่มชุดใหม่ และบันทึกชุดที่เหลือเป็น `not_attempted` ซิงค์ได้ทีละรอบ (ตาราง `opendata_sync`)
- **สั่งซิงค์ HDC OpenData ทันที (Issue #254):** เฉพาะ `superadmin` Role อื่นได้ `403` ปุ่มอยู่ในแท็บประวัติการใช้งานของ `/admin`
  - `POST /api/opendata/sync` ไม่อ่าน body เริ่มซิงค์แบบเดียวกับรอบประจำวันแล้วตอบ `202` `{ "sync_id" }` ทันทีโดยไม่รอผล มีรอบใดทำงานอยู่ได้ `409` (`OPENDATA_SYNC_RUNNING`) สั่งครั้งก่อนไม่ถึง 5 นาที (นับรวมทั้งระบบ ไม่นับรอบประจำวัน) ได้ `429` (`OPENDATA_SYNC_TOO_SOON`) พร้อม `Retry-After` คำขอที่ถูกปฏิเสธไม่เขียน Audit Log
  - `GET /api/opendata/sync` ตอบ `running`, `last` (ผลและจำนวนของรอบล่าสุด ไม่ว่ารอบประจำวันหรือสั่งเอง) และ `unfinished_start` (เวลาที่สั่งครั้งล่าสุด ถ้าไม่ทำงานแล้วและยังไม่มีรอบใดจบหลังจากนั้น) หน้าเว็บถามซ้ำทุก 3 วินาทีขณะซิงค์
  - การซิงค์ใช้เวลาหลายนาที แต่ Cloudflare หยุดงานของคำขอไม่นานหลัง browser หลุด จึงให้ alarm ของ Durable Object `ManualOpenDataSync` ทำแทน Durable Object นี้เก็บเพียงว่ารอบใดและใครสั่ง ข้อมูลของระบบอยู่ใน D1 ทั้งหมด คำขอจองสิทธิ์ใน `opendata_sync` ไว้ 1 นาที และ alarm ต่อเป็น 15 นาทีเมื่อเริ่มงานจริง งานที่ส่งต่อไม่สำเร็จจึงไม่กั้นรอบอื่นนาน alarm ที่ถูกเรียกซ้ำไม่ซิงค์อีกถ้ารอบนั้นมีผลบันทึกแล้ว ส่วน token สำหรับ deploy ไม่ต้องมีสิทธิ์เพิ่ม
  - Audit Log มีสองเหตุการณ์ในชื่อผู้สั่ง: `start_opendata_sync` ใน transaction เดียวกับที่รอบได้สิทธิ์ทำงาน และ `sync_opendata` (`source` เป็น `manual`) เมื่อจบ

- **สำรองฐานข้อมูลรายสัปดาห์ (Issue #255):** Cron Trigger ใน production (`cloudflare.config.ts`) เรียก `src/worker/backup.ts` ทุกวันอาทิตย์เวลา 03:00 น. ตามเวลาไทย เขียนทุกตารางเป็นไฟล์ SQL บีบอัด (`weekly/<วันที่>.sql.gz`) ลง R2 bucket ส่วนตัว `epi-coverage-production-backups` เก็บ 12 ไฟล์ล่าสุด เพราะ D1 Time Travel ย้อนได้เพียง 30 วัน staging ไม่มี bucket และไม่สำรอง
  - อ่าน D1 หลายคำสั่งแล้วบีบอัดไปพร้อมกัน เพื่อไม่ให้เกินหน่วยความจำของ Worker ถ้ามีเหตุการณ์ใหม่ใน Audit Log ระหว่างอ่าน แปลว่าข้อมูลอาจเปลี่ยน จึงทิ้งแล้วเริ่มใหม่ รวมไม่เกิน 3 ครั้ง ไฟล์จึงไม่มีการนำเข้าเพียงครึ่งเดียว
  - ลบไฟล์เก่าหลังเขียนไฟล์ใหม่สำเร็จแล้วเท่านั้น และเขียน Audit Log `backup_database` หนึ่งรายการทั้งเมื่อสำเร็จ (ชื่อไฟล์และจำนวนแถวของแต่ละตาราง) และเมื่อล้มเหลว (ขั้นตอนที่ล้มเหลว) โดยไม่มีข้อมูลรายบุคคล
  - bucket มีข้อมูลรายบุคคล ห้ามเปิดสาธารณะ ไม่มี route ใดอ่านไฟล์สำรอง วิธีกู้คืนอยู่ใน [`deployment.md`](deployment.md#restore-a-backup)
  - `GET /api/backup-status` (Issue #302) เฉพาะ `superadmin` Role อื่นได้ `403` ตอบ `state` จาก Audit Log `backup_database` โดยไม่อ่าน bucket: `ok`, `failed` (รอบล่าสุดล้มเหลว พร้อม `step` และ `failed_at`), `overdue` (ไม่มีไฟล์สำรองใหม่เกิน 8 วัน คือหนึ่งรอบกับอีกหนึ่งวัน), `waiting` (ยังไม่เคยมีรอบใด และ migration แรกของฐานข้อมูลยังไม่เกิน 8 วัน) หรือ `none` (environment ที่ไม่สำรอง) พร้อม `last_backup` คือเวลาของไฟล์ล่าสุดที่ใช้ได้ ซึ่งนับรอบที่ล้มเหลวตอนลบไฟล์เก่าด้วย ถ้ารอบล่าสุดล้มเหลวเกิน 8 วันแล้วและไม่มีรอบใหม่ ตอบ `overdue`

### 3.2 ประสิทธิภาพ (Performance & Scalability)

- **Batch Processing:**
  - การเขียนที่ต้องสำเร็จพร้อมกันอยู่ใน D1 `batch()` เดียว ซึ่งเป็นหนึ่ง transaction
  - ขีดจำกัดของ D1 ที่มีผลต่อการออกแบบ: 100 คอลัมน์ต่อตาราง 100 bound parameter ต่อ query และ 2 MB ต่อหนึ่งค่า
- **Data Formatting:**
  - การจัดการข้อมูลประเภท "รหัสสถานบริการ" (`hoscode`, `bcg_hospcode`, ฯลฯ) ที่มีเลข 0 นำหน้า
  - แปลงเป็น String ทันทีที่อ่านจากไฟล์ (`src/shared/import/`) ก่อนตรวจหรือเขียน
  - D1 เก็บเป็น `TEXT` ในตาราง `STRICT` ([`schema.md`](schema.md))

### 3.3 โครงสร้างโค้ด (Code Structure)

- นำหลักการ **Feature-Sliced Design (FSD)** มาใช้ในการจัดโครงสร้างโปรเจกต์ React (`src/client/app/`, `pages/`, `widgets/`, `features/`, `shared/`):
  - `src/client/features/auth` (หน้าเข้าสู่ระบบ หน้าลงทะเบียนครั้งแรก และหน้ารออนุมัติ)
  - `src/client/features/vaccine-1yr` (EPI Tracking วัคซีน 1 ปี — มุมมองที่ 1 และ 2)
  - `src/client/features/vaccine-2yr` (EPI Tracking วัคซีน 2 ปี — มุมมองที่ 1 และ 2)
  - `src/client/features/vaccine-3yr` (EPI Tracking วัคซีน 3 ปี — มุมมองที่ 1 และ 2)
  - `src/client/features/vaccine-5yr` (EPI Tracking วัคซีน 5 ปี — มุมมองที่ 1 และ 2)
  - `src/client/features/upload` (จัดการการนำเข้าไฟล์ Excel/JSON, Import Preflight, Batch Sync และ Import Undo)
  - `src/client/features/admin` (จัดการผู้ใช้, หน่วยบริการ, Vaccine Rules Engine และ Audit Logs)
- ขอบเขตเลเยอร์ FSD ดังกล่าวช่วยแยกความรับผิดชอบของแต่ละกลุ่มอายุและงานระบบอย่างเป็นระเบียบโดยไม่ import โค้ดของ Worker (`src/worker/`)
