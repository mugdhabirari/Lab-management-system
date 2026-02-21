// server.js - Lab Queue Management Backend - CORRECT FLOW
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const ExcelJS = require('exceljs');
const cors = require('cors');
const { createDb } = require('./db');

const app = express();
const server = http.createServer(app);

function normalizeOrigin(origin) {
  return (origin || '').trim().replace(/\/$/, '');
}

const allowedOrigins = [
  ...(process.env.CLIENT_URL ? [process.env.CLIENT_URL] : []),
  ...(process.env.CLIENT_URLS ? process.env.CLIENT_URLS.split(',') : [])
]
  .map(normalizeOrigin)
  .filter(Boolean);

const corsOptions = {
  origin: (origin, callback) => {
    // Allow non-browser requests (curl, health checks, server-to-server)
    if (!origin) return callback(null, true);

    if (allowedOrigins.length === 0) {
      // Keep local development usable if env vars are missing
      return callback(null, true);
    }

    const normalized = normalizeOrigin(origin);
    if (allowedOrigins.includes(normalized)) {
      return callback(null, true);
    }

    console.warn(`Blocked CORS origin: ${origin}`);
    return callback(new Error('Not allowed by CORS'));
  },
  methods: ['GET', 'POST', 'PATCH']
};

const io = new Server(server, {
  cors: corsOptions
});

app.use(cors(corsOptions));
app.use(express.json());

const db = createDb();

if (!db.isPostgres) {
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;', (err) => {
    if (err) {
      console.error('Failed to set SQLite PRAGMAs:', err.message);
    } else {
      console.log('SQLite WAL mode enabled.');
    }
  });
}

function ensureCoreSchema(callback) {
  if (!db.isPostgres) {
    if (callback) callback();
    return;
  }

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

  let pending = createStatements.length;
  let failed = false;

  createStatements.forEach((statement) => {
    db.run(statement, (err) => {
      if (err) {
        failed = true;
        console.error('Core schema setup failed:', err.message || err);
      }

      pending -= 1;
      if (pending === 0 && callback) {
        if (!failed) {
          console.log('Core PostgreSQL schema ensured.');
        }
        callback();
      }
    });
  });
}

function ensureStudentsSchema() {
  db.tableInfo('students', (err, columns) => {
    if (err) {
      console.error('Error checking students schema:', err);
      return;
    }

    const hasTopicProposalMarks = columns.some((col) => col.name === 'topic_proposal_marks');
    const hasResearchPaperMarks = columns.some((col) => col.name === 'research_paper_marks');

    if (!hasTopicProposalMarks) {
      db.run('ALTER TABLE students ADD COLUMN topic_proposal_marks DECIMAL(5,2) DEFAULT 0', (alterErr) => {
        if (alterErr) {
          console.error('Error adding topic_proposal_marks column:', alterErr);
        }
      });
    }

    if (!hasResearchPaperMarks) {
      db.run('ALTER TABLE students ADD COLUMN research_paper_marks DECIMAL(5,2) DEFAULT 0', (alterErr) => {
        if (alterErr) {
          console.error('Error adding research_paper_marks column:', alterErr);
        }
      });
    }
  });
}

function ensureLabSessionsSchema() {
  db.tableInfo('lab_sessions', (err, columns) => {
    if (err) {
      console.error('Error checking lab_sessions schema:', err);
      return;
    }

    const hasOpenColumn = columns.some((col) => col.name === 'is_open');
    if (!hasOpenColumn) {
      db.run('ALTER TABLE lab_sessions ADD COLUMN is_open INTEGER DEFAULT 0', (alterErr) => {
        if (alterErr) {
          console.error('Error adding is_open column:', alterErr);
          return;
        }
        ensureDefaultLabSessions(ensureOpenLabSession);
      });
      return;
    }

    ensureDefaultLabSessions(ensureOpenLabSession);
  });
}

