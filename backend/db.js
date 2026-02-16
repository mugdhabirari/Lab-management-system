const sqlite3 = require('sqlite3').verbose();
const { Pool } = require('pg');

function normalizeArgs(params, cb) {
  if (typeof params === 'function') {
    return { params: [], cb: params };
  }
  return { params: params || [], cb };
}

function toPgPlaceholders(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => {
    index += 1;
    return `$${index}`;
  });
}

function createSqliteDb() {
  const sqlite = new sqlite3.Database('./lab_queue.db');
  sqlite.isPostgres = false;

  sqlite.tableInfo = (tableName, cb) => {
    sqlite.all(`PRAGMA table_info('${tableName}')`, (err, rows) => {
      if (err) return cb(err);
      cb(null, rows || []);
    });
  };

  return sqlite;
}

function createPostgresDb() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSLMODE === 'disable' ? false : { rejectUnauthorized: false }
  });

  const pgDb = {
    isPostgres: true,
    query(sql, params, cb) {
      const { params: p, cb: callback } = normalizeArgs(params, cb);
      pool.query(toPgPlaceholders(sql), p)
        .then((result) => callback && callback(null, result))
        .catch((err) => callback && callback(err));
    },
    exec(sql, cb) {
      pool.query(sql)
        .then(() => cb && cb(null))
        .catch((err) => cb && cb(err));
    },
    all(sql, params, cb) {
      const { params: p, cb: callback } = normalizeArgs(params, cb);
      pool.query(toPgPlaceholders(sql), p)
        .then((result) => callback && callback(null, result.rows))
        .catch((err) => callback && callback(err));
    },
    get(sql, params, cb) {
      const { params: p, cb: callback } = normalizeArgs(params, cb);
      pool.query(toPgPlaceholders(sql), p)
        .then((result) => callback && callback(null, result.rows[0]))
        .catch((err) => callback && callback(err));
    },
    run(sql, params, cb) {
      const { params: p, cb: callback } = normalizeArgs(params, cb);
      const isInsert = /^\s*insert\b/i.test(sql);
      const hasReturning = /\breturning\b/i.test(sql);
      const sqlToRun = isInsert && !hasReturning ? `${sql} RETURNING id` : sql;

      pool.query(toPgPlaceholders(sqlToRun), p)
        .then((result) => {
          if (!callback) return;
          const context = {
            lastID: result.rows && result.rows[0] ? result.rows[0].id : undefined,
            changes: result.rowCount || 0
          };
          callback.call(context, null);
        })
        .catch((err) => callback && callback(err));
    },
    serialize(fn) {
      fn();
    },
    tableInfo(tableName, cb) {
      pool.query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [tableName]
      )
        .then((result) => cb(null, result.rows.map((row) => ({ name: row.column_name }))))
        .catch((err) => cb(err));
    },
    close(cb) {
      pool.end()
        .then(() => cb && cb(null))
        .catch((err) => cb && cb(err));
    }
  };

  return pgDb;
}

function createDb() {
  if (process.env.DATABASE_URL) {
    console.log('Using PostgreSQL via DATABASE_URL');
    return createPostgresDb();
  }
  console.log('Using SQLite (local lab_queue.db)');
  return createSqliteDb();
}

module.exports = { createDb };
