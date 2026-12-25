# Database Schema (Google Sheets)

ระบบใช้ Google Sheets เป็นฐานข้อมูลหลัก โดยแบ่งออกเป็นหลาย Sheet ดังนี้:

คอลัมน์ HDC เพิ่มเติมทุกอายุ, source_columns, epi_import_batches และคีย์อัปเดตปัจจุบันดู [HDC column upgrade](hdc-column-upgrade.md) ทุก `*_date` มีคู่ `*_hospcode` และ `*_input_hosp` เก็บเป็นข้อความ รวม `addr`, `check_typearea`, `nation`, `discharge`, `g_*` ด้วย

## 1. `Users` (จัดการผู้ใช้งาน)

_ใน D1 คือตาราง `users` (`migrations/0002_create_users_sessions_audit_logs.sql`) คอลัมน์เดียวกันทุกคอลัมน์ `google_id` ไม่ซ้ำ `role` และ `status` ไม่มี CHECK เพราะค่านอกเซตต้องยังอ่านและแก้ได้ (`features.md` §1) การเข้าสู่ระบบ การลงทะเบียน และหน้าจัดการผู้ใช้ใช้ตารางนี้_

| Column       | Type     | Description                                                                                                                   |
| :----------- | :------- | :---------------------------------------------------------------------------------------------------------------------------- |
| `id`         | String   | รหัสอ้างอิงผู้ใช้ (UUID) เซิร์ฟเวอร์สร้างตอนลงทะเบียน ไม่รับจาก client เซสชันอ้างถึงผู้ใช้ด้วยค่านี้ จึงต้องไม่ซ้ำกัน                                     |
| `google_id`  | String   | รหัสผู้ใช้จาก Google (`sub`) เซิร์ฟเวอร์อ่านจาก Google ด้วย token ที่ออกให้แอปนี้ ไม่รับจาก client ป้องกันการปลอมแปลงอีเมล หนึ่งค่าลงทะเบียนได้หนึ่งแถว |
| `email`      | String   | อีเมลผู้ใช้ (Primary Key) ตามที่ Google รายงานตอนลงทะเบียน                                                                           |
| `name`       | String   | ชื่อ-นามสกุล ตามที่ Google รายงานตอนลงทะเบียน                                                                                       |
| `hoscode`    | String   | รหัสสถานบริการที่สังกัด (เช่น 06422) หากเป็น `00588` (สสอ.สอง) จะเห็นข้อมูลทั้งหมด                                                         |
| `role`       | Enum     | สิทธิ์ผู้ใช้ (`user`, `admin`, `superadmin`)                                                                                        |
| `status`     | Enum     | สถานะการอนุมัติ (`pending`, `approved`, `rejected`)                                                                              |
| `created_at` | DateTime | วันที่สมัคร (เวลาของเซิร์ฟเวอร์)                                                                                                     |
| `last_login` | DateTime | วันเวลาที่ล็อกอินล่าสุด                                                                                                              |

## 2. `Epi_1_Year` (ข้อมูลวัคซีนเด็ก 1 ปี)

_หมายเหตุ: ทุกฟิลด์ที่มีคำว่า `hosc` หรือ `hosp` จะต้องถูกจัดเก็บแบบ Plain Text เพื่อรักษาเลข 0 นำหน้า_

