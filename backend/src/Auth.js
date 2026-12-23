/**
 * ตรวจสอบ Google JWT Token
 * @param {string} idToken 
 * @returns {object|null} { sub, email, name, ... } หรือ null ถ้าไม่ถูกต้อง
 */
function verifyGoogleToken(idToken) {
  // Use a hash or substring of the token to stay within cache key limits (max 250 chars)
  const cacheKey = 'jwt_' + idToken.substring(idToken.length - 100); 
  const cache = CacheService.getScriptCache();
  const cachedData = cache.get(cacheKey);
  
  if (cachedData) {
    return JSON.parse(cachedData);
  }

  const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${idToken}`;
  try {
    const response = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    const result = JSON.parse(response.getContentText());
    
    if (response.getResponseCode() === 200 && result.sub) {
      // Cache valid token data for 30 minutes
      cache.put(cacheKey, JSON.stringify(result), 1800);
      return result;
    }
    return null;
  } catch (error) {
    console.error("Token verification error: ", error);
    return null;
  }
}

/**
 * Issue #158: กฎเดียวที่ตัดสินว่า Approval Status ให้สิทธิ์เข้าถึงหรือไม่ — ใช้ร่วมกันทั้ง
 * loginWithGoogle และ validateTokenAndGetRole เพื่อไม่ให้สองที่ตัดสินไม่ตรงกันอีก
 * (sign-in ได้แต่ทุก request ถูกปฏิเสธ = วน Session End) Role ไม่เคยใช้แทนสถานะ (docs/features.md §1)
 */
function isApprovedForAccess_(status) {
  return status === 'approved';
}

/**
 * เช็กสิทธิ์ว่า Token ถูกต้อง และดึงข้อมูล User ว่ามี role อะไร
 * (เพื่อทำ Role-Based Access Control)
 */
function validateTokenAndGetRole(token) {
  if (!token) return { valid: false, error: "No token provided" };
  
  const ss = getSpreadsheet();
  const sessionSheet = ss.getSheetByName('sessions');
  const sessionData = sessionSheet.getDataRange().getValues();
  
  let userId = null;
  const now = new Date();
  
  for (let i = 1; i < sessionData.length; i++) {
    const rowSessionId = sessionData[i][0]; // Session ID col (this is what frontend sends)
    const rowExpiresAt = new Date(sessionData[i][5]); // ExpiresAt col
    
    if (rowSessionId === token) {
      if (isNaN(rowExpiresAt.getTime()) || now >= rowExpiresAt) {
        return { valid: false, error: "Token expired" };
      }
      userId = sessionData[i][1]; // UserId (System ID) col
      break;
    }
  }
  
  if (!userId) {
    return { valid: false, error: "Invalid token or session not found" };
  }
  
  // Get User Role and Status
  const userSheet = ss.getSheetByName('Users');
  const userData = userSheet.getDataRange().getValues();
  const headers = userData[0];
  
  const idCol = headers.indexOf('id');
  const roleCol = headers.indexOf('role');
  const statusCol = headers.indexOf('status');
  
  for (let i = 1; i < userData.length; i++) {
    if (userData[i][idCol] === userId) {
      const status = userData[i][statusCol];
      if (!isApprovedForAccess_(status)) return { valid: false, error: 'Account is not approved' };
      return { 
        valid: true, 
        userId: userId, 
        role: userData[i][roleCol],
        hoscode: String(userData[i][headers.indexOf('hoscode')] || ''),
        email: String(userData[i][headers.indexOf('email')] || '')
      };
    }
  }
  
  return { valid: false, error: "User not found in database" };
}

/**
 * ดึงข้อมูลผู้ใช้จากฐานข้อมูลด้วย Google ID
 */
function getUserByGoogleId(googleId) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName('Users');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  
  for (let i = 1; i < data.length; i++) {
    const row = data[i];
    if (row[headers.indexOf('google_id')] === googleId) {
      return arrayToObj(headers, row);
    }
  }
  return null;
}

/**
 * Script Property ที่เก็บ OAuth Client ID ของแอปนี้ (ค่าเดียวกับ VITE_GOOGLE_CLIENT_ID ของ frontend)
 * ไม่ hardcode ในซอร์ส (docs/spec.md §3.1) — ตั้งใน Project Settings ของ GAS ก่อน deploy
 */
const GOOGLE_CLIENT_ID_PROPERTY_ = 'GOOGLE_CLIENT_ID';

/**
 * ตัวตน Google ที่ยืนยันแล้วของ access token — คืน { googleData } หรือ { error }
 *
 * access token ของ Google ใช้เรียก userinfo ได้ไม่ว่าออกให้แอปใด token ที่ผู้ใช้ให้เว็บอื่นจึง
 * ล็อกอินที่นี่เป็นคนนั้นได้ถ้าไม่ตรวจผู้รับ (confused deputy) จึงตรวจกับ tokeninfo ก่อนว่า `aud`
 * คือ Client ID ของแอปนี้ แล้วจึงอ่านตัวตนจาก userinfo — Fail closed: ไม่มี Client ID บนเซิร์ฟเวอร์
 * = ตรวจผู้รับไม่ได้ = ปฏิเสธทุกคน โดยไม่ส่ง token ไปที่ใด
 * token ส่งใน body/header เท่านั้น ไม่อยู่ใน URL (ข้อความ exception ของ UrlFetchApp มี URL)
 */
function verifiedGoogleIdentity_(accessToken) {
  if (!accessToken || typeof accessToken !== 'string') return { error: 'No access token provided' };

  const clientId = PropertiesService.getScriptProperties().getProperty(GOOGLE_CLIENT_ID_PROPERTY_);
  if (!clientId) return { error: 'Google sign-in is not configured on the server' };

  const tokenInfo = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo', {
    method: 'post',
    payload: { access_token: accessToken },
    muteHttpExceptions: true
  });
  if (tokenInfo.getResponseCode() !== 200) return { error: 'Invalid Google Access Token' };
  if (JSON.parse(tokenInfo.getContentText()).aud !== clientId) return { error: 'Invalid Google Access Token' };

  const response = UrlFetchApp.fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` },
    muteHttpExceptions: true
  });
  if (response.getResponseCode() !== 200) return { error: 'Invalid Google Access Token' };

  const googleData = JSON.parse(response.getContentText());
  if (!googleData.sub) return { error: 'Invalid user info from Google' };
  return { googleData };
}

