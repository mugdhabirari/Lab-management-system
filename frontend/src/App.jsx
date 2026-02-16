import React, { useState } from 'react';
import StudentKiosk from './components/StudentKiosk';
import ISADashboard from './components/ISADashboard';
import ISALogin from './components/isa-login';

function App() {
  const [view, setView] = useState('home');
  const [isaUser, setIsaUser] = useState(null);

  const handleISALogin = (user) => {
    setIsaUser(user);
    setView('isa');
  };

  const handleLogout = () => {
    setIsaUser(null);
    setView('home');
  };

  const goHome = () => {
    setView('home');
    if (isaUser) {
      setIsaUser(null);
    }
  };

  if (view === 'student') {
    return <StudentKiosk onBackHome={goHome} />;
  }

  if (view === 'isa-login') {
    return <ISALogin onLogin={handleISALogin} onBack={goHome} />;
  }

  if (view === 'isa' && isaUser) {
    return <ISADashboard isaUser={isaUser} onLogout={handleLogout} />;
  }

  // Home/Selection Screen
  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-600 to-purple-700 flex items-center justify-center p-4">
      <div className="max-w-4xl w-full">
        <div className="text-center mb-12">
          <h1 className="text-5xl font-bold text-white mb-4">
            Lab Queue Management System
          </h1>
          <p className="text-xl text-blue-100">
            Select your interface to continue
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-8">
          {/* Student Kiosk Card */}
          <button
            onClick={() => setView('student')}
            className="bg-white rounded-2xl shadow-2xl p-8 hover:scale-105 transition-transform duration-300 text-left group"
          >
            <div className="w-16 h-16 bg-blue-100 rounded-full flex items-center justify-center mb-6 group-hover:bg-blue-200 transition-colors">
              <svg className="w-8 h-8 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
              </svg>
            </div>
            <h2 className="text-2xl font-bold text-gray-800 mb-3">
              Student Kiosk
            </h2>
            <p className="text-gray-600 mb-4">
              Join the entry queue or lab book check queue. View current wait times and your position.
            </p>
            <div className="flex items-center text-blue-600 font-semibold">
              Continue to Kiosk
              <svg className="w-5 h-5 ml-2 group-hover:translate-x-2 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </div>
          </button>

          {/* ISA Dashboard Card */}
          <button
            onClick={() => setView('isa-login')}
            className="bg-white rounded-2xl shadow-2xl p-8 hover:scale-105 transition-transform duration-300 text-left group"
          >
            <div className="w-16 h-16 bg-purple-100 rounded-full flex items-center justify-center mb-6 group-hover:bg-purple-200 transition-colors">
              <svg className="w-8 h-8 text-purple-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
              </svg>
            </div>
            <h2 className="text-2xl font-bold text-gray-800 mb-3">
              ISA Dashboard
            </h2>
            <p className="text-gray-600 mb-4">
              Manage queues, call students, track attendance, and export data. For instructional staff only.
            </p>
            <div className="flex items-center text-purple-600 font-semibold">
              Login to Dashboard
              <svg className="w-5 h-5 ml-2 group-hover:translate-x-2 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
              </svg>
            </div>
          </button>
        </div>

        {/* Footer Info */}
        <div className="mt-12 text-center text-white text-sm">
          <p className="opacity-75">
            University Teaching Lab • Queue Management System v1.0
          </p>
          <p className="opacity-50 mt-2">
            Having issues? Contact IT Support
          </p>
        </div>
      </div>
    </div>
  );
}

export default App;