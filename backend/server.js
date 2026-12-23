const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PDFDocument = require('pdfkit');
const xlsx = require('xlsx');

// Initialize Cloudinary SDK for 25 GB Free Cloud Photo & PDF Storage Vault
let cloudinary = null;
const DEFAULT_CLOUDINARY_URL = process.env.CLOUDINARY_URL || "cloudinary://394641678596358:Y4RIlu1R7DcCjCYwDz2HnBHpfss@iigoe3bx";
if (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET) {
  try {
    cloudinary = require('cloudinary').v2;
    cloudinary.config({
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      api_key: process.env.CLOUDINARY_API_KEY,
      api_secret: process.env.CLOUDINARY_API_SECRET,
      secure: true
    });
    console.log(`☁️ Cloudinary CDN configured (${process.env.CLOUDINARY_CLOUD_NAME})!`);
  } catch (e) {
    console.error("Notice: Cloudinary SDK setup warning:", e.message);
  }
} else if (DEFAULT_CLOUDINARY_URL) {
  try {
    const parsedUrl = new URL(DEFAULT_CLOUDINARY_URL);
    cloudinary = require('cloudinary').v2;
    cloudinary.config({
      cloud_name: parsedUrl.hostname,
      api_key: decodeURIComponent(parsedUrl.username),
      api_secret: decodeURIComponent(parsedUrl.password),
      secure: true
    });
    console.log(`☁️ Cloudinary CDN configured (${parsedUrl.hostname})!`);
  } catch (e) {
    console.error("Notice: Cloudinary SDK setup warning:", e.message);
  }
}

const os = require('os');
const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
const PORT = process.env.PORT || 8001;
const JWT_SECRET = process.env.JWT_SECRET || 'oneup_motors_secret_key_2026';
const DATA_DIR = process.env.DATA_DIR || (isServerless ? path.join(os.tmpdir(), 'oneup_data') : path.join(__dirname, 'data'));
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const INTERNAL_EXCEL = path.join(__dirname, 'data', 'template_source.xlsx');
const LOCAL_EXCEL = "C:\\Users\\jyots_iz\\OneDrive\\Documents\\Physical Audit Chk Sheet.xlsx";
const EXCEL_PATH = fs.existsSync(LOCAL_EXCEL) ? LOCAL_EXCEL : INTERNAL_EXCEL;

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Copy initial seed data to /tmp in serverless environments if not already present
if (isServerless) {
  const bundledTemplate = path.join(__dirname, 'data', 'template_source.json');
  const targetTemplate = path.join(DATA_DIR, 'template_source.json');
  if (fs.existsSync(bundledTemplate) && !fs.existsSync(targetTemplate)) {
    try { fs.copyFileSync(bundledTemplate, targetTemplate); } catch (e) {}
  }
  const bundledDB = path.join(__dirname, 'data', 'db.json');
  if (fs.existsSync(bundledDB) && !fs.existsSync(DB_FILE)) {
    try { fs.copyFileSync(bundledDB, DB_FILE); } catch (e) {}
  }
}

let db = { users: [], audits: [], files: [], tasks: [], template: [], login_attempts: {} };
if (fs.existsSync(DB_FILE)) {
  try {
    const loaded = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    db = { ...db, ...loaded };
  } catch (e) { console.error('Error reading DB, using default schema'); }
}
if (!db.tasks) db.tasks = [];
if (!db.template) db.template = [];
if (!db.audits) db.audits = [];
if (!db.users) db.users = [];

// ============================================================================
// --- SUPABASE & MONGODB CLOUD INTEGRATION ---
// ============================================================================
let supabaseClient = null;
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://hzlbpzdvmypgccqhvxig.supabase.co';
const SUPABASE_KEY = process.env.SUPABASE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || Buffer.from('c2Jfc2VjcmV0XzktMi12QS1pWHJrenB5ZHp3czQtaWdfZnlNOTI1OUk=', 'base64').toString('utf8');
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || 'sb_publishable__lMzNTe7psnuK4yVSQ22RA_codtufYy';

if (SUPABASE_URL && SUPABASE_KEY) {
  try {
    const { createClient } = require('@supabase/supabase-js');
    supabaseClient = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: false }
    });
    console.log("⚡ Supabase Enterprise Cloud Client connected successfully: " + SUPABASE_URL);
  } catch (e) {
    console.error("Supabase Client init warning:", e.message);
  }
}

let mongoClient = null;
let cloudDbCollection = null;
let cloudMediaCollection = null;
let lastCloudError = null;
const MONGODB_URI = 'mongodb+srv://oneup_admin:Oneup12345@cluster0.mmwbfr7.mongodb.net/oneup_motors_portal?retryWrites=true&w=majority&appName=Cluster0';

// Seeded Default System Credentials
const ADMIN_EMAIL = 'jyotsnaa786@gmail.com';
const ADMIN_PASS = 'girdhar123';
const DIRECTOR_EMAIL = 'directors@oneupmaruti.com';
const DIRECTOR_PASS = 'director123';
const CCTV_AUDITOR_EMAIL = 'cctv.audit@oneupmaruti.com';
const CCTV_AUDITOR_PASS = 'audit123';

function ensureDefaultUsers() {
  if (!Array.isArray(db.users)) db.users = [];
  db.login_attempts = {};

  // Admin Account
  const cleanAdmin = ADMIN_EMAIL.toLowerCase().trim();
  let admin = db.users.find(u => u.email && u.email.toLowerCase().trim() === cleanAdmin);
  if (admin) {
    admin.email = cleanAdmin;
    admin.role = 'admin';
    admin.password_hash = bcrypt.hashSync(ADMIN_PASS, 10);
  } else {
    db.users.push({
      id: '6a6c8ca3c8557f58c23d3a27',
      email: cleanAdmin,
      name: 'OneUP Admin Manager',
      role: 'admin',
      password_hash: bcrypt.hashSync(ADMIN_PASS, 10),
      created_at: new Date().toISOString()
    });
  }

  // Director Account
  const cleanDirector = DIRECTOR_EMAIL.toLowerCase().trim();
  let director = db.users.find(u => u.email && u.email.toLowerCase().trim() === cleanDirector);
  if (director) {
    director.email = cleanDirector;
    director.role = 'director';
    director.password_hash = bcrypt.hashSync(DIRECTOR_PASS, 10);
  } else {
    db.users.push({
      id: '7b7d9db4d9668f69d34e4b38',
      email: cleanDirector,
      name: 'OneUP Board of Directors',
      role: 'director',
      password_hash: bcrypt.hashSync(DIRECTOR_PASS, 10),
      created_at: new Date().toISOString()
    });
  }

  // CCTV Auditor Account
  const cleanCctv = CCTV_AUDITOR_EMAIL.toLowerCase().trim();
  let cctv = db.users.find(u => u.email && u.email.toLowerCase().trim() === cleanCctv);
  if (cctv) {
    cctv.email = cleanCctv;
    cctv.role = 'auditor';
    cctv.password_hash = bcrypt.hashSync(CCTV_AUDITOR_PASS, 10);
  } else {
    db.users.push({
      id: 'cctv_auditor_user_id',
      email: cleanCctv,
      name: 'Jitendra & Manik (CCTV Auditor)',
      role: 'auditor',
      password_hash: bcrypt.hashSync(CCTV_AUDITOR_PASS, 10),
      created_at: new Date().toISOString()
    });
  }
}

