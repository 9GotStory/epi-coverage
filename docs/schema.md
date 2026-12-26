# Database Schema (Cloudflare D1)

D1 เป็นที่เก็บข้อมูลเพียงที่เดียวของระบบ ([ADR-0016](adr/0016-cloudflare-workers-and-d1-platform.md)) staging และ production มีฐานข้อมูลของตัวเอง โครงสร้างเปลี่ยนด้วยไฟล์ SQL ที่มีหมายเลขใน `migrations/` เท่านั้น เอกสารนี้อธิบายความหมายของแต่ละตาราง

ข้อตกลงที่ใช้กับทุกตาราง:

- รหัส (`hoscode`, `*_hospcode`, `*_input_hosp`, `pid`, `cid` และอื่น ๆ) เป็น Text คงเลข 0 นำหน้า ไม่แปลงเป็นตัวเลขไม่ว่าชั้นใด ทุกตารางเป็น `STRICT` ฐานข้อมูลจึงเก็บค่าตามชนิดของคอลัมน์เท่านั้น
- วันปฏิทินเป็น Text `YYYY-MM-DD` ปี ค.ศ. เวลาเป็น Text ISO 8601 UTC
- ค่าจริง/เท็จเป็น Integer 0 หรือ 1 รายการและ object เป็น Text ที่เป็น JSON
- Fiscal Year เป็น Integer ปี พ.ศ.

## 1. `users` (จัดการผู้ใช้งาน)

ตาราง `users` (`migrations/0002_create_users_sessions_audit_logs.sql`) `role` และ `status` ไม่มี CHECK เพราะค่านอกเซตต้องยังอ่านและแก้ได้ (`features.md` §1)

| Column       | Type | Description                                                                                                            |
| :----------- | :--- | :--------------------------------------------------------------------------------------------------------------------- |
| `id`         | Text | รหัสอ้างอิงผู้ใช้ (UUID, Primary Key) เซิร์ฟเวอร์สร้างตอนลงทะเบียน ไม่รับจาก client เซสชันอ้างถึงผู้ใช้ด้วยค่านี้ จึงต้องไม่ซ้ำกัน                 |
| `google_id`  | Text | รหัสผู้ใช้จาก Google (`sub`) เซิร์ฟเวอร์อ่านจาก Google ด้วย token ที่ออกให้แอปนี้ ไม่รับจาก client ป้องกันการปลอมแปลงอีเมล หนึ่งค่ามีได้หนึ่งแถว |
| `email`      | Text | อีเมลผู้ใช้ ตามที่ Google รายงานตอนลงทะเบียน                                                                                  |
| `name`       | Text | ชื่อ-นามสกุล ตามที่ Google รายงานตอนลงทะเบียน                                                                                |
| `hoscode`    | Text | รหัสสถานบริการที่สังกัด (เช่น 06422) หากเป็น `00588` (สสอ.สอง) จะเห็นข้อมูลทั้งหมด                                                  |
| `role`       | Text | สิทธิ์ผู้ใช้ (`user`, `admin`, `superadmin`)                                                                                 |
| `status`     | Text | สถานะการอนุมัติ (`pending`, `approved`, `rejected`)                                                                       |
| `created_at` | Text | วันที่สมัคร (เวลาของเซิร์ฟเวอร์)                                                                                              |
| `last_login` | Text | วันเวลาที่ล็อกอินล่าสุด `NULL` คือยังไม่เคย                                                                                      |

## 2. ข้อมูลรายบุคคล

ไฟล์นำเข้าของแต่ละกลุ่มอายุมีคอลัมน์ตามตารางนี้ รายการทั้งหมดและลำดับในไฟล์ส่งออกอยู่ที่ `hdcSourceFields` (`src/shared/vaccine/hdcSourceFields.ts`) mapping ที่ยืนยันกับเจ้าของข้อมูลแล้วอยู่ใน [HDC column upgrade](hdc-column-upgrade.md)

