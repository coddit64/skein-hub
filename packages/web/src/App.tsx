import { Navigate, Route, Routes } from 'react-router-dom';
import { Approvals } from './pages/Approvals';
import { Audit } from './pages/Audit';
import { Context } from './pages/Context';
import { Devices } from './pages/Devices';
import { Fanout } from './pages/Fanout';
import { Fleet } from './pages/Fleet';
import { Home } from './pages/Home';
import { Host } from './pages/Host';
import { Keys } from './pages/Keys';
import { License } from './pages/License';
import { Questions } from './pages/Questions';
import { Login } from './pages/Login';
import { Signup } from './pages/Signup';
import { Verify } from './pages/Verify';
import { DeleteAccount } from './pages/DeleteAccount';
import { TaskDetail } from './pages/TaskDetail';
import { Tasks } from './pages/Tasks';
import { Toolchains } from './pages/Toolchains';
import { Account } from './pages/Account';
import { Models } from './pages/Models';
import { Schedules } from './pages/Schedules';
import { Notifications } from './pages/Notifications';
import { Templates } from './pages/Templates';
import { Artifacts } from './pages/Artifacts';
import { Mcp } from './pages/Mcp';
import { ComingSoon } from './pages/ComingSoon';
import { Skills } from './pages/Skills';
import { Admin } from './pages/Admin';
import { Landing } from './pages/Landing';
import { Layout } from './Layout';

export function App() {
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/verify" element={<Verify />} />
        <Route path="/account/delete" element={<DeleteAccount />} />
        <Route path="/console" element={<Home />} />
        <Route path="/app" element={<Navigate to="/console" replace />} />
        <Route path="/home" element={<Navigate to="/console" replace />} />
        <Route path="/fleet" element={<Fleet />} />
        <Route path="/keys" element={<Keys />} />
        <Route path="/hosts/:id" element={<Host />} />
        <Route path="/tasks" element={<Tasks />} />
        <Route path="/tasks/:id" element={<TaskDetail />} />
        <Route path="/fanout" element={<Fanout />} />
        <Route path="/approvals" element={<Approvals />} />
        <Route path="/questions" element={<Questions />} />
        <Route path="/context" element={<Context />} />
        <Route path="/license" element={<License />} />
        <Route path="/toolchains" element={<Toolchains />} />
        <Route path="/account" element={<Account />} />
        <Route path="/models" element={<Models />} />
        <Route path="/schedules" element={<Schedules />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/templates" element={<Templates />} />
        <Route path="/artifacts" element={<Artifacts />} />
        <Route path="/mcp" element={<Mcp />} />
        <Route path="/coming-soon" element={<ComingSoon />} />
        <Route path="/roadmap" element={<ComingSoon publicView />} />
        <Route path="/skills" element={<Skills />} />
        <Route path="/admin" element={<Admin />} />
        <Route path="/device" element={<Devices />} />
        <Route path="/audit" element={<Audit />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}