function ensureDefaultLabSessions(callback) {
  const requiredLabNumbers = Array.from({ length: 12 }, (_, index) => index);

  db.get(
    `SELECT session_date, start_time, end_time, capacity
     FROM lab_sessions
     WHERE status = 'active'
     ORDER BY lab_number ASC
     LIMIT 1`,
    (templateErr, template) => {
      if (templateErr) {
        console.error('Error loading lab session template:', templateErr);
        if (callback) callback();
        return;
      }

      db.all(
        `SELECT lab_number FROM lab_sessions WHERE status = 'active'`,
        (listErr, rows) => {
          if (listErr) {
            console.error('Error checking existing lab sessions:', listErr);
            if (callback) callback();
            return;
          }

          const existingLabNumbers = new Set((rows || []).map((row) => row.lab_number));
          const missingLabNumbers = requiredLabNumbers.filter((labNumber) => !existingLabNumbers.has(labNumber));

          if (missingLabNumbers.length === 0) {
            if (callback) callback();
            return;
          }

          const now = new Date();
          const yyyy = now.getFullYear();
          const mm = String(now.getMonth() + 1).padStart(2, '0');
          const dd = String(now.getDate()).padStart(2, '0');
          const fallbackDate = `${yyyy}-${mm}-${dd}`;

          const sessionDate = template?.session_date || fallbackDate;
          const startTime = template?.start_time || '09:00:00';
          const endTime = template?.end_time || '12:00:00';
          const capacity = template?.capacity || 50;

          let pendingInserts = missingLabNumbers.length;
          let hadInsertError = false;

          missingLabNumbers.forEach((labNumber) => {
            db.run(
              `INSERT INTO lab_sessions (
                lab_number, session_date, start_time, end_time, capacity, current_count, status, is_open
              ) VALUES (?, ?, ?, ?, ?, 0, 'active', 0)`,
              [labNumber, sessionDate, startTime, endTime, capacity],
              (insertErr) => {
                if (insertErr) {
                  hadInsertError = true;
                  console.error(`Error creating missing lab session ${labNumber}:`, insertErr);
                }

                pendingInserts -= 1;
                if (pendingInserts === 0) {
                  if (!hadInsertError) {
                    console.log(`Ensured active lab sessions for lab numbers 0-11.`);
                  }
                  if (callback) callback();
                }
              }
            );
          });
        }
      );
    }
  );
}

function ensureOpenLabSession() {
  db.get(
    `SELECT id FROM lab_sessions WHERE status = 'active' AND is_open = 1 LIMIT 1`,
    (err, row) => {
      if (err) {
        console.error('Error checking open lab session:', err);
        return;
      }

      if (row) return;

      db.get(
        `SELECT id FROM lab_sessions WHERE status = 'active' ORDER BY lab_number ASC LIMIT 1`,
        (selectErr, firstActive) => {
          if (selectErr) {
            console.error('Error selecting default open lab session:', selectErr);
            return;
          }

          if (!firstActive) return;

          db.run(
            `UPDATE lab_sessions SET is_open = 1 WHERE id = ?`,
            [firstActive.id],
            (updateErr) => {
              if (updateErr) {
                console.error('Error setting default open lab session:', updateErr);
              }
            }
          );
        }
      );
    }
  );
}

function broadcastOpenLabUpdate(labSessionId) {
  db.get(
    `SELECT id, lab_number FROM lab_sessions WHERE id = ?`,
    [labSessionId],
    (err, session) => {
      if (err || !session) return;
      io.emit('lab:open_updated', {
        labSessionId: session.id,
        labNumber: session.lab_number
      });
    }
  );
}

// Helper: Get next token number
function getNextTokenNumber(labSessionId, queueType, callback) {
  const query = `
    SELECT MAX(token_number) as max_token 
    FROM queue_items 
    WHERE lab_session_id = ? AND queue_type = ?
  `;
  
  db.get(query, [labSessionId, queueType], (err, row) => {
    if (err) {
      console.error('Token generation error:', err);
      return callback(err);
    }
    const nextToken = (row && row.max_token) ? row.max_token + 1 : 1;
    console.log(`Next token for lab ${labSessionId}, queue ${queueType}: ${nextToken}`);
    callback(null, nextToken);
  });
}

// Helper: Calculate queue positions
function calculateQueuePositions(labSessionId, queueType, callback, statuses = ['waiting']) {
  const statusPlaceholders = statuses.map(() => '?').join(', ');
  const query = `
    SELECT qi.*, s.name, s.student_id 
    FROM queue_items qi
    JOIN students s ON qi.student_id = s.id
    WHERE qi.lab_session_id = ? 
    AND qi.queue_type = ? 
    AND qi.status IN (${statusPlaceholders})
    ORDER BY CASE qi.status WHEN 'called' THEN 0 ELSE 1 END, qi.joined_at ASC
  `;
  
  db.all(query, [labSessionId, queueType, ...statuses], (err, rows) => {
    if (err) {
      console.error('Calculate queue error:', err);
      return callback(err);
    }
    
    let waitingIndex = 0;
    const queue = rows.map((row) => {
      let position = null;
      let estimatedWait = null;

      if (row.status === 'waiting') {
        waitingIndex += 1;
        position = waitingIndex;
        estimatedWait = waitingIndex * 3;
      }

      return {
        ...row,
        position,
        studentName: row.name,
        studentInitials: row.name.split(' ').map(n => n[0]).join(''),
        estimatedWait
      };
    });
    
    callback(null, queue);
  });
}