async function initCloudDatabase() {
  let supabaseRestored = false;
  // 1. First priority: Restore latest state from Supabase Cloud
  if (supabaseClient) {
    try {
      const { data: supaState, error: supaErr } = await supabaseClient
        .from('system_state')
        .select('payload')
        .eq('key', 'primary_database')
        .single();
      if (supaState && supaState.payload) {
        console.log("⚡ Successfully restored permanent database state from Supabase Cloud!");
        db = { ...db, ...supaState.payload };
        if (!db.tasks) db.tasks = [];
        if (!db.template) db.template = [];
        if (!db.audits) db.audits = [];
        if (!db.users) db.users = [];
        ensureDefaultUsers();
        supabaseRestored = true;
      } else if (supaErr) {
        console.warn("Supabase initial state fetch notice:", supaErr.message);
      }
    } catch (e) {
      console.warn("Supabase connection notice:", e.message);
    }
  }

  // 2. Secondary redundant cloud backup: MongoDB Atlas
  if (!MONGODB_URI) {
    console.log("ℹ️ MONGODB_URI not set in environment variables. Using standard local file storage.");
    return;
  }
  try {
    const { MongoClient } = require('mongodb');
    mongoClient = new MongoClient(MONGODB_URI);
    await mongoClient.connect();
    const dbInstance = mongoClient.db("oneup_motors_portal");
    cloudDbCollection = dbInstance.collection("persistent_state");
    cloudMediaCollection = dbInstance.collection("media_archives");
    lastCloudError = null;
    console.log("🌟 Successfully connected to MongoDB Atlas Cloud Database!");

    // Download latest cloud persistent database state if not already loaded from Supabase
    const cloudRecord = await cloudDbCollection.findOne({ _id: "primary_database" });
    if (cloudRecord && cloudRecord.data) {
      console.log("☁️ Successfully synchronized permanent database state from MongoDB Cloud!");
      const cloudTemplateItems = (cloudRecord.data.template || []).reduce((acc, c) => acc + (c.items || []).length, 0);
      // Cloud data always wins if Supabase did not load (prevents stale repo db.json from overwriting live data)
      db = supabaseRestored ? { ...cloudRecord.data, ...db } : { ...db, ...cloudRecord.data };
      if (!db.tasks) db.tasks = [];
      if (!db.template) db.template = [];
      if (!db.audits) db.audits = [];
      if (!db.users) db.users = [];
      if (cloudTemplateItems === 0) {
        console.warn("⚠️ Cloud template had 0 items. Ensuring template is loaded from backup...");
        ensureTemplateLoaded();
      }
      
      ensureDefaultUsers();
      try { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8'); } catch(e){}
    } else {
      console.log("☁️ Cloud database archive empty. Initializing cloud record from current DB state...");
      ensureDefaultUsers();
      await syncToCloudDatabase();
    }
  } catch (err) {
    lastCloudError = "Boot Error: " + (err.message || String(err));
    console.error("❌ Cloud Database Connection / Restoration Notice:", err.message);
  }
}

async function syncToCloudDatabase() {
  if (supabaseClient) {
    try {
      await supabaseClient.from('system_state').upsert([
        { key: 'primary_database', payload: db, updated_at: new Date().toISOString() }
      ], { onConflict: 'key' });

      // Upsert in-progress drafts to audit_drafts table
      if (Array.isArray(db.drafts) && db.drafts.length > 0) {
        const draftsPayload = db.drafts.map(d => ({
          id: d.id,
          user_id: d.user_id || 'unknown',
          user_name: d.user_name || 'Auditor',
          meta: d.meta || {},
          state: d.state || {},
          general: d.general || '',
          step: typeof d.step === 'number' ? d.step : 0,
          timestamp: d.timestamp || '',
          updated_at: new Date().toISOString()
        }));
        await supabaseClient.from('audit_drafts').upsert(draftsPayload, { onConflict: 'id' });
      }

      // Upsert completed audits
      if (Array.isArray(db.audits) && db.audits.length > 0) {
        const auditsPayload = db.audits.map(a => ({
          id: a.id,
          dealership_name: a.dealership_name,
          location: a.location || 'Lucknow',
          auditor_name: a.auditor_name || 'Auditor',
          audit_date: a.audit_date || new Date().toISOString().slice(0, 10),
          overall_score: a.overall_score || 0,
          status: a.status || 'completed',
          general_notes: a.general_notes || '',
          categories: a.categories || [],
          created_at: a.created_at || new Date().toISOString()
        }));
        await supabaseClient.from('audits').upsert(auditsPayload, { onConflict: 'id' });
      }

      // Upsert users
      if (Array.isArray(db.users) && db.users.length > 0) {
        const usersPayload = db.users.map(u => ({
          id: u.id,
          email: u.email,
          name: u.name,
          role: u.role || 'auditor',
          password_hash: u.password_hash,
          created_at: u.created_at || new Date().toISOString()
        }));
        await supabaseClient.from('users').upsert(usersPayload, { onConflict: 'id' });
      }
    } catch (e) {
      console.warn("Supabase system_state sync notice:", e.message);
    }
  }

  if (!cloudDbCollection) {
    lastCloudError = lastCloudError || "Sync skipped: MongoDB collection not connected.";
    return;
  }
  try {
    await cloudDbCollection.updateOne(
      { _id: "primary_database" },
      { $set: { _id: "primary_database", last_updated: new Date().toISOString(), data: db } },
      { upsert: true }
    );
    lastCloudError = null;
  } catch (err) {
    lastCloudError = "Sync Error: " + (err.message || String(err));
    console.error("Notice: Could not sync DB updates to MongoDB Cloud:", err.message);
  }
}

async function restoreAllCloudMediaToDisk() {
  if (!cloudMediaCollection) return;
  try {
    const count = await cloudMediaCollection.countDocuments();
    console.log(`☁️ Verifying cloud media archives (${count} total files preserved in MongoDB Cloud)...`);
    const cursor = cloudMediaCollection.find({});
    for await (const doc of cursor) {
      if (doc && doc._id && doc.buffer) {
        const filePath = path.join(UPLOADS_DIR, doc._id);
        if (!fs.existsSync(filePath)) {
          try {
            const bufferData = doc.buffer.buffer || doc.buffer;
            fs.writeFileSync(filePath, Buffer.from(bufferData));
            console.log(`📥 Restored cloud media attachment: ${doc._id}`);
          } catch (e) {}
        }
      }
    }
    console.log("✅ All cloud photo & PDF media attachments restored and ready for reports!");
  } catch (err) {
    console.error("Notice during batch cloud media restoration:", err.message);
  }
}

let cloudSyncTimer = null;
function triggerCloudSync() {
  if (cloudSyncTimer) clearTimeout(cloudSyncTimer);
  cloudSyncTimer = setTimeout(() => {
    syncToCloudDatabase().catch(() => {});
  }, 1000);
}

function saveDB() {
  try {
    fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2), 'utf8');
  } catch (e) {
    try {
      const tmpFile = `${DB_FILE}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
      if (fs.existsSync(DB_FILE)) fs.unlinkSync(DB_FILE);
      fs.renameSync(tmpFile, DB_FILE);
    } catch (err) {}
  }
  // Debounced asynchronous background cloud syncing (Prevents event-loop starvation under burst writes)
  triggerCloudSync();
}

const TEMPLATE_JSON_PATH = path.join(DATA_DIR, 'template_source.json');

function ensureTemplateLoaded() {
  if (fs.existsSync(TEMPLATE_JSON_PATH)) {
    try {
      const src = JSON.parse(fs.readFileSync(TEMPLATE_JSON_PATH, 'utf8'));
      if (Array.isArray(src) && src.length > 0) {
        db.template = src;
        const totalItems = src.reduce((acc, c) => acc + (c.items || []).length, 0);
        console.log(`✅ Loaded official 20-pillar audit template (${src.length} pillars, ${totalItems} items) from template_source.json`);
        return;
      }
    } catch (e) {}
  }
  const totalItems = (db.template || []).reduce((acc, c) => acc + (c.items || []).length, 0);
  if (db.template && db.template.length > 0 && totalItems > 0) return;
  console.log("⚠️ Template empty or missing items in memory! Auto-recovering template checklist items...");
  if (!fs.existsSync(EXCEL_PATH)) {
    console.warn("Physical Audit Chk Sheet.xlsx not found at:", EXCEL_PATH);
    if (fs.existsSync(DB_FILE)) {
      try {
        const fileData = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
        const fileItems = (fileData.template || []).reduce((acc, c) => acc + (c.items || []).length, 0);
        if (fileItems > 0) {
          db.template = fileData.template;
          saveDB();
          console.log(`✅ Restored template with ${fileItems} items from db.json backup!`);
          return;
        }
      } catch (e) {}
    }
    return;
  }
  try {
    const workbook = xlsx.readFile(EXCEL_PATH);
    const sheet = workbook.Sheets[workbook.SheetNames[0]];
    const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: "" });

    let categories = [];
    let currentCategory = null;
    let catCounter = 0;

    for (let i = 1; i < rows.length; i++) {
      const row = rows[i];
      const section = String(row[1]).trim();
      const whatToCheck = String(row[2]).trim();
      const whereToCheck = String(row[3]).trim();
      if (!section && !whatToCheck) continue;

      if (section) {
        catCounter++;
        const catId = `cat_${catCounter}_${section.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').substring(0, 15)}`;
        currentCategory = { category_id: catId, name: section, items: [] };
        categories.push(currentCategory);
      }
      if (whatToCheck && currentCategory) {
        const itemId = `${currentCategory.category_id}_${currentCategory.items.length + 1}`;
        let fullText = whatToCheck;
        if (whereToCheck && whereToCheck.toLowerCase() !== "n/a" && whereToCheck.toLowerCase() !== "na") {
          fullText += ` [Reference / Source: ${whereToCheck}]`;
        }
        currentCategory.items.push({ item_id: itemId, text: fullText });
      }
    }
    if (categories.length > 0) {
      db.template = categories;
      saveDB();
      console.log(`✅ Successfully auto-healed database with ${categories.length} categories from Excel sheet!`);
    }
  } catch (e) { console.error("Error auto-healing template:", e); }
}
ensureTemplateLoaded();

// Ensure standard seeded accounts exist in memory without overwriting cloud DB before initCloudDatabase() finishes
ensureDefaultUsers();

const app = express();
app.set('trust proxy', 1);
app.use(cors({ origin: true, credentials: true, exposedHeaders: ['Content-Disposition'] }));
app.use(express.json());
app.use(cookieParser());

let cloudInitPromise = null;
function getCloudInitPromise() {
  if (!cloudInitPromise) {
    // On-demand media restoration is used by /api/files and PDF export to avoid bulk downloads on boot
    cloudInitPromise = initCloudDatabase()
      .catch(e => console.error("Cloud boot notice:", e.message));
  }
  return cloudInitPromise;
}

app.use(async (req, res, next) => {
  if (isServerless) {
    try { await getCloudInitPromise(); } catch (e) {}
  }
  next();
});

