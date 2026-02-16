// debug-state.js - Check current database state
const sqlite3 = require('sqlite3').verbose();
const db = new sqlite3.Database('./lab_queue.db');

console.log('\n🔍 DATABASE STATE CHECK\n');
console.log('=' .repeat(60));

// Check queue items
db.all('SELECT * FROM queue_items ORDER BY id DESC LIMIT 5', [], (err, items) => {
  console.log('\n📋 RECENT QUEUE ITEMS:');
  console.log('-'.repeat(60));
  if (items && items.length > 0) {
    items.forEach(item => {
      console.log(`ID: ${item.id} | Student: ${item.student_id} | Token: #${item.token_number}`);
      console.log(`  Queue: ${item.queue_type} | Status: ${item.status}`);
      console.log(`  Joined: ${item.joined_at} | Called: ${item.called_at}`);
      console.log(`  Completed: ${item.completed_at}`);
      console.log('');
    });
  } else {
    console.log('  No queue items found');
  }

  // Check attendance records
  db.all(`
    SELECT ar.*, s.name, s.student_id 
    FROM attendance_records ar 
    JOIN students s ON ar.student_id = s.id 
    ORDER BY ar.id DESC LIMIT 5
  `, [], (err, records) => {
    console.log('\n📝 RECENT ATTENDANCE RECORDS:');
    console.log('-'.repeat(60));
    if (records && records.length > 0) {
      records.forEach(record => {
        console.log(`ID: ${record.id} | ${record.name} (${record.student_id})`);
        console.log(`  Lab Session: ${record.lab_session_id}`);
        console.log(`  Admission: ${record.admission_status} | Check: ${record.check_status}`);
        console.log(`  Checked In: ${record.checked_in_at}`);
        console.log(`  Labbook Checked: ${record.labbook_checked_at}`);
        console.log(`  Marks: ${record.marks || 'Not set'}`);
        console.log('');
      });
    } else {
      console.log('  No attendance records found');
    }

    // Check lab capacity
    db.all('SELECT * FROM lab_sessions', [], (err, sessions) => {
      console.log('\n🏫 LAB SESSIONS:');
      console.log('-'.repeat(60));
      if (sessions && sessions.length > 0) {
        sessions.forEach(session => {
          console.log(`Lab ${session.lab_number}: ${session.current_count}/${session.capacity} students`);
        });
      }

      console.log('\n' + '='.repeat(60));
      console.log('✅ State check complete!\n');
      
      db.close();
    });
  });
});