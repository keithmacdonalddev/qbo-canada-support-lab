import { Routes, Route, Navigate } from 'react-router-dom'
import { AuthProvider } from './context/AuthContext'
import { ConnectionProvider } from './context/ConnectionContext'
import { ToastProvider } from './components/ui/toast'
import ProtectedRoute from './components/ProtectedRoute'
import Login from './pages/Login'
import Reproduce from './pages/Reproduce'
import Case from './pages/Case'
import Company from './pages/Company'
import Bank from './pages/Bank'
import Accountant from './pages/Accountant'
import BusinessWorkspace from './pages/BusinessWorkspace'
import BookChecks from './pages/BookChecks'
import Reports from './pages/Reports'
import Reconciliation from './pages/Reconciliation'
import CompanySetup from './pages/CompanySetup'
import Coverage from './pages/Coverage'
import AccountantTools from './pages/AccountantTools'
import Onboarding from './pages/Onboarding'
import Settings from './pages/Settings'
import AuditLog from './pages/AuditLog'
import EntityExplorer from './pages/EntityExplorer'
import Checkpoints from './pages/Checkpoints'
import IssuePacks from './pages/IssuePacks'
import LabTools from './pages/LabTools'
import AICommandCenter from './pages/AICommandCenter'

export default function App() {
  return (
    <AuthProvider>
      <ConnectionProvider>
      <ToastProvider>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/" element={<Navigate to="/company" replace />} />
        <Route path="/reproduce" element={<ProtectedRoute><Reproduce /></ProtectedRoute>} />
        <Route path="/cases/:id" element={<ProtectedRoute><Case /></ProtectedRoute>} />
        <Route path="/company" element={<ProtectedRoute><Accountant /></ProtectedRoute>} />
        <Route path="/company/overview" element={<ProtectedRoute><BusinessWorkspace /></ProtectedRoute>} />
        <Route path="/company/bank" element={<ProtectedRoute><Bank /></ProtectedRoute>} />
        <Route path="/company/manage" element={<ProtectedRoute><Company /></ProtectedRoute>} />
        <Route path="/company/accountant/tools" element={<ProtectedRoute><AccountantTools /></ProtectedRoute>} />
        <Route path="/company/setup" element={<ProtectedRoute><CompanySetup /></ProtectedRoute>} />
        <Route path="/company/reports" element={<ProtectedRoute><BookChecks /></ProtectedRoute>} />
        <Route path="/reports" element={<ProtectedRoute><Reports /></ProtectedRoute>} />
        <Route path="/company/period-close" element={<ProtectedRoute><Reconciliation /></ProtectedRoute>} />
        <Route path="/coverage" element={<ProtectedRoute><Coverage /></ProtectedRoute>} />
        <Route path="/dashboard" element={<Navigate to="/company" replace />} />
        <Route
          path="/onboarding"
          element={
            <ProtectedRoute>
              <Onboarding />
            </ProtectedRoute>
          }
        />
        <Route
          path="/explorer"
          element={
            <ProtectedRoute>
              <EntityExplorer />
            </ProtectedRoute>
          }
        />
        <Route
          path="/checkpoints"
          element={
            <ProtectedRoute>
              <Checkpoints />
            </ProtectedRoute>
          }
        />
        <Route
          path="/issuepacks"
          element={
            <ProtectedRoute>
              <IssuePacks />
            </ProtectedRoute>
          }
        />
        <Route
          path="/lab"
          element={
            <ProtectedRoute>
              <LabTools />
            </ProtectedRoute>
          }
        />
        <Route
          path="/ai"
          element={
            <ProtectedRoute>
              <AICommandCenter />
            </ProtectedRoute>
          }
        />
        <Route
          path="/ai/session/:id"
          element={
            <ProtectedRoute>
              <AICommandCenter />
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings"
          element={
            <ProtectedRoute>
              <Settings />
            </ProtectedRoute>
          }
        />
        <Route
          path="/audit"
          element={
            <ProtectedRoute>
              <AuditLog />
            </ProtectedRoute>
          }
        />
      </Routes>
      </ToastProvider>
      </ConnectionProvider>
    </AuthProvider>
  )
}
