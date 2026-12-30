import { Navigate, Outlet, Route, Routes } from 'react-router-dom'
import { AdminShell } from './components/AdminShell'
import { isAuthed } from './lib/auth'
import { DashboardPage } from './pages/DashboardPage'
import { ExerciseDetailPage } from './pages/ExerciseDetailPage'
import { ExercisesPage } from './pages/ExercisesPage'
import { FoodsPage } from './pages/FoodsPage'
import { LoginPage } from './pages/LoginPage'
import { MediaPoolPage } from './pages/MediaPoolPage'
import { PlanDetailPage } from './pages/PlanDetailPage'
import { PlansPage } from './pages/PlansPage'
import { AiOpsPage } from './pages/AiOpsPage'
import { EvalComparePage } from './pages/EvalComparePage'
import { EvalRunDetailPage } from './pages/EvalRunDetailPage'
import { StudioMobileUploadPage } from './pages/StudioMobileUploadPage'
import { StudioPage } from './pages/StudioPage'

function RequireAuth() {
  if (!isAuthed()) {
    return <Navigate to="/login" replace />
  }
  return <Outlet />
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route path="/studio/mobile-upload" element={<StudioMobileUploadPage />} />
        <Route element={<AdminShell />}>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/exercises" element={<ExercisesPage />} />
          <Route path="/exercises/:id" element={<ExerciseDetailPage />} />
          <Route path="/media-pool" element={<MediaPoolPage />} />
          <Route path="/plans" element={<PlansPage />} />
          <Route path="/plans/:id" element={<PlanDetailPage />} />
          <Route path="/foods" element={<FoodsPage />} />
          <Route path="/studio" element={<StudioPage />} />
          <Route path="/video-studio" element={<Navigate to="/studio" replace />} />
          <Route path="/eval" element={<AiOpsPage />} />
          <Route path="/eval/runs/:id" element={<EvalRunDetailPage />} />
          <Route path="/eval/compare" element={<EvalComparePage />} />
          <Route path="/ai-ops" element={<Navigate to="/eval" replace />} />
        </Route>
      </Route>
      <Route path="*" element={<Navigate to="/dashboard" replace />} />
    </Routes>
  )
}