| Column                                                 | กลุ่มอายุ    | Description                                                                                           |
| :----------------------------------------------------- | :-------- | :---------------------------------------------------------------------------------------------------- |
| `hoscode`, `hosname`                                   | ทุกกลุ่ม     | รหัสและชื่อหน่วยบริการที่ดูแลเด็ก ไม่ใช่หน่วยที่ฉีด                                                                  |
| `pid`                                                  | ทุกกลุ่ม     | รหัสบุคคลจากฐานข้อมูล HDC/JHCIS                                                                           |
| `cid`                                                  | ทุกกลุ่ม     | CID ต้นทาง อาจมี `*` ปิดบังและซ้ำกัน ห้ามใช้ CID ที่ปิดบังจับคู่บุคคล                                                 |
| `name`, `lname`                                        | ทุกกลุ่ม     | ชื่อและนามสกุล (Masked)                                                                                  |
| `sex`, `birth`, `check_vhid`                           | ทุกกลุ่ม     | เพศ วันเกิด และรหัสหมู่บ้าน เป็นส่วนหนึ่งของ Record Identity                                                    |
| `bcg_date`, `hbv1_date`–`hbv4_date`                    | ทุกกลุ่ม     | BCG และ HBV 1–4                                                                                       |
| `dtp1_date`–`dtp3_date`, `hib1_date`–`hib3_date`       | ทุกกลุ่ม     | DTP 1–3 และ Hib 1–3                                                                                   |
| `ipv1_date`, `ipv2_date`, `opv1_date`–`opv3_date`      | ทุกกลุ่ม     | IPV 1–2 และ OPV 1–3                                                                                   |
| `mmr1_date`, `pcv1_date`–`pcv3_date`                   | ทุกกลุ่ม     | MMR 1 และ PCV 1–3                                                                                     |
| `rv21_date`, `rv22_date`, `rv31_date`–`rv33_date`      | ทุกกลุ่ม     | Rota ชนิด 2 เข็ม (`rv21`, `rv22`) หรือชนิด 3 เข็ม (`rv31`–`rv33`)                                          |
| `dtp4_date`, `opv4_date`, `mmr2_date`                  | 2, 3, 5 ปี | DTP 4, OPV 4 และ MMR 2                                                                                |
| `je1_date`, `je2_date`, `j11_date`                     | 2, 3, 5 ปี | JE 1–2 และ LAJE 1                                                                                     |
| `je3_date`, `j12_date`                                 | 3, 5 ปี    | JE 3 (ไฟล์ HDC ยังไม่เคยมีคอลัมน์นี้ แต่ระบบรับได้) และ LAJE 2                                                   |
| `dtp5_date`, `opv5_date`, `pcv4_date`                  | 5 ปี       | DTP 5, OPV 5 และ PCV 4                                                                                |
| `*_hospcode`, `*_input_hosp`                           | ตามเข็ม    | รหัสหน่วยที่ฉีดและหน่วยที่บันทึก ทุก `*_date` มีทั้งคู่                                                               |
| `result`                                               | ทุกกลุ่ม     | ผลจาก HDC แสดงประกอบเท่านั้น ([ADR-0006](adr/0006-vaccine-rules-sheet-is-staff-owned-primary-source.md)) |
| `addr`, `check_typearea`, `nation`, `discharge`, `g_*` | ทุกกลุ่ม     | ที่อยู่ ประเภทพื้นที่ สัญชาติ สถานะจำหน่าย และกลุ่มวัคซีนของ HDC                                                     |

### 2.1 `epi_records` (ข้อมูลรายบุคคลทุกกลุ่มอายุ)

ตาราง (`migrations/0006_create_epi_records.sql`, [ADR-0019](adr/0019-epi-records-in-one-table-with-a-json-column.md)) หนึ่งแถวต่อหนึ่ง Individual EPI Record ([`CONTEXT.md`](../CONTEXT.md) §2) หน้า 1, 2, 3 และ 5 ปีอ่านจากตารางนี้ และการนำเข้าเขียนลงตารางนี้ (§2.2) ฐานข้อมูลปฏิเสธค่าที่ไม่ตรงตารางนี้ ยกเว้นสิ่งที่อยู่ใน `fields` ผู้เขียนต้องตรวจเองก่อนเขียนว่าเป็นคอลัมน์ที่รู้จักและทุกค่าเป็นข้อความ เพราะค่าเดียวที่ไม่ใช่ข้อความทำให้หน้าเว็บไม่รับคำตอบทั้งชุด

| Column                            | Type    | Description                                                                                              |
| :-------------------------------- | :------ | :------------------------------------------------------------------------------------------------------- |
| `id`                              | Integer | ลำดับที่เพิ่ม หน้าจอแสดงตามลำดับนี้ (Primary Key)                                                                 |
| `age_group`                       | Text    | `1yr`, `2yr`, `3yr`, `5yr`                                                                               |
| `fiscal_year`                     | Integer | ปีงบประมาณ พ.ศ. 2500–2999                                                                                 |
| `hoscode`                         | Text    | รหัสหน่วยบริการที่ดูแล ตัวเลข 5 หลัก คงเลข 0 นำหน้า                                                               |
| `pid`, `cid`, `sex`, `check_vhid` | Text    | ส่วนของ Record Identity (§3 ใน `CONTEXT.md`) ว่างได้ (`''`) แต่ถ้าไม่มี `pid` ต้องมี `cid` ที่เป็นตัวเลขล้วน ไม่ใช่ที่ปิดบัง |
| `birth`                           | Text    | วันเกิดที่มีจริง `YYYY-MM-DD`                                                                                  |
| `fields`                          | Text    | JSON object ของทุกคอลัมน์ต้นทางอื่น (`hdcSourceFields`) ทุกค่าเป็นข้อความ รหัสและวันที่ไม่ถูกแปลงเป็นตัวเลข                |
| `is_active`                       | Integer | 0 หรือ 1 เฉพาะ 1 เป็น Active Record                                                                        |
| `batch_id`, `last_seen_batch`     | Text    | Batch ที่เขียนแถวนี้ และ Batch ล่าสุดที่มีเด็กคนนี้                                                                   |
| `deactivated_by_batch`            | Text    | Batch ของ Full-File Sync ที่ปิดสถานะแถวนี้ `NULL` คือไม่มี แถวที่เปิดใช้งานต้องเป็น `NULL`                             |