/**
 * Facility ที่ลงทะเบียนเข้าได้: เฉพาะที่เปิดใช้งาน อ่านแบบ fail closed เหมือน is_active ของข้อมูล EPI
 * (TRUE ชัด ๆ เท่านั้น) คืนเฉพาะรหัสและชื่อ รหัสเป็นข้อความเสมอ (leading zero)
 */
function registrationFacilities_() {
  const sheet = getSpreadsheet().getSheetByName('facilities');
  if (!sheet) return [];
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  const hoscodeCol = headers.indexOf('hoscode');
  const hosnameCol = headers.indexOf('hosname');
  const activeCol = headers.indexOf('is_active');
  const facilities = [];
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][activeCol]).toUpperCase() !== 'TRUE') continue;
    facilities.push({ hoscode: String(data[i][hoscodeCol]), hosname: String(data[i][hosnameCol]) });
  }
  return facilities;
}

/**
 * Endpoint สำหรับการล็อกอินด้วย Google Access Token
 * ทำการยืนยันกับ Google, ค้นหา User, และออก Session ให้หากได้รับอนุมัติ
 */
function loginWithGoogle(accessToken, ipAddress, userAgent) {
  try {
    const identity = verifiedGoogleIdentity_(accessToken);
    if (identity.error) return { success: false, error: identity.error };
    const googleData = identity.googleData;

    const user = getUserByGoogleId(googleData.sub);
    
    if (!user) {
      // User doesn't exist, return googleData to frontend so they can register. The Facility list
      // comes with it: an unregistered account has no Session to call getFacilities with.
      return { success: true, isNewUser: true, googleData: googleData, facilities: registrationFacilities_() };
    }

    if (user.status === 'pending') {
      return { success: true, isNewUser: false, status: 'pending', user: user };
    }

    if (isApprovedForAccess_(user.status)) {
      // Update last login
      updateLastLogin(user.google_id);
      
      // Create session
      const sessionResult = createSession(user.id, accessToken, ipAddress, userAgent);
      
      return { 
        success: true, 
        isNewUser: false, 
        status: 'approved', 
        user: user, 
        session_id: sessionResult.session_id 
      };
    }

    // Issue #171/#175: `rejected` คือ "ระงับสิทธิ์" (CONTEXT.md §34) — ข้อความอยู่ใน docs/features.md §1
    if (user.status === 'rejected') {
      return { success: false, error: 'บัญชีนี้ถูกระงับสิทธิ์การเข้าใช้งาน กรุณาติดต่อผู้ดูแลระบบ' };
    }

    // ค่านอกเซต Approval Status ไม่มี admin คนใดตัดสิน — จึงไม่เอ่ยชื่อสถานะใด
    return { success: false, error: 'ไม่สามารถเข้าสู่ระบบได้ เนื่องจากสถานะบัญชีไม่ถูกต้อง กรุณาติดต่อผู้ดูแลระบบ' };

  } catch (error) {
    console.error('loginWithGoogle error:', error);
    return { success: false, error: 'Internal server error during login' };
  }
}