// Helper: Broadcast queue update
function broadcastQueueUpdate(labSessionId, queueType) {
  calculateQueuePositions(labSessionId, queueType, (err, queue) => {
    if (err) {
      console.error('Error calculating queue:', err);
      return;
    }

    const publicQueue = queue.map(item => ({
      id: item.id,
      studentName: item.studentName,
      studentInitials: item.studentInitials,
      position: item.position,
      estimatedWait: item.estimatedWait,
      status: item.status
    }));

    console.log(`✅ Broadcasting queue update for lab ${labSessionId}, type ${queueType}, count: ${queue.length}`);

    const waitingItems = queue.filter((item) => item.status === 'waiting');

    io.to(`lab-${labSessionId}`).emit('queue:updated', {
      labSessionId,
      queueType,
      queue: publicQueue,
      stats: {
        queueLength: waitingItems.length,
        avgWaitTime: waitingItems.length > 0 ? waitingItems[waitingItems.length - 1].estimatedWait : 0
      }
    });

    queue.forEach(item => {
      io.to(`student-${item.student_id}`).emit('student:status_updated', {
        studentId: item.student_id,
        queueType,
        position: item.position,
        estimatedWait: item.estimatedWait,
        status: item.status
      });
    });
  }, ['waiting', 'called']);
}

// Helper: Broadcast capacity update
// Lab Capacity = Entry Queue (waiting to enter) + Lab Book Queue (doing lab work)
function broadcastCapacityUpdate(labSessionId) {
  const entryQueueQuery = `
    SELECT COUNT(*) as entry_count
    FROM queue_items
    WHERE lab_session_id = ? 
    AND queue_type = 'entry' 
    AND status IN ('waiting', 'called')
  `;
  
  const labQueueQuery = `
    SELECT COUNT(*) as lab_count
    FROM queue_items
    WHERE lab_session_id = ? 
    AND queue_type = 'labbook' 
    AND status IN ('waiting', 'called')
  `;
  
  db.get(entryQueueQuery, [labSessionId], (err, entryResult) => {
    if (err) {
      console.error('Error counting entry queue:', err);
      return;
    }
    
    db.get(labQueueQuery, [labSessionId], (err, labResult) => {
      if (err) {
        console.error('Error counting lab queue:', err);
        return;
      }
      
        db.get(`SELECT capacity FROM lab_sessions WHERE id = ?`, [labSessionId], (err, session) => {
          if (!err && session) {
            const maxCapacity = 25;
            const sessionCapacity = session.capacity || maxCapacity;
            const capacity = Math.min(sessionCapacity, maxCapacity);
            const entryCount = entryResult.entry_count || 0;
            const labCount = labResult.lab_count || 0;
            const totalInLab = entryCount + labCount;
          
            console.log(`✅ Broadcasting capacity: ${totalInLab}/${capacity}`);
          console.log(`   Entry Queue: ${entryCount}, Lab Queue: ${labCount}`);
          
          io.to(`lab-${labSessionId}`).emit('lab:capacity_updated', {
            labSessionId,
            currentCount: totalInLab,
              capacity,
            breakdown: {
              entryQueue: entryCount,
              labQueue: labCount
            }
          });
        }
      });
    });
  });
}

