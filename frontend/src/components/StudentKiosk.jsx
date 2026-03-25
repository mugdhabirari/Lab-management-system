import React, { useState, useEffect } from 'react';
import { Search, CheckCircle, Home } from 'lucide-react';
import io from 'socket.io-client';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const SOCKET_URL = (
  import.meta.env.DEV
    ? window.location.origin
    : (import.meta.env.VITE_SOCKET_URL || API_BASE_URL || window.location.origin)
).replace(/\/$/, '');

const StudentKiosk = ({ onBackHome }) => {
  const [socket, setSocket] = useState(null);
  const [openLabSession, setOpenLabSession] = useState(null);
  const [selectedLabSession, setSelectedLabSession] = useState(null);
  const [students, setStudents] = useState([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedStudent, setSelectedStudent] = useState(null);
  
  const [labbookQueue, setLabbookQueue] = useState({ queue: [], stats: {} });
  const [nowServing, setNowServing] = useState(null);
  const [myStatus, setMyStatus] = useState(null);

  useEffect(() => {
    fetch(`${API_BASE_URL}/api/lab-sessions/open`)
      .then(res => res.json())
      .then(data => {
        setOpenLabSession(data.session);
        setSelectedLabSession(data.session?.id || null);
      })
      .catch(err => console.error('Error fetching open session:', err));

    fetch(`${API_BASE_URL}/api/students?limit=500`)
      .then(res => res.json())
      .then(data => setStudents(data.students))
      .catch(err => console.error('Error fetching students:', err));
  }, []);

  useEffect(() => {
    if (!selectedLabSession) return;

    setLabbookQueue({ queue: [], stats: {} });
    setNowServing(null);
    setMyStatus(null);

    const newSocket = io(SOCKET_URL, {
      transports: ['websocket'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionAttempts: 5
    });

    newSocket.on('connect', () => {
      console.log('Connected to server');
      newSocket.emit('join:lab_session', selectedLabSession);
    });

    newSocket.on('queue:updated', (data) => {
      if (data.labSessionId !== selectedLabSession) return;
      if (data.queueType === 'labbook') {
        setLabbookQueue({ queue: data.queue, stats: data.stats });
      }
    });

    newSocket.on('queue:now_serving', (data) => {
      if (data.labSessionId !== selectedLabSession) return;
      if (data.queueType === 'labbook') {
        setNowServing({
          studentName: data.studentName || data.studentInitials,
          isaName: data.isaName || null
        });
      }
    });

    newSocket.on('student:status_updated', (data) => {
      if (selectedStudent && data.studentId === selectedStudent.student_id) {
        setMyStatus({
          queueType: data.queueType,
          position: data.position,
          estimatedWait: data.estimatedWait,
          status: data.status
        });
      }
    });

    newSocket.on('error', (data) => {
      alert(data.message);
    });

    newSocket.on('lab:open_updated', (data) => {
      setOpenLabSession({
        id: data.labSessionId,
        lab_number: data.labNumber,
        is_open: 1
      });
      setSelectedLabSession(data.labSessionId);
    });

    setSocket(newSocket);

    return () => newSocket.close();
  }, [selectedLabSession]);

  const filteredStudents = students.filter(s => 
    s.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
    s.student_id.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const joinQueue = () => {
    if (!selectedStudent) {
      alert('Please select your name first');
      return;
    }

    if (!selectedLabSession) {
      alert('No lab session is open yet. Please ask the ISA to open a lab.');
      return;
    }

    socket.emit('queue:join', {
      studentId: selectedStudent.id,
      labSessionId: selectedLabSession,
      queueType: 'labbook'
    });

    socket.emit('join:student', selectedStudent.student_id);
  };

  const isCalled = myStatus?.status === 'called';
  const displayPosition = myStatus?.position ?? '--';
  const displayWait = myStatus?.estimatedWait ?? '--';

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-indigo-100 p-8">
      <div className="max-w-6xl mx-auto">
        {/* Header */}
        <div className="bg-white rounded-lg shadow-lg p-6 mb-6">
          <div className="flex items-center justify-between mb-4">
            <h1 className="text-3xl font-bold text-gray-800">Lab Queue Management</h1>
            <button
              onClick={onBackHome}
              className="flex items-center gap-2 px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors text-gray-700 font-medium"
            >
              <Home size={20} />
              Home
            </button>
          </div>

          <div className="flex items-center gap-4">
            <label className="text-sm font-medium text-gray-700">Open Lab:</label>
            <span className="px-4 py-2 rounded-lg font-semibold bg-gray-100 text-gray-700">
              {openLabSession ? `Lab ${openLabSession.lab_number}` : 'Not set'}
            </span>
          </div>
        </div>

        {/* Public Display */}
        <div className="bg-white rounded-lg shadow-lg p-6 mb-6">
          <div className="flex items-center gap-3 mb-3">
            <CheckCircle className="text-purple-600" size={24} />
            <h2 className="text-lg font-semibold text-gray-800">Lab Book Queue</h2>
          </div>
          <div className="space-y-3">
            <div className="flex justify-between items-center">
              <span className="text-gray-600">In Queue:</span>
              <span className="text-2xl font-bold text-purple-600">
                {labbookQueue.stats.queueLength || 0}
              </span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-gray-600">Est. Wait:</span>
              <span className="text-xl font-semibold text-gray-800">
                {labbookQueue.stats.avgWaitTime || 0} min
              </span>
            </div>
            {nowServing && (
              <div className="bg-purple-50 rounded-lg p-3 mt-3 border border-purple-200">
                <div className="text-sm text-gray-600">Now Serving:</div>
                <div className="text-xl font-bold text-purple-700">{nowServing.studentName}</div>
                {nowServing.isaName && (
                  <div className="text-sm text-gray-600 mt-1">Called by {nowServing.isaName}</div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Join Queue */}
        <div className="bg-white rounded-lg shadow-lg p-6 mb-6">
          <h2 className="text-xl font-semibold text-gray-800 mb-4">Join Lab Book Queue</h2>
          
          <div className="mb-6">
            <label className="block text-sm font-medium text-gray-700 mb-2">
              Select Your Name
            </label>
            <div className="relative">
              <Search className="absolute left-3 top-3 text-gray-400" size={20} />
              <input
                type="text"
                placeholder="Search by name or student ID..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
              />
            </div>
            
            {searchTerm && filteredStudents.length > 0 && (
              <div className="mt-2 max-h-48 overflow-y-auto border border-gray-200 rounded-lg">
                {filteredStudents.slice(0, 10).map(student => (
                  <button
                    key={student.id}
                    onClick={() => {
                      setSelectedStudent(student);
                      setSearchTerm('');
                    }}
                    className="w-full px-4 py-2 text-left hover:bg-blue-50 transition-colors"
                  >
                    <div className="font-medium text-gray-800">{student.name}</div>
                    <div className="text-sm text-gray-500">{student.student_id}</div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {selectedStudent && (
            <div className="bg-blue-50 rounded-lg p-4 mb-4 border border-blue-200">
              <div className="text-sm text-gray-600">Selected:</div>
              <div className="text-lg font-semibold text-gray-800">{selectedStudent.name}</div>
              <div className="text-sm text-gray-500">{selectedStudent.student_id}</div>
            </div>
          )}

          <button
            onClick={joinQueue}
            disabled={!selectedStudent || !selectedLabSession}
            className="w-full bg-purple-600 text-white px-6 py-4 rounded-lg font-semibold hover:bg-purple-700 disabled:bg-gray-300 disabled:cursor-not-allowed transition-all transform hover:scale-105 active:scale-95"
          >
            Join Lab Book Queue
          </button>
        </div>

        {/* My Status */}
        {myStatus && (
          <div className="bg-gradient-to-r from-blue-600 to-purple-600 rounded-lg shadow-lg p-6 text-white">
            <h2 className="text-xl font-semibold mb-4">Your Queue Status</h2>
            {isCalled && (
              <div className="mb-4 bg-white/20 rounded-lg px-4 py-2 text-sm font-semibold">
                You are being served now.
              </div>
            )}
            <div className="grid grid-cols-3 gap-6">
              <div>
                <div className="text-sm opacity-90">Queue Type</div>
                <div className="text-2xl font-bold capitalize">{myStatus.queueType}</div>
              </div>
              <div>
                <div className="text-sm opacity-90">Position</div>
                <div className="text-2xl font-bold">#{displayPosition}</div>
              </div>
              <div>
                <div className="text-sm opacity-90">Est. Wait</div>
                <div className="text-2xl font-bold">{displayWait} min</div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default StudentKiosk;