/**
 * ดึงข้อมูลผู้ใช้ทั้งหมด (สำหรับ Admin Panel)
 */
function getAllUsers() {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName('Users');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  
  let users = [];
  for (let i = 1; i < data.length; i++) {
    users.push(arrayToObj(headers, data[i]));
  }
  return users;
}

/**
 * สร้างผู้ใช้ใหม่ (สถานะ pending) — endpoint สาธารณะ จึงไม่เชื่อค่าใดจาก client นอกจาก
 * Facility ที่เลือก ซึ่งต้องเป็น Facility ที่เปิดใช้งาน:
 * - ตัวตน (google_id/email/name) อ่านจาก Google ด้วย access token ที่ออกให้แอปนี้ ไม่รับจากคำขอ
 *   (admin อนุมัติจากอีเมลที่เห็น จึงต้องเป็นอีเมลที่ Google ยืนยัน)
 * - id และ created_at เซิร์ฟเวอร์สร้างเอง: id ที่ client เลือกได้ชนกับ id ของ User อื่น แล้ว Session
 *   ของบัญชีใหม่จะถูกอ่านเป็นแถวของ User นั้น (admin กลายเป็น superadmin ได้ — ขัด ADR-0013)
 * - Issue #72: role/status เป็นสิ่งที่เซิร์ฟเวอร์ตัดสินใจเท่านั้น ผู้สมัครใหม่เข้าเป็น user สถานะ
 *   pending เสมอ แล้ว admin จึงอนุมัติผ่าน updateUserStatus (docs/features.md §1)
 * - บัญชี Google หนึ่งบัญชีลงทะเบียนได้ครั้งเดียว ตรวจและเขียนภายใต้ lock เดียวกัน และ flush ก่อนปล่อย lock
 * การปฏิเสธทุกกรณีไม่เขียนแถวและไม่ลง audit log
 */
