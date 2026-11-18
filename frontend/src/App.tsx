import { BrowserRouter, Route, Routes } from "react-router-dom";
import LandingPage from "./pages/LandingPage";
import RestaurantDashboard from "./pages/RestaurantDashboard";
import CustomerMenu from "./pages/CustomerMenu";
import AdminDashboard from "./pages/AdminDashboard";

const App = () => (
  <BrowserRouter>
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/restaurant/dashboard" element={<RestaurantDashboard />} />
      <Route path="/customer/menu" element={<CustomerMenu />} />
      <Route path="/admin/dashboard" element={<AdminDashboard />} />
      <Route path="*" element={<LandingPage />} />
    </Routes>
  </BrowserRouter>
);

export default App;