- **Record Identity ไม่ซ้ำ:** กลุ่มอายุ ปีงบประมาณ `hoscode`, `pid`, `sex`, `birth`, `check_vhid` รวมกันมีได้แถวเดียว ไม่ว่าจะเปิดใช้งานหรือไม่ `cid` นับเฉพาะแถวที่ไม่มี `pid`
- **key ใน `fields` คือหลักฐานว่าไฟล์มีคอลัมน์นั้น** มี key แต่ค่าเป็น `''` คือไฟล์มีคอลัมน์แต่ช่องว่าง ไม่มี key คือไม่เคยมีไฟล์ใดมีคอลัมน์นี้ กฎที่ใช้คอลัมน์นั้นจึงประเมินไม่ได้

### 2.2 `import_batches` (ชุดนำเข้า)

ตาราง (`migrations/0007_create_import_batches.sql`, `0008_add_import_undone_at.sql`, [ADR-0020](adr/0020-import-and-import-undo-are-one-transaction.md)) หนึ่งแถวต่อหนึ่ง Batch ([`CONTEXT.md`](../CONTEXT.md) §28) เขียนพร้อมข้อมูลเด็กและ audit ใน transaction เดียว จึงไม่มีสถานะและไม่มีชุดที่ค้าง ไม่มีข้อมูลรายบุคคล

| Column                               | Type    | Description                                                                                   |
| :----------------------------------- | :------ | :-------------------------------------------------------------------------------------------- |
| `batch_id`                           | Text    | UUID ที่ browser สร้างเป็นรหัสอ้างอิงของการยืนยัน ส่งซ้ำแล้วได้แถวเดิม (Primary Key)                        |
| `age_group`, `fiscal_year`           | —       | เหมือน §2.1                                                                                    |
| `sequence`                           | Integer | ลำดับ 1, 2, 3… ภายในกลุ่มอายุและปี ห้ามซ้ำและห้ามว่าง ชุดที่มาจาก Stale Preflight ไม่ได้ลำดับ จึงเขียนไม่ได้ทั้งชุด |
| `mode`                               | Text    | `merge` (ค่าเริ่มต้น) หรือ `sync` (Full-File Sync)                                                 |
| `fingerprint`                        | Text    | SHA-256 ของไฟล์ ชื่อไฟล์ ปี กลุ่มอายุ โหมด และ `id` ผู้นำเข้า                                            |
| `hoscodes`                           | Text    | JSON array ของรหัสหน่วยบริการในไฟล์                                                               |
| `inserted`, `updated`, `deactivated` | Integer | จำนวนรายการที่เพิ่ม อัปเดต และปิดสถานะ                                                              |
| `imported_by`                        | Text    | อีเมลผู้นำเข้า ณ เวลานั้น                                                                           |
| `imported_at`                        | Text    | เวลาเดียวกับ `timestamp` ของเหตุการณ์ `cleanup_epi_data` ของชุดนี้                                   |
| `undone_at`                          | Text    | เวลาที่ Import Undo ย้อนชุดนี้ เวลาเดียวกับเหตุการณ์ `undo_epi_import` `NULL` คือไม่ถูกย้อน                 |