function createUser(accessToken, hoscode) {
  const identity = verifiedGoogleIdentity_(accessToken);
  if (identity.error) return { success: false, error: identity.error };
  const googleData = identity.googleData;

  if (typeof hoscode !== 'string' || !registrationFacilities_().some(facility => facility.hoscode === hoscode)) {
    return { success: false, error: 'Unknown facility.' };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sheet = getSpreadsheet().getSheetByName('Users');
    const data = sheet.getDataRange().getValues();
    const headers = data[0];
    const googleIdCol = headers.indexOf('google_id');
    if (data.some((row, i) => i > 0 && row[googleIdCol] === googleData.sub)) {
      return { success: false, error: 'This Google account is already registered.' };
    }

    const email = String(googleData.email || '');
    const values = {
      id: Utilities.getUuid(),
      google_id: googleData.sub,
      email: email,
      name: String(googleData.name || ''),
      hoscode: "'" + hoscode, // Prepend apostrophe to strictly enforce string type
      role: 'user',
      status: 'pending',
      created_at: new Date().toISOString()
    };
    // Issue #77: escape formula triggers (=, +, -, @) in the Google profile name/email before
    // persisting (the manual hoscode apostrophe is safe: an escaped or apostrophe-first value
    // never starts with a trigger).
    const newRow = headers.map(header => sanitizeSheetText(values[header] === undefined ? '' : values[header]));

    const range = sheet.getRange(data.length + 1, 1, 1, headers.length);
    range.setNumberFormat("@");
    range.setValues([newRow]);

    logAction('SYSTEM', email || 'Unknown', 'create_user', `Created new user ${email}`);

    return { success: true, message: "User created and pending approval." };
  } finally {
    // Issue #220: Apps Script may hold the write until flush() or the end of the execution. Apply
    // it while the lock is still held, or the request waiting on the lock reads Users without it.
    try { SpreadsheetApp.flush(); } finally { lock.releaseLock(); }
  }
}

/**
 * Utility: แปลง Array 1D ให้เป็น Object ตาม Headers
 */
function arrayToObj(headers, row) {
  let obj = {};
  headers.forEach((header, index) => {
    obj[header] = row[index];
  });
  return obj;
}

// Issue #162: Approval Status และ Role เป็นเซตปิด (CONTEXT.md §34/§35) — ค่าอื่นไม่ใช่สถานะหรือสิทธิ์
const APPROVAL_STATUSES = ['pending', 'approved', 'rejected'];
const ROLES = ['user', 'admin', 'superadmin'];

// Issue #166 (ADR-0013): role อื่นใดนอกจาก `superadmin` ตรงตัวได้สิทธิ์ระดับ admin (fail closed)
function isSuperadmin_(auth) {
  return Boolean(auth) && auth.role === 'superadmin';
}

/**
 * Issue #166 (ADR-0013): ใครเปลี่ยนแถว User แถวไหนได้ — คืน { error } เมื่อปฏิเสธ, null เมื่ออนุญาต
 * ไม่มีใครเปลี่ยนแถวของตัวเองได้ (เทียบ id ของแถวกับ userId ของ session ที่ตรวจแล้ว)
 */
function refuseUserRowChange_(headers, row, auth) {
  if (auth && row[headers.indexOf('id')] === auth.userId) {
    return { error: 'You cannot change your own account.' };
  }
  // admin เปลี่ยนได้เฉพาะแถวที่ Role เป็น `user` ตรงตัว — admin, superadmin และค่านอกเซตต้องเป็น superadmin
  if (!isSuperadmin_(auth) && row[headers.indexOf('role')] !== 'user') {
    return { error: 'This account can only be changed by a superadmin.' };
  }
  return null;
}

/**
 * อัปเดตสถานะและสิทธิ์ของผู้ใช้ (สำหรับ Admin)
 * Issue #80: audit ใช้ตัวตนจาก session ที่ตรวจสอบแล้ว (auth) ไม่ใช้ชื่อ 'Admin' แบบ generic
 */