// Socket.IO
io.on('connection', (socket) => {
  console.log('🔌 Client connected:', socket.id);

  socket.on('join:lab_session', (labSessionId) => {
    socket.join(`lab-${labSessionId}`);
    console.log(`📍 Socket ${socket.id} joined lab-${labSessionId}`);
    
    broadcastQueueUpdate(labSessionId, 'entry');
    broadcastQueueUpdate(labSessionId, 'labbook');
    broadcastCapacityUpdate(labSessionId);
  });

  socket.on('join:student', (studentId) => {
    socket.join(`student-${studentId}`);
    console.log(`👤 Socket ${socket.id} joined student-${studentId}`);
  });

  socket.on('queue:join', (data) => {
    const { studentId, labSessionId, queueType } = data;
    console.log(`\n🎫 JOIN REQUEST:`, data);

    db.get(
      `SELECT id, status FROM queue_items 
       WHERE student_id = ? AND lab_session_id = ? AND queue_type = ? 
       AND status IN ('waiting', 'called')
       LIMIT 1`,
      [studentId, labSessionId, queueType],
      (err, existing) => {
        if (err) {
          console.error('❌ DB Check error:', err);
          socket.emit('error', { message: 'Database error', code: 'DB_ERROR' });
          return;
        }

        if (existing) {
          console.log('⚠️ Student already in queue:', existing);
          socket.emit('error', { 
            message: 'You are already in this queue', 
            code: 'DUPLICATE_QUEUE' 
          });
          return;
        }

        console.log('✅ Student not in queue, proceeding...');

        getNextTokenNumber(labSessionId, queueType, (err, tokenNumber) => {
          if (err) {
            console.error('❌ Token error:', err);
            socket.emit('error', { message: 'Token generation failed', code: 'TOKEN_ERROR' });
            return;
          }

          console.log('🎟️ Assigning token');

          db.run(
            `INSERT INTO queue_items (student_id, lab_session_id, queue_type, status, token_number, joined_at)
             VALUES (?, ?, ?, 'waiting', ?, CURRENT_TIMESTAMP)`,
            [studentId, labSessionId, queueType, tokenNumber],
            function(err) {
              if (err) {
                console.error('❌ Insert error:', err);
                socket.emit('error', { message: 'Failed to join queue: ' + err.message, code: 'INSERT_FAILED' });
                return;
              }

              console.log(`✅ Student joined! Queue Item ID: ${this.lastID}`);
              
              socket.emit('queue:joined', {
                queueType,
                success: true
              });

              setTimeout(() => {
                broadcastQueueUpdate(labSessionId, queueType);
                broadcastCapacityUpdate(labSessionId);
              }, 100);
            }
          );
        });
      }
    );
  });

  socket.on('queue:call_next', (data) => {
    const { labSessionId, queueType, isaId } = data;
    console.log(`📢 Calling next student: Lab ${labSessionId}, ${queueType}`);

    calculateQueuePositions(labSessionId, queueType, (err, queue) => {
      if (err || queue.length === 0) {
        console.log('⚠️ No students in queue');
        socket.emit('error', { message: 'No students in queue', code: 'EMPTY_QUEUE' });
        return;
      }

      const nextStudent = queue[0];
      
      db.run(
        `UPDATE queue_items 
         SET status = 'called', called_at = CURRENT_TIMESTAMP, isa_id = ?
         WHERE id = ?`,
        [isaId, nextStudent.id],
        (err) => {
          if (err) {
            console.error('❌ Call error:', err);
            return;
          }

          console.log(`✅ Called: ${nextStudent.studentInitials}`);

          io.to(`lab-${labSessionId}`).emit('queue:now_serving', {
            labSessionId,
            queueType,
            studentName: nextStudent.name,
            studentInitials: nextStudent.studentInitials,
            queueItemId: nextStudent.id
          });

          broadcastQueueUpdate(labSessionId, queueType);
        }
      );
    }, ['waiting']);
  });

  socket.on('queue:call_student', (data) => {
    const { labSessionId, queueType, isaId, queueItemId } = data;
    console.log(`Calling selected student: Lab ${labSessionId}, ${queueType}, Item ${queueItemId}`);

    db.get(
      `SELECT qi.*, s.name 
       FROM queue_items qi
       JOIN students s ON qi.student_id = s.id
       WHERE qi.id = ? 
       AND qi.lab_session_id = ? 
       AND qi.queue_type = ?
       AND qi.status = 'waiting'
       LIMIT 1`,
      [queueItemId, labSessionId, queueType],
      (err, queueItem) => {
        if (err || !queueItem) {
          console.error('❌ Selected queue item not found');
          socket.emit('error', { message: 'Selected student not found', code: 'NOT_FOUND' });
          return;
        }

        const studentInitials = queueItem.name.split(' ').map(n => n[0]).join('');
        const studentName = queueItem.name;

        db.run(
          `UPDATE queue_items 
           SET status = 'called', called_at = CURRENT_TIMESTAMP, isa_id = ?
           WHERE id = ?`,
          [isaId, queueItem.id],
          (err) => {
            if (err) {
              console.error('❌ Call selected error:', err);
              return;
            }

            console.log(`Called selected: ${studentInitials}`);

            io.to(`lab-${labSessionId}`).emit('queue:now_serving', {
              labSessionId,
              queueType,
              studentName,
              studentInitials,
              queueItemId: queueItem.id
            });

            broadcastQueueUpdate(labSessionId, queueType);
          }
        );
      }
    );
  });

  socket.on('queue:mark_student', (data) => {
    const { queueType, queueItemId, labSessionId, action, isaId } = data;
    console.log(`\n✏️ MARK STUDENT REQUEST:`);
    console.log(`   Queue Item ID: ${queueItemId}`);
    console.log(`   Queue: ${queueType}`);
    console.log(`   Action: ${action}`);

    db.get(
      `SELECT qi.*, s.name 
       FROM queue_items qi
       JOIN students s ON qi.student_id = s.id
       WHERE qi.id = ? 
       AND qi.queue_type = ? 
       AND qi.lab_session_id = ?
       AND qi.status = 'called'
       LIMIT 1`,
      [queueItemId, queueType, labSessionId],
      (err, queueItem) => {
        if (err || !queueItem) {
          console.error('❌ Queue item not found');
          socket.emit('error', { message: 'Student not found', code: 'NOT_FOUND' });
          return;
        }

        console.log(`✅ Found: ${queueItem.name} (ID: ${queueItem.id})`);

        let status = 'completed';
        if (action === 'no_show') status = 'no_show';
        if (action === 'remove') status = 'removed';

        db.run(
          'UPDATE queue_items SET status = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?',
          [status, queueItem.id],
          (err) => {
            if (err) {
              console.error('❌ Mark error:', err);
              return;
            }

            console.log(`✅ Updated to: ${status}`);

            // ENTRY QUEUE: Mark present → Move to Lab Book Queue
            if (queueType === 'entry' && (action === 'present' || action === 'labbook_checked')) {
              console.log('   📝 Entry queue - Moving student to Lab Book Queue...');
              
              // Create attendance record
              db.run(
                `UPDATE attendance_records
                 SET checked_in_at = CURRENT_TIMESTAMP,
                     checked_in_by = ?,
                     admission_status = 'admitted'
                 WHERE student_id = ? AND lab_session_id = ?`,
                [isaId, queueItem.student_id, queueItem.lab_session_id],
                function(updateErr) {
                  if (updateErr) {
                    console.error('❌ Attendance update error:', updateErr);
                    return;
                  }

                  if (this.changes > 0) {
                    console.log('✅ Attendance updated');
                    return;
                  }

                  db.run(
                    `INSERT INTO attendance_records
                     (student_id, lab_session_id, checked_in_at, checked_in_by, admission_status)
                     VALUES (?, ?, CURRENT_TIMESTAMP, ?, 'admitted')`,
                    [queueItem.student_id, queueItem.lab_session_id, isaId],
                    (insertErr) => {
                      if (insertErr) {
                        console.error('❌ Attendance insert error:', insertErr);
                      } else {
                        console.log('✅ Attendance created');
                      }
                    }
                  );
                }
              );

              // Get new token for lab book queue
              getNextTokenNumber(labSessionId, 'labbook', (err, newToken) => {
                if (err) {
                  console.error('❌ Error getting new token:', err);
                  return;
                }

                // Add student to Lab Book Queue
                db.run(
                  `INSERT INTO queue_items (student_id, lab_session_id, queue_type, status, token_number, joined_at)
                   VALUES (?, ?, 'labbook', 'waiting', ?, CURRENT_TIMESTAMP)`,
                  [queueItem.student_id, queueItem.lab_session_id, newToken],
                  (err) => {
                    if (err) {
                      console.error('❌ Error adding to lab queue:', err);
                    } else {
                      console.log(`✅ Moved to Lab Book Queue with token #${newToken}`);
                      
                      // Broadcast updates for both queues
                      broadcastQueueUpdate(queueItem.lab_session_id, 'entry');
                      broadcastQueueUpdate(queueItem.lab_session_id, 'labbook');
                      broadcastCapacityUpdate(queueItem.lab_session_id);
                    }
                  }
                );
              });
            }
            // LAB BOOK QUEUE: Mark present → Lab work completed
            else if (queueType === 'labbook' && (action === 'present' || action === 'labbook_checked')) {
              console.log('   ✅ Lab Book queue - Marking lab work as complete...');
              
              // Update attendance record; if missing, create it with full completion data.
              db.run(
                `UPDATE attendance_records 
                 SET labbook_checked_at = CURRENT_TIMESTAMP, 
                     labbook_checked_by = ?, 
                     check_status = 'checked',
                     marks = 5
                 WHERE student_id = ? AND lab_session_id = ?`,
                [isaId, queueItem.student_id, queueItem.lab_session_id],
                function(err) {
                  if (err) {
                    console.error('❌ Lab book update error:', err);
                    return;
                  }

                  if (this.changes > 0) {
                    console.log('✅ Lab work marked as checked');
                    return;
                  }

                  db.run(
                    `INSERT INTO attendance_records (
                      student_id,
                      lab_session_id,
                      checked_in_at,
                      checked_in_by,
                      labbook_checked_at,
                      labbook_checked_by,
                      admission_status,
                      check_status,
                      marks
                    ) VALUES (?, ?, CURRENT_TIMESTAMP, ?, CURRENT_TIMESTAMP, ?, 'admitted', 'checked', 5)`,
                    [queueItem.student_id, queueItem.lab_session_id, isaId, isaId],
                    (insertErr) => {
                      if (insertErr) {
                        console.error('❌ Lab book insert error:', insertErr);
                      } else {
                        console.log('✅ Lab work marked as checked (created attendance record)');
                      }
                    }
                  );
                }
              );

              broadcastQueueUpdate(queueItem.lab_session_id, queueItem.queue_type);
              broadcastCapacityUpdate(queueItem.lab_session_id);
            }
            // NO SHOW or REMOVE
            else {
              broadcastQueueUpdate(queueItem.lab_session_id, queueItem.queue_type);
              broadcastCapacityUpdate(queueItem.lab_session_id);
            }

            console.log('✅ Mark complete!\n');
          }
        );
      }
    );
  });

  socket.on('disconnect', () => {
    console.log('🔌 Client disconnected:', socket.id);
  });
});

