// import { useState } from "react";
// import { Outlet } from "react-router-dom";
// import Header from "../components/Restaurant/Header";
// import Sidebar from "../components/Restaurant/Sidebar";
// import useAuthUser from "../hooks/useAuthUser";

// /**
//  * Shared layout for all /restaurant/* routes.
//  *
//  * Provides the existing Sidebar + Header chrome and renders the matched
//  * route via <Outlet />. Each restaurant page only supplies its content,
//  * so the sidebar/header code is written once.
//  *
//  * On mount, calls GET /api/auth/me to fetch the real authenticated user.
//  * The user data is passed to the Header so it shows the actual name,
//  * restaurant, and role instead of hardcoded values.
//  */
// const RestaurantLayout = () => {
//   const [isSidebarOpen, setIsSidebarOpen] = useState(false);
//   const [isTabletExpanded, setIsTabletExpanded] = useState(false);
//   const { user, isLoading } = useAuthUser();

//   return (
//     <div
//       className={`min-h-screen bg-[#fffaf5] text-slate-900 ${
//         isTabletExpanded ? "md:pl-64" : "md:pl-20"
//       } lg:pl-64`}
//     >
//       <Sidebar
//         isOpen={isSidebarOpen}
//         onClose={() => setIsSidebarOpen(false)}
//         isTabletExpanded={isTabletExpanded}
//         onToggleTabletExpand={() => setIsTabletExpanded((expanded) => !expanded)}
//       />

//       <div>
//         <Header
//           isSidebarOpen={isSidebarOpen}
//           onMenuClick={() => setIsSidebarOpen(true)}
//           user={user}
//           isLoading={isLoading}
//         />

//         <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
//           <Outlet />
//         </main>
//       </div>
//     </div>
//   );
// };

// export default RestaurantLayout;




import { useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import Header from "../components/Restaurant/Header";
import Sidebar from "../components/Restaurant/Sidebar";
import useAuthUser from "../hooks/useAuthUser";
import { getSocket } from "../services/socket";
import { getOrders } from "../services/ordersApi";
import type { Order, OrderStatus } from "../services/ordersApi";


const isPendingStatus = (status: OrderStatus) =>
  ["New", "Preparing", "Ready", "Served"].includes(status);

const RestaurantLayout = () => {
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isTabletExpanded, setIsTabletExpanded] = useState(false);
  const [newOrder, setNewOrder] = useState<Order | null>(null);
  const { user, isLoading, refreshUser, applyRestaurantUpdate } =
    useAuthUser();
  const [orderStatuses, setOrderStatuses] = useState<
  Record<string, OrderStatus>
>({});

 useEffect(() => {
  let isMounted = true;

  const socket = getSocket();

  // Initial orders load
  const loadOrders = async () => {
    try {
      const orders = await getOrders({ limit: 100 });

      if (!isMounted) return;

      setOrderStatuses((prev) => {
        const updated = { ...prev };

        orders.forEach((order) => {
          // Socket event se already updated status ko overwrite nahi karna
          if (!(order.id in updated)) {
            updated[order.id] = order.status;
          }
        });

        return updated;
      });
    } catch (error) {
      console.error("Failed to load pending orders:", error);
    }
  };

  // New order received
  const handleNewOrder = (order: Order) => {
    const audio = new Audio("/notification.mp3");
    audio.volume = 1;

    audio.play().catch((error) => {
      console.log("Notification sound could not play:", error);
    });

    setNewOrder(order);

    setOrderStatuses((prev) => ({
      ...prev,
      [order.id]: order.status,
    }));
  };

  // Order status changed
  const handleOrderStatus = (payload: {
    orderId: string;
    status: OrderStatus;
  }) => {
    setOrderStatuses((prev) => ({
      ...prev,
      [payload.orderId]: payload.status,
    }));
  };

  socket.on("order:new", handleNewOrder);
  socket.on("order:status", handleOrderStatus);

  loadOrders();

  return () => {
    isMounted = false;
    socket.off("order:new", handleNewOrder);
    socket.off("order:status", handleOrderStatus);
  };
}, []);

const pendingOrdersCount = Object.values(orderStatuses).filter(
  isPendingStatus,
).length;



  return (
    <div
      className={`min-h-screen bg-[#fffaf5] text-slate-900 ${
        isTabletExpanded ? "md:pl-64" : "md:pl-20"
      } lg:pl-64`}
    >
      <Sidebar
  isOpen={isSidebarOpen}
  onClose={() => setIsSidebarOpen(false)}
  isTabletExpanded={isTabletExpanded}
  onToggleTabletExpand={() =>
    setIsTabletExpanded((expanded) => !expanded)
  }
  pendingOrdersCount={pendingOrdersCount}
  restaurantName={user?.restaurantName}
/>

      <div>
        <Header
          isSidebarOpen={isSidebarOpen}
          onMenuClick={() => setIsSidebarOpen(true)}
          user={user}
          isLoading={isLoading}
        />

        <main className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
          <Outlet context={{ user, refreshUser, applyRestaurantUpdate }} />
        </main>
      </div>

      {newOrder && (
        <div
          role="alert"
          className="fixed right-5 top-24 z-[100] w-[calc(100%-2.5rem)] max-w-sm rounded-2xl border border-orange-200 bg-white p-5 shadow-2xl"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-lg font-extrabold text-slate-900">
                New Order Received!
              </p>
              <p className="mt-1 text-sm font-semibold text-orange-600">
                Order #{newOrder.number}
              </p>
            </div>

            <button
              type="button"
              onClick={() => setNewOrder(null)}
              className="rounded-lg px-2 py-1 text-slate-400 hover:bg-orange-50 hover:text-slate-700"
              aria-label="Close notification"
            >
              ✕
            </button>
          </div>

          <p className="mt-3 text-sm font-semibold text-slate-700">
            Table {newOrder.table?.number ?? "—"}
          </p>

          <ul className="mt-2 space-y-1">
            {newOrder.items?.map((item) => (
              <li
                key={item.id}
                className="flex justify-between gap-3 text-sm text-slate-600"
              >
                <span>{item.name}</span>
                <span className="font-semibold">x{item.quantity}</span>
              </li>
            ))}
          </ul>

          <div className="mt-3 border-t border-orange-100 pt-3 text-right">
            <span className="text-sm font-bold text-slate-900">
              Total: ₹{newOrder.total}
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setNewOrder(null);
              window.location.href = "/restaurant/kitchen";
            }}
            className="mt-4 w-full rounded-xl bg-orange-500 py-2.5 text-sm font-bold text-white transition hover:bg-orange-600"
          >
            Open Kitchen
          </button>
        </div>
      )}
    </div>
  );
};

export default RestaurantLayout;