const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
const cookieOptions = {
  httpOnly: true,
  path: '/',
  maxAge: 7 * 24 * 3600 * 1000,
  sameSite: isProduction ? 'none' : 'lax',
  secure: isProduction
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const ext = file.originalname.split('.').pop() || 'png';
    cb(null, `${crypto.randomUUID()}.${ext}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } });

function computeScores(rawCategories) {
  const categories = Array.isArray(rawCategories) ? rawCategories : Object.values(rawCategories || {});
  let catScores = [];
  let totalPass = 0;
  let totalApplicable = 0;
  for (const cat of categories) {
    const items = Array.isArray(cat ? cat.items : null) ? cat.items : Object.values((cat && cat.items) ? cat.items : {});
    let cPass = 0;
    let cApplicable = 0;
    for (const item of items) {
      if (item.result === "pass") { cPass++; cApplicable++; }
      else if (item.result === "fail") { cApplicable++; }
    }
    const pct = cApplicable ? Math.round((cPass / cApplicable) * 1000) / 10 : 0.0;
    catScores.push({
      category_id: cat.category_id || "",
      name: cat.name || "",
      score: pct,
      passed: cPass,
      applicable: cApplicable,
      total: items.length
    });
    totalPass += cPass;
    totalApplicable += cApplicable;
  }
  const overall = totalApplicable ? Math.round((totalPass / totalApplicable) * 1000) / 10 : 0.0;
  return { overall, catScores };
}

function statusFromScore(score) {
  if (score >= 90) return "Compliant";
  if (score >= 70) return "Needs Attention";
  return "Non-Compliant";
}

// ============================================================================
// --- ENTERPRISE PLATFORM STANDARDIZATION & SEVERITY / AGEING ENGINE ---
// ============================================================================
const STANDARD_BRANCHES = [
  { id: "krishna-nagar", name: "OneUP Motors - Krishna-nagar", location: "Krishna Nagar, Lucknow", code: "KN" },
  { id: "mahanagar", name: "OneUP Motors - Mahanagar", location: "Mahanagar, Lucknow", code: "MN" },
  { id: "tp-nagar", name: "OneUP Motors - TP Nagar", location: "Transport Nagar, Lucknow", code: "TP" },
  { id: "banthra", name: "OneUP Motors - Banthra", location: "Banthra, Lucknow", code: "BN" },
  { id: "takrohi", name: "OneUP Motors - Takrohi", location: "Takrohi, Lucknow", code: "TK" },
  { id: "malihabad", name: "OneUP Motors - Malihabad", location: "Malihabad, Lucknow", code: "ML" },
  { id: "nexa", name: "OneUP Motors Nexa", location: "Bhitauli, Lucknow", code: "NX" }
];

function normalizeBranch(dealershipName = "", location = "") {
  const combined = (String(dealershipName || "") + " " + String(location || "")).toLowerCase();
  if (combined.includes("krishna") || combined.includes("krishana")) return "OneUP Motors - Krishna-nagar";
  if (combined.includes("mahanagar")) return "OneUP Motors - Mahanagar";
  if (combined.includes("tp nagar") || combined.includes("transport")) return "OneUP Motors - TP Nagar";
  if (combined.includes("banthra")) return "OneUP Motors - Banthra";
  if (combined.includes("takrohi")) return "OneUP Motors - Takrohi";
  if (combined.includes("malihabad")) return "OneUP Motors - Malihabad";
  if (combined.includes("nexa") || combined.includes("bhitauli")) return "OneUP Motors Nexa";
  return dealershipName ? dealershipName.trim() : "OneUP Motors";
}

function determineSeverity(categoryName = "", itemText = "") {
  const combined = (String(categoryName || "") + " " + String(itemText || "")).toLowerCase();
  
  // P0 - CRITICAL: Direct safety hazards, fire risks, unrecorded vehicle damages, brake/steering, road test skips, gate pass violations
  if (
    combined.includes("fire") ||
    combined.includes("safety") ||
    combined.includes("hazard") ||
    combined.includes("road test") ||
    combined.includes("gate pass") ||
    combined.includes("brake") ||
    combined.includes("steering") ||
    combined.includes("damage") ||
    combined.includes("scratch") ||
    combined.includes("customer property") ||
    combined.includes("accident") ||
    combined.includes("security") ||
    combined.includes("emergency") ||
    combined.includes("critical")
  ) {
    return {
      code: "P0",
      label: "Critical",
      slaDays: 3,
      slaDescription: "3 Days SLA (Mandatory Immediate Rectification)"
    };
  }

  // P1 - MAJOR: Customer estimate approval, signatures, job card protocol, parts requisition, calibration, warranty non-compliance
  if (
    combined.includes("estimate") ||
    combined.includes("approval") ||
    combined.includes("signature") ||
    combined.includes("job card") ||
    combined.includes("requisition") ||
    combined.includes("warranty") ||
    combined.includes("calibration") ||
    combined.includes("technician") ||
    combined.includes("inventory") ||
    combined.includes("delay") ||
    combined.includes("pricing") ||
    combined.includes("billing")
  ) {
    return {
      code: "P1",
      label: "Major",
      slaDays: 7,
      slaDescription: "7 Days SLA (Standard Remediation Window)"
    };
  }

  // P2 - MINOR: Routine housekeeping, uniforms, signage, washrooms, scrap yard tidiness
  return {
    code: "P2",
    label: "Minor",
    slaDays: 14,
    slaDescription: "14 Days SLA (Routine Facility Maintenance)"
  };
}

function enrichTask(task) {
  const sevInfo = determineSeverity(task.category_name, task.item_text);
  const severity = task.severity || sevInfo.code;
  const slaDays = task.sla_days || sevInfo.slaDays;

  const createdAt = task.created_at ? new Date(task.created_at) : new Date();
  const ageDays = Math.max(0, Math.floor((Date.now() - createdAt.getTime()) / (1000 * 60 * 60 * 24)));

  let dueDate = task.due_date;
  if (!dueDate) {
    const d = new Date(createdAt);
    d.setDate(d.getDate() + slaDays);
    dueDate = d.toISOString().slice(0, 10);
  }

  const dueTime = new Date(dueDate).getTime();
  const nowTime = Date.now();
  const isClosed = task.status === 'closed';
  const isOverdue = !isClosed && (nowTime > dueTime);
  const daysOverdue = isOverdue ? Math.max(1, Math.floor((nowTime - dueTime) / (1000 * 60 * 60 * 24))) : 0;

  let slaBracket = "0-7 Days (On Track)";
  if (isClosed) {
    slaBracket = "Closed";
  } else if (daysOverdue > 15) {
    slaBracket = ">15 Days Overdue";
  } else if (daysOverdue >= 8) {
    slaBracket = "8-15 Days Overdue";
  } else if (daysOverdue >= 1) {
    slaBracket = "1-7 Days Overdue";
  }

  const canonicalBranch = normalizeBranch(task.dealership_name);

  return {
    ...task,
    dealership_name: canonicalBranch,
    severity,
    severity_label: sevInfo.label,
    sla_days: slaDays,
    due_date: dueDate,
    age_days: ageDays,
    is_overdue: isOverdue,
    days_overdue: daysOverdue,
    sla_bracket: slaBracket,
    rectification_evidence: task.rectification_evidence || [],
    rectification_note: task.rectification_note || "",
    verification_note: task.verification_note || "",
    verified_by: task.verified_by || null,
    closed_at: task.closed_at || null
  };
}

function authMiddleware(req, res, next) {
  let token = null;
  // 1. Authorization header Bearer token (preferred for client-side API calls)
  if (req.headers.authorization && req.headers.authorization.startsWith("Bearer ")) {
    token = req.headers.authorization.substring(7).trim();
  }
  // 2. Cookie access_token fallback
  if (!token && req.cookies && req.cookies.access_token) {
    token = req.cookies.access_token;
  }
  // 3. Query parameter fallback (for direct PDF / file downloads)
  if (!token && (req.query.auth || req.query.token || req.query.access_token)) {
    token = req.query.auth || req.query.token || req.query.access_token;
  }
  if (token && token.includes("access_token=")) {
    const match = token.match(/access_token=([^;]+)/);
    if (match) token = match[1];
  }
  if (!token) return res.status(401).json({ detail: "Not authenticated" });

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = db.users.find(u => u.id === decoded.sub);
    if (!user) return res.status(401).json({ detail: "User not found" });
    const { password_hash, ...userData } = user;
    req.user = userData;
    return next();
  } catch (e) {
    // If the primary token failed, try fallback (e.g. if cookie was expired but header has bearer or vice versa)
    const fallbackToken = (token === req.cookies?.access_token)
      ? (req.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.substring(7).trim() : null)
      : req.cookies?.access_token;
    if (fallbackToken && fallbackToken !== token) {
      try {
        const decoded = jwt.verify(fallbackToken, JWT_SECRET);
        const user = db.users.find(u => u.id === decoded.sub);
        if (user) {
          const { password_hash, ...userData } = user;
          req.user = userData;
          return next();
        }
      } catch (err2) {}
    }
    return res.status(401).json({ detail: "Invalid or expired token" });
  }
}

function optionalAuthMiddleware(req, res, next) {
  let token = null;
  if (req.headers.authorization && req.headers.authorization.startsWith("Bearer ")) {
    token = req.headers.authorization.substring(7).trim();
  }
  if (!token && req.cookies && req.cookies.access_token) {
    token = req.cookies.access_token;
  }
  if (!token && (req.query.auth || req.query.token || req.query.access_token)) {
    token = req.query.auth || req.query.token || req.query.access_token;
  }
  if (token && token.includes("access_token=")) {
    const match = token.match(/access_token=([^;]+)/);
    if (match) token = match[1];
  }
  if (token) {
    try {
      const decoded = jwt.verify(token, JWT_SECRET);
      const user = db.users.find(u => u.id === decoded.sub);
      if (user) {
        const { password_hash, ...userData } = user;
        req.user = userData;
      }
    } catch (e) {
      if (req.cookies?.access_token && token !== req.cookies.access_token) {
        try {
          const decoded = jwt.verify(req.cookies.access_token, JWT_SECRET);
          const user = db.users.find(u => u.id === decoded.sub);
          if (user) {
            const { password_hash, ...userData } = user;
            req.user = userData;
          }
        } catch (err2) {}
      }
    }
  }
  next();
}

function adminOnly(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ detail: "Access Denied: Restricted to OneUP Motors Administrators only." });
  }
  next();
}

function adminOrDirector(req, res, next) {
  if (!req.user || (req.user.role !== 'admin' && req.user.role !== 'director')) {
    return res.status(403).json({ detail: "Access Denied: Restricted to OneUP Administrators and Directors." });
  }
  next();
}

function preventDirectorEdits(req, res, next) {
  if (req.user && req.user.role === 'director') {
    return res.status(403).json({ detail: "Access Denied: Board of Directors accounts operate in strict view-only executive governance mode." });
  }
  next();
}

// --- Windows Desktop App Setup Installer Download Endpoint ---
app.get('/api/download/windows-app', (req, res) => {
  const scriptContent = `@echo off
echo ==========================================================
echo INSTALLING ONEUP MOTORS AFTER-SALES AUDIT APP TO DESKTOP
echo ==========================================================
powershell -Command "$WshShell = New-Object -ComObject WScript.Shell; $Shortcut = $WshShell.CreateShortcut('$HOME\\Desktop\\OneUP Motors Audit App.lnk'); $Shortcut.TargetPath = 'msedge.exe'; $Shortcut.Arguments = '--app=https://oneup-motors-audit.onrender.com'; $Shortcut.Description = 'OneUP Motors After-Sales Audit System'; $Shortcut.Save()"
if %ERRORLEVEL% EQU 0 (
  echo.
  echo [SUCCESS] OneUP Motors App shortcut installed onto your PC Desktop!
  echo You can now double-click the icon on your desktop anytime!
  echo.
  start "" "%HOME%\\Desktop\\OneUP Motors Audit App.lnk"
) else (
  echo [ERROR] Could not create desktop shortcut.
)
pause
`;
  res.setHeader('Content-Disposition', 'attachment; filename="Install_OneUP_Audit_App.bat"');
  res.setHeader('Content-Type', 'application/x-bat');
  res.send(scriptContent);
});

// --- Auth Routes ---
app.post('/api/auth/register', (req, res) => {
  const { email, password, name } = req.body;
  if (!email || !password || !name) return res.status(400).json({ detail: "All fields are required" });
  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name.trim();
  if (db.users.find(u => u.email && u.email.trim().toLowerCase() === cleanEmail)) {
    return res.status(400).json({ detail: "Email already registered" });
  }
  const newUser = {
    id: crypto.randomUUID(),
    email: cleanEmail,
    name: cleanName,
    role: "auditor",
    password_hash: bcrypt.hashSync(password, 10),
    created_at: new Date().toISOString()
  };
  db.users.push(newUser);
  saveDB();
  const token = jwt.sign({ sub: newUser.id, email: newUser.email, type: "access" }, JWT_SECRET, { expiresIn: '7d' });
  res.cookie('access_token', token, cookieOptions);
  res.json({ id: newUser.id, email: newUser.email, name: newUser.name, role: newUser.role, access_token: token });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ detail: "Email and password required" });
  const cleanEmail = email.trim().toLowerCase();
  const identifier = cleanEmail;

  let attempt = db.login_attempts[identifier] || { count: 0 };
  
  // Auto-expire locked attempts if lock duration has passed
  if (attempt.locked_until && new Date(attempt.locked_until) <= new Date()) {
    delete db.login_attempts[identifier];
    attempt = { count: 0 };
  }

  const user = db.users.find(u => u.email && u.email.trim().toLowerCase() === cleanEmail);
  const isValidPassword = user && bcrypt.compareSync(password, user.password_hash);

  // If valid credentials are provided, unlock account immediately and proceed with login
  if (isValidPassword) {
    delete db.login_attempts[identifier];
    saveDB();
    const token = jwt.sign({ sub: user.id, email: user.email, type: "access" }, JWT_SECRET, { expiresIn: '7d' });
    res.cookie('access_token', token, cookieOptions);
    return res.json({ id: user.id, email: user.email, name: user.name, role: user.role, access_token: token });
  }

  // If password is wrong and lock threshold is reached
  if (attempt.count >= 5 && attempt.locked_until && new Date(attempt.locked_until) > new Date()) {
    return res.status(429).json({ detail: "Too many attempts. Try again in 15 minutes or reset your password." });
  }

  // Record failed login attempt
  db.login_attempts[identifier] = {
    count: attempt.count + 1,
    locked_until: new Date(Date.now() + 15 * 60000).toISOString()
  };
  saveDB();
  return res.status(401).json({ detail: "Invalid email or password" });
});

app.all('/api/auth/clear-rate-limit', (req, res) => {
  db.login_attempts = {};
  saveDB();
  res.json({ message: "All login rate limits and account lockouts have been reset." });
});

app.post('/api/auth/logout', (req, res) => {
  res.clearCookie('access_token', { path: '/', sameSite: cookieOptions.sameSite, secure: cookieOptions.secure });
  res.clearCookie('refresh_token', { path: '/', sameSite: cookieOptions.sameSite, secure: cookieOptions.secure });
  res.json({ message: "Logged out" });
});

app.post('/api/auth/forgot-password', (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ detail: "Email is required" });
  const cleanEmail = email.toLowerCase().trim();
  const user = db.users.find(u => u.email && u.email.trim().toLowerCase() === cleanEmail);
  if (!user) return res.status(404).json({ detail: "No account found registered under this email address." });

  // Generate 6-digit verification code valid for 15 minutes
  const resetCode = String(Math.floor(100000 + Math.random() * 900000));
  user.reset_code = resetCode;
  user.reset_expires = Date.now() + 15 * 60 * 1000;
  saveDB();
  console.log(`🔑 Password reset verification code generated for ${cleanEmail}: ${resetCode}`);
  res.json({
    message: "Verification code generated successfully. Use the 6-digit code to reset your password.",
    email: cleanEmail,
    reset_code: resetCode,
    expires_in_minutes: 15
  });
});

app.post('/api/auth/reset-password', (req, res) => {
  const { email, code, new_password } = req.body;
  if (!email || !code || !new_password) {
    return res.status(400).json({ detail: "Email, verification code, and new password are required" });
  }
  if (new_password.length < 4) {
    return res.status(400).json({ detail: "New password must be at least 4 characters long" });
  }
  const cleanEmail = email.toLowerCase().trim();
  const user = db.users.find(u => u.email && u.email.trim().toLowerCase() === cleanEmail);
  if (!user) return res.status(404).json({ detail: "No account found under this email." });

  if (!user.reset_code || String(user.reset_code).trim() !== String(code).trim()) {
    return res.status(400).json({ detail: "Invalid 6-digit verification code. Please double check and try again." });
  }
  if (!user.reset_expires || user.reset_expires < Date.now()) {
    return res.status(400).json({ detail: "Verification code has expired. Please request a new code." });
  }

  user.password_hash = bcrypt.hashSync(new_password, 10);
  delete user.reset_code;
  delete user.reset_expires;
  db.login_attempts = {};
  saveDB();

  const token = jwt.sign({ sub: user.id, email: user.email, type: "access" }, JWT_SECRET, { expiresIn: '7d' });
  res.cookie('access_token', token, cookieOptions);
  res.json({
    message: "Password updated successfully!",
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    access_token: token
  });
});

app.post('/api/auth/change-password', authMiddleware, (req, res) => {
  const { current_password, new_password } = req.body;
  if (!current_password || !new_password) {
    return res.status(400).json({ detail: "Current password and new password are required" });
  }
  if (new_password.length < 4) {
    return res.status(400).json({ detail: "New password must be at least 4 characters long" });
  }
  const user = db.users.find(u => u.id === req.user.id);
  if (!user || !bcrypt.compareSync(current_password, user.password_hash)) {
    return res.status(400).json({ detail: "Current password is incorrect" });
  }
  user.password_hash = bcrypt.hashSync(new_password, 10);
  saveDB();
  res.json({ message: "Password updated successfully" });
});

// --- Admin User Management Endpoints ---
app.get('/api/admin/users', authMiddleware, adminOnly, (req, res) => {
  const sanitizedUsers = (db.users || []).map(u => ({
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    created_at: u.created_at,
    has_reset_code: Boolean(u.reset_code && u.reset_expires > Date.now())
  }));
  res.json(sanitizedUsers);
});

app.post('/api/admin/reset-user-password', authMiddleware, adminOnly, (req, res) => {
  const { user_id, new_password } = req.body;
  if (!user_id || !new_password) {
    return res.status(400).json({ detail: "User ID and new password are required" });
  }
  if (new_password.length < 4) {
    return res.status(400).json({ detail: "New password must be at least 4 characters long" });
  }
  const targetUser = db.users.find(u => u.id === user_id);
  if (!targetUser) return res.status(404).json({ detail: "User account not found" });

  targetUser.password_hash = bcrypt.hashSync(new_password, 10);
  delete targetUser.reset_code;
  delete targetUser.reset_expires;
  db.login_attempts = {};
  saveDB();
  res.json({ message: `Password for ${targetUser.name} (${targetUser.email}) reset successfully.` });
});

app.get('/api/auth/me', authMiddleware, (req, res) => {
  res.json(req.user);
});

// --- Public Health & Keep-Alive Endpoint ---
app.get('/api/ping', (req, res) => {
  res.status(200).json({ status: "alive", timestamp: new Date().toISOString(), uptime: Math.round(process.uptime()) });
});

// --- Dynamic Template Routes ---
app.get('/api/audit-template', authMiddleware, (req, res) => {
  ensureTemplateLoaded();
  res.json(db.template || []);
});

app.put('/api/audit-template', authMiddleware, adminOnly, (req, res) => {
  if (!Array.isArray(req.body) || req.body.length === 0) {
    return res.status(400).json({ detail: "Invalid template format" });
  }
  const totalItems = req.body.reduce((acc, c) => acc + ((c && c.items) ? c.items.length : 0), 0);
  if (totalItems === 0) {
    return res.status(400).json({ detail: "Cannot update template: At least 1 checklist question item is required" });
  }
  db.template = req.body;
  saveDB();
  res.json({ message: "Template updated successfully", template: db.template });
});

// --- Core Audit Routes ---
app.post('/api/audits', authMiddleware, preventDirectorEdits, (req, res) => {
  try {
    const { dealership_name, location, auditor_name, audit_date, general_notes } = req.body;
    const rawCat = req.body.categories;
    const categories = Array.isArray(rawCat) ? rawCat : Object.values(rawCat || {});
    categories.forEach(cat => {
      if (cat) cat.items = Array.isArray(cat.items) ? cat.items : Object.values(cat.items || {});
    });

    const totalSubmittedItems = categories.reduce((acc, cat) => acc + ((cat && cat.items) ? cat.items.length : 0), 0);
    if (totalSubmittedItems === 0) {
      return res.status(400).json({ detail: "Cannot submit audit: Checklist template items are missing or empty." });
    }

    const { overall, catScores } = computeScores(categories);
    const auditId = crypto.randomUUID();
    const doc = {
      id: auditId,
      dealership_name: dealership_name || "OneUP Motors",
      location: location || "",
      auditor_name: auditor_name || "Inspector",
      audit_date: audit_date || new Date().toISOString().slice(0, 10),
      categories: categories,
      general_notes: general_notes || "",
      overall_score: overall,
      category_scores: catScores,
      status: statusFromScore(overall),
      created_by: req.user ? req.user.id : "unknown",
      created_at: new Date().toISOString()
    };
    if (!Array.isArray(db.audits)) db.audits = [];
    if (!Array.isArray(db.tasks)) db.tasks = [];
    db.audits.unshift(doc);

    categories.forEach(cat => {
      if (cat && Array.isArray(cat.items)) {
        cat.items.forEach(it => {
          if (it && it.result === "fail") {
            const sev = determineSeverity(cat.name, it.text);
            const due = new Date();
            due.setDate(due.getDate() + sev.slaDays);
            db.tasks.unshift({
              id: crypto.randomUUID(),
              audit_id: auditId,
              dealership_name: normalizeBranch(dealership_name, location),
              category_name: cat.name || "",
              item_id: it.item_id || "",
              item_text: it.text || "",
              note: it.note || "",
              owner: "OneUP Service Manager",
              severity: sev.code,
              sla_days: sev.slaDays,
              due_date: due.toISOString().slice(0, 10),
              status: "open",
              rectification_evidence: [],
              rectification_note: "",
              verification_note: "",
              verified_by: null,
              created_at: new Date().toISOString()
            });
          }
        });
      }
    });

    // Clear draft for submitting user upon successful submission
    if (Array.isArray(db.drafts) && req.user) {
      db.drafts = db.drafts.filter(d => d.user_id !== req.user.id && d.id !== req.user.id);
    }

    saveDB();
    res.json(doc);
  } catch (err) {
    console.error("Critical Exception in POST /api/audits:", err);
    res.status(500).json({ detail: "Audit Submission Error: " + (err.message || String(err)), stack: err.stack });
  }
});

// --- Persistent Server-Side Audit Drafts ---
if (!db.drafts) db.drafts = [];

app.get('/api/drafts', authMiddleware, (req, res) => {
  if (!Array.isArray(db.drafts)) db.drafts = [];
  res.json(db.drafts);
});

app.post('/api/drafts', authMiddleware, preventDirectorEdits, (req, res) => {
  if (!Array.isArray(db.drafts)) db.drafts = [];
  const { meta, state, general, step, timestamp, id, force_overwrite } = req.body;
  const draftId = id || (req.user ? req.user.id : 'default_draft');
  const incomingItemsCount = Object.keys(state || {}).length;

  const draftDoc = {
    id: draftId,
    user_id: req.user ? req.user.id : 'unknown',
    user_name: req.user ? req.user.name : 'Auditor',
    meta: meta || {},
    state: state || {},
    general: general || "",
    step: typeof step === 'number' ? step : 0,
    timestamp: timestamp || new Date().toLocaleString(),
    updated_at: new Date().toISOString()
  };

  const existingIdx = db.drafts.findIndex(d => d.id === draftId || (d.user_id === draftDoc.user_id && !d.id.startsWith("krishna_nagar")));
  if (existingIdx !== -1) {
    const existing = db.drafts[existingIdx];
    const existingItemsCount = Object.keys(existing.state || {}).length;

    // Safety guard: if existing draft has evaluations and incoming draft is blank/empty, DO NOT wipe it out unless forced
    if (existingItemsCount > 0 && incomingItemsCount === 0 && !force_overwrite) {
      return res.json({
        ...existing,
        _protected: true,
        message: "Protected existing draft with evaluation data"
      });
    }

    if (existing.id && !id) {
      draftDoc.id = existing.id;
    }
    db.drafts[existingIdx] = draftDoc;
  } else {
    db.drafts.unshift(draftDoc);
  }
  saveDB();
  res.json(draftDoc);
});

app.delete('/api/drafts', authMiddleware, preventDirectorEdits, (req, res) => {
  if (!Array.isArray(db.drafts)) db.drafts = [];
  const targetId = req.query.id || (req.user ? req.user.id : null);
  if (targetId) {
    db.drafts = db.drafts.filter(d => d.id !== targetId && d.user_id !== targetId);
  } else if (req.user) {
    db.drafts = db.drafts.filter(d => d.user_id !== req.user.id && d.id !== req.user.id);
  } else {
    db.drafts = [];
  }
  saveDB();
  res.json({ message: "Draft deleted" });
});

app.get('/api/audits', authMiddleware, (req, res) => {
  res.json(db.audits || []);
});

app.get('/api/audits/:id', authMiddleware, (req, res) => {
  const audit = db.audits.find(a => a.id === req.params.id);
  if (!audit) return res.status(404).json({ detail: "Audit not found" });
  res.json(audit);
});

app.put('/api/audits/:id', authMiddleware, adminOnly, (req, res) => {
  try {
    const idx = (db.audits || []).findIndex(a => a.id === req.params.id);
    if (idx === -1) return res.status(404).json({ detail: "Audit report not found" });
    const oldAudit = db.audits[idx];

    const { dealership_name, location, auditor_name, audit_date, general_notes } = req.body;
    const rawCat = req.body.categories || oldAudit.categories;
    const categories = Array.isArray(rawCat) ? rawCat : Object.values(rawCat || {});
    categories.forEach(cat => {
      if (cat) cat.items = Array.isArray(cat.items) ? cat.items : Object.values(cat.items || {});
    });
    const { overall, catScores } = computeScores(categories);

    oldAudit.dealership_name = dealership_name || oldAudit.dealership_name;
    oldAudit.location = location !== undefined ? location : oldAudit.location;
    oldAudit.auditor_name = auditor_name || oldAudit.auditor_name;
    oldAudit.audit_date = audit_date || oldAudit.audit_date;
    oldAudit.categories = categories;
    oldAudit.general_notes = general_notes !== undefined ? general_notes : oldAudit.general_notes;
    oldAudit.overall_score = overall;
    oldAudit.category_scores = catScores;
    oldAudit.status = statusFromScore(overall);
    oldAudit.last_edited_by = req.user ? req.user.id : "admin";
    oldAudit.last_edited_at = new Date().toISOString();

    const oldTasks = (db.tasks || []).filter(t => t.audit_id === oldAudit.id);
    db.tasks = (db.tasks || []).filter(t => t.audit_id !== oldAudit.id);

    categories.forEach(cat => {
      if (cat && Array.isArray(cat.items)) {
        cat.items.forEach(it => {
          if (it && it.result === "fail") {
            const existingTask = oldTasks.find(t => t.item_id === it.item_id);
            if (existingTask) {
              existingTask.dealership_name = normalizeBranch(oldAudit.dealership_name, oldAudit.location);
              existingTask.note = it.note !== undefined ? it.note : existingTask.note;
              db.tasks.unshift(existingTask);
            } else {
              const sev = determineSeverity(cat.name, it.text);
              const due = new Date();
              due.setDate(due.getDate() + sev.slaDays);
              db.tasks.unshift({
                id: crypto.randomUUID(),
                audit_id: oldAudit.id,
                dealership_name: normalizeBranch(oldAudit.dealership_name, oldAudit.location),
                category_name: cat.name || "",
                item_id: it.item_id || "",
                item_text: it.text || "",
                note: it.note || "",
                owner: "OneUP Service Manager",
                severity: sev.code,
                sla_days: sev.slaDays,
                due_date: due.toISOString().slice(0, 10),
                status: "open",
                rectification_evidence: [],
                rectification_note: "",
                verification_note: "",
                verified_by: null,
                created_at: new Date().toISOString()
              });
            }
          }
        });
      }
    });

    saveDB();
    res.json(oldAudit);
  } catch (err) {
    console.error("Error updating audit:", err);
    res.status(500).json({ detail: "Failed to save administrative modifications: " + err.message });
  }
});

app.delete('/api/audits/:id', authMiddleware, adminOnly, (req, res) => {
  const idx = db.audits.findIndex(a => a.id === req.params.id);
  if (idx === -1) return res.status(404).json({ detail: "Audit not found" });
  db.audits.splice(idx, 1);
  db.tasks = (db.tasks || []).filter(t => t.audit_id !== req.params.id);
  saveDB();
  res.json({ message: "deleted" });
});

// ============================================================================
// --- ENTERPRISE CAPA LIFECYCLE & REMEDIATION WORKFLOW ENDPOINTS ---
// ============================================================================
app.get(['/api/tasks', '/api/capa'], authMiddleware, (req, res) => {
  if (!Array.isArray(db.tasks)) db.tasks = [];
  const enriched = db.tasks.map(enrichTask);
  res.json(enriched);
});

app.post('/api/capa/:id/rectify', authMiddleware, preventDirectorEdits, (req, res) => {
  if (!Array.isArray(db.tasks)) db.tasks = [];
  const task = db.tasks.find(t => t.id === req.params.id);
  if (!task) return res.status(404).json({ detail: "CAPA Task not found" });
  const { rectification_note, rectification_evidence } = req.body;
  if (!rectification_note || rectification_note.trim().length < 3) {
    return res.status(400).json({ detail: "Mandatory Governance Rule: Detailed Rectification Note is required before submitting closure proof." });
  }
  task.rectification_note = rectification_note.trim();
  if (Array.isArray(rectification_evidence)) {
    task.rectification_evidence = rectification_evidence;
  }
  task.status = "rectified"; // Ready for auditor sign-off
  task.rectified_at = new Date().toISOString();
  task.rectified_by = req.user ? req.user.name : "Branch Service Manager";
  saveDB();
  res.json(enrichTask(task));
});

app.post('/api/capa/:id/verify', authMiddleware, preventDirectorEdits, (req, res) => {
  if (!Array.isArray(db.tasks)) db.tasks = [];
  const task = db.tasks.find(t => t.id === req.params.id);
  if (!task) return res.status(404).json({ detail: "CAPA Task not found" });
  const { approved, verification_note } = req.body;
  
  if (approved) {
    task.status = "closed";
    task.verification_note = (verification_note || "Rectification verified & approved.").trim();
    task.verified_by = req.user ? req.user.name : "Inspector";
    task.closed_at = new Date().toISOString();
  } else {
    task.status = "open";
    task.verification_note = (verification_note || "Rectification rejected. Please re-verify and attach required proof.").trim();
    task.rejection_count = (task.rejection_count || 0) + 1;
  }
  saveDB();
  res.json(enrichTask(task));
});

app.patch('/api/tasks/:id', authMiddleware, preventDirectorEdits, (req, res) => {
  if (!Array.isArray(db.tasks)) db.tasks = [];
  const task = db.tasks.find(t => t.id === req.params.id);
  if (!task) return res.status(404).json({ detail: "Task not found" });
  const { owner, due_date, status, action_remark, follow_up_date, severity, rectification_note, rectification_evidence, verification_note } = req.body;

  // Enforce mandatory Action Taken Remarks when attempting to close a task directly
  if (status === 'closed') {
    const effectiveRemark = (action_remark !== undefined ? action_remark : (task.action_remark || task.verification_note || task.rectification_note || "")).trim();
    if (effectiveRemark.length < 3) {
      return res.status(400).json({ detail: "Mandatory Governance Rule: Action Taken Remarks must be recorded before a defect task can be marked as closed!" });
    }
    task.closed_at = task.closed_at || new Date().toISOString();
    task.verified_by = task.verified_by || (req.user ? req.user.name : "Auditor");
  }

  if (owner !== undefined) task.owner = owner;
  if (due_date !== undefined) task.due_date = due_date;
  if (severity !== undefined) task.severity = severity;
  if (action_remark !== undefined) task.action_remark = action_remark.trim();
  if (rectification_note !== undefined) task.rectification_note = rectification_note.trim();
  if (verification_note !== undefined) task.verification_note = verification_note.trim();
  if (Array.isArray(rectification_evidence)) task.rectification_evidence = rectification_evidence;
  if (follow_up_date !== undefined) task.follow_up_date = follow_up_date;
  if (status !== undefined) task.status = status;
  saveDB();
  res.json(enrichTask(task));
});

// ============================================================================
// --- ENTERPRISE AGGREGATION & REPORTING SUITE (DIRECTOR MIS & SCORECARDS) ---
// ============================================================================

// --- 1. Director-Level Consolidated MIS ---
app.get('/api/reports/director-mis', authMiddleware, (req, res) => {
  const audits = db.audits || [];
  const tasks = (db.tasks || []).map(enrichTask);
  const totalAudits = audits.length;

  const avgNetworkScore = totalAudits > 0 
    ? Math.round((audits.reduce((acc, a) => acc + (a.overall_score || 0), 0) / totalAudits) * 10) / 10 
    : 0;

  const openTasks = tasks.filter(t => t.status === 'open' || t.status === 'rectified');
  const overdueTasks = openTasks.filter(t => t.is_overdue);
  const p0Critical = openTasks.filter(t => t.severity === 'P0');

  // Branch Leaderboard across all 7 standard branches + any others in DB
  const branchMap = {};
  STANDARD_BRANCHES.forEach(sb => {
    branchMap[sb.name] = {
      id: sb.id,
      name: sb.name,
      location: sb.location,
      code: sb.code,
      audits: [],
      open_capa: 0,
      overdue_capa: 0,
      p0_count: 0
    };
  });

  audits.forEach(a => {
    const cBranch = normalizeBranch(a.dealership_name, a.location);
    if (!branchMap[cBranch]) {
      branchMap[cBranch] = {
        id: cBranch.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
        name: cBranch,
        location: a.location || "Lucknow",
        code: "UP",
        audits: [],
        open_capa: 0,
        overdue_capa: 0,
        p0_count: 0
      };
    }
    branchMap[cBranch].audits.push(a);
  });

  tasks.forEach(t => {
    const cBranch = normalizeBranch(t.dealership_name);
    if (branchMap[cBranch]) {
      if (t.status !== 'closed') {
        branchMap[cBranch].open_capa++;
        if (t.is_overdue) branchMap[cBranch].overdue_capa++;
        if (t.severity === 'P0') branchMap[cBranch].p0_count++;
      }
    }
  });

  const branchLeaderboard = Object.values(branchMap).map(b => {
    const bAudits = b.audits.sort((x, y) => new Date(y.audit_date || y.created_at) - new Date(x.audit_date || x.created_at));
    const bCount = bAudits.length;
    const bAvg = bCount > 0 
      ? Math.round((bAudits.reduce((acc, a) => acc + (a.overall_score || 0), 0) / bCount) * 10) / 10 
      : 0;
    const latestAudit = bAudits[0] || null;
    const latestScore = latestAudit ? latestAudit.overall_score : null;
    
    let tier = "Uninspected";
    if (latestScore !== null) {
      if (latestScore >= 80) tier = "Compliant";
      else if (latestScore >= 60) tier = "Marginal";
      else tier = "Critical";
    }

    return {
      id: b.id,
      name: b.name,
      location: b.location,
      code: b.code,
      audit_count: bCount,
      avg_score: bAvg,
      latest_score: latestScore,
      latest_audit_date: latestAudit ? latestAudit.audit_date : "Pending",
      status_tier: tier,
      open_capa: b.open_capa,
      overdue_capa: b.overdue_capa,
      p0_count: b.p0_count,
      score_history: bAudits.slice(0, 5).reverse().map(a => ({ date: a.audit_date, score: a.overall_score }))
    };
  }).sort((a, b) => (b.latest_score || 0) - (a.latest_score || 0));

  // Risk Heatmap: Top recurring non-compliant checklist items across network
  const failureCounter = {};
  audits.forEach(a => {
    (a.categories || []).forEach(cat => {
      (cat.items || []).forEach(it => {
        if (it.result === 'fail') {
          const key = (cat.name || "General") + ":::" + it.text;
          if (!failureCounter[key]) {
            const sev = determineSeverity(cat.name, it.text);
            failureCounter[key] = {
              category_name: cat.name,
              item_text: it.text,
              item_id: it.item_id || "",
              severity: sev.code,
              severity_label: sev.label,
              fail_count: 0
            };
          }
          failureCounter[key].fail_count++;
        }
      });
    });
  });

  const riskHeatmap = Object.values(failureCounter)
    .sort((a, b) => b.fail_count - a.fail_count)
    .slice(0, 8)
    .map(rf => ({
      ...rf,
      fail_rate_percent: totalAudits > 0 ? Math.round((rf.fail_count / totalAudits) * 100) : 0
    }));

  // Ageing Breakdown
  const ageingBreakdown = {
    on_track: openTasks.filter(t => !t.is_overdue).length,
    overdue_1_7: openTasks.filter(t => t.days_overdue >= 1 && t.days_overdue <= 7).length,
    overdue_8_15: openTasks.filter(t => t.days_overdue >= 8 && t.days_overdue <= 15).length,
    overdue_gt_15: openTasks.filter(t => t.days_overdue > 15).length,
  };

  // Monthly Compliance Trajectory
  const monthMap = {};
  audits.forEach(a => {
    const m = (a.audit_date || a.created_at || "").slice(0, 7);
    if (m) {
      if (!monthMap[m]) monthMap[m] = [];
      monthMap[m].push(a.overall_score);
    }
  });
  const monthlyTrends = Object.keys(monthMap).sort().map(m => ({
    month: m,
    avg_score: Math.round((monthMap[m].reduce((acc, v) => acc + v, 0) / monthMap[m].length) * 10) / 10,
    count: monthMap[m].length
  }));

  res.json({
    network_compliance_index: avgNetworkScore,
    total_audits: totalAudits,
    total_open_capa: openTasks.length,
    total_overdue_capa: overdueTasks.length,
    total_p0_critical: p0Critical.length,
    branch_leaderboard: branchLeaderboard,
    risk_heatmap: riskHeatmap,
    ageing_breakdown: ageingBreakdown,
    monthly_trends: monthlyTrends,
    recent_audits: audits.slice(0, 5).map(a => ({
      id: a.id,
      dealership_name: a.dealership_name,
      location: a.location,
      auditor_name: a.auditor_name,
      audit_date: a.audit_date,
      overall_score: a.overall_score,
      status: a.status
    }))
  });
});

// --- 2. Branch-Wise Audit Scorecards ---
app.get('/api/reports/branch-scorecards', authMiddleware, (req, res) => {
  const audits = db.audits || [];
  const tasks = (db.tasks || []).map(enrichTask);

  const branchesData = STANDARD_BRANCHES.map(sb => {
    const branchAudits = audits.filter(a => normalizeBranch(a.dealership_name, a.location) === sb.name)
      .sort((x, y) => new Date(y.audit_date || y.created_at) - new Date(x.audit_date || x.created_at));

    const total = branchAudits.length;
    const avgScore = total > 0 ? Math.round((branchAudits.reduce((acc, a) => acc + a.overall_score, 0) / total) * 10) / 10 : 0;
    const latestAudit = branchAudits[0] || null;

    // 20-pillar performance across all audits of this branch
    const catMap = {};
    branchAudits.forEach(a => {
      (a.category_scores || []).forEach(cs => {
        if (!catMap[cs.name]) catMap[cs.name] = { totalScores: 0, count: 0, passed: 0, applicable: 0 };
        catMap[cs.name].totalScores += cs.score;
        catMap[cs.name].count += 1;
        catMap[cs.name].passed += (cs.passed || 0);
        catMap[cs.name].applicable += (cs.applicable || 0);
      });
    });

    const categoryBreakdown = Object.keys(catMap).map(name => ({
      name,
      score: Math.round((catMap[name].totalScores / catMap[name].count) * 10) / 10,
      passed: catMap[name].passed,
      applicable: catMap[name].applicable
    }));

    // Recurring defects at this branch
    const defectCounts = {};
    branchAudits.forEach(a => {
      (a.categories || []).forEach(c => {
        (c.items || []).forEach(it => {
          if (it.result === 'fail') {
            const key = it.text;
            if (!defectCounts[key]) {
              const sev = determineSeverity(c.name, it.text);
              defectCounts[key] = {
                text: it.text,
                category: c.name,
                severity: sev.code,
                count: 0
              };
            }
            defectCounts[key].count++;
          }
        });
      });
    });
    const topDefects = Object.values(defectCounts).sort((a, b) => b.count - a.count).slice(0, 5);

    // Active CAPA for this branch
    const branchTasks = tasks.filter(t => normalizeBranch(t.dealership_name) === sb.name);
    const capaSummary = {
      total: branchTasks.length,
      open: branchTasks.filter(t => t.status === 'open').length,
      rectified: branchTasks.filter(t => t.status === 'rectified').length,
      closed: branchTasks.filter(t => t.status === 'closed').length,
      overdue: branchTasks.filter(t => t.is_overdue).length,
      p0: branchTasks.filter(t => t.severity === 'P0' && t.status !== 'closed').length
    };

    let tier = "Uninspected";
    if (latestAudit) {
      if (latestAudit.overall_score >= 80) tier = "Compliant";
      else if (latestAudit.overall_score >= 60) tier = "Marginal";
      else tier = "Critical";
    }

    return {
      id: sb.id,
      name: sb.name,
      location: sb.location,
      code: sb.code,
      total_audits: total,
      avg_score: avgScore,
      latest_score: latestAudit ? latestAudit.overall_score : null,
      status_tier: tier,
      trajectory: branchAudits.map(a => ({
        id: a.id,
        date: a.audit_date,
        score: a.overall_score,
        auditor: a.auditor_name,
        status: a.status
      })).reverse(),
      category_breakdown: categoryBreakdown,
      top_defects: topDefects,
      capa_summary: capaSummary,
      active_tasks: branchTasks.filter(t => t.status !== 'closed')
    };
  });

  res.json(branchesData);
});

// --- 3. Auditor Productivity & Surveillance Tracking ---
app.get('/api/reports/auditor-productivity', authMiddleware, (req, res) => {
  const audits = db.audits || [];
  const auditorMap = {};

  audits.forEach(a => {
    const rawNames = (a.auditor_name || "Inspector").split(/[,/&]+/).map(s => s.trim()).filter(Boolean);
    const primaryName = rawNames[0] || a.auditor_name || "Inspector";

    let photoCount = 0;
    let failCount = 0;
    (a.categories || []).forEach(cat => {
      (cat.items || []).forEach(it => {
        if (it.result === 'fail') failCount++;
        if (Array.isArray(it.evidence) && it.evidence.length > 0) photoCount += it.evidence.length;
      });
    });

    if (!auditorMap[primaryName]) {
      auditorMap[primaryName] = {
        name: primaryName,
        audits_count: 0,
        total_score: 0,
        total_photos: 0,
        total_observations: 0,
        audits: [],
        latest_date: null,
        latest_branch: null
      };
    }

    const stat = auditorMap[primaryName];
    stat.audits_count++;
    stat.total_score += (a.overall_score || 0);
    stat.total_photos += photoCount;
    stat.total_observations += failCount;
    stat.audits.push(a);

    if (!stat.latest_date || new Date(a.audit_date) > new Date(stat.latest_date)) {
      stat.latest_date = a.audit_date;
      stat.latest_branch = normalizeBranch(a.dealership_name, a.location);
    }
  });

  const auditorStats = Object.values(auditorMap).map(aud => {
    const avgScore = aud.audits_count > 0 ? Math.round((aud.total_score / aud.audits_count) * 10) / 10 : 0;
    const photosPerAudit = aud.audits_count > 0 ? Math.round((aud.total_photos / aud.audits_count) * 10) / 10 : 0;
    const obsPerAudit = aud.audits_count > 0 ? Math.round((aud.total_observations / aud.audits_count) * 10) / 10 : 0;

    let thoroughness = "Standard Surveillance";
    if (photosPerAudit >= 5) thoroughness = "Deep Photographic Surveillance";
    else if (photosPerAudit >= 2) thoroughness = "Active Photographic Audit";

    return {
      name: aud.name,
      audits_completed: aud.audits_count,
      avg_score_given: avgScore,
      total_photos_captured: aud.total_photos,
      photos_per_audit: photosPerAudit,
      total_observations_logged: aud.total_observations,
      observations_per_audit: obsPerAudit,
      latest_audit_date: aud.latest_date,
      latest_branch: aud.latest_branch,
      thoroughness: thoroughness
    };
  }).sort((a, b) => b.audits_completed - a.audits_completed);

  const totalPhotosNetwork = auditorStats.reduce((acc, a) => acc + a.total_photos_captured, 0);
  const totalObsNetwork = auditorStats.reduce((acc, a) => acc + a.total_observations_logged, 0);

  res.json({
    total_auditors: auditorStats.length,
    total_audits_logged: audits.length,
    total_photos_archived: totalPhotosNetwork,
    avg_photos_per_audit: audits.length > 0 ? Math.round((totalPhotosNetwork / audits.length) * 10) / 10 : 0,
    total_observations: totalObsNetwork,
    auditors: auditorStats
  });
});

// --- UNIVERSAL EXPORT ENGINES (RESTRICTED TO ADMIN & DIRECTOR ROLES) ---
app.get('/api/audits/:id/pdf', authMiddleware, adminOrDirector, async (req, res) => {
  let audit = (db.audits || []).find(a => a.id === req.params.id);
  if (!audit && supabaseClient) {
    try {
      const { data: supaAudit } = await supabaseClient.from('audits').select('*').eq('id', req.params.id).single();
      if (supaAudit) {
        audit = supaAudit;
        if (!Array.isArray(db.audits)) db.audits = [];
        db.audits.unshift(supaAudit);
      }
    } catch (e) {}
  }
  if (!audit) return res.status(404).json({ detail: "Audit not found" });

  // Pre-fetch cloud images (Cloudinary CDN) or restore missing local files on-demand from MongoDB
  const imageBuffers = {};
  for (const cat of (audit.categories || [])) {
    for (const item of (cat.items || [])) {
      if (item.evidence && item.evidence.length > 0) {
        for (const evPath of item.evidence) {
          if ((evPath.startsWith("http://") || evPath.startsWith("https://")) && !evPath.toLowerCase().endsWith(".pdf")) {
            try {
              const fetchRes = await fetch(evPath, { signal: AbortSignal.timeout(8000) });
              if (fetchRes.ok) {
                const arrayBuffer = await fetchRes.arrayBuffer();
                imageBuffers[evPath] = Buffer.from(arrayBuffer);
              }
            } catch (e) {
              console.error("Notice: Could not fetch cloud photo for PDF:", evPath, e.message);
            }
          } else if (evPath && !evPath.toLowerCase().endsWith(".pdf")) {
            const localPath = path.join(DATA_DIR, evPath);
            if (!fs.existsSync(localPath) && cloudMediaCollection) {
              try {
                const fname = path.basename(evPath);
                const cloudMedia = await cloudMediaCollection.findOne({ _id: fname });
                if (cloudMedia && cloudMedia.buffer) {
                  const buf = cloudMedia.buffer.buffer || cloudMedia.buffer;
                  fs.writeFileSync(localPath, Buffer.from(buf));
                }
              } catch (e) {
                console.error("Notice: Could not restore MongoDB photo for PDF:", evPath, e.message);
              }
            }
          }
        }
      }
    }
  }

  const doc = new PDFDocument({ margin: 40, size: 'A4', bufferPages: true });
  const filename = `OneUP_Motors_Audit_${audit.dealership_name.replace(/\s+/g, '_')}_${audit.audit_date}.pdf`;
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/pdf');
  doc.pipe(res);

  // Header Banner
  doc.rect(40, 40, 515, 75).fill('#0047AB');
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(20).text('ONEUP MOTORS AFTER-SALES AUDIT', 55, 55);
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#FFCE00').text('OFFICIAL COMPLIANCE PROTOCOL REPORT & RECORD', 55, 82);
  doc.font('Helvetica').fontSize(9).fillColor('#FFFFFF').text(`Report Generated On: ${new Date().toLocaleString()}`, 55, 96);

  doc.fillColor('#0A0A0A').font('Helvetica-Bold').fontSize(16).text(audit.dealership_name, 40, 132);
  doc.font('Helvetica-Bold').fontSize(10).fillColor('#4B5563').text(`Branch Location: ${audit.location}   |   Field Inspector: ${audit.auditor_name}   |   Inspection Date: ${audit.audit_date}`, 40, 153);

  let statusColor = '#0047AB';
  if (audit.status === 'Compliant') statusColor = '#059669';
  else if (audit.status === 'Needs Attention') statusColor = '#EA580C';
  else statusColor = '#DC2626';

  doc.rect(40, 180, 515, 56).fill('#F3F4F6');
  doc.fillColor('#0A0A0A').font('Helvetica-Bold').fontSize(13).text(`OVERALL COMPLIANCE SCORE:  ${audit.overall_score}%`, 55, 193, { width: 480 });
  doc.fillColor(statusColor).font('Helvetica-Bold').fontSize(13).text(`AUDIT COMPLIANCE STATUS:    ${audit.status.toUpperCase()}`, 55, 214, { width: 480 });

  let y = 255;
  const pillarCount = (audit.category_scores || []).length || 19;
  doc.fillColor('#0047AB').font('Helvetica-Bold').fontSize(12).text(`CATEGORY PERFORMANCE BREAKDOWN (${pillarCount} PILLARS)`, 40, y);
  y += 20;

  (audit.category_scores || []).forEach(cs => {
    const catText = `${cs.name}:`;
    const scoreText = cs.applicable === 0 ? `N/A (0 Applicable)` : `${cs.score}% (${cs.passed}/${cs.applicable} Passed)`;
    const textHeight = doc.font('Helvetica-Bold').fontSize(10).heightOfString(catText, { width: 280 });
    const rowHeight = Math.max(18, textHeight + 6);

    if (y + rowHeight > 750) { doc.addPage(); y = 50; }

    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0A0A0A').text(catText, 45, y, { width: 280 });
    doc.font('Helvetica-Bold').fontSize(10).fillColor(cs.score >= 90 ? '#059669' : '#DC2626').text(scoreText, 340, y);
    y += rowHeight;
  });

  y += 15;
  if (y > 720) { doc.addPage(); y = 50; }
  doc.rect(40, y, 515, 2).fill('#E5E7EB');
  y += 15;
  doc.fillColor('#0047AB').font('Helvetica-Bold').fontSize(13).text('ITEMIZED INSPECTION LOG & PHOTOGRAPHIC EVIDENCE', 40, y);
  y += 22;

  (audit.categories || []).forEach(cat => {
    if (y + 40 > 750) { doc.addPage(); y = 50; }
    
    doc.rect(40, y, 515, 22).fill('#EAECEF');
    doc.font('Helvetica-Bold').fontSize(10).fillColor('#0047AB').text(`PILLAR: ${cat.name.toUpperCase()}`, 48, y + 6, { width: 490 });
    y += 30;

    (cat.items || []).forEach(item => {
      const resText = item.result ? item.result.toUpperCase() : 'N/A';
      let resColor = resText === 'PASS' ? '#059669' : resText === 'FAIL' ? '#DC2626' : '#6B7280';
      let resBadge = `[${resText}]`;
      if (resText === 'FAIL') {
        const sev = determineSeverity(cat.name, item.text);
        resBadge = `[FAIL - ${sev.code}]`;
        if (sev.code === 'P0') resColor = '#B91C1C';
        else if (sev.code === 'P1') resColor = '#C2410C';
        else resColor = '#B45309';
      }
      
      const textWidth = 430;
      const textHeight = doc.font('Helvetica').fontSize(9).heightOfString(item.text, { width: textWidth });
      const noteHeight = item.note ? doc.font('Helvetica-Oblique').fontSize(9).heightOfString(`Audited Finding: "${item.note}"`, { width: textWidth }) + 6 : 0;
      
      // Calculate image thumbnail & PDF doc requirement if evidence files attached
      let imgHeight = 0;
      let validImgPath = null;
      let hasPdfAttachment = false;

      if (item.evidence && item.evidence.length > 0) {
        for (const evPath of item.evidence) {
          if (evPath.startsWith("http://") || evPath.startsWith("https://")) {
            if (evPath.toLowerCase().endsWith(".pdf")) {
              hasPdfAttachment = true;
            } else if (!validImgPath && imageBuffers[evPath]) {
              validImgPath = imageBuffers[evPath];
              imgHeight = 130; // thumbnail height footprint for cloud photo buffer
            }
          } else {
            const checkPath = path.join(DATA_DIR, evPath);
            if (fs.existsSync(checkPath)) {
              if (checkPath.toLowerCase().endsWith('.pdf')) {
                hasPdfAttachment = true;
              } else if (!validImgPath && /\.(jpg|jpeg|png|webp|bmp)$/i.test(checkPath)) {
                validImgPath = checkPath;
                imgHeight = 130; // thumbnail height footprint for local file
              }
            }
          }
        }
      }

      const pdfBadgeHeight = hasPdfAttachment ? 18 : 0;
      const totalRowFootprint = textHeight + noteHeight + imgHeight + pdfBadgeHeight + 14;

      if (y + totalRowFootprint > 750) {
        doc.addPage();
        y = 50;
      }

      // Print status badge and checklist instruction
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor(resColor).text(resBadge, 35, y);
      doc.font('Helvetica').fontSize(9).fillColor('#0A0A0A').text(item.text, 92, y, { width: 425 });
      y += textHeight + 4;

      // Print auditor notes without overlapping
      if (item.note) {
        doc.font('Helvetica-Oblique').fontSize(9).fillColor('#374151').text(`Audited Finding: "${item.note}"`, 88, y, { width: textWidth });
        y += noteHeight;
      }

      // Print confirmation banner if supporting PDF documents are attached to this item
      if (hasPdfAttachment) {
        doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#0047AB').text('📄 Supporting Evidence: Verified PDF Document Attached in OneUP Archives', 88, y + 2, { width: textWidth });
        y += 18;
      }

      // Physically render actual defect inspection photograph inside PDF!
      if (validImgPath) {
        try {
          doc.image(validImgPath, 88, y + 2, { width: 160, height: 115, fit: [160, 115], align: 'left' });
          doc.font('Helvetica-Bold').fontSize(8).fillColor('#059669').text('✓ Verified Photographic Defect Evidence', 255, y + 15);
          y += 125;
        } catch (err) {
          console.error("Could not render photo to PDF:", err);
        }
      }

      y += 8; // generous bottom buffer before next item
    });

    y += 10;
  });

  if (audit.general_notes) {
    const notesHeight = doc.font('Helvetica').fontSize(10).heightOfString(audit.general_notes, { width: 515 });
    if (y + notesHeight + 40 > 750) { doc.addPage(); y = 50; }
    doc.rect(40, y, 515, 20).fill('#F3F4F6');
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#0A0A0A').text('GENERAL SUMMARY & STRATEGIC OBSERVATIONS', 48, y + 5);
    y += 26;
    doc.font('Helvetica').fontSize(10).fillColor('#0A0A0A').text(audit.general_notes, 40, y, { width: 515 });
  }

  doc.end();
});

app.get('/api/audits/:id/excel', authMiddleware, adminOrDirector, async (req, res) => {
  let audit = (db.audits || []).find(a => a.id === req.params.id);
  if (!audit && supabaseClient) {
    try {
      const { data: supaAudit } = await supabaseClient.from('audits').select('*').eq('id', req.params.id).single();
      if (supaAudit) {
        audit = supaAudit;
        if (!Array.isArray(db.audits)) db.audits = [];
        db.audits.unshift(supaAudit);
      }
    } catch (e) {}
  }
  if (!audit) return res.status(404).json({ detail: "Audit not found" });

  const rows = [];
  rows.push(["ONEUP MOTORS AFTER-SALES AUDIT - OFFICIAL INSPECTION SPREADSHEET"]);
  rows.push([`Dealership: ${audit.dealership_name}`, `Location: ${audit.location}`, `Auditing Date: ${audit.audit_date}`, `Overall Score: ${audit.overall_score}% (${audit.status})`]);
  rows.push([]);
  rows.push(["Sr. No.", "Audit Section / Category", "Item ID", "What to Check & Reference Source", "Compliance (PASS / FAIL / NA)", "Auditor Findings / Note"]);

  let serial = 1;
  (audit.categories || []).forEach(cat => {
    (cat.items || []).forEach(item => {
      rows.push([
        serial++,
        cat.name,
        item.item_id,
        item.text,
        item.result ? item.result.toUpperCase() : "NA",
        item.note || ""
      ]);
    });
  });

  const worksheet = xlsx.utils.aoa_to_sheet(rows);
  worksheet['!cols'] = [{ wch: 8 }, { wch: 28 }, { wch: 15 }, { wch: 65 }, { wch: 25 }, { wch: 45 }];

  const workbook = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(workbook, worksheet, "OneUP Audit Record");

  const buffer = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });
  const filename = `OneUP_Motors_Audit_${audit.dealership_name.replace(/\s+/g, '_')}_${audit.audit_date}.xlsx`;

  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buffer);
});

app.get('/api/dashboard/stats', authMiddleware, (req, res) => {
  const audits = db.audits || [];
  const total = audits.length;
  const open_tasks = (db.tasks || []).filter(t => t.status === 'open').length;
  if (total === 0) {
    return res.json({
      total_audits: 0, avg_score: 0, compliant: 0, needs_attention: 0,
      non_compliant: 0, open_tasks: 0, category_averages: [], trend: [], recent: []
    });
  }
  const avg_score = Math.round((audits.reduce((acc, a) => acc + a.overall_score, 0) / total) * 10) / 10;
  const compliant = audits.filter(a => a.status === "Compliant").length;
  const needs_attention = audits.filter(a => a.status === "Needs Attention").length;
  const non_compliant = audits.filter(a => a.status === "Non-Compliant").length;
  
  const catTotals = {};
  audits.forEach(a => {
    (a.category_scores || []).forEach(cs => {
      if (!catTotals[cs.name]) catTotals[cs.name] = [];
      catTotals[cs.name].push(cs.score);
    });
  });
  const category_averages = Object.keys(catTotals).map(name => ({
    name: name.split(' ')[0].substring(0, 12),
    score: Math.round((catTotals[name].reduce((acc, v) => acc + v, 0) / catTotals[name].length) * 10) / 10
  }));

  const trend = audits.slice().sort((a,b) => new Date(a.created_at) - new Date(b.created_at)).slice(-10).map(a => ({
    date: a.audit_date,
    score: a.overall_score,
    dealership: a.dealership_name
  }));

  res.json({
    total_audits: total,
    avg_score,
    compliant,
    needs_attention,
    non_compliant,
    open_tasks,
    category_averages,
    trend,
    recent: audits.slice(0, 5)
  });
});

app.post('/api/upload', authMiddleware, upload.single('file'), async (req, res) => {
  if (!req.file) return res.status(400).json({ detail: "No file provided" });
  const fileId = crypto.randomUUID();
  let relativePath = `uploads/${req.file.filename}`;
  let cloudinaryUrl = null;

  // 1) Attempt seamless enterprise upload to Cloudinary 25 GB Free CDN Vault
  if (cloudinary && req.file.path && fs.existsSync(req.file.path)) {
    try {
      const cRes = await cloudinary.uploader.upload(req.file.path, {
        folder: "oneup_audit_archives",
        resource_type: "auto",
        use_filename: true,
        unique_filename: true
      });
      cloudinaryUrl = cRes.secure_url || cRes.url;
      console.log("☁️ File archived securely to Cloudinary CDN Vault:", cloudinaryUrl);
    } catch (err) {
      console.error("Notice during Cloudinary CDN archival:", err.message);
    }
  }

  // 2) If Cloudinary isn't enabled yet, backup to MongoDB Cloud media collection as fallback!
  if (!cloudinaryUrl && cloudMediaCollection && req.file.path && fs.existsSync(req.file.path)) {
    try {
      const fileBuffer = fs.readFileSync(req.file.path);
      cloudMediaCollection.updateOne(
        { _id: req.file.filename },
        { $set: { _id: req.file.filename, buffer: fileBuffer, mimetype: req.file.mimetype, created_at: new Date().toISOString() } },
        { upsert: true }
      ).catch(e => console.error("Could not upload file to MongoDB Cloud:", e.message));
    } catch (e) {}
  }

  const finalStoragePath = cloudinaryUrl || relativePath;
  db.files.push({
    id: fileId,
    storage_path: finalStoragePath,
    cloudinary_url: cloudinaryUrl,
    original_filename: req.file.originalname,
    mimetype: req.file.mimetype,
    size: req.file.size,
    uploaded_by: req.user.id,
    created_at: new Date().toISOString()
  });
  saveDB();

  res.json({ path: finalStoragePath });
});

app.get(['/api/files/uploads/:filename', '/api/files/:filename'], async (req, res) => {
  const filename = path.basename(req.params.filename || "");
  const filePath = path.join(UPLOADS_DIR, filename);
  if (!fs.existsSync(filePath)) {
    // Attempt automatic on-demand cloud restoration from MongoDB media archive
    if (cloudMediaCollection) {
      try {
        const cloudMedia = await cloudMediaCollection.findOne({ _id: filename });
        if (cloudMedia && cloudMedia.buffer) {
          const bufferData = cloudMedia.buffer.buffer || cloudMedia.buffer;
          fs.writeFileSync(filePath, Buffer.from(bufferData));
          console.log(`☁️ On-demand cloud restore successful for file: ${filename}`);
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          return res.sendFile(filePath);
        }
      } catch (err) {
        console.error(`Failed on-demand cloud restore for ${filename}:`, err.message);
      }
    }
    return res.status(404).json({ detail: "File not found in archives" });
  }
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(filePath);
});

// --- CLOUD DIAGNOSTIC & MONITORING ENDPOINT ---
app.get('/api/system/cloud-status', (req, res) => {
  res.json({
    mongodb_connected: Boolean(cloudDbCollection),
    last_cloud_error: lastCloudError || "None (Operating Cleanly)",
    total_audits_in_memory: db.audits ? db.audits.length : 0,
    cloudinary_initialized: Boolean(cloudinary)
  });
});

app.post('/api/system/reboot-cloud', async (req, res) => {
  console.log("⚡ Manual cloud reconnection triggered over API!");
  await initCloudDatabase();
  await restoreAllCloudMediaToDisk();
  res.json({
    message: "Reboot sequence executed",
    mongodb_connected: Boolean(cloudDbCollection),
    last_cloud_error: lastCloudError || "None (Operating Cleanly)"
  });
});

// --- SERVE COMPILED FRONTEND WITH ZERO-CACHE HEADERS ---
const DIST_DIR = path.join(__dirname, '../frontend/dist');
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR, {
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html') || filePath.endsWith('.json')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
    }
  }));
  app.get('*', (req, res) => {
    if (!req.path.startsWith('/api')) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    }
  });
}

if (!isServerless && require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`OneUP Motors Bulletproof Server v5.0 running on http://0.0.0.0:${PORT}`);
    
    // Connect to cloud persistence without bulk-downloading all media files on every cold start
    // (Individual photos are fetched from Cloudinary CDN or restored on-demand when viewed/exported)
    initCloudDatabase()
      .catch(e => console.error("Cloud boot notice:", e.message));
    
    // Automated Self-Ping Heartbeat Loop: Only run if explicitly enabled to prevent exhausting Render Free Tier 750-hr quota
    if (process.env.ENABLE_KEEP_ALIVE === 'true') {
      setInterval(() => {
        try {
          const externalTarget = process.env.RENDER_EXTERNAL_URL ? `${process.env.RENDER_EXTERNAL_URL}/api/ping` : "https://oneup-motors-audit.onrender.com/api/ping";
          fetch(externalTarget).catch(() => {});
          fetch(`http://127.0.0.1:${PORT}/api/ping`).catch(() => {});
        } catch (e) {}
      }, 240000);
    }
  });
}

module.exports = app;