// REST API Routes

ensureCoreSchema(() => {
  ensureStudentsSchema();
  ensureLabSessionsSchema();
});

app.get('/api', (req, res) => {
  res.json({ ok: true, message: 'API running' });
});

app.get('/', (req, res) => {
  res.status(200).send('ok');
});

app.get('/health', (req, res) => {
  res.status(200).send('ok');
});

app.post('/api/auth/login', async (req, res) => {
  const { identifier, email, password } = req.body;
  const loginId = (identifier || email || '').trim();
  const loginPassword = (password || '').trim();
  console.log('🔐 Login attempt:', loginId);

  if (!loginId || !loginPassword) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  db.get(
    'SELECT * FROM isas WHERE (LOWER(TRIM(email)) = LOWER(?) OR LOWER(TRIM(name)) = LOWER(?)) LIMIT 1',
    [loginId, loginId],
    async (err, isa) => {
      if (err) {
        console.error('Login lookup failed:', err.message || err);
        return res.status(500).json({ error: 'Login unavailable right now' });
      }

      if (!isa) {
        console.warn(`Login failed: user not found for identifier "${loginId}"`);
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      const activeValue = isa.is_active;
      const isActive = (
        activeValue === true ||
        activeValue === 1 ||
        activeValue === '1' ||
        activeValue === 't' ||
        activeValue === 'true'
      );
      if (!isActive) {
        console.warn(`Login failed: ISA ${isa.id} is inactive`);
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      let validPassword = false;
      try {
        validPassword = await bcrypt.compare(loginPassword, isa.password_hash);
      } catch (_err) {
        validPassword = false;
      }

      if (!validPassword && loginPassword === isa.password_hash) {
        validPassword = true;
        const hashedPassword = await bcrypt.hash(loginPassword, 10);
        db.run('UPDATE isas SET password_hash = ? WHERE id = ?', [hashedPassword, isa.id], (updateErr) => {
          if (updateErr) {
            console.warn(`Failed to upgrade password hash for ISA ${isa.id}:`, updateErr.message || updateErr);
          }
        });
      }

      if (!validPassword) {
        console.warn(`Login failed: password mismatch for ISA ${isa.id}`);
        return res.status(401).json({ error: 'Invalid credentials' });
      }

      const token = jwt.sign({ id: isa.id, email: isa.email }, process.env.JWT_SECRET || 'dev_secret', { expiresIn: '8h' });
      res.json({ token, isa: { id: isa.id, name: isa.name, email: isa.email } });
    }
  );
});

app.get('/api/students', (req, res) => {
  const { search, limit = 50, offset = 0 } = req.query;
  
  let query = 'SELECT * FROM students';
  let params = [];
  
  if (search) {
    query += ' WHERE name LIKE ? OR student_id LIKE ?';
    params = [`%${search}%`, `%${search}%`];
  }
  
  query += ' ORDER BY name LIMIT ? OFFSET ?';
  params.push(parseInt(limit), parseInt(offset));
  
  db.all(query, params, (err, students) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ students });
  });
});