| Column                      | Type         | Description                                                                                                                                                                                         |
| :-------------------------- | :----------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hoscode`                   | String       | รหัส รพ.สต. ที่ดูแล (Text)                                                                                                                                                                              |
| `hosname`                   | String       | ชื่อ รพ.สต.                                                                                                                                                                                           |
| `pid`                       | String       | รหัสบุคคล (PID) จากฐานข้อมูล HDC/JHCIS                                                                                                                                                                  |
| `cid`                       | String       | CID ต้นทาง อาจมี * ปิดบังและซ้ำกัน จับคู่ด้วย PID + hoscode + fiscal_year + sex + birth + check_vhid                                                                                                          |
| `name`                      | String       | ชื่อผู้ป่วย (Masked)                                                                                                                                                                                     |
| `lname`                     | String       | นามสกุล (Masked)                                                                                                                                                                                     |
| `sex`                       | String       | เพศ                                                                                                                                                                                                 |
| `birth`                     | Date         | วันเกิด (YYYY-MM-DD) สำหรับคำนวณอายุและเป็นส่วนหนึ่งของคีย์อัปเดต                                                                                                                                              |
| `check_vhid`                | String       | รหัสบ้าน (ถ้ามี)                                                                                                                                                                                        |
| `bcg_date`, `bcg_hospcode`  | Date, String | วันที่ฉีด BCG และรหัสสถานพยาบาลที่ฉีด                                                                                                                                                                       |
| `hbv1_date` ... `hbv4_date` | Date         | วันที่ฉีด HBV 1-4                                                                                                                                                                                       |
| `dtp1_date` ... `dtp3_date` | Date         | วันที่ฉีด DTP 1-3                                                                                                                                                                                       |
| `hib1_date` ... `hib3_date` | Date         | วันที่ฉีด Hib 1-3                                                                                                                                                                                       |
| `ipv1_date`, `ipv2_date`    | Date         | วันที่ฉีด IPV 1-2                                                                                                                                                                                       |
| `opv1_date` ... `opv3_date` | Date         | วันที่หยอด OPV ต้นทาง; mapping OPV 6 เดือน ดู [เอกสาร upgrade](hdc-column-upgrade.md)                                                                                                                     |
| `mmr1_date`                 | Date         | วันที่ฉีด MMR 1                                                                                                                                                                                         |
| `rv21_date` ... `rv33_date` | Date         | วันที่ฉีด Rota (`rv21, rv22` = ชนิด 2 เข็ม หรือ `rv31, rv32, rv33` = ชนิด 3 เข็ม)                                                                                                                            |
| `pcv1_date` ... `pcv3_date` | Date         | วันที่ฉีด PCV 1-3                                                                                                                                                                                       |
| `batch_id`                  | String       | รหัสรอบการอัปโหลด (UUID สร้างตอนอัปโหลดแต่ละครั้ง)                                                                                                                                                         |
| `fiscal_year`               | String       | ปีงบประมาณของข้อมูลชุดนี้ (ระบุตอนอัปโหลด เพื่อกำหนด Scope)                                                                                                                                                   |
| `last_seen_batch`           | String       | รหัสอ้างอิงรอบการอัปโหลดล่าสุด (ใช้ตรวจสอบเด็กที่ย้ายออกโดยสร้าง Soft Delete)                                                                                                                                   |
| `is_active`                 | Boolean      | สถานะยังอยู่ในพื้นที่หรือไม่ (TRUE/FALSE) — การอ่านเป็นแบบ fail closed: เฉพาะ TRUE ชัด ๆ เท่านั้นที่ active ค่าว่าง/สะกดผิด (แถวที่กรอกมือ) ถือว่าไม่ active                                                                  |
| `deactivated_by_batch`      | String       | (คอลัมน์ระบบ ต่อท้ายชีต, Issue #139) `batch_id` ของ Full-File Sync ที่ปิดสถานะแถวนี้ ว่างเมื่อแถวเปิดใช้งาน การนำเข้าที่เขียนแถวนี้ล้างค่าเป็นว่าง ไฟล์นำเข้าห้ามมีคอลัมน์นี้ แถวที่ถูกปิดสถานะก่อนมีคอลัมน์นี้เป็นค่าว่าง ใช้กับ Import Undo เท่านั้น |
| `ai_analysis`               | String       | ผลการวิเคราะห์จาก AI (Gemini) สำหรับเคสที่มีปัญหา (รักษาค่าเดิมเมื่ออัปโหลด แต่ไม่ถือว่าเป็นผลวิเคราะห์ใหม่)                                                                                                             |
| `ai_analyzed_at`            | DateTime     | วันเวลาที่ AI ทำการประมวลผล                                                                                                                                                                            |

### 2.1 `epi_records` (ข้อมูลรายบุคคลทุกกลุ่มอายุใน D1)

ตารางใน D1 (`migrations/0006_create_epi_records.sql`, [ADR-0019](adr/0019-epi-records-in-one-table-with-a-json-column.md)) แทนชีต `Epi_1_Year`, `Epi_2_Year`, `Epi_3_Year` และ `Epi_5_Year` หนึ่งแถวต่อหนึ่ง Individual EPI Record ([`CONTEXT.md`](../CONTEXT.md) §2) หน้า 1, 2, 3 และ 5 ปีอ่านจากตารางนี้ และการนำเข้าเขียนลงตารางนี้ (§2.2) ฐานข้อมูลปฏิเสธค่าที่ไม่ตรงตารางนี้ ยกเว้นสิ่งที่อยู่ใน `fields` ผู้เขียนต้องตรวจเองก่อนเขียนว่าเป็นคอลัมน์ที่รู้จักและทุกค่าเป็นข้อความ เพราะค่าเดียวที่ไม่ใช่ข้อความทำให้หน้าเว็บไม่รับคำตอบทั้งชุด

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
- **key ใน `fields` คือหลักฐานว่าไฟล์มีคอลัมน์นั้น** มี key แต่ค่าเป็น `''` คือไฟล์มีคอลัมน์แต่ช่องว่าง ไม่มี key คือไม่เคยมีไฟล์ใดมีคอลัมน์นี้ กฎที่ใช้คอลัมน์นั้นจึงประเมินไม่ได้ แทน `source_columns` ของชีต แถวเก่าที่ไม่มี `source_columns` ให้ใส่เฉพาะคอลัมน์ที่มีค่า
- ไม่มี `ai_analysis` และ `ai_analyzed_at`

### 2.2 `import_batches` (ชุดนำเข้าใน D1)

ตารางใน D1 (`migrations/0007_create_import_batches.sql`, `0008_add_import_undone_at.sql`, [ADR-0020](adr/0020-import-and-import-undo-are-one-transaction.md)) แทนชีต `epi_import_batches` หนึ่งแถวต่อหนึ่ง Batch ([`CONTEXT.md`](../CONTEXT.md) §28) เขียนพร้อมข้อมูลเด็กและ audit ใน transaction เดียว จึงไม่มีสถานะและไม่มีชุดที่ค้าง ไม่มีข้อมูลรายบุคคล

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

ชุดที่ย้ายมาจากชีตมีเฉพาะ receipt ที่สถานะ `complete` หรือ `undone` และบันทึกจำนวนไว้ครบ `sequence` เป็นไปตามลำดับแถวในชีต `fingerprint` ว่าง (`''`) เพราะ GAS มีเฉพาะ fingerprint ของแต่ละส่วนของไฟล์ `imported_at` และ `undone_at` มาจากเหตุการณ์ใน Audit Log ของชุดนั้น ถ้าไม่มีเหตุการณ์จึงใช้เวลาใน receipt

### 2.3 `legacy_import_receipts` (receipt เก่าที่ไม่ใช่ Batch)

ตารางใน D1 (`migrations/0012_create_legacy_import_receipts.sql`) เก็บ receipt จากชีต `epi_import_batches` ที่ลง `import_batches` ไม่ได้ เป็นประวัติเท่านั้น: การอัปโหลดที่ค้างที่ `uploading`, Preflight ที่ไม่เคยยืนยัน และชุดที่เสร็จแล้วแต่ไม่ได้บันทึกจำนวนที่เพิ่ม อัปเดต หรือปิดสถานะ (ไม่สร้างตัวเลขย้อนหลัง) คอลัมน์และค่าเหมือนชีตทุกช่อง (Text) ผู้เขียนมีที่เดียวคือการย้ายข้อมูล (Issue #257) แอปไม่อ่านตารางนี้ และไม่นับเป็น Batch

## 3. `Epi_2_Year` (ข้อมูลวัคซีนเด็ก 2 ปี)

_หมายเหตุ: โครงสร้างเหมือนเด็ก 1 ปี แต่เพิ่มคอลัมน์สำหรับวัคซีนเด็ก 2 ปี และเก็บแบบ Plain Text สำหรับ hosc/hosp_

| Column                                                 | Type                    | Description                  |
| :----------------------------------------------------- | :---------------------- | :--------------------------- |
| `hoscode` - `check_vhid`                               | String/Date             | (โครงสร้างเดียวกับตารางเด็ก 1 ปี) |
| `dtp4_date`, `dtp4_hospcode`                           | Date, String            | วันที่ฉีด DTP เข็ม 4              |
| `opv4_date`, `opv4_hospcode`                           | Date, String            | วันที่หยอด OPV เข็ม 4            |
| `mmr2_date`, `mmr2_hospcode`                           | Date, String            | วันที่ฉีด MMR เข็ม 2              |
| `j11_date`, `j11_hospcode`                             | Date, String            | วันที่ฉีด LAJE เข็ม 1             |
| `je1_date`, `je2_date`                                 | Date                    | วันที่ฉีด JE 1-2 (ถ้ามี)           |
| `batch_id`, `fiscal_year`                              | String                  | (เหมือนตารางเด็ก 1 ปี)          |
| `last_seen_batch`, `is_active`, `deactivated_by_batch` | String, Boolean, String | (เหมือนตารางเด็ก 1 ปี)          |

## 4. `Epi_3_Year` (ข้อมูลวัคซีนเด็ก 3 ปี)

_หมายเหตุ: โครงสร้างเหมือนเด็ก 1 และ 2 ปี เพิ่มคอลัมน์ LAJE 2 หรือ JE 3 และเก็บแบบ Plain Text สำหรับ hosc/hosp_

| Column                                                 | Type                    | Description                  |
| :----------------------------------------------------- | :---------------------- | :--------------------------- |
| `hoscode` - `check_vhid`                               | String/Date             | (โครงสร้างเดียวกับตารางเด็ก 1 ปี) |
| `dtp4_date`, `dtp4_hospcode`                           | Date, String            | วันที่ฉีด DTP เข็ม 4              |
| `opv4_date`, `opv4_hospcode`                           | Date, String            | วันที่หยอด OPV เข็ม 4            |
| `mmr2_date`, `mmr2_hospcode`                           | Date, String            | วันที่ฉีด MMR เข็ม 2              |
| `j11_date`, `j11_hospcode`                             | Date, String            | วันที่ฉีด LAJE เข็ม 1             |
| `j12_date`, `j12_hospcode`                             | Date, String            | วันที่ฉีด LAJE เข็ม 2             |
| `je1_date` ... `je3_date`                              | Date                    | วันที่ฉีด JE 1-3                 |
| `batch_id`, `fiscal_year`                              | String                  | (เหมือนตารางเด็ก 1 ปี)          |
| `last_seen_batch`, `is_active`, `deactivated_by_batch` | String, Boolean, String | (เหมือนตารางเด็ก 1 ปี)          |

## 5. `facilities` (หน่วยบริการ)

_ใน D1 คือตาราง `facilities` (`migrations/0001_create_facilities.sql`) โดย `is_active` เก็บเป็น 0/1 การลงทะเบียน การย้ายสังกัดผู้ใช้ และหน้าจัดการสถานบริการใช้ตารางนี้ งานที่ยังอยู่ใน GAS ใช้ชีต_

| Column      | Type    | Description                   |
| :---------- | :------ | :---------------------------- |
| `hoscode`   | String  | รหัสสถานบริการ (Primary Key)    |
| `hosname`   | String  | ชื่อสถานบริการ                   |
| `is_active` | Boolean | สถานะการเปิดใช้งาน (TRUE/FALSE) |

## 6. `audit_logs` (บันทึกการทำงาน)

_ใน D1 มีตาราง `audit_logs` คอลัมน์เดียวกัน เพิ่ม `ip_address` และ `user_agent` (Text ว่างได้) ที่ Worker อ่านจากคำขอเอง `user_id` ไม่มี foreign key Worker เขียน `login`, `login_refused`, `create_user` (การลงทะเบียน และ superadmin คนแรก), `update_user_status`, `update_user_facility`, `add_facility`, `update_facility`, `seed_vaccine_rules`, `clone_vaccine_rules`, `batch_save_rules` (§9), `cleanup_epi_data` (การนำเข้า) `undo_epi_import` (การย้อนการนำเข้า) `sync_opendata` (ผลการซิงค์ HDC OpenData รอบประจำวันมี `user_id` เป็น `SYSTEM` และ `email` เป็น `Cron` รอบที่สั่งเองเป็นผู้สั่ง) `start_opendata_sync` (superadmin สั่งซิงค์) และ `backup_database` (ผลการสำรองฐานข้อมูลรายสัปดาห์ ผู้กระทำเป็น `SYSTEM` เช่นกัน) ลงตารางนี้ และหน้า Audit Log อ่านจากตารางนี้ เหตุการณ์อื่นยังอยู่ในชีต_

ใน D1 มี `age_group` (`1yr`, `2yr`, `3yr`, `5yr`) และ `fiscal_year` (Integer) เพิ่มด้วย เหตุการณ์ `cleanup_epi_data` ต้องระบุทั้งสองช่อง เพราะ As-of Date ([`CONTEXT.md`](../CONTEXT.md) §31) อ่านจากเหตุการณ์ล่าสุดของกลุ่มอายุและปีนั้น เหตุการณ์ที่ไม่ระบุจะไม่ถูกนับ เหตุการณ์อื่นเป็น `NULL` `details` ของ Worker บอก Batch ขอบเขต จำนวน รหัสหน่วยบริการ และตัวเลขที่พิมพ์ยืนยัน ไม่มีข้อมูลรายบุคคล ส่วน `details` ในชีตบอกเพียง Batch การย้ายข้อมูลจากชีตจึงหาขอบเขตจาก receipt ของ Batch นั้น หรือจากข้อมูลเด็กที่ Batch นั้นเขียนถ้าไม่มี receipt เหตุการณ์ที่หาไม่ได้เป็น `NULL`

| Column      | Type     | Description                                                                                                                                      |
| :---------- | :------- | :----------------------------------------------------------------------------------------------------------------------------------------------- |
| `log_id`    | String   | รหัสอ้างอิง (UUID)                                                                                                                                  |
| `user_id`   | String   | รหัสผู้ใช้ (Foreign Key เชื่อมโยงกับ `id` ใน `Users`)                                                                                                   |
| `email`     | String   | อีเมลผู้กระทำ (เก็บไว้เพื่ออ่านได้ง่ายโดยไม่ต้อง JOIN)                                                                                                       |
| `action`    | String   | การกระทำ (เช่น `login`, `upload_excel`, `approve_user`, `export_data`)                                                                            |
| `details`   | String   | รายละเอียด (เช่น "อัปเดตไฟล์ วัคซีน 1 ปี จำนวน 500 records")                                                                                            |
| `timestamp` | DateTime | วันเวลาที่กระทำ (ใช้แสดง As of Date ใน Dashboard) เหตุการณ์ `cleanup_epi_data` ที่สร้างคืนภายหลังใช้เวลาของการ finalize เดิม แถวจึงอาจไม่เรียงตามเวลา (ADR-0012) |

## 7. `coverage_goals` (เป้าหมายร้อยละ)

ตารางใน D1 (`migrations/0004_create_coverage_goals.sql`) แทนชีต `configs_system` เก็บ Coverage Goal ([`CONTEXT.md`](../CONTEXT.md) §55) หนึ่งแถวต่อหนึ่งเป้าหมาย ไม่มีหน้าจอสำหรับแก้ไข เจ้าหน้าที่แก้ในฐานข้อมูลโดยตรงเหมือนที่แก้ในชีต ฐานข้อมูลจึงเป็นผู้ปฏิเสธค่าที่ผิด และไม่ยอมให้มีสองแถวของขอบเขตเดียวกัน ลำดับการเลือกใช้ดู [`features.md`](features.md) §3.5

| Column          | Type    | Description                                             |
| :-------------- | :------ | :------------------------------------------------------ |
| `fiscal_year`   | Integer | ปีงบประมาณ พ.ศ. 2500–2999 ว่างคือใช้ทุกปีที่ไม่มีเป้าหมายของตัวเอง  |
| `quarter`       | Integer | ไตรมาส 1–4 มุมมองทั้งปีใช้ไตรมาส 4                           |
| `view`          | Integer | 1 หรือ 2 ว่างคือไม่เจาะจงมุมมอง ระบุพร้อม `vaccine_group` ไม่ได้ |
| `vaccine_group` | Text    | กลุ่มวัคซีน ว่างคือไม่เจาะจงวัคซีน เทียบแบบตรงตัวพิมพ์               |
| `percent`       | Real    | ร้อยละ 0–100 ต้องมีเสมอ                                    |
| `description`   | Text    | คำอธิบายสำหรับผู้แก้ ว่างได้                                   |

ชีตเดิมมีคอลัมน์ `config_key`, `config_value`, `description` และเก็บเป้าหมายในชื่อ `target_[<กลุ่มวัคซีน>_|view<1|2>_]q<ไตรมาส>[_<ปีงบประมาณ>]` เช่น `target_view2_q4_2569` แต่ละส่วนของชื่อคือหนึ่งคอลัมน์ของตารางนี้ คีย์อื่นไม่มีงานใดอ่าน การย้ายข้อมูลข้ามคีย์อื่นและเป้าหมายที่ค่าว่าง และหยุดเมื่อค่าไม่ใช่ตัวเลข 0–100

## 8. `sessions` (จัดการเซสชันการเข้าสู่ระบบ)

ตารางใน D1 (`migrations/0002_create_users_sessions_audit_logs.sql`, [ADR-0017](adr/0017-google-sign-in-and-cookie-session.md)) ไม่ย้ายข้อมูลจากชีตเดิม

| Column       | Type     | Description                                                  |
| :----------- | :------- | :----------------------------------------------------------- |
| `id_hash`    | Text     | SHA-256 hex ของรหัสเซสชันใน cookie (Primary Key) รหัสจริงไม่ถูกเก็บ |
| `user_id`    | Text     | รหัสผู้ใช้ (Foreign Key ไปที่ `users.id`)                          |
| `created_at` | DateTime | เวลาที่เข้าสู่ระบบ (ISO 8601 UTC)                                 |
| `expires_at` | DateTime | 24 ชั่วโมงหลัง `created_at` แถวที่หมดอายุถูกลบเมื่อมีคนเข้าสู่ระบบครั้งถัดไป |

ไม่มีคอลัมน์ใดเก็บ Google token หรือ digest ของ token IP และ User-Agent ของการเข้าสู่ระบบอยู่ใน `audit_logs`

ข้อยกเว้น: ผู้ใช้จำลองจาก `pnpm session` (เฉพาะ local และ staging) มี `id` และ `google_id` เป็น `synthetic-<role>-<hoscode>` และเซสชันมีอายุ 1 ชั่วโมง ([`deployment.md`](deployment.md#sign-in-without-a-google-account))

**ชีต `sessions` ของ Pages + GAS เดิม (จนกว่าจะถูกลบ):** `session_id` (UUID), `user_id`, `token`, `ip_address`, `user_agent`, `expires_at`, `created_at` การยืนยันตัวตนใช้ `session_id` ส่วน `token` เก็บเฉพาะ SHA-256 hex digest ของ Google access token เพื่อสอบทาน ห้ามเก็บ token ดิบ แถวเก่าที่มี token ดิบเยียวยาครั้งเดียวด้วย `migrateSessionsTokenDigest` (GAS editor)

### 8.1 `registrations` (การลงทะเบียนที่ยังไม่ได้เลือกสถานบริการ)

มีเฉพาะใน D1 (`migrations/0003_create_registrations.sql`) เก็บตัวตนที่ Google ยืนยันแล้วระหว่างรอผู้ลงทะเบียนเลือกสถานบริการ ([`spec.md`](spec.md) §3.1) ไม่ใช่บัญชีผู้ใช้

| Column          | Type     | Description                                                                                              |
| :-------------- | :------- | :------------------------------------------------------------------------------------------------------- |
| `google_id`     | Text     | รหัสผู้ใช้จาก Google (Primary Key) การเข้าสู่ระบบครั้งใหม่แทนที่แถวเดิม                                               |
| `id_hash`       | Text     | SHA-256 hex ของรหัสใน cookie ไม่ซ้ำกัน รหัสจริงไม่ถูกเก็บ                                                         |
| `email`, `name` | Text     | ตามที่ Google รายงาน                                                                                       |
| `expires_at`    | DateTime | 10 นาทีหลังเข้าสู่ระบบ (ISO 8601 UTC) แถวถูกลบเมื่อลงทะเบียนสำเร็จ หรือเมื่อหมดอายุแล้วมีคนเข้าสู่ระบบหรือเริ่มลงทะเบียนครั้งถัดไป |

## 9. `vaccine_rules` (เกณฑ์วัคซีน)

ตารางใน D1 (`migrations/0005_create_vaccine_rules.sql`) เก็บ Vaccine Rule ([`CONTEXT.md`](../CONTEXT.md) §19) หนึ่งแถวต่อหนึ่งกฎของหนึ่งปีงบประมาณ กลุ่มอายุ และมุมมอง หน้าจอแสดงตามลำดับที่เพิ่ม ฐานข้อมูลปฏิเสธค่าที่ไม่ตรงตารางนี้ ยกเว้นชื่อคอลัมน์ในรายการและโครงสร้างภายในของ `date_checks` ซึ่ง Worker ตรวจก่อนเขียน และปฏิเสธกฎที่เปิดใช้งานซึ่ง `display_name` (ตัดช่องว่างหัวท้าย) ซ้ำกันในปี กลุ่มอายุ และมุมมองเดียวกัน การอ่าน สร้างค่าเริ่มต้น คัดลอกปี และบันทึกใช้ตารางนี้ ([`spec.md`](spec.md) §3.1)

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
| `date_checks`                     | Text    | JSON object ตามหัวข้อด้านล่าง `NULL` คือไม่ได้ตั้งค่า engine ใช้ค่าเริ่มต้นจากคอลัมน์เข็ม                           |
| `born_on_or_after`, `born_before` | Text    | Birth Window เป็นวันปฏิทิน ค.ศ. `yyyy-MM-dd` `NULL` คือไม่จำกัด ถ้ามีทั้งสองด้าน `born_on_or_after` ต้องน้อยกว่า |
| `updated_at`, `updated_by`        | Text    | เวลา (ISO 8601 UTC) และอีเมลผู้แก้ล่าสุด ไม่อยู่ในคำตอบของการอ่าน                                           |

แถวในชีตเดิมอาจมีค่าที่ตารางนี้ไม่รับ การย้ายข้อมูล (Issue #257) จึงต้อง:

- เติม `metric_key` ที่ว่างด้วย `rule_id` ของแถวนั้น เก็บ `target_age_months`, `date_checks` และ Birth Window ที่ว่างเป็น `NULL` และเก็บ `updated_at` ที่ว่างเป็น `''` (ไม่ทราบ)
- หยุดและให้เจ้าหน้าที่แก้ในชีตก่อน เมื่อ `target_age_months` เป็นทศนิยมหรือติดลบ (บันทึกได้ก่อน Issue #148) หรือกฎที่เปิดใช้งานมีชื่อซ้ำกัน (บันทึกได้ก่อน Issue #80) หรือชีตไม่มีคอลัมน์ `metric_key` หรือ `metric_key` ซ้ำกันในปี กลุ่มอายุ และมุมมองเดียวกัน

ส่วนที่เหลือของหัวข้อนี้อธิบายความหมายของค่า ซึ่งใช้กับทั้งสองที่เก็บ และการทำงานของชีตบน GAS (`batchSaveRules`, `saveVaccineRule`) ซึ่งใช้กับ Pages + GAS เดิมเท่านั้น

การอ่านผ่าน `getVaccineRules` (endpoint สาธารณะ — เรียกได้โดยไม่ต้อง authenticate) ส่งเฉพาะคอลัมน์ที่ engine ใช้เท่านั้น ไม่รวม `updated_by` (อีเมล admin) และห้ามมี `display_name` ของกฎที่ active ซ้ำกันภายใน (`fiscal_year`, `age_group`, `view_type`) เดียวกัน — ผลประเมินถูกคีย์ด้วย `display_name` ชื่อซ้ำจะยุบรวมผลแต่นับซ้ำ ทำให้ coverage เกิน 100% ได้ (การบันทึกเดี่ยว/ชุดปฏิเสธชุดที่ซ้ำชื่อ ต่าง view_type หรือกฎที่ปิดอยู่ไม่กระทบกัน)

คอลัมน์ `metric_key` (String) เก็บรหัสเชื่อมโยงเชิงตรรกะข้ามปีงบประมาณ — ความหมายทางธุรกิจ (นิยามคีย์ที่ establish แล้ว กฎการ clone/seed) เป็นของ `docs/specs/comparison-page-improvement.md` Decision E ชีตที่สร้างก่อนมีคอลัมน์นี้ได้รับคอลัมน์เพิ่มท้ายชีตผ่านการย้ายข้อมูลครั้งเดียวโดยแอดมิน (`migrateVaccineMetricKeys`) ซึ่งเติมคีย์ที่ยังว่างด้วย `rule_id` ของแถวนั้น ไม่แตะเซลล์อื่น และรันซ้ำได้อย่าง idempotent

การบันทึก (Issue #148; `PUT /api/vaccine-rules/:fiscalYear/:ageGroup` ของ Worker และ `batchSaveRules` ของ GAS) แทนที่กฎทั้งชุดของ (`fiscal_year`, `age_group`) ด้วยกฎใน `rules` คำขอมี `deleted_rule_ids` (array ของ `rule_id`, ไม่ส่ง = ว่าง) การตัดสินและการเขียนใช้กฎที่เก็บไว้ชุดเดียวกัน server ปฏิเสธทั้งคำขอโดยไม่เขียนอะไรเลยเมื่อ:

- กฎที่เก็บไว้ของ (`fiscal_year`, `age_group`) ไม่อยู่ทั้งใน `rules` และ `deleted_rule_ids` (ไม่มีการลบเงียบ)
- `deleted_rule_ids` มีรหัสที่ไม่ใช่กฎที่เก็บไว้ของ (`fiscal_year`, `age_group`) นั้น หรือไม่ใช่ array ของข้อความ
- รหัสเดียวกันอยู่ทั้งใน `rules` และ `deleted_rule_ids` หรือซ้ำใน `rules`
- ผลลัพธ์จะไม่เหลือกฎเลย
- (Worker) กฎที่เพิ่มใช้ `rule_id` ของกฎในปีหรือกลุ่มอายุอื่น หรือส่ง `metric_key` มาด้วย หน้าที่เปิดค้างไว้จึงนำกฎที่คนอื่นลบไปแล้วกลับมาไม่ได้

กฎใน `rules` ที่ `rule_id` ยังไม่ได้เก็บไว้คือการเพิ่ม `metric_key` ของกฎที่เพิ่มเป็นไปตาม [Decision E](specs/comparison-page-improvement.md)

ทุกเส้นทางบันทึกตรวจโครงสร้างของทุกกฎในคำขอก่อนเขียนแบบ fail closed ข้อความ error ระบุ `rule_id` ของกฎที่ผิด: `display_name` และ `vaccine_group` ไม่ว่างหลัง trim; `view_type` เป็น 1 หรือ 2; `logic_type` เป็น `ALL`/`ANY`/`BRANCH`; `required_fields` มีอย่างน้อยหนึ่งรายการ ทุกรายการตรง `^[a-z][a-z0-9_]*_date$`; กฎ `BRANCH` มี `branch_alt_fields` อย่างน้อยหนึ่งรายการในรูปเดียวกัน; `target_age_months` ถ้ามีต้องเป็นจำนวนเต็มไม่ติดลบ (ค่าว่างได้ — server ไม่บังคับ) กฎในชีตที่ผิดโครงสร้างอยู่ก่อนจึงบล็อก Batch Save จนกว่าจะแก้หรือลบกฎนั้น

บันทึก `batch_save_rules` ใน `audit_logs` มีจำนวนกฎ ปีงบประมาณ กลุ่มอายุ และรายการเป็น JSON ต่อไปนี้ เป็นข้อมูลการตั้งค่าเท่านั้น ไม่มีข้อมูลรายบุคคล

- `added=` และ `deleted=`: `{rule_id, display_name}` ของกฎที่เพิ่มและลบ
- `edited=` (Worker เท่านั้น, Issue #277): `{rule_id, display_name, changes}` ของกฎเดิมที่ค่าเปลี่ยน `display_name` เป็นชื่อก่อนแก้ `changes` มีเฉพาะช่องที่เปลี่ยน ในรูป `{"ช่อง": [ค่าเดิม, ค่าใหม่]}` ใช้ค่าตามคำตอบของการอ่าน และ `null` เมื่อไม่ได้ตั้ง `target_age_months` หรือ `date_checks` ไม่นับ `updated_at` และ `updated_by`

การบันทึกที่ไม่เปลี่ยนอะไรยังเขียนเหตุการณ์ โดยมี `edited=[]` การเปลี่ยนเฉพาะลำดับของกฎไม่อยู่ในรายการ

ช่องที่คำขอไม่ส่ง: `metric_key`, `date_checks` และแต่ละด้านของ Birth Window คงค่าที่เก็บไว้ ส่วน `target_age_months` ที่ไม่ส่งหรือว่างหมายถึงกฎไม่มีอายุเป้าหมาย

คอลัมน์ `date_checks` เก็บ JSON: `before_birth` (Boolean), `allow_on_birth` (Boolean), `same_day_pairs` และ `ordered_pairs` (รายการ `{field, other_field}`)

- `same_day_pairs`: คู่คอลัมน์ที่ห้ามมีวันฉีดเดียวกัน
- `ordered_pairs`: วันที่ของ `field` ต้องไม่หลัง `other_field` (วันเท่ากันจะเตือนเฉพาะเมื่อตั้งใน same_day_pairs ด้วย)
- คู่ต้องเป็นคนละคอลัมน์ มีอย่างน้อยหนึ่งคอลัมน์อยู่ในเกณฑ์ที่แก้ไข และเป็นคอลัมน์วันที่ที่ระบบรู้จัก
- บันทึกเดี่ยว/กลุ่มตรวจค่าก่อนเขียน และเพิ่มคอลัมน์ท้ายชีตอัตโนมัติหากยังไม่มี การคัดลอกปีคง JSON เดิม
- กฎเก่าที่คอลัมน์ว่างใช้ค่าเริ่มต้นจากคอลัมน์เข็ม: เปรียบเทียบในชุดเดียวกันและอนุญาตวันเกิดเมื่อ target_age_months = 0 เมื่อบันทึกจากหน้าแก้ไขจะเก็บค่ารายคู่ชัดเจน; array ว่างหมายถึงปิดการตรวจคู่ ไม่ย้อนใช้ค่าเริ่มต้น
- รูปแบบวันที่ที่ไม่ใช่วันที่จริงยังแจ้งเสมอ; ก่อน/ตรงวันเกิดและคู่วันซ้ำ/ลำดับใช้ค่าของแต่ละ rule
- การแก้ต้องส่งผ่าน endpoint ที่ตรวจสิทธิ์ admin เดิม ไม่ต้อง reset หรือ seed กฎเพื่อเพิ่มคอลัมน์นี้

คอลัมน์ `born_on_or_after` และ `born_before` (String, ไม่บังคับ) เก็บ Birth Window ของกฎ (Issue #121, [ADR-0008](adr/0008-vaccine-rule-birth-window-keyed-on-birth-date.md)) ความหมายทางธุรกิจอยู่ที่ [`features.md` §3.1](features.md)

- ค่าเป็นวันปฏิทิน ค.ศ. `yyyy-MM-dd` เขียนเป็นข้อความ (number format `@`) `born_on_or_after` รวมวันนั้น `born_before` ไม่รวมวันนั้น ค่าว่าง = ไม่จำกัด
- บันทึกเดี่ยว/กลุ่มปฏิเสธทั้งคำขอโดยไม่เขียนอะไรเลย เมื่อด้านใดไม่ใช่วันที่จริงในรูป `yyyy-MM-dd` หรือมีทั้งสองด้านแต่ `born_on_or_after` ไม่น้อยกว่า `born_before` ฟิลด์ที่ client รุ่นเก่าไม่ส่งมาคงค่าเดิม ค่าว่างที่ส่งมาล้างค่า
- การบันทึกหรือ seed ที่ผ่านการตรวจแล้วเพิ่มคอลัมน์ที่ขาดต่อท้ายชีต ไม่เรียงคอลัมน์ใหม่และไม่แตะเซลล์อื่น ชีตที่ยังไม่เคยบันทึกหลังการเปลี่ยนนี้ไม่มีคอลัมน์ และทุกกฎถือว่าไม่มีช่วง
- การอ่าน `getVaccineRules` คืนค่าเป็น `yyyy-MM-dd` หรือ `''` เซลล์ที่ Sheets แปลงเป็น Date อ่านเป็นวันปฏิทินตามเขตเวลาของสเปรดชีต ไม่ผ่านการแปลง UTC
- การคัดลอกปีคัดลอกค่าเดิม (เป็นข้อความ ISO)

## `Epi_5_Year`

เก็บข้อมูลพื้นฐานและวัคซีนเช่นกลุ่ม 3 ปี เพิ่ม `dtp5_date`, `opv5_date`, `pcv4_date` พร้อม `*_hospcode` และ `*_input_hosp` ของทุกเข็ม รองรับ `je3_date` แม้ไฟล์ตัวอย่างไม่มีคอลัมน์นี้ มุมมองที่ 1 แสดงเฉพาะ DTP/OPV 4 ปี

## `opendata_cache` ใน D1 (ข้อมูลรวม HDC OpenData)

ตารางใน D1 (`migrations/0010_create_opendata_cache.sql`) แทนชีต `opendata_cache` หนึ่งแถวต่อหนึ่งรายการของ MOPH เฉพาะอำเภอสอง (`areacode` ขึ้นต้น `5406`) เป็นข้อมูลรวม ไม่ใช่ข้อมูลรายบุคคล ([ADR-0002](adr/0002-separate-individual-and-aggregate-epi-data.md)) ผู้เขียนมีที่เดียวคือการซิงค์ ทั้งรอบประจำวันและรอบที่ superadmin สั่ง ([`spec.md`](spec.md) §3.1)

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

`opendata_sync` มีได้หนึ่งแถว คือรอบซิงค์ที่กำลังทำงาน (`sync_id`) และเวลาที่หมดสิทธิ์ (`expires_at`) รอบที่ถูกตัดกลางคันจึงไม่กั้นรอบถัดไป

## `opendata_cache` — Data Lake ข้อมูลรวมจาก HDC OpenData

ชีตของ GAS ใช้โดย Pages + GAS เดิมเท่านั้น แอปจาก `main` ใช้ตารางด้านบน

เก็บแถวข้อมูลรวม (aggregate) ที่ ETL ราตรีดึงจาก MOPH OpenData และให้ `getOpenData` อ่านกลับ ไม่ใช่ข้อมูลรายบุคคล

| Column        | Type              | Description                                                                                    |
| :------------ | :---------------- | :--------------------------------------------------------------------------------------------- |
| `sync_id`     | String            | รหัสรอบซิงค์ (UUID) ร่วมกันทุกแถวที่เขียนในรอบเดียวกัน                                                    |
| `table_name`  | String            | ชุดข้อมูล OpenData เช่น `s_epi1`, `s_epi_complete`                                                 |
| `fiscal_year` | String            | ปีงบประมาณของข้อมูลชุดนั้น                                                                           |
| `hospcode`    | String            | รหัสหน่วยบริการ (ว่างได้สำหรับแถวระดับพื้นที่)                                                            |
| `areacode`    | String            | รหัสพื้นที่ (อำเภอ/ตำบล)                                                                            |
| `raw_json`    | String (JSON)     | แถวข้อมูลดิบจาก OpenData หนึ่งรายการต่อแถว                                                           |
| `updated_at`  | String (ISO 8601) | เวลาที่รอบซิงค์เขียนแถวนี้ เก็บเป็นข้อความ ISO 8601 ตามสัญญาข้อความของชีตนี้ (เช่น `2026-09-28T11:58:46.917Z`) |

ข้อตกลงสคีมา (Issue #15):

- ชื่อหัวคอลัมน์เป็นสิ่งที่ถูกยึดถือ (authoritative) ลำดับฟิสิกัลของคอลัมน์ไม่ใช่ — การอ่าน/เขียนต้องอ้างอิงด้วยชื่อหัวคอลัมน์เท่านั้น
- คอลัมน์ที่จำเป็นขาดหาย → เติมเฉพาะคอลัมน์ที่ขาดต่อท้ายชีตแบบไม่ทำลายล้าง (additive) ตามลำดับนิยาม ไม่สลับลำดับคอลัมน์เดิม และไม่เขียนแถวข้อมูลเดิมใหม่
- หัวคอลัมน์ที่จำเป็นซ้ำกัน → สคีมาไม่ถูกต้อง ระบบปฏิเสธ (fail closed) ไม่เลือกตัวซ้ำตัวแรกโดยเงียบ ๆ และไม่แก้สคีมาโดยอัตโนมัติ
- การเติมคอลัมน์ `sync_id`/`updated_at` ให้ชีตเดิม ห้ามสร้างค่าย้อนหลัง (ไม่มี UUID/เวลาที่ปลอมขึ้น) — เซลล์ของแถวประวัติคงว่างจนกว่ารอบซิงค์ที่สำเร็จจะเขียนแทน
- เส้นทางอ่าน (`getOpenData`) ต้อง fail closed เมื่อคอลัมน์ที่ใช้อ่าน (`table_name`, `fiscal_year`, `hospcode`, `raw_json`) ซ้ำหรือขาด ห้ามตอบเป็นชุดข้อมูลว่างที่ "สำเร็จ" โดยเงียบ ๆ
- การเขียนแถวข้อมูลของ sync กำหนดรูปแบบเซลล์ทั้งช่วงเป็นข้อความ (`@`) ก่อน `setValues` เสมอ และตรวจ read-back แบบ schema-aware: ทุกคอลัมน์ของชีตนี้เป็นสัญญาข้อความ จึงต้องอ่านกลับเป็นสตริงเดิมทุกประการ (รวมถึงเลขศูนย์นำหน้าของ `hospcode`/`areacode` และ `raw_json`) — เซลล์ตัวเลขที่สืบทอดจากแถวเก่ายอมรับได้เฉพาะค่าเดิมหรือสตริงทศนิยมตรงตัวของมันเท่านั้น และเซลล์วันที่จริงที่สืบทอดจากแถวเก่าเทียบได้เฉพาะวันที่จริงที่ตรงช่วงเวลา (instant) เดียวกัน ค่าชนิดอื่นเทียบกันตรง ๆ อย่างเคร่งครัด ส่วนความไม่ตรงกันจริงยังคงเป็น `commit_uncertain` (GAS-VERIFY-02, Issue #34)

## 10. `dashboard_summaries` (สรุป Dashboard)

ตารางใน D1 (`migrations/0009_create_dashboard_summaries.sql`) แทนชีต `Dashboard_Summaries` เก็บ Dashboard Summary ([`CONTEXT.md`](../CONTEXT.md) §44) เป็นตัวเลขรวมเท่านั้น หนึ่งแถวต่อ (กลุ่มอายุ, ปีงบประมาณ, ช่วงเวลา) กลุ่มอายุที่ไม่มี Active Record ของปีนั้นไม่มีแถว ไม่ใช่แถวที่เป็น 0

| Column        | Type        | Description                                                                                                 |
| :------------ | :---------- | :---------------------------------------------------------------------------------------------------------- |
| `age_group`   | Text        | `1yr`, `2yr`, `3yr`, `5yr`                                                                                  |
| `fiscal_year` | Integer     | ปีงบประมาณ พ.ศ. 2500–2999                                                                                    |
| `period`      | Text        | `all` ทั้งปี หรือไตรมาส `1`–`4`                                                                                 |
| `summary`     | Text (JSON) | ฟิลด์เดียวกับ `summaryData` ของชีตเดิม โครงสร้างอยู่ที่ `dashboardSummarySchema` ใน `src/shared/dashboardSummaries.ts` |
| `computed_at` | DateTime    | เวลาที่คำนวณสรุปชุดนั้น ไม่ใช่เวลาอัปโหลดไฟล์ต้นทาง                                                                    |

- ผู้เขียนมีที่เดียวคือ `src/worker/summaries.ts` (Issue #252) ซึ่งแทนที่ทุกแถวของ (กลุ่มอายุ, ปีงบประมาณ) พร้อมกันใน transaction ของการนำเข้า การย้อนการนำเข้า หรือ Summary Regeneration `computed_at` จึงเท่ากันทั้งชุด
- ฐานข้อมูลปฏิเสธ `summary` ที่ไม่มี `total`, `view2Coverage` หรือ `view2Passed` เป็นตัวเลข (0 ใช้ได้) ฟิลด์อื่นไม่ถูกตรวจในฐานข้อมูล ผู้เขียนจึงต้องตรวจด้วย `dashboardSummarySchema` ก่อนเขียนทุกครั้ง เพราะแถวที่ไม่ตรงทำให้การอ่านทั้งคำขอล้มเหลว
- ฟิลด์ที่เพิ่มในภายหลังไม่มีในสรุปรุ่นเก่า และแปลว่าไม่ทราบ ไม่ใช่ 0
- ฟิลด์ใหม่ใน `summary` ไม่ไปถึงผู้ที่ไม่ได้เข้าสู่ระบบ จนกว่าจะเพิ่มใน `districtSummarySchema` ซึ่งห้ามมีข้อมูลรายหน่วยบริการ ([ADR-0014](adr/0014-facility-breakdown-is-not-public.md))
- การย้ายจากชีต: id ที่ลงท้าย `_all` เป็น `period` `all`, `_1`–`_4` เป็นไตรมาส และแถวรุ่นเดิม `<targetTable>_<fiscalYear>` เป็น `all` เฉพาะเมื่อไม่มีแถว `_all` ของตารางและปีนั้น แถว `_all` ที่ใช้งานไม่ได้ไม่ถูกแทนด้วยแถวรุ่นเดิม แถวที่ย้ายคัดลอก `summaryData` ตามเดิมทุกตัวอักษร ไม่คำนวณใหม่

## `Dashboard_Summaries` — แคชสรุป Dashboard (ข้อมูลรวม)

ชีตของ GAS แอปจาก `main` อ่านและเขียนที่ `dashboard_summaries` (§10) เท่านั้น ส่วน Pages + GAS เดิมยังใช้ชีตนี้ ความหมายของฟิลด์ใน `summaryData` ด้านล่างใช้กับทั้งสองที่

เก็บสรุปที่คำนวณล่วงหน้าจากข้อมูลรายบุคคล (ตัวเลขรวมเท่านั้น) เพื่อให้หน้า Dashboard/Comparison เรียกดูได้โดยไม่ต้องดึงข้อมูลรายบุคคล

| Column        | Type          | Description                                                                                                                                                                                                                                                  |
| :------------ | :------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`          | String        | `<targetTable>_<fiscalYear>_<quarter\|all>` เช่น `Epi_1_Year_2568_all`, `Epi_1_Year_2568_1` (ไตรมาส 1–4) และรูปแบบรุ่นเดิม `<targetTable>_<fiscalYear>` (legacy)                                                                                                  |
| `targetTable` | String        | `Epi_1_Year` / `Epi_2_Year` / `Epi_3_Year` / `Epi_5_Year`                                                                                                                                                                                                    |
| `fiscalYear`  | String/Number | ปีงบประมาณของสรุปชุดนั้น                                                                                                                                                                                                                                          |
| `summaryData` | String (JSON) | สรุปตามมุมมองที่ 1/2 (`total`, `view2Coverage`, `view2Passed`, `view2ApplicableTotal`, `view2PendingCount`, `view2NotEvaluableCount`, `view2ReviewCount`, `view1ReviewDoses`, breakdown ตามวัคซีน/หน่วยบริการ) — โครงสร้างมีการวิวัฒน์ตามรุ่น สรุปรุ่นเก่าอาจไม่มีฟิลด์ที่เพิ่มในภายหลัง |
| `updated_at`  | DateTime      | เวลาที่คำนวณ/เขียนสรุปชุดนั้นล่าสุด (ไม่ใช่เวลาอัปโหลดไฟล์ต้นทาง)                                                                                                                                                                                                          |