function updateUserStatus(googleId, newStatus, newRole, auth) {
  // ช่องที่ไม่ได้ส่ง (undefined/null/'') = ไม่เปลี่ยน; ค่าที่ส่งมาต้องอยู่ในเซตตรงตัว ไม่ normalize
  const supplied = value => value !== undefined && value !== null && value !== '';
  if (supplied(newStatus) && !APPROVAL_STATUSES.includes(newStatus)) {
    return { error: `Invalid status. Accepted values: ${APPROVAL_STATUSES.join(', ')}.` };
  }
  if (supplied(newRole) && !ROLES.includes(newRole)) {
    return { error: `Invalid role. Accepted values: ${ROLES.join(', ')}.` };
  }
  // Issue #166 (ADR-0013): เฉพาะ superadmin เปลี่ยน Role ได้
  if (supplied(newRole) && !isSuperadmin_(auth)) {
    return { error: 'Only a superadmin may change a Role.' };
  }

  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName('Users');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];

  const idCol = headers.indexOf('google_id');
  const statusCol = headers.indexOf('status');
  const roleCol = headers.indexOf('role');

  for (let i = 1; i < data.length; i++) {
    if (data[i][idCol] === googleId) {
      const refusal = refuseUserRowChange_(headers, data[i], auth);
      if (refusal) return refusal;
      const email = data[i][headers.indexOf('email')];
      let details = [];
      if (supplied(newStatus)) {
        sheet.getRange(i + 1, statusCol + 1).setValue(sanitizeSheetText(newStatus)); // Issue #77: escape formula triggers
        details.push(`status to ${newStatus}`);
      }
      if (supplied(newRole)) {
        sheet.getRange(i + 1, roleCol + 1).setValue(sanitizeSheetText(newRole)); // Issue #77: escape formula triggers
        details.push(`role to ${newRole}`);
      }

      if (details.length > 0) {
        logAction(auth && auth.userId || 'SYSTEM', auth && auth.email || 'unknown',
          'update_user_status', `Updated ${email} ${details.join(' and ')}`);
      }
      return { success: true, message: `User updated successfully.` };
    }
  }
  return { error: "User not found." };
}

/**
 * อัปเดตสังกัด รพ.สต. (hoscode) ของผู้ใช้
 * Issue #80: audit ใช้ตัวตนจาก session ที่ตรวจสอบแล้ว (auth) ไม่ใช้ชื่อ 'Admin' แบบ generic
 */
function updateUserFacility(googleId, newHoscode, auth) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName('Users');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];

  const idCol = headers.indexOf('google_id');
  const hoscodeCol = headers.indexOf('hoscode');

  for (let i = 1; i < data.length; i++) {
    if (data[i][idCol] === googleId) {
      const refusal = refuseUserRowChange_(headers, data[i], auth);
      if (refusal) return refusal;
      const email = data[i][headers.indexOf('email')];

      if (newHoscode) {
        // Prepend apostrophe to preserve leading zeros in Excel/Sheets
        const safeHoscode = "'" + newHoscode;
        const range = sheet.getRange(i + 1, hoscodeCol + 1);
        range.setNumberFormat("@");
        range.setValue(safeHoscode);

        logAction(auth && auth.userId || 'SYSTEM', auth && auth.email || 'unknown',
          'update_user_facility', `Updated ${email} facility to ${newHoscode}`);
        return { success: true, message: `User facility updated successfully.` };
      }
    }
  }
  return { error: "User not found." };
}

/**
 * อัปเดตเวลาเข้าใช้งานล่าสุด
 */
function updateLastLogin(googleId) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName('Users');
  const data = sheet.getDataRange().getValues();
  const headers = data[0];
  
  const idCol = headers.indexOf('google_id');
  const lastLoginCol = headers.indexOf('last_login');
  
  for (let i = 1; i < data.length; i++) {
    if (data[i][idCol] === googleId) {
      sheet.getRange(i + 1, lastLoginCol + 1).setValue(new Date().toISOString());
      return { success: true };
    }
  }
  return { error: "User not found." };
}

