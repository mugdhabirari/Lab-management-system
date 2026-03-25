import React, { useState, useEffect, useRef } from 'react';
import { Bell, CheckCircle, XCircle, UserMinus, Download, LogOut, Edit2, Save } from 'lucide-react';
import io from 'socket.io-client';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');
const SOCKET_URL = (
  import.meta.env.DEV
    ? window.location.origin
    : (import.meta.env.VITE_SOCKET_URL || API_BASE_URL || window.location.origin)
).replace(/\/$/, '');

const ISADashboard = ({ isaUser, onLogout }) => {
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [activeLab, setActiveLab] = useState(null);
  const [labSessions, setLabSessions] = useState([]);
  const [labbookQueue, setLabbookQueue] = useState([]);
  const [labbookStats, setLabbookStats] = useState({ queueLength: 0 });
  const [viewMode, setViewMode] = useState('queues');
  const [editingMarks, setEditingMarks] = useState({});
  const [nowServingLabbook, setNowServingLabbook] = useState(null);
  const [pointsSummary, setPointsSummary] = useState([]);
  const [selectedQueueItemId, setSelectedQueueItemId] = useState(null);
  const [updatingOpenLab, setUpdatingOpenLab] = useState(false);

  const activeLabRef = useRef(activeLab);
  const getAuthToken = () => localStorage.getItem('isa_token') || '';

  const getAuthHeaders = (includeJson = false) => {
    const token = getAuthToken();
    const headers = {};
    if (includeJson) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    return headers;
  };
  useEffect(() => {
    activeLabRef.current = activeLab;
  }, [activeLab]);

  useEffect(() => {
    console.log('Initializing socket connection...');
    const newSocket = io(SOCKET_URL, {
      auth: { token: getAuthToken() },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionDelay: 1000,
      reconnectionAttempts: 10
    });

    newSocket.on('connect', () => {
      console.log('✅ Socket connected!');
      setConnected(true);
    });

    newSocket.on('disconnect', () => {
      console.log('❌ Socket disconnected');
      setConnected(false);
    });

    newSocket.on('connect_error', (error) => {
      console.error('❌ Connection error:', error);
      if (error?.message?.toLowerCase().includes('unauthorized')) {
        alert('Session expired. Please login again.');
        onLogout();
      }
      setConnected(false);
    });

    newSocket.on('queue:updated', (data) => {
      if (data.labSessionId !== activeLabRef.current) return;
      if (data.queueType === 'labbook') {
        setLabbookQueue(data.queue);
        setLabbookStats(data.stats || { queueLength: 0 });
      }
    });

    newSocket.on('queue:now_serving', (data) => {
      if (data.labSessionId !== activeLabRef.current) return;
      if (data.queueType === 'labbook') {
        setNowServingLabbook({
          studentName: data.studentName || data.studentInitials,
          queueItemId: data.queueItemId,
          isaName: data.isaName || null
        });
      }
    });

    newSocket.on('lab:open_updated', (data) => {
      setLabSessions((prev) =>
        prev.map((session) => ({
          ...session,
          is_open: session.id === data.labSessionId ? 1 : 0
        }))
      );
      setActiveLab(data.labSessionId);
    });

    newSocket.on('error', (data) => {
      if (data?.message) {
        alert(data.message);
      }
    });

    setSocket(newSocket);

    return () => {
      console.log('Closing socket connection');
      newSocket.disconnect();
    };
  }, []);

  useEffect(() => {
    if (!socket || !connected || !activeLab) return;
    console.log(`📍 Joining lab session ${activeLab}`);
    socket.emit('join:lab_session', activeLab);
    setNowServingLabbook(null);
    setLabbookStats({ queueLength: 0 });
    setLabbookQueue([]);
  }, [socket, connected, activeLab]);

  useEffect(() => {
    fetch(`${API_BASE_URL}/api/lab-sessions`)
      .then(res => res.json())
      .then(data => {
        const sessions = data.sessions || [];
        setLabSessions(sessions);
        if (!activeLab && sessions.length) {
          const openSession = sessions.find((session) => session.is_open === 1);
          setActiveLab((openSession || sessions[0]).id);
        }
      })
      .catch(err => console.error('Error fetching sessions:', err));
  }, []);

  useEffect(() => {
    if (viewMode === 'points') {
      fetchPointsSummary();
    }
  }, [viewMode, activeLab]);

  const fetchPointsSummary = () => {
    fetch(`${API_BASE_URL}/api/points-summary`, {
      headers: getAuthHeaders()
    })
      .then(res => {
        if (res.status === 401) {
          alert('Session expired. Please login again.');
          onLogout();
          throw new Error('Unauthorized');
        }
        return res.json();
      })
      .then(data => {
        setPointsSummary(data.summary || []);
      })
      .catch(err => console.error('Error fetching points summary:', err));
  };

  const callNext = () => {
    if (!socket || !connected) {
      alert('Not connected to server. Please refresh the page.');
      return;
    }
    console.log('Calling next student: labbook');
    socket.emit('queue:call_next', {
      labSessionId: activeLab,
      queueType: 'labbook'
    });
  };

  const callSelectedStudent = () => {
    if (!socket || !connected) {
      alert('Not connected to server. Please refresh the page.');
      return;
    }

    if (!selectedQueueItemId) {
      alert('Please select a student from the list first.');
      return;
    }

    socket.emit('queue:call_student', {
      labSessionId: activeLab,
      queueType: 'labbook',
      queueItemId: selectedQueueItemId
    });

    setSelectedQueueItemId(null);
  };

  const markStudent = (action) => {
    if (!socket || !connected) {
      alert('Not connected to server. Please refresh the page.');
      return;
    }

    if (!nowServingLabbook) {
      alert('No student is currently being served. Please click "Call Next Student" first.');
      return;
    }

    socket.emit('queue:mark_student', {
      queueType: 'labbook',
      queueItemId: nowServingLabbook.queueItemId,
      labSessionId: activeLab,
      action
    });

    setNowServingLabbook(null);
  };

  const exportAttendance = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/api/attendance/export`, {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify({ labSessionId: activeLab })
      });
      if (response.status === 401) {
        alert('Session expired. Please login again.');
        onLogout();
        return;
      }
      if (!response.ok) {
        alert('Failed to export attendance');
        return;
      }

      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `attendance_lab_${activeLab}.xlsx`;
      a.click();
    } catch (err) {
      console.error('Error exporting:', err);
      alert('Failed to export attendance');
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('isa_token');
    onLogout();
  };

  const setOpenLab = async () => {
    if (!activeLab) return;
    setUpdatingOpenLab(true);
    try {
      const response = await fetch(`${API_BASE_URL}/api/lab-sessions/open`, {
        method: 'POST',
        headers: getAuthHeaders(true),
        body: JSON.stringify({ labSessionId: activeLab })
      });

      if (response.status === 401) {
        alert('Session expired. Please login again.');
        onLogout();
        return;
      }
      if (!response.ok) {
        alert('Failed to update open lab.');
        return;
      }

      setLabSessions((prev) =>
        prev.map((session) => ({
          ...session,
          is_open: session.id === activeLab ? 1 : 0
        }))
      );
    } catch (err) {
      console.error('Error updating open lab:', err);
      alert('Failed to update open lab.');
    } finally {
      setUpdatingOpenLab(false);
    }
  };

  const savePointsSummaryMarks = async ({ recordId, studentId, labNumber, marks, editKey }) => {
    const normalizedMarks = parseFloat(marks);
    const safeMarks = Number.isFinite(normalizedMarks) ? normalizedMarks : 0;

    try {
      const endpoint = recordId
        ? `${API_BASE_URL}/api/attendance/${recordId}/marks`
        : `${API_BASE_URL}/api/points-summary/marks`;

      const body = recordId
        ? { marks: safeMarks }
        : { studentId, labNumber, marks: safeMarks };

      const response = await fetch(endpoint, {
        method: 'PATCH',
        headers: getAuthHeaders(true),
        body: JSON.stringify(body)
      });

      if (response.status === 401) {
        alert('Session expired. Please login again.');
        onLogout();
        return;
      }
      if (!response.ok) {
        alert('Failed to update marks');
        return;
      }

      setEditingMarks(prev => ({ ...prev, [editKey]: undefined }));
      fetchPointsSummary();
    } catch (err) {
      console.error('Error updating points summary marks:', err);
      alert('Failed to update marks');
    }
  };

  const saveFinalComponentMarks = async ({ studentId, marks, editKey, endpoint }) => {
    const normalizedMarks = parseFloat(marks);
    const safeMarks = Number.isFinite(normalizedMarks) ? normalizedMarks : 0;

    try {
      const response = await fetch(endpoint, {
        method: 'PATCH',
        headers: getAuthHeaders(true),
        body: JSON.stringify({ studentId, marks: safeMarks })
      });

      if (response.status === 401) {
        alert('Session expired. Please login again.');
        onLogout();
        return;
      }
      if (!response.ok) {
        alert('Failed to update marks');
        return;
      }

      setEditingMarks(prev => ({ ...prev, [editKey]: undefined }));
      fetchPointsSummary();
    } catch (err) {
      console.error('Error updating final component marks:', err);
      alert('Failed to update marks');
    }
  };

  useEffect(() => {
    if (!selectedQueueItemId) return;
    const selectedItem = (labbookQueue || []).find((student) => student.id === selectedQueueItemId);
    const stillWaiting = selectedItem && selectedItem.status === 'waiting';
    if (!stillWaiting) {
      setSelectedQueueItemId(null);
    }
  }, [labbookQueue, selectedQueueItemId]);

  const waitingQueue = labbookQueue || [];
  const waitingCount = waitingQueue.filter((student) => student.status === 'waiting').length;
  const queueLength = labbookStats.queueLength ?? waitingCount;
  const openLabSession = labSessions.find((session) => session.is_open === 1);
  const isActiveLabOpen = openLabSession?.id === activeLab;
  const labColumns = Array.from({ length: 12 }, (_, index) => index);

  return (
    <div className="min-h-screen bg-gray-100 p-6">
      <div className="max-w-7xl mx-auto">
        {!connected && (
          <div className="bg-red-100 border border-red-400 text-red-700 px-4 py-3 rounded mb-4">
            ⚠️ Not connected to server. Please check if backend is running.
          </div>
        )}

        <div className="bg-white rounded-lg shadow-lg p-6 mb-6">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-3xl font-bold text-gray-800">ISA Dashboard</h1>
              <p className="text-gray-600">Welcome, {isaUser.name}</p>
              <p className="text-sm text-gray-500">
                Status: {connected ? '🟢 Connected' : '🔴 Disconnected'}
              </p>
            </div>

            <div className="flex items-center gap-4">
              <button
                onClick={() => setViewMode('queues')}
                className={`px-4 py-2 rounded-lg font-medium ${
                  viewMode === 'queues' ? 'bg-blue-600 text-white' : 'bg-gray-200 text-gray-700'
                }`}
              >
                Show Queue
              </button>

              <button
                onClick={() => setViewMode('points')}
                className={`px-4 py-2 rounded-lg font-medium ${
                  viewMode === 'points' ? 'bg-orange-600 text-white' : 'bg-gray-200 text-gray-700'
                }`}
              >
                Points Summary
              </button>

              <button
                onClick={exportAttendance}
                className="bg-blue-600 text-white px-4 py-2 rounded-lg font-medium hover:bg-blue-700 flex items-center gap-2"
              >
                <Download size={18} />
                Export Excel
              </button>

              <button
                onClick={handleLogout}
                className="bg-gray-200 text-gray-700 px-4 py-2 rounded-lg font-medium hover:bg-gray-300 flex items-center gap-2"
              >
                <LogOut size={18} />
                Logout
              </button>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-lg shadow-lg mb-6">
          <div className="border-b border-gray-200">
            <div className="flex items-center justify-between p-2">
              <div className="flex gap-2">
                {labSessions.map((session) => (
                  <button
                    key={session.id}
                    onClick={() => setActiveLab(session.id)}
                    className={`px-6 py-3 rounded-t-lg font-semibold transition-colors ${
                      activeLab === session.id
                        ? 'bg-blue-600 text-white'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    <span>Lab {session.lab_number}</span>
                    {session.is_open === 1 && (
                      <span className="ml-2 text-xs font-semibold bg-green-100 text-green-700 px-2 py-0.5 rounded-full">
                        Open
                      </span>
                    )}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3 pr-2">
                <span className="text-sm text-gray-600">
                  Open Lab: {openLabSession ? `Lab ${openLabSession.lab_number}` : 'Not set'}
                </span>
                <button
                  onClick={setOpenLab}
                  disabled={updatingOpenLab || !activeLab || isActiveLabOpen}
                  className="bg-emerald-600 text-white px-4 py-2 rounded-lg text-sm font-semibold hover:bg-emerald-700 disabled:bg-gray-300 disabled:cursor-not-allowed"
                >
                  {isActiveLabOpen ? 'Open Lab' : 'Set Open Lab'}
                </button>
              </div>
            </div>
          </div>
        </div>

        {viewMode === 'queues' && (
          <>
            <div className="bg-white rounded-lg shadow-lg p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-xl font-semibold text-purple-600">Lab Book Queue</h3>
                <span className="bg-purple-100 text-purple-700 px-3 py-1 rounded-full font-semibold">
                  {queueLength} waiting
                </span>
              </div>

              {nowServingLabbook && (
                <div className="bg-purple-50 border-2 border-purple-200 rounded-lg p-4 mb-4">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <div className="text-sm text-gray-600">Now Serving</div>
                      <div className="text-2xl font-bold text-gray-800 flex items-center gap-2">
                        {nowServingLabbook.studentName}
                      </div>
                      {nowServingLabbook.isaName && (
                        <div className="text-sm text-gray-600 mt-1">
                          Called by {nowServingLabbook.isaName}
                        </div>
                      )}
                    </div>
                    <Bell className="text-purple-600 animate-pulse" size={24} />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <button
                      onClick={() => markStudent('labbook_checked')}
                      className="bg-green-600 text-white px-3 py-2 rounded-lg text-sm font-medium hover:bg-green-700 flex items-center justify-center gap-1"
                    >
                      <CheckCircle size={16} />
                      Done
                    </button>
                    <button
                      onClick={() => markStudent('no_show')}
                      className="bg-red-600 text-white px-3 py-2 rounded-lg text-sm font-medium hover:bg-red-700 flex items-center justify-center gap-1"
                    >
                      <XCircle size={16} />
                      No Show
                    </button>
                    <button
                      onClick={() => markStudent('remove')}
                      className="bg-gray-600 text-white px-3 py-2 rounded-lg text-sm font-medium hover:bg-gray-700 flex items-center justify-center gap-1"
                    >
                      <UserMinus size={16} />
                      Remove
                    </button>
                  </div>
                </div>
              )}

              <button
                onClick={callNext}
                disabled={queueLength === 0 || !connected || !!nowServingLabbook}
                className="w-full bg-purple-600 text-white px-4 py-3 rounded-lg font-semibold hover:bg-purple-700 disabled:bg-gray-300 disabled:cursor-not-allowed mb-4 transition-all"
              >
                {!connected ? 'Connecting...' : nowServingLabbook ? 'Student Being Served' : 'Call Next Student'}
              </button>

              <button
                onClick={callSelectedStudent}
                disabled={!selectedQueueItemId || !connected || !!nowServingLabbook}
                className="w-full bg-indigo-600 text-white px-4 py-3 rounded-lg font-semibold hover:bg-indigo-700 disabled:bg-gray-300 disabled:cursor-not-allowed mb-6 transition-all"
              >
                Call Selected Student
              </button>

              <div className="space-y-2 max-h-96 overflow-y-auto">
                {waitingQueue.length === 0 ? (
                  <div className="text-center text-gray-400 py-8">No students waiting</div>
                ) : (
                  waitingQueue.map((student, index) => {
                    const isWaiting = student.status === 'waiting';
                    const isCalled = student.status === 'called';
                    return (
                      <div
                        key={student.id}
                        className={`flex items-center justify-between p-3 rounded-lg border ${
                          selectedQueueItemId === student.id && isWaiting
                            ? 'bg-indigo-50 border-indigo-300'
                            : 'bg-gray-50 border-transparent'
                        } ${isWaiting || isCalled ? 'cursor-pointer hover:border-gray-200' : 'cursor-not-allowed opacity-60'}`}
                        onClick={() => {
                          if (isWaiting) {
                            setSelectedQueueItemId(student.id);
                            return;
                          }
                          if (isCalled) {
                            setSelectedQueueItemId(null);
                            setNowServingLabbook({
                              studentName: student.studentName || student.studentInitials,
                              queueItemId: student.id
                            });
                          }
                        }}
                      >
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-purple-100 text-purple-700 flex items-center justify-center font-bold">
                            {index + 1}
                          </div>
                          <div>
                            <div className="font-semibold text-gray-800 flex items-center gap-1">
                              {student.studentName || student.studentInitials}
                            </div>
                            <div className="text-sm text-gray-500">
                              {student.status === 'called' ? 'In service' : `${student.estimatedWait} min`}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                        {isCalled && (
                          <span className="text-xs font-semibold text-amber-700 bg-amber-100 px-2 py-1 rounded-full">
                            In Service
                          </span>
                        )}
                        {selectedQueueItemId === student.id && isWaiting && (
                          <span className="text-xs font-semibold text-indigo-700 bg-indigo-100 px-2 py-1 rounded-full">
                            Selected
                          </span>
                        )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </>
        )}

        {viewMode === 'points' && (
          <div className="bg-white rounded-lg shadow-lg p-6">
            <h2 className="text-2xl font-bold text-gray-800 mb-4">Points Summary</h2>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead className="bg-gray-50">
                  <tr>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Student ID</th>
                    <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Name</th>
                    {labColumns.map((labNumber) => (
                      <th
                        key={`lab-${labNumber}`}
                        className="px-4 py-3 text-center text-sm font-semibold text-gray-700"
                      >
                        Lab {labNumber}
                      </th>
                    ))}
                    <th className="px-4 py-3 text-center text-sm font-semibold text-gray-700">Topic Proposal</th>
                    <th className="px-4 py-3 text-center text-sm font-semibold text-gray-700">Research Paper</th>
                    <th className="px-4 py-3 text-center text-sm font-semibold text-gray-700">Total Points</th>
                  </tr>
                </thead>
                <tbody>
                  {pointsSummary.map((record) => (
                    <tr key={record.studentId} className="border-t border-gray-200 hover:bg-gray-50">
                      <td className="px-4 py-3 text-sm text-gray-900">{record.studentCode}</td>
                      <td className="px-4 py-3 text-sm font-medium text-gray-900">{record.name}</td>
                      {labColumns.map((labNumber) => (
                        <td key={`lab-${record.studentId}-${labNumber}`} className="px-4 py-3 text-center text-sm text-gray-900">
                          {(() => {
                            const labKey = `lab${labNumber}`;
                            const recordIdKey = `${labKey}RecordId`;
                            const labValue = record[labKey];
                            const recordId = record[recordIdKey];
                            const editKey = recordId
                              ? `record-${recordId}`
                              : `student-${record.studentId}-lab-${labNumber}`;

                            if (editingMarks[editKey] !== undefined) {
                              return (
                                <div className="flex items-center justify-center gap-2">
                                  <input
                                    type="number"
                                    step="0.5"
                                    min="0"
                                    max="5"
                                    value={editingMarks[editKey]}
                                    onChange={(e) => setEditingMarks(prev => ({ ...prev, [editKey]: e.target.value }))}
                                    className="w-16 px-2 py-1 border border-gray-300 rounded text-sm"
                                  />
                                  <button
                                    onClick={() =>
                                      savePointsSummaryMarks({
                                        recordId,
                                        studentId: record.studentId,
                                        labNumber,
                                        marks: editingMarks[editKey],
                                        editKey
                                      })
                                    }
                                    className="text-green-600 hover:text-green-700"
                                  >
                                    <Save size={16} />
                                  </button>
                                </div>
                              );
                            }

                            return (
                              <div className="flex items-center justify-center gap-2">
                                <span>{labValue ?? ''}</span>
                                <button
                                  onClick={() => setEditingMarks(prev => ({ ...prev, [editKey]: labValue ?? '' }))}
                                  className="text-blue-600 hover:text-blue-700"
                                >
                                  <Edit2 size={14} />
                                </button>
                              </div>
                            );
                          })()}
                        </td>
                      ))}
                      <td className="px-4 py-3 text-center text-sm text-gray-900">
                        {(() => {
                          const editKey = `topic-${record.studentId}`;
                          const currentValue = record.topicProposalMarks ?? 0;

                          if (editingMarks[editKey] !== undefined) {
                            return (
                              <div className="flex items-center justify-center gap-2">
                                <input
                                  type="number"
                                  step="0.5"
                                  min="0"
                                  max="5"
                                  value={editingMarks[editKey]}
                                  onChange={(e) => setEditingMarks(prev => ({ ...prev, [editKey]: e.target.value }))}
                                  className="w-16 px-2 py-1 border border-gray-300 rounded text-sm"
                                />
                                <button
                                  onClick={() =>
                                    saveFinalComponentMarks({
                                      studentId: record.studentId,
                                      marks: editingMarks[editKey],
                                      editKey,
                                      endpoint: `${API_BASE_URL}/api/points-summary/topic-proposal`
                                    })
                                  }
                                  className="text-green-600 hover:text-green-700"
                                >
                                  <Save size={16} />
                                </button>
                              </div>
                            );
                          }

                          return (
                            <div className="flex items-center justify-center gap-2">
                              <span>{currentValue}</span>
                              <button
                                onClick={() => setEditingMarks(prev => ({ ...prev, [editKey]: currentValue }))}
                                className="text-blue-600 hover:text-blue-700"
                              >
                                <Edit2 size={14} />
                              </button>
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3 text-center text-sm text-gray-900">
                        {(() => {
                          const editKey = `research-${record.studentId}`;
                          const currentValue = record.researchPaperMarks ?? 0;

                          if (editingMarks[editKey] !== undefined) {
                            return (
                              <div className="flex items-center justify-center gap-2">
                                <input
                                  type="number"
                                  step="0.5"
                                  min="0"
                                  max="5"
                                  value={editingMarks[editKey]}
                                  onChange={(e) => setEditingMarks(prev => ({ ...prev, [editKey]: e.target.value }))}
                                  className="w-16 px-2 py-1 border border-gray-300 rounded text-sm"
                                />
                                <button
                                  onClick={() =>
                                    saveFinalComponentMarks({
                                      studentId: record.studentId,
                                      marks: editingMarks[editKey],
                                      editKey,
                                      endpoint: `${API_BASE_URL}/api/points-summary/research-paper`
                                    })
                                  }
                                  className="text-green-600 hover:text-green-700"
                                >
                                  <Save size={16} />
                                </button>
                              </div>
                            );
                          }

                          return (
                            <div className="flex items-center justify-center gap-2">
                              <span>{currentValue}</span>
                              <button
                                onClick={() => setEditingMarks(prev => ({ ...prev, [editKey]: currentValue }))}
                                className="text-blue-600 hover:text-blue-700"
                              >
                                <Edit2 size={14} />
                              </button>
                            </div>
                          );
                        })()}
                      </td>
                      <td className="px-4 py-3 text-center text-sm font-semibold text-gray-900">{record.totalPoints}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {pointsSummary.length === 0 && (
                <div className="text-center text-gray-400 py-12">No points data available yet.</div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default ISADashboard;
