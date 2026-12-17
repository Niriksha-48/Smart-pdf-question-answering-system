import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { PROJECT_ROOT } from '../config/env.js';

const DATA_DIR = path.join(PROJECT_ROOT, 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'pdf_qa.db');

export const db = new Database(DB_PATH);

// Enable WAL mode and foreign key constraints
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

function ensureColumnExists(table: string, column: string, definition: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!columns.some((col) => col.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initializeDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      stored_filename TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      page_count INTEGER NOT NULL DEFAULT 0,
      upload_date TEXT NOT NULL,
      processing_status TEXT NOT NULL DEFAULT 'processing',
      error_message TEXT,
      is_scanned INTEGER NOT NULL DEFAULT 0,
      suggested_questions TEXT NOT NULL DEFAULT '[]',
      summary TEXT,
      visual_page_count INTEGER NOT NULL DEFAULT 0,
      math_page_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS document_pages (
      document_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      has_images INTEGER NOT NULL DEFAULT 0,
      image_count INTEGER NOT NULL DEFAULT 0,
      has_vector_graphics INTEGER NOT NULL DEFAULT 0,
      has_math INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (document_id, page_number),
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_doc_pages_doc_id ON document_pages(document_id);

    CREATE TABLE IF NOT EXISTS document_chunks (
      id TEXT PRIMARY KEY,
      document_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      chunk_index INTEGER NOT NULL,
      content TEXT NOT NULL,
      embedding TEXT NOT NULL,
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chunks_document_id ON document_chunks(document_id);

    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      selected_document_ids TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      sources TEXT NOT NULL DEFAULT '[]',
      referenced_document_ids TEXT NOT NULL DEFAULT '[]',
      timestamp TEXT NOT NULL,
      external_sources TEXT NOT NULL DEFAULT '[]',
      agent_trace TEXT NOT NULL DEFAULT '[]',
      verification_summary TEXT,
      attachments TEXT NOT NULL DEFAULT '[]',
      visuals TEXT NOT NULL DEFAULT '[]',
      FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_chat_id ON messages(chat_id);
  `);

  // Safe schema upgrades for pre-existing local SQLite databases
  ensureColumnExists('documents', 'visual_page_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumnExists('documents', 'math_page_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumnExists('messages', 'external_sources', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumnExists('messages', 'agent_trace', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumnExists('messages', 'verification_summary', 'TEXT');
  ensureColumnExists('messages', 'attachments', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumnExists('messages', 'visuals', "TEXT NOT NULL DEFAULT '[]'");
}

initializeDatabase();
