const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const { Pool } = require('pg');

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is required.');
  process.exit(1);
}

const SQLITE_PATH = process.env.SQLITE_PATH || path.join(__dirname, '..', 'lab_queue.db');

function sqliteAll(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) reject(err);
      else resolve(rows || []);
    });
  });
}

async function main() {
  const sqlite = new sqlite3.Database(SQLITE_PATH);
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false }
  });

  const client = await pool.connect();
  try {
    const createStatements = [
      `CREATE TABLE IF NOT EXISTS isas (
        id SERIAL PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS students (
        id SERIAL PRIMARY KEY,
        student_id VARCHAR(50) UNIQUE NOT NULL,
        name VARCHAR(100) NOT NULL,
        email VARCHAR(100),
        topic_proposal_marks DECIMAL(5,2) DEFAULT 0,
        research_paper_marks DECIMAL(5,2) DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE IF NOT EXISTS lab_sessions (
        id SERIAL PRIMARY KEY,
        lab_number INTEGER NOT NULL,
        session_date DATE NOT NULL,
        start_time TIME NOT NULL,
        end_time TIME NOT NULL,
        capacity INTEGER DEFAULT 50,
        current_count INTEGER DEFAULT 0,
        status VARCHAR(20) DEFAULT 'active',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        is_open INTEGER DEFAULT 0
      )`,
      `CREATE TABLE IF NOT EXISTS queue_items (
        id SERIAL PRIMARY KEY,
        student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
        lab_session_id INTEGER REFERENCES lab_sessions(id) ON DELETE CASCADE,
        queue_type VARCHAR(20) NOT NULL,
        status VARCHAR(20) NOT NULL,
        token_number INTEGER NOT NULL,
        joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        called_at TIMESTAMP,
        completed_at TIMESTAMP,
        isa_id INTEGER
      )`,
      `CREATE TABLE IF NOT EXISTS attendance_records (
        id SERIAL PRIMARY KEY,
        student_id INTEGER REFERENCES students(id) ON DELETE CASCADE,
        lab_session_id INTEGER REFERENCES lab_sessions(id) ON DELETE CASCADE,
        checked_in_at TIMESTAMP,
        labbook_checked_at TIMESTAMP,
        checked_in_by INTEGER,
        labbook_checked_by INTEGER,
        admission_status VARCHAR(20) DEFAULT 'pending',
        check_status VARCHAR(20) DEFAULT 'pending',
        marks DECIMAL(5,2),
        notes TEXT,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )`
    ];

    for (const statement of createStatements) {
      await client.query(statement);
    }

    console.log('Reading from SQLite:', SQLITE_PATH);
    const isas = await sqliteAll(sqlite, 'SELECT * FROM isas ORDER BY id');
    const students = await sqliteAll(sqlite, 'SELECT * FROM students ORDER BY id');
    const labSessions = await sqliteAll(sqlite, 'SELECT * FROM lab_sessions ORDER BY id');
    const queueItems = await sqliteAll(sqlite, 'SELECT * FROM queue_items ORDER BY id');
    const attendance = await sqliteAll(sqlite, 'SELECT * FROM attendance_records ORDER BY id');

    console.log(`Rows -> isas:${isas.length}, students:${students.length}, lab_sessions:${labSessions.length}, queue_items:${queueItems.length}, attendance_records:${attendance.length}`);

    await client.query('BEGIN');

    await client.query(`
      TRUNCATE TABLE
        attendance_records,
        queue_items,
        lab_sessions,
        students,
        isas
      RESTART IDENTITY CASCADE
    `);

    for (const row of isas) {
      await client.query(
        `INSERT INTO isas (id, name, email, password_hash, is_active, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [row.id, row.name, row.email, row.password_hash, row.is_active, row.created_at]
      );
    }

    for (const row of students) {
      await client.query(
        `INSERT INTO students (id, student_id, name, email, topic_proposal_marks, research_paper_marks, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          row.id,
          row.student_id,
          row.name,
          row.email,
          row.topic_proposal_marks ?? 0,
          row.research_paper_marks ?? 0,
          row.created_at
        ]
      );
    }

    for (const row of labSessions) {
      await client.query(
        `INSERT INTO lab_sessions
          (id, lab_number, session_date, start_time, end_time, capacity, current_count, status, created_at, is_open)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          row.id,
          row.lab_number,
          row.session_date,
          row.start_time,
          row.end_time,
          row.capacity,
          row.current_count,
          row.status,
          row.created_at,
          row.is_open ?? 0
        ]
      );
    }

    for (const row of queueItems) {
      await client.query(
        `INSERT INTO queue_items
          (id, student_id, lab_session_id, queue_type, status, token_number, joined_at, called_at, completed_at, isa_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          row.id,
          row.student_id,
          row.lab_session_id,
          row.queue_type,
          row.status,
          row.token_number,
          row.joined_at,
          row.called_at,
          row.completed_at,
          row.isa_id
        ]
      );
    }

    for (const row of attendance) {
      await client.query(
        `INSERT INTO attendance_records
          (id, student_id, lab_session_id, checked_in_at, labbook_checked_at, checked_in_by, labbook_checked_by, admission_status, check_status, marks, notes, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          row.id,
          row.student_id,
          row.lab_session_id,
          row.checked_in_at,
          row.labbook_checked_at,
          row.checked_in_by,
          row.labbook_checked_by,
          row.admission_status,
          row.check_status,
          row.marks,
          row.notes,
          row.created_at
        ]
      );
    }

    await client.query(`SELECT setval(pg_get_serial_sequence('isas', 'id'), COALESCE((SELECT MAX(id) FROM isas), 1), true)`);
    await client.query(`SELECT setval(pg_get_serial_sequence('students', 'id'), COALESCE((SELECT MAX(id) FROM students), 1), true)`);
    await client.query(`SELECT setval(pg_get_serial_sequence('lab_sessions', 'id'), COALESCE((SELECT MAX(id) FROM lab_sessions), 1), true)`);
    await client.query(`SELECT setval(pg_get_serial_sequence('queue_items', 'id'), COALESCE((SELECT MAX(id) FROM queue_items), 1), true)`);
    await client.query(`SELECT setval(pg_get_serial_sequence('attendance_records', 'id'), COALESCE((SELECT MAX(id) FROM attendance_records), 1), true)`);

    await client.query('COMMIT');
    console.log('Migration completed successfully.');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Migration failed:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    await pool.end();
    sqlite.close();
  }
}

main();