app.get('/api/lab-sessions', (req, res) => {
  db.all("SELECT * FROM lab_sessions WHERE status = 'active' ORDER BY lab_number ASC", (err, sessions) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ sessions });
  });
});

app.get('/api/lab-sessions/open', (req, res) => {
  db.get(
    "SELECT * FROM lab_sessions WHERE status = 'active' AND is_open = 1 ORDER BY lab_number ASC LIMIT 1",
    (err, session) => {
      if (err) return res.status(500).json({ error: err.message });

      if (session) {
        res.json({ session });
        return;
      }

      db.get(
        "SELECT * FROM lab_sessions WHERE status = 'active' ORDER BY lab_number ASC LIMIT 1",
        (fallbackErr, fallbackSession) => {
          if (fallbackErr) return res.status(500).json({ error: fallbackErr.message });
          if (!fallbackSession) return res.json({ session: null });

          db.run(
            'UPDATE lab_sessions SET is_open = 1 WHERE id = ?',
            [fallbackSession.id],
            (updateErr) => {
              if (updateErr) return res.status(500).json({ error: updateErr.message });
              broadcastOpenLabUpdate(fallbackSession.id);
              res.json({ session: { ...fallbackSession, is_open: 1 } });
            }
          );
        }
      );
    }
  );
});