/**
 * SHA-256 hex ของข้อความ — ใช้แทนการเก็บ credential ดิบในชีต (Issue #80)
 * (computeDigest คืน signed bytes ใน GAS — & 0xff ก่อนแปลงเป็น hex ทุก byte)
 */
function sha256Hex_(text) {
  const digestBytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text || ''));
  return digestBytes.map(b => (b & 0xff).toString(16).padStart(2, '0')).join('');
}

/**
 * สร้างเซสชันใหม่เมื่อล็อกอินสำเร็จ
 */
function createSession(userId, token, ipAddress, userAgent) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName('sessions');

  const sessionId = Utilities.getUuid();
  const createdAt = new Date();
  // หมดอายุใน 24 ชั่วโมง
  const expiresAt = new Date(createdAt.getTime() + 24 * 60 * 60 * 1000).toISOString();

  // Issue #80: เก็บเฉพาะ digest ทางเดียว (SHA-256 hex) ของ Google access token —
  // คอลัมน์นี้ไม่ถูกอ่านกลับเพื่อยืนยันตัวตน (validateTokenAndGetRole ใช้ session_id)
  // การเก็บ token ดิบคือ credential ที่ใช้งานได้ค้างอยู่ในชีต ซึ่งขัดสัญญา docs/schema.md §8
  const tokenDigest = sha256Hex_(token);

  // Issue #77: escape formula triggers (=, +, -, @) — ip/UA are client-controlled request headers.
  sheet.appendRow([sessionId, userId, tokenDigest, ipAddress, userAgent, expiresAt, createdAt.toISOString()].map(sanitizeSheetText));

  logAction(userId, 'SYSTEM', 'login', `User logged in from ${ipAddress}`);

  return { success: true, session_id: sessionId };
}

/**
 * Issue #80 (migration รันครั้งเดียว): แปลง Google access token ดิบที่เคยเก็บไว้ในชีต
 * sessions ก่อนการแก้ไข ให้เป็น SHA-256 hex digest เหมือะที่ createSession เขียนในปัจจุบัน
 * — เซสชันหมดอายุไม่ถูกลบออกจากชีต ดังนั้น credential เดิมจำกว่าจะค้างอยู่ถ้าไม่เยียวยา
 * เรียกจาก GAS editor ครั้งเดียวหลัง deploy (แบบเดียวกับ migrateVaccineRulesTargetAge)
 * เขียนกลับทั้งบริเดียวด้วย setValues ครั้งเดียว และ idempotent (ค่าที่เป็น hex 64 ตัวอยู่แล้วไม่แตะ)
 */
function migrateSessionsTokenDigest() {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName('sessions');
  if (!sheet) return { success: false, error: 'Sheet sessions not found' };

  const range = sheet.getDataRange();
  const values = range.getValues();
  if (values.length <= 1) return { success: true, migrated: 0 };

  const headers = values[0];
  const tokenCol = headers.indexOf('token');
  if (tokenCol === -1) return { success: false, error: 'sessions token column not found' };

  const isSha256Hex = value => /^[0-9a-f]{64}$/.test(String(value || ''));
  let migrated = 0;
  for (let i = 1; i < values.length; i++) {
    const token = values[i][tokenCol];
    if (token === '' || token == null || isSha256Hex(token)) continue;
    values[i][tokenCol] = sanitizeSheetText(sha256Hex_(token));
    migrated++;
  }
  if (migrated > 0) range.setValues(values);
  return { success: true, migrated };
}

/**
 * ลบเซสชัน (Logout)
 */
function deleteSession(token) {
  const ss = getSpreadsheet();
  const sheet = ss.getSheetByName('sessions');
  const data = sheet.getDataRange().getValues();
  
  for (let i = 1; i < data.length; i++) {
    // frontend sends session_id which is in column 1 (index 0)
    if (data[i][0] === token) {
      sheet.deleteRow(i + 1);
      return { success: true };
    }
  }
  return { success: false, message: "Session not found." };
}