ชุดที่ย้ายมาจากระบบเดิม ([`deployment.md`](deployment.md#move-the-data-from-google-sheets)) มี `fingerprint` ว่าง (`''`) เพราะระบบเดิมไม่มี fingerprint ของทั้งไฟล์

### 2.3 `legacy_import_receipts` (ประวัติที่ไม่ใช่ Batch)

ตาราง (`migrations/0012_create_legacy_import_receipts.sql`) เก็บบันทึกการนำเข้าของระบบเดิมที่ลง `import_batches` ไม่ได้ เป็นประวัติเท่านั้น: การอัปโหลดที่ค้างที่ `uploading`, Preflight ที่ไม่เคยยืนยัน และชุดที่เสร็จแล้วแต่ไม่ได้บันทึกจำนวนที่เพิ่ม อัปเดต หรือปิดสถานะ (ไม่สร้างตัวเลขย้อนหลัง) ทุกคอลัมน์เป็น Text และคงค่าเดิมทุกช่อง ผู้เขียนมีที่เดียวคือการย้ายข้อมูล (Issue #257) แอปไม่อ่านตารางนี้ และไม่นับเป็น Batch

## 3. `opendata_cache` (ข้อมูลรวม HDC OpenData)

ตาราง (`migrations/0010_create_opendata_cache.sql`) หนึ่งแถวต่อหนึ่งรายการของ MOPH เฉพาะอำเภอสอง (`areacode` ขึ้นต้น `5406`) เป็นข้อมูลรวม ไม่ใช่ข้อมูลรายบุคคล ([ADR-0002](adr/0002-separate-individual-and-aggregate-epi-data.md)) ผู้เขียนมีที่เดียวคือการซิงค์ ทั้งรอบประจำวันและรอบที่ superadmin สั่ง ([`spec.md`](spec.md) §3.1)

| Column        | Type        | Description                                                                           |
| :------------ | :---------- | :------------------------------------------------------------------------------------ |
| `id`          | Integer     | ลำดับตามคำตอบของ MOPH (Primary Key)                                                    |
| `table_name`  | Text        | `s_epi1`, `s_epi2`, `s_epi3`, `s_epi5`, `s_epi_complete`                              |
| `fiscal_year` | Integer     | ปีงบประมาณ พ.ศ. 2500–2999 ที่ขอ                                                          |
| `hospcode`    | Text        | รหัสหน่วยบริการตามที่ MOPH ส่งมา คงเลข 0 นำหน้า ว่างได้ (`''`) สำหรับแถวระดับพื้นที่                 |
| `areacode`    | Text        | รหัสพื้นที่                                                                                |
| `raw_json`    | Text (JSON) | รายการของ MOPH ทั้งรายการ                                                               |
| `sync_id`     | Text        | รอบซิงค์ที่เขียนแถวนี้ ตรงกับ `log_id` ของเหตุการณ์ `sync_opendata` `NULL` คือแถวที่ย้ายมาและไม่ทราบ |
| `updated_at`  | Text        | เวลาที่เขียนแถวนี้ `NULL` คือไม่ทราบ ห้ามสร้างค่าย้อนหลัง                                         |

## 4. `opendata_sync` (รอบซิงค์ที่กำลังทำงาน)

ตาราง (`migrations/0010_create_opendata_cache.sql`) มีได้หนึ่งแถว คือรอบซิงค์ที่กำลังทำงาน (`sync_id`) และเวลาที่หมดสิทธิ์ (`expires_at`) รอบที่ถูกตัดกลางคันจึงไม่กั้นรอบถัดไป

## 5. `facilities` (หน่วยบริการ)

ตาราง (`migrations/0001_create_facilities.sql`)

| Column      | Type    | Description                |
| :---------- | :------ | :------------------------- |
| `hoscode`   | Text    | รหัสสถานบริการ (Primary Key) |
| `hosname`   | Text    | ชื่อสถานบริการ                |
| `is_active` | Integer | 1 เปิดใช้งาน 0 ปิดใช้งาน       |

## 6. `audit_logs` (บันทึกการทำงาน)

ตาราง (`migrations/0002_create_users_sessions_audit_logs.sql`, `0006_create_epi_records.sql`) หน้า Audit Log อ่านจากตารางนี้ Worker ไม่เขียนข้อมูลรายบุคคลลง `details`

| Column                     | Type | Description                                                                      |
| :------------------------- | :--- | :------------------------------------------------------------------------------- |
| `log_id`                   | Text | รหัสอ้างอิง (UUID, Primary Key)                                                     |
| `user_id`                  | Text | `users.id` ของผู้กระทำ หรือ `SYSTEM` ไม่มี foreign key เพราะเหตุการณ์ต้องอยู่แม้ไม่มีผู้ใช้นั้นแล้ว |
| `email`                    | Text | อีเมลผู้กระทำ ณ เวลานั้น หรือ `Cron` เมื่อเป็นระบบ                                        |
| `action`                   | Text | การกระทำ ตามรายการด้านล่าง                                                         |
| `details`                  | Text | รายละเอียด การนำเข้าบอก Batch ขอบเขต จำนวน รหัสหน่วยบริการ และตัวเลขที่พิมพ์ยืนยัน           |
| `timestamp`                | Text | เวลาที่กระทำ แถวที่ย้ายมาจากระบบเดิมคงเวลาเดิมทุกตัวอักษร จึงอาจไม่เรียงตามเวลา               |
| `ip_address`, `user_agent` | Text | Worker อ่านจากคำขอเอง `NULL` เมื่อไม่มีคำขอหรือไม่ทราบ                                  |
| `age_group`, `fiscal_year` | —    | เหมือน §2.1 เหตุการณ์ `cleanup_epi_data` ต้องระบุทั้งสองช่อง เหตุการณ์อื่นเป็น `NULL`         |

As-of Date ([`CONTEXT.md`](../CONTEXT.md) §31) คือเวลาของเหตุการณ์ `cleanup_epi_data` ล่าสุดของกลุ่มอายุและปีนั้น เหตุการณ์ที่ไม่ระบุสองช่องนี้จะไม่ถูกนับ เช่นแถวที่ย้ายมาแล้วหาขอบเขตไม่ได้

Worker เขียน `action` ต่อไปนี้ ชื่ออื่นที่พบเป็นประวัติจากระบบเดิม:

- บัญชี: `login`, `login_refused`, `create_user` (การลงทะเบียน และ superadmin คนแรก), `update_user_status`, `update_user_facility`
- สถานบริการ: `add_facility`, `update_facility`
- Vaccine Rules: `seed_vaccine_rules`, `clone_vaccine_rules`, `batch_save_rules` (§9)
- การนำเข้าและสรุป: `cleanup_epi_data` (การนำเข้า), `undo_epi_import` (การย้อนการนำเข้า), `regenerate_dashboard_summaries` (Summary Regeneration ที่ผู้ดูแลสั่ง หรือรอบประจำวันที่ล้มเหลว ซึ่งเป็นของ `SYSTEM` รอบประจำวันที่สำเร็จไม่มีเหตุการณ์)
- ระบบ: `sync_opendata` (ผลการซิงค์ HDC OpenData รอบประจำวันเป็นของ `SYSTEM` รอบที่สั่งเองเป็นของผู้สั่ง), `start_opendata_sync` (superadmin สั่งซิงค์), `backup_database` (ผลการสำรองฐานข้อมูลรายสัปดาห์ เป็นของ `SYSTEM`)

## 7. `coverage_goals` (เป้าหมายร้อยละ)

ตาราง (`migrations/0004_create_coverage_goals.sql`) เก็บ Coverage Goal ([`CONTEXT.md`](../CONTEXT.md) §55) หนึ่งแถวต่อหนึ่งเป้าหมาย ไม่มีหน้าจอสำหรับแก้ไข เจ้าหน้าที่แก้ในฐานข้อมูลโดยตรง ฐานข้อมูลจึงเป็นผู้ปฏิเสธค่าที่ผิด และไม่ยอมให้มีสองแถวของขอบเขตเดียวกัน ลำดับการเลือกใช้ดู [`features.md`](features.md) §3.5

| Column          | Type    | Description                                             |
| :-------------- | :------ | :------------------------------------------------------ |
| `fiscal_year`   | Integer | ปีงบประมาณ พ.ศ. 2500–2999 ว่างคือใช้ทุกปีที่ไม่มีเป้าหมายของตัวเอง  |
| `quarter`       | Integer | ไตรมาส 1–4 มุมมองทั้งปีใช้ไตรมาส 4                           |
| `view`          | Integer | 1 หรือ 2 ว่างคือไม่เจาะจงมุมมอง ระบุพร้อม `vaccine_group` ไม่ได้ |
| `vaccine_group` | Text    | กลุ่มวัคซีน ว่างคือไม่เจาะจงวัคซีน เทียบแบบตรงตัวพิมพ์               |
| `percent`       | Real    | ร้อยละ 0–100 ต้องมีเสมอ                                    |
| `description`   | Text    | คำอธิบายสำหรับผู้แก้ ว่างได้                                   |

## 8. `sessions` (จัดการเซสชันการเข้าสู่ระบบ)

ตาราง (`migrations/0002_create_users_sessions_audit_logs.sql`, [ADR-0017](adr/0017-google-sign-in-and-cookie-session.md))

| Column       | Type | Description                                                  |
| :----------- | :--- | :----------------------------------------------------------- |
| `id_hash`    | Text | SHA-256 hex ของรหัสเซสชันใน cookie (Primary Key) รหัสจริงไม่ถูกเก็บ |
| `user_id`    | Text | รหัสผู้ใช้ (Foreign Key ไปที่ `users.id`)                          |
| `created_at` | Text | เวลาที่เข้าสู่ระบบ (ISO 8601 UTC)                                 |
| `expires_at` | Text | 24 ชั่วโมงหลัง `created_at` แถวที่หมดอายุถูกลบเมื่อมีคนเข้าสู่ระบบครั้งถัดไป |

ไม่มีคอลัมน์ใดเก็บ Google token หรือ digest ของ token IP และ User-Agent ของการเข้าสู่ระบบอยู่ใน `audit_logs`

ข้อยกเว้น: ผู้ใช้จำลองจาก `pnpm session` (เฉพาะ local และ staging) มี `id` และ `google_id` เป็น `synthetic-<role>-<hoscode>` และเซสชันมีอายุ 1 ชั่วโมง ([`deployment.md`](deployment.md#sign-in-without-a-google-account))

### 8.1 `registrations` (การลงทะเบียนที่ยังไม่ได้เลือกสถานบริการ)

ตาราง (`migrations/0003_create_registrations.sql`) เก็บตัวตนที่ Google ยืนยันแล้วระหว่างรอผู้ลงทะเบียนเลือกสถานบริการ ([`spec.md`](spec.md) §3.1) ไม่ใช่บัญชีผู้ใช้

| Column          | Type | Description                                                                                              |
| :-------------- | :--- | :------------------------------------------------------------------------------------------------------- |
| `google_id`     | Text | รหัสผู้ใช้จาก Google (Primary Key) การเข้าสู่ระบบครั้งใหม่แทนที่แถวเดิม                                               |
| `id_hash`       | Text | SHA-256 hex ของรหัสใน cookie ไม่ซ้ำกัน รหัสจริงไม่ถูกเก็บ                                                         |
| `email`, `name` | Text | ตามที่ Google รายงาน                                                                                       |
| `expires_at`    | Text | 10 นาทีหลังเข้าสู่ระบบ (ISO 8601 UTC) แถวถูกลบเมื่อลงทะเบียนสำเร็จ หรือเมื่อหมดอายุแล้วมีคนเข้าสู่ระบบหรือเริ่มลงทะเบียนครั้งถัดไป |

## 9. `vaccine_rules` (เกณฑ์วัคซีน)

ตาราง (`migrations/0005_create_vaccine_rules.sql`) เก็บ Vaccine Rule ([`CONTEXT.md`](../CONTEXT.md) §19) หนึ่งแถวต่อหนึ่งกฎของหนึ่งปีงบประมาณ กลุ่มอายุ และมุมมอง หน้าจอแสดงตามลำดับที่เพิ่ม ฐานข้อมูลปฏิเสธค่าที่ไม่ตรงตารางนี้ ยกเว้นชื่อคอลัมน์ในรายการและโครงสร้างภายในของ `date_checks` ซึ่ง Worker ตรวจก่อนเขียน และปฏิเสธกฎที่เปิดใช้งานซึ่ง `display_name` (ตัดช่องว่างหัวท้าย) ซ้ำกันในปี กลุ่มอายุ และมุมมองเดียวกัน การอ่าน สร้างค่าเริ่มต้น คัดลอกปี และบันทึกใช้ตารางนี้ ([`spec.md`](spec.md) §3.1)

| Column                            | Type    | Description                                                                                       |
| :-------------------------------- | :------ | :------------------------------------------------------------------------------------------------ |
| `rule_id`                         | Text    | รหัสของกฎ (UUID, Primary Key) กฎที่คัดลอกได้รหัสใหม่                                                     |
| `fiscal_year`                     | Integer | ปีงบประมาณ พ.ศ. 2500–2999                                                                          |
| `age_group`                       | Text    | `1yr`, `2yr`, `3yr`, `5yr`                                                                        |
| `view_type`                       | Integer | 1 หรือ 2                                                                                           |
| `vaccine_group`, `display_name`   | Text    | ต้องไม่ว่าง                                                                                          |
| `hdc_code`, `note`                | Text    | ว่างได้ (`''`) รหัสเช่น `010` คงเลข 0 นำหน้า                                                           |
| `required_fields`                 | Text    | JSON array ของชื่อคอลัมน์ (Required Fields) อย่างน้อยหนึ่งรายการ                                          |
| `logic_type`                      | Text    | `ALL`, `ANY`, `BRANCH`                                                                            |
| `branch_alt_fields`               | Text    | JSON array (Alternative Branch) กฎ `BRANCH` ต้องมีอย่างน้อยหนึ่งรายการ                                  |
| `is_required_for_v2`, `is_active` | Integer | 0 หรือ 1                                                                                           |
| `target_age_months`               | Integer | Target Age ไม่ติดลบ `NULL` คือไม่ได้ตั้งค่า                                                               |
| `metric_key`                      | Text    | รหัสเชื่อมโยงข้ามปี ต้องไม่ว่าง: กฎที่ไม่ได้มาจากการคัดลอกใช้ `rule_id` ของตัวเอง กฎที่คัดลอกคงค่าของต้นทาง           |
| `date_checks`                     | Text    | JSON object ตาม §9.2 `NULL` คือไม่ได้ตั้งค่า engine ใช้ค่าเริ่มต้นจากคอลัมน์เข็ม                                |
| `born_on_or_after`, `born_before` | Text    | Birth Window เป็นวันปฏิทิน ค.ศ. `yyyy-MM-dd` `NULL` คือไม่จำกัด ถ้ามีทั้งสองด้าน `born_on_or_after` ต้องน้อยกว่า |
| `updated_at`, `updated_by`        | Text    | เวลา (ISO 8601 UTC) และอีเมลผู้แก้ล่าสุด ไม่อยู่ในคำตอบของการอ่าน เวลาว่าง (`''`) คือไม่ทราบ                   |

**ชื่อซ้ำ:** ผลประเมินถูกคีย์ด้วย `display_name` ชื่อซ้ำจะยุบรวมผลแต่นับซ้ำ ทำให้ coverage เกิน 100% ได้ กฎที่ปิดอยู่หรืออยู่คนละมุมมองไม่กระทบกัน

**`metric_key`** เชื่อมโยงกฎเดียวกันข้ามปีงบประมาณ ความหมายทางธุรกิจ (นิยามคีย์ กฎการคัดลอกและสร้างค่าเริ่มต้น) เป็นของ [Decision E](specs/comparison-page-improvement.md)

### 9.1 การบันทึก

`PUT /api/vaccine-rules/:fiscalYear/:ageGroup` ([`spec.md`](spec.md) §3.1, Issue #148, #244) แทนที่กฎทั้งชุดของ (`fiscal_year`, `age_group`) ด้วยกฎใน `rules` คำขอมี `deleted_rule_ids` (array ของ `rule_id`, ไม่ส่ง = ว่าง) การตัดสินและการเขียนใช้กฎที่เก็บไว้ชุดเดียวกัน Worker ปฏิเสธทั้งคำขอโดยไม่เขียนอะไรเลยเมื่อ:

- กฎที่เก็บไว้ของ (`fiscal_year`, `age_group`) ไม่อยู่ทั้งใน `rules` และ `deleted_rule_ids` (ไม่มีการลบเงียบ)
- `deleted_rule_ids` มีรหัสที่ไม่ใช่กฎที่เก็บไว้ของ (`fiscal_year`, `age_group`) นั้น หรือไม่ใช่ array ของข้อความ
- รหัสเดียวกันอยู่ทั้งใน `rules` และ `deleted_rule_ids` หรือซ้ำใน `rules`
- ผลลัพธ์จะไม่เหลือกฎเลย
- กฎที่เพิ่มใช้ `rule_id` ของกฎในปีหรือกลุ่มอายุอื่น หรือส่ง `metric_key` มาด้วย หน้าที่เปิดค้างไว้จึงนำกฎที่คนอื่นลบไปแล้วกลับมาไม่ได้
- `metric_key` ของกฎเดิมเปลี่ยนไป
- กฎที่เปิดใช้งานมีชื่อซ้ำกันในมุมมองเดียวกัน

กฎใน `rules` ที่ `rule_id` ยังไม่ได้เก็บไว้คือการเพิ่ม และใช้ `rule_id` ของตัวเองเป็น `metric_key`

โครงสร้างของทุกกฎในคำขอถูกตรวจก่อนเขียนแบบ fail closed ข้อความ error ระบุ `rule_id` ของกฎที่ผิด: `display_name` และ `vaccine_group` ไม่ว่างหลังตัดช่องว่าง; `view_type` เป็น 1 หรือ 2; `logic_type` เป็น `ALL`/`ANY`/`BRANCH`; `required_fields` มีอย่างน้อยหนึ่งรายการ ทุกรายการตรง `^[a-z][a-z0-9_]*_date$`; กฎ `BRANCH` มี `branch_alt_fields` อย่างน้อยหนึ่งรายการในรูปเดียวกัน; `target_age_months` ถ้ามีต้องเป็นจำนวนเต็มไม่ติดลบ (ค่าว่างได้) กฎที่เก็บไว้ซึ่งผิดโครงสร้างอยู่ก่อนจึงบล็อกการบันทึกจนกว่าจะแก้หรือลบกฎนั้น

ช่องที่คำขอไม่ส่ง: `metric_key`, `date_checks` และแต่ละด้านของ Birth Window คงค่าที่เก็บไว้ ส่วน `target_age_months` ที่ไม่ส่งหรือว่างหมายถึงกฎไม่มีอายุเป้าหมาย

เหตุการณ์ `batch_save_rules` ใน `audit_logs` มีจำนวนกฎ ปีงบประมาณ กลุ่มอายุ และรายการเป็น JSON ต่อไปนี้ เป็นข้อมูลการตั้งค่าเท่านั้น ไม่มีข้อมูลรายบุคคล

- `added=` และ `deleted=`: `{rule_id, display_name}` ของกฎที่เพิ่มและลบ
- `edited=` (Issue #277): `{rule_id, display_name, changes}` ของกฎเดิมที่ค่าเปลี่ยน `display_name` เป็นชื่อก่อนแก้ `changes` มีเฉพาะช่องที่เปลี่ยน ในรูป `{"ช่อง": [ค่าเดิม, ค่าใหม่]}` ใช้ค่าตามคำตอบของการอ่าน และ `null` เมื่อไม่ได้ตั้ง `target_age_months` หรือ `date_checks` ไม่นับ `updated_at` และ `updated_by`

การบันทึกที่ไม่เปลี่ยนอะไรยังเขียนเหตุการณ์ โดยมี `edited=[]` การเปลี่ยนเฉพาะลำดับของกฎไม่อยู่ในรายการ

### 9.2 `date_checks`

JSON ที่มี `before_birth` (Boolean), `allow_on_birth` (Boolean), `same_day_pairs` และ `ordered_pairs` (รายการ `{field, other_field}`)

- `same_day_pairs`: คู่คอลัมน์ที่ห้ามมีวันฉีดเดียวกัน
- `ordered_pairs`: วันที่ของ `field` ต้องไม่หลัง `other_field` (วันเท่ากันจะเตือนเฉพาะเมื่อตั้งใน `same_day_pairs` ด้วย)
- คู่ต้องเป็นคนละคอลัมน์ ไม่ซ้ำกัน มีอย่างน้อยหนึ่งคอลัมน์อยู่ในเกณฑ์นั้น และเป็นคอลัมน์วันที่ที่ระบบรู้จัก การคัดลอกปีคงค่าเดิม
- `NULL` ใช้ค่าเริ่มต้นจากคอลัมน์เข็ม: เปรียบเทียบในชุดเดียวกันและอนุญาตวันเกิดเมื่อ `target_age_months` = 0 เมื่อบันทึกจากหน้าแก้ไขจะเก็บค่ารายคู่ชัดเจน array ว่างหมายถึงปิดการตรวจคู่ ไม่ย้อนใช้ค่าเริ่มต้น
- รูปแบบวันที่ที่ไม่ใช่วันที่จริงยังแจ้งเสมอ ก่อน/ตรงวันเกิดและคู่วันซ้ำ/ลำดับใช้ค่าของแต่ละกฎ

### 9.3 Birth Window

`born_on_or_after` และ `born_before` เก็บ Birth Window ของกฎ (Issue #121, [ADR-0008](adr/0008-vaccine-rule-birth-window-keyed-on-birth-date.md)) ความหมายทางธุรกิจอยู่ที่ [`features.md` §3.1](features.md)

- `born_on_or_after` รวมวันนั้น `born_before` ไม่รวมวันนั้น การอ่านตอบ `yyyy-MM-dd` หรือ `''` เมื่อไม่จำกัด
- การบันทึกปฏิเสธทั้งคำขอเมื่อด้านใดไม่ใช่วันที่จริงในรูป `yyyy-MM-dd` หรือมีทั้งสองด้านแต่ `born_on_or_after` ไม่น้อยกว่า `born_before` ด้านที่คำขอไม่ส่งคงค่าเดิม ค่าว่างที่ส่งมาล้างค่า
- การคัดลอกปีคัดลอกค่าเดิม

## 10. `dashboard_summaries` (สรุป Dashboard)

ตาราง (`migrations/0009_create_dashboard_summaries.sql`) เก็บ Dashboard Summary ([`CONTEXT.md`](../CONTEXT.md) §44) เป็นตัวเลขรวมเท่านั้น หนึ่งแถวต่อ (กลุ่มอายุ, ปีงบประมาณ, ช่วงเวลา) กลุ่มอายุที่ไม่มี Active Record ของปีนั้นไม่มีแถว ไม่ใช่แถวที่เป็น 0

| Column        | Type        | Description                                                                                          |
| :------------ | :---------- | :--------------------------------------------------------------------------------------------------- |
| `age_group`   | Text        | `1yr`, `2yr`, `3yr`, `5yr`                                                                           |
| `fiscal_year` | Integer     | ปีงบประมาณ พ.ศ. 2500–2999                                                                             |
| `period`      | Text        | `all` ทั้งปี หรือไตรมาส `1`–`4`                                                                          |
| `summary`     | Text (JSON) | ตัวเลขสรุปของมุมมองที่ 1 และ 2 โครงสร้างอยู่ที่ `dashboardSummarySchema` ใน `src/shared/dashboardSummaries.ts` |
| `computed_at` | Text        | เวลาที่คำนวณสรุปชุดนั้น ไม่ใช่เวลาอัปโหลดไฟล์ต้นทาง                                                             |

- ผู้เขียนมีที่เดียวคือ `src/worker/summaries.ts` (Issue #252) ซึ่งแทนที่ทุกแถวของ (กลุ่มอายุ, ปีงบประมาณ) พร้อมกันใน transaction ของการนำเข้า การย้อนการนำเข้า การเปลี่ยน Vaccine Rules หรือ Summary Regeneration `computed_at` จึงเท่ากันทั้งชุด
- ฐานข้อมูลปฏิเสธ `summary` ที่ไม่มี `total`, `view2Coverage` หรือ `view2Passed` เป็นตัวเลข (0 ใช้ได้) ฟิลด์อื่นไม่ถูกตรวจในฐานข้อมูล ผู้เขียนจึงต้องตรวจด้วย `dashboardSummarySchema` ก่อนเขียนทุกครั้ง เพราะแถวที่ไม่ตรงทำให้การอ่านทั้งคำขอล้มเหลว
- ฟิลด์ที่เพิ่มในภายหลังไม่มีในสรุปรุ่นเก่า และแปลว่าไม่ทราบ ไม่ใช่ 0
- ฟิลด์ใหม่ใน `summary` ไม่ไปถึงผู้ที่ไม่ได้เข้าสู่ระบบ จนกว่าจะเพิ่มใน `districtSummarySchema` ซึ่งห้ามมีข้อมูลรายหน่วยบริการ ([ADR-0014](adr/0014-facility-breakdown-is-not-public.md))
- สรุปที่ย้ายมาจากระบบเดิมคงค่าเดิมทุกตัวอักษร ไม่ได้คำนวณใหม่

ความหมายของตัวเลขใน `summary` (Issue #23, #89, #102):

- สรุปที่สร้างใหม่ทุกแถว (ทั้งปีและไตรมาส) บันทึก `view2ApplicableTotal` (จำนวนที่เข้าเกณฑ์ประเมิน = ตัวหารความครบคลุม) `view2PendingCount` (จำนวนที่ยังไม่เข้าเกณฑ์ตามเงื่อนไข pending ปัจจุบันของระบบ) `view2NotEvaluableCount` (จำนวนที่มีกฎ V2 ซึ่งไฟล์ยืนยันคอลัมน์ไม่ได้ (§2.1) จึงตัดสินรายคนไม่ได้ — Issue #89) และ `view2ReviewCount` (จำนวนที่ปัญหาเดียวคือคำเตือนวันที่ "ตรวจสอบประวัติ" — Issue #102) โดยนับตรงจากการประเมินแต่ละรายการ พร้อม `view1ReviewDoses` (จำนวนกฎรายเข็มที่ตรวจสอบประวัติ ไม่อยู่ในตัวหาร View 1)
- เงื่อนไขที่ระบบรับประกัน: `view2Passed <= view2ApplicableTotal <= total` และ `view2ApplicableTotal + view2PendingCount + view2NotEvaluableCount + view2ReviewCount = total` (สรุปที่สร้างระหว่าง Issue #23–#89 ตอบสัญญาสองพจน์ `applicable + pending = total` และไม่มี `view2NotEvaluableCount`; สรุประหว่าง #89–#102 ตอบสัญญาสามพจน์และไม่มี `view2ReviewCount`)
- ไม่บันทึก `view2Failed` — ค่าที่ไม่ผ่านในกลุ่มที่เข้าเกณฑ์คำนวณ ณ ขณะใช้งานเป็น `view2ApplicableTotal - view2Passed`
- แถวเก่าอาจไม่มีฟิลด์เหล่านี้ ยังใช้งานได้ตามฟิลด์ที่มี และไม่เติมค่าย้อนหลัง
