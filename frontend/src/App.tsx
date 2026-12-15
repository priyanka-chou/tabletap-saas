import { BrowserRouter, Route, Routes } from "react-router-dom";
import LandingPage from "./pages/LandingPage";
import LoginPage from "./pages/LoginPage";
import SignupPage from "./pages/SignupPage";
import SendOtpPage from "./pages/SendOtpPage";
import VerifyOtpPage from "./pages/VerifyOtpPage";
import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import ResetPasswordPage from "./pages/ResetPasswordPage";
import CheckoutPage from "./pages/CheckoutPage";
import RestaurantLayout from "./pages/RestaurantLayout";
import Dashboard from "./pages/RestaurantDashboard";
import MenuPage from "./pages/MenuPage";
import TablesPage from "./pages/TablesPage";
import OrdersPage from "./pages/OrdersPage";
import KitchenPage from "./pages/KitchenPage";
import ReportsPage from "./pages/ReportsPage";
import BillingPage from "./pages/BillingPage";
import SettingsPage from "./pages/SettingsPage";
import ProfilePage from "./pages/ProfilePage";
import StaffPage from "./pages/StaffPage";
import CustomerMenu from "./pages/CustomerMenu";
import CustomerOrderTracking from "./pages/CustomerOrderTracking";
import AdminDashboard from "./pages/AdminDashboard";
import ProtectedRoute from "./components/ProtectedRoute";

const App = () => (
  <BrowserRouter>
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/signup" element={<SignupPage />} />
      <Route path="/signup/send-otp" element={<SendOtpPage />} />
      <Route path="/signup/verify-otp" element={<VerifyOtpPage />} />
      <Route
        path="/checkout"
        element={
          <ProtectedRoute>
            <CheckoutPage />
          </ProtectedRoute>
        }
      />

      {/* Restaurant panel — all routes share the RestaurantLayout */}
      <Route
        element={
          <ProtectedRoute>
            <RestaurantLayout />
          </ProtectedRoute>
        }
      >
        <Route path="/restaurant/dashboard" element={<Dashboard />} />
        <Route path="/restaurant/menu" element={<MenuPage />} />
        <Route
          path="/restaurant/tables"
          element={
            <ProtectedRoute roles={["OWNER", "MANAGER", "WAITER", "CASHIER"]}>
              <TablesPage />
            </ProtectedRoute>
          }
        />
        <Route path="/restaurant/orders" element={<OrdersPage />} />
        <Route
          path="/restaurant/kitchen"
          element={
            <ProtectedRoute roles={["OWNER", "MANAGER", "KITCHEN"]}>
              <KitchenPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/restaurant/reports"
          element={
            <ProtectedRoute roles={["OWNER", "MANAGER"]}>
              <ReportsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/restaurant/billing"
          element={
            <ProtectedRoute roles={["OWNER", "MANAGER"]}>
              <BillingPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/restaurant/settings"
          element={
            <ProtectedRoute roles={["OWNER"]}>
              <SettingsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/restaurant/staff"
          element={
            <ProtectedRoute roles={["OWNER"]}>
              <StaffPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/restaurant/profile"
          element={
            <ProtectedRoute roles={["OWNER"]}>
              <ProfilePage />
            </ProtectedRoute>
          }
        />
      </Route>

      <Route path="/customer/menu" element={<CustomerMenu />} />
      <Route
        path="/customer/order/:token"
        element={<CustomerOrderTracking />}
      />
      <Route
        path="/admin/dashboard"
        element={
          <ProtectedRoute>
            <AdminDashboard />
          </ProtectedRoute>
        }
      />
      <Route path="*" element={<LandingPage />} />
    </Routes>
  </BrowserRouter>
);

export default App;