app.post('/api/lab-sessions/open', (req, res) => {
  const { labSessionId } = req.body;
  if (!labSessionId) {
    return res.status(400).json({ error: 'labSessionId is required' });
  }

  db.serialize(() => {
    db.run("UPDATE lab_sessions SET is_open = 0 WHERE status = 'active'", (clearErr) => {
      if (clearErr) return res.status(500).json({ error: clearErr.message });

      db.run(
        "UPDATE lab_sessions SET is_open = 1 WHERE id = ? AND status = 'active'",
        [labSessionId],
        (setErr) => {
          if (setErr) return res.status(500).json({ error: setErr.message });
          broadcastOpenLabUpdate(labSessionId);
          res.json({ success: true });
        }
      );
    });
  });
});

app.get('/api/attendance/:sessionId', (req, res) => {
  const query = `
    SELECT 
      ar.*,
      s.student_id,
      s.name,
      s.email
    FROM attendance_records ar
    JOIN students s ON ar.student_id = s.id
    WHERE ar.lab_session_id = ?
    ORDER BY s.name
  `;

  db.all(query, [req.params.sessionId], (err, records) => {
    if (err) return res.status(500).json({ error: err.message });
    res.json({ attendance: records });
  });
});

app.patch('/api/attendance/:id/marks', (req, res) => {
  const { marks } = req.body;
  const normalizedMarks = Math.max(0, Math.min(5, parseFloat(marks) || 0));
  
  db.run(
    `UPDATE attendance_records SET marks = ? WHERE id = ?`,
    [normalizedMarks, req.params.id],
    (err) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true });
    }
  );
});

app.patch('/api/points-summary/marks', (req, res) => {
  const { studentId, labNumber, marks } = req.body;
  const normalizedMarks = Math.max(0, Math.min(5, parseFloat(marks) || 0));
  const normalizedStudentId = parseInt(studentId, 10);
  const normalizedLabNumber = parseInt(labNumber, 10);

  if (!Number.isInteger(normalizedStudentId)) {
    return res.status(400).json({ error: 'Valid studentId is required' });
  }
  if (!Number.isInteger(normalizedLabNumber) || normalizedLabNumber < 0 || normalizedLabNumber > 11) {
    return res.status(400).json({ error: 'Valid labNumber (0-11) is required' });
  }

  db.get(
    `SELECT id
     FROM lab_sessions
     WHERE lab_number = ? AND status = 'active'
     ORDER BY id ASC
     LIMIT 1`,
    [normalizedLabNumber],
    (sessionErr, session) => {
      if (sessionErr) return res.status(500).json({ error: sessionErr.message });
      if (!session) return res.status(404).json({ error: `Active lab session not found for lab ${normalizedLabNumber}` });

      db.get(
        `SELECT id
         FROM attendance_records
         WHERE student_id = ? AND lab_session_id = ?
         ORDER BY id DESC
         LIMIT 1`,
        [normalizedStudentId, session.id],
        (recordErr, record) => {
          if (recordErr) return res.status(500).json({ error: recordErr.message });

          if (record) {
            db.run(
              `UPDATE attendance_records SET marks = ? WHERE id = ?`,
              [normalizedMarks, record.id],
              (updateErr) => {
                if (updateErr) return res.status(500).json({ error: updateErr.message });
                res.json({ success: true, recordId: record.id });
              }
            );
            return;
          }

          db.run(
            `INSERT INTO attendance_records (student_id, lab_session_id, marks, admission_status, check_status)
             VALUES (?, ?, ?, 'pending', 'pending')`,
            [normalizedStudentId, session.id, normalizedMarks],
            function(insertErr) {
              if (insertErr) return res.status(500).json({ error: insertErr.message });
              res.json({ success: true, recordId: this.lastID });
            }
          );
        }
      );
    }
  );
});

app.patch('/api/points-summary/topic-proposal', (req, res) => {
  const { studentId, marks } = req.body;
  const normalizedStudentId = parseInt(studentId, 10);
  const normalizedMarks = Math.max(0, Math.min(5, parseFloat(marks) || 0));

  if (!Number.isInteger(normalizedStudentId)) {
    return res.status(400).json({ error: 'Valid studentId is required' });
  }

  db.run(
    `UPDATE students SET topic_proposal_marks = ? WHERE id = ?`,
    [normalizedMarks, normalizedStudentId],
    (err) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true });
    }
  );
});

app.patch('/api/points-summary/research-paper', (req, res) => {
  const { studentId, marks } = req.body;
  const normalizedStudentId = parseInt(studentId, 10);
  const normalizedMarks = Math.max(0, Math.min(5, parseFloat(marks) || 0));

  if (!Number.isInteger(normalizedStudentId)) {
    return res.status(400).json({ error: 'Valid studentId is required' });
  }

  db.run(
    `UPDATE students SET research_paper_marks = ? WHERE id = ?`,
    [normalizedMarks, normalizedStudentId],
    (err) => {
      if (err) return res.status(500).json({ error: err.message });
      res.json({ success: true });
    }
  );
});

