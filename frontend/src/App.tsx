import BuiltinPrinterAgent from '@/components/common/BuiltinPrinterAgent';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';

import LoginPage      from '@/pages/LoginPage';
import ClockPage from '@/pages/ClockPage';
import DashboardPage  from '@/pages/DashboardPage';
import PosPage        from '@/pages/PosPage';
import BackOfficePage from '@/pages/BackOfficePage';
import ReportsPage    from '@/pages/ReportsPage';
import AppLayout      from '@/components/layout/AppLayout';
import ScreenKeyboard from '@/components/common/ScreenKeyboard';
import TablesPage from '@/pages/TablesPage';
import AdminPage from '@/pages/AdminPage';
import MigrationPage from '@/pages/MigrationPage';
import OrdersPage from '@/pages/OrdersPage';
import SearchPage from '@/pages/SearchPage';
import DeliveryPage from '@/pages/DeliveryPage';
import CustomersPage from '@/pages/CustomersPage';
import SimulatorPage from '@/pages/SimulatorPage';
import KitchenPage from '@/pages/KitchenPage';
import { useAuthStore } from '@/store/authStore';
import LicenceGate from '@/components/common/LicenceGate';
import ProtectedRoute from '@/components/common/ProtectedRoute';
import GlobalHints from '@/components/common/GlobalHints';

const qc = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30_000,
    },
  },
});

/** A kitchen/bar tablet opens straight on the kitchen screen; everybody else gets the dashboard. */
function Home() {
  const role = useAuthStore((s) => s.employee?.role);
  return role === 'kitchen' ? <Navigate to="/kitchen" replace /> : <DashboardPage />;
}

export default function App() {
  return (
    <QueryClientProvider client={qc}>
      <GlobalHints />
      <BuiltinPrinterAgent />
      <ScreenKeyboard />
      <LicenceGate>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/clock" element={<ClockPage />} />
          <Route path="/simulator" element={<ProtectedRoute roles={['admin', 'manager']}><SimulatorPage /></ProtectedRoute>} />
          <Route
            path="/*"
            element={
              <ProtectedRoute>
                <AppLayout>
                  <Routes>
                    <Route path="/dashboard"  element={<Home />} />
                    <Route path="/kitchen"    element={
                      <ProtectedRoute feature="kitchen" roles={['admin', 'manager', 'kitchen']}><KitchenPage /></ProtectedRoute>
                    } />
                    <Route path="/pos"        element={<ProtectedRoute feature="pos"><PosPage /></ProtectedRoute>} />
                    <Route path="/tables/order" element={<ProtectedRoute feature="tables"><PosPage mode="table" /></ProtectedRoute>} />
                    <Route path="/tables"     element={<ProtectedRoute feature="tables"><TablesPage /></ProtectedRoute>} />
                    <Route path="/orders"     element={<ProtectedRoute feature="orders"><OrdersPage /></ProtectedRoute>} />
                    <Route path="/delivery"  element={<ProtectedRoute feature="orders"><DeliveryPage /></ProtectedRoute>} />
                    <Route path="/customers" element={<ProtectedRoute feature="orders"><CustomersPage /></ProtectedRoute>} />
                    <Route path="/search"     element={<ProtectedRoute feature="orders"><SearchPage /></ProtectedRoute>} />
                    <Route path="/reports"    element={
                      <ProtectedRoute feature="reports" roles={['admin', 'manager', 'cashier']}><ReportsPage /></ProtectedRoute>
                    } />
                    <Route path="/admin"      element={
                      <ProtectedRoute feature="admin" roles={['admin']}><AdminPage /></ProtectedRoute>
                    } />
                    <Route path="/migration"  element={
                      <ProtectedRoute feature="migration" roles={['admin']}><MigrationPage /></ProtectedRoute>
                    } />
                    <Route path="/backoffice" element={<ProtectedRoute feature="backoffice"><BackOfficePage /></ProtectedRoute>} />
                    <Route path="*"           element={<Navigate to="/dashboard" replace />} />
                  </Routes>
                </AppLayout>
              </ProtectedRoute>
            }
          />
        </Routes>
      </BrowserRouter>
      </LicenceGate>
      <Toaster position="top-center" />
    </QueryClientProvider>
  );
}