ข้อตกลง (Issue #22):

- การอ่านสรุปประจำปี: แถว `_all` เป็น canonical และมีลำดับเหนือ legacy เสมอ; legacy ถูกใช้เฉพาะเมื่อไม่มี `_all` ของ (ตาราง, ปี) นั้น — backend ตัดสินครั้งเดียวและคืนแถวเดียว ไม่ส่งคู่แถวให้ฝั่งหน้าเว็บเลือกด้วย `updated_at` และแถว `_all` ที่มีอยู่แม้ใช้งานไม่ได้ก็ไม่ถอยกลับไปใช้ legacy
- การอ่านสรุปไตรมาส 1–4 ยังอิง id ระบุไตรมาสของแต่ละแถวตามเดิม
- ปีที่ "ใช้งานได้" สำหรับ Comparison = ปีที่แถวที่ถูกเลือกตามกฎข้างต้นแยก JSON ได้และมี `total`/`view2Coverage`/`view2Passed` เป็นตัวเลขจริง (0 ถือว่าใช้ได้) — ปีที่ไม่ผ่านเงื่อนไขไม่ถูกแจ้งว่ามีข้อมูลสรุป
- (Issue #134) ไม่มีแถวสรุปของ (ตาราง, ปีงบประมาณ) ที่ไม่มี Active Records กฎการอ่านข้างต้นไม่เปลี่ยน: 0 ที่บันทึกไว้ยังถือว่าใช้ได้ (กฎการเขียนดู [`features.md`](features.md) §2)

ข้อตกลงสรุปรุ่นปัจจุบัน (Issue #23, ขยายโดย Issue #89):

- สรุปที่สร้างใหม่ทุกแถว (`_all` และ Q1–Q4) บันทึก `view2ApplicableTotal` (จำนวนที่เข้าเกณฑ์ประเมิน = ตัวหารความครบคลุม) `view2PendingCount` (จำนวนที่ยังไม่เข้าเกณฑ์ตามเงื่อนไข pending ปัจจุบันของระบบ) `view2NotEvaluableCount` (จำนวนที่มีกฎ V2 ซึ่งไฟล์/`source_columns` ยืนยันคอลัมน์ไม่ได้ จึงตัดสินรายคนไม่ได้ — Issue #89) และ `view2ReviewCount` (จำนวนที่ปัญหาเดียวคือคำเตือนวันที่ "ตรวจสอบประวัติ" — Issue #102) โดยนับตรงจากการประเมินแต่ละรายการ พร้อม `view1ReviewDoses` (จำนวนกฎรายเข็มที่ตรวจสอบประวัติ ไม่อยู่ในตัวหาร View 1)
- เงื่อนไขที่ระบบรับประกัน: `view2Passed <= view2ApplicableTotal <= total` และ `view2ApplicableTotal + view2PendingCount + view2NotEvaluableCount + view2ReviewCount = total` (สรุปที่สร้างระหว่าง Issue #23–#89 ตอบสัญญาสองพจน์ `applicable + pending = total` และไม่มี `view2NotEvaluableCount`; สรุประหว่าง #89–#102 ตอบสัญญาสามพจน์และไม่มี `view2ReviewCount`)
- ไม่บันทึก `view2Failed` — ค่าที่ไม่ผ่านในกลุ่มที่เข้าเกณฑ์คำนวณ ณ ขณะใช้งานเป็น `view2ApplicableTotal - view2Passed`
- แถวเก่า (legacy) อาจไม่มีฟิลด์เหล่านี้ ยังคงใช้งานได้ตามฟิลด์ที่มี และไม่มีการ migrate/backfill แถวเดิมใน Issue #นี้