app.patch('/api/attendance/:id/status', (req, res) => {
  const { admission_status, check_status } = req.body;
  
  let updates = [];
  let params = [];
  
  if (admission_status) {
    updates.push('admission_status = ?');
    params.push(admission_status);
  }
  if (check_status) {
    updates.push('check_status = ?');
    params.push(check_status);
  }
  if (check_status === 'checked') {
    updates.push('marks = 5');
  }
  
  params.push(req.params.id);
  
  db.run(
      `UPDATE attendance_records SET ${updates.join(', ')} WHERE id = ?`,
      params,
      (err) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ success: true });
      }
    );
  });

app.get('/api/points-summary', (req, res) => {
  const query = `
    SELECT 
      ar.id as record_id,
      s.id as student_id,
      s.student_id as student_code,
      s.name,
      s.topic_proposal_marks,
      s.research_paper_marks,
      ls.lab_number,
      ar.marks,
      ar.check_status
    FROM students s
    LEFT JOIN attendance_records ar ON ar.student_id = s.id
    LEFT JOIN lab_sessions ls ON ls.id = ar.lab_session_id
    ORDER BY s.name, ls.lab_number
  `;

  db.all(query, [], (err, rows) => {
    if (err) return res.status(500).json({ error: err.message });

    const labNumbers = Array.from({ length: 12 }, (_, index) => index);
    const summaryMap = new Map();

    rows.forEach((row) => {
      if (!summaryMap.has(row.student_id)) {
        const initialEntry = {
          studentId: row.student_id,
          studentCode: row.student_code,
          name: row.name,
          topicProposalMarks: Math.min(5, Math.max(0, Number(row.topic_proposal_marks) || 0)),
          researchPaperMarks: Math.min(5, Math.max(0, Number(row.research_paper_marks) || 0))
        };
        labNumbers.forEach((labNumber) => {
          initialEntry[`lab${labNumber}`] = null;
          initialEntry[`lab${labNumber}RecordId`] = null;
        });
        summaryMap.set(row.student_id, initialEntry);
      }

      if (row.lab_number === null || row.lab_number === undefined) return;
      if (row.lab_number < 0 || row.lab_number > 11) return;

      const entry = summaryMap.get(row.student_id);
      const labKey = `lab${row.lab_number}`;
      let points = null;

      if (row.check_status === 'checked') {
        points = 5;
      } else if (row.marks !== null && row.marks !== undefined) {
        points = Math.min(5, Number(row.marks) || 0);
      }

      if (points !== null) {
        const existing = entry[labKey];
        if (existing === null || points > existing) {
          entry[labKey] = points;
          entry[`${labKey}RecordId`] = row.record_id || null;
        }
      }
    });

    const summary = Array.from(summaryMap.values()).map((entry) => {
      const totalPoints = labNumbers.reduce((total, labNumber) => {
        const value = entry[`lab${labNumber}`] ?? 0;
        return total + value;
      }, 0) + (entry.topicProposalMarks || 0) + (entry.researchPaperMarks || 0);
      return {
        ...entry,
        totalPoints
      };
    });

    res.json({ summary });
  });
});

app.post('/api/attendance/export', async (req, res) => {
  const { labSessionId } = req.body;

  const query = `
    SELECT 
      s.student_id,
      s.name,
      s.email,
      ar.checked_in_at,
      ar.labbook_checked_at,
      ar.admission_status,
      ar.check_status,
      ar.marks,
      ar.notes
    FROM attendance_records ar
    JOIN students s ON ar.student_id = s.id
    WHERE ar.lab_session_id = ?
    ORDER BY s.name
  `;

  db.all(query, [labSessionId], async (err, records) => {
    if (err) return res.status(500).json({ error: err.message });

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet('Attendance');

    worksheet.columns = [
      { header: 'Student ID', key: 'student_id', width: 15 },
      { header: 'Name', key: 'name', width: 30 },
      { header: 'Email', key: 'email', width: 30 },
      { header: 'Checked In', key: 'checked_in_at', width: 20 },
      { header: 'Lab Book Checked', key: 'labbook_checked_at', width: 20 },
      { header: 'Admission Status', key: 'admission_status', width: 15 },
      { header: 'Check Status', key: 'check_status', width: 15 },
      { header: 'Marks', key: 'marks', width: 10 },
      { header: 'Notes', key: 'notes', width: 30 }
    ];

    records.forEach(record => {
      worksheet.addRow(record);
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=attendance_lab_${labSessionId}.xlsx`);

    await workbook.xlsx.write(res);
    res.end();
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n✅✅✅ Server listening on ${PORT} ✅✅✅`);
  console.log(`📡 WebSocket ready`);
  console.log(`🌐 API ready\n`);
});
