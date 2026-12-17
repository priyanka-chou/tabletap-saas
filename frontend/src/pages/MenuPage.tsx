// import { useState, type FormEvent } from "react";
// import {
//   Eye,
//   EyeOff,
//   Pencil,
//   Plus,
//   Search,
//   Trash2,
//   UtensilsCrossed,
// } from "lucide-react";
// import DashboardPanel from "../components/Restaurant/DashboardPanel";

// // ── Types ─────────────────────────────────────────────────────────────────

// type MenuCategory = "Starters" | "Main Course" | "Drinks" | "Desserts";

// type MenuItem = {
//   id: string;
//   name: string;
//   description: string;
//   category: MenuCategory;
//   price: number;
//   imageUrl: string;
//   available: boolean;
// };

// type ModalState =
//   | { mode: "closed" }
//   | { mode: "add" }
//   | { mode: "edit"; item: MenuItem };

// type FormState = {
//   name: string;
//   description: string;
//   category: MenuCategory;
//   price: string;
//   imageUrl: string;
//   available: boolean;
// };

// const CATEGORIES: MenuCategory[] = [
//   "Starters",
//   "Main Course",
//   "Drinks",
//   "Desserts",
// ];

// const CATEGORY_STYLES: Record<MenuCategory, string> = {
//   Starters: "bg-emerald-50 text-emerald-700",
//   "Main Course": "bg-orange-50 text-orange-700",
//   Drinks: "bg-sky-50 text-sky-700",
//   Desserts: "bg-pink-50 text-pink-700",
// };

// // ── Sample data ───────────────────────────────────────────────────────────

// const initialItems: MenuItem[] = [
//   {
//     id: "1",
//     name: "Paneer Tikka",
//     description: "Char-grilled cottage cheese skewers with mint chutney",
//     category: "Starters",
//     price: 280,
//     imageUrl: "",
//     available: true,
//   },
//   {
//     id: "2",
//     name: "Butter Chicken",
//     description: "Tandoori chicken simmered in rich tomato-butter gravy",
//     category: "Main Course",
//     price: 320,
//     imageUrl: "",
//     available: true,
//   },
//   {
//     id: "3",
//     name: "Chicken Biryani",
//     description: "Fragrant basmati rice layered with spiced chicken",
//     category: "Main Course",
//     price: 280,
//     imageUrl: "",
//     available: true,
//   },
//   {
//     id: "4",
//     name: "Masala Dosa",
//     description: "Crispy rice crepe with spiced potato filling",
//     category: "Starters",
//     price: 140,
//     imageUrl: "",
//     available: false,
//   },
//   {
//     id: "5",
//     name: "Mango Lassi",
//     description: "Creamy yogurt shake with fresh Alphonso mango",
//     category: "Drinks",
//     price: 120,
//     imageUrl: "",
//     available: true,
//   },
//   {
//     id: "6",
//     name: "Gulab Jamun",
//     description: "Golden dumplings soaked in rose-scented syrup",
//     category: "Desserts",
//     price: 90,
//     imageUrl: "",
//     available: true,
//   },
// ];

// const EMPTY_FORM: FormState = {
//   name: "",
//   description: "",
//   category: "Starters",
//   price: "",
//   imageUrl: "",
//   available: true,
// };

// // ── Page ──────────────────────────────────────────────────────────────────

// const MenuPage = () => {
//   const [items, setItems] = useState<MenuItem[]>(initialItems);
//   const [search, setSearch] = useState("");
//   const [categoryFilter, setCategoryFilter] = useState<MenuCategory | "All">("All");
//   const [modal, setModal] = useState<ModalState>({ mode: "closed" });
//   const [form, setForm] = useState<FormState>(EMPTY_FORM);
//   const [formError, setFormError] = useState("");

//   const filtered = items.filter((item) => {
//     const matchesSearch = item.name
//       .toLowerCase()
//       .includes(search.toLowerCase());
//     const matchesCategory =
//       categoryFilter === "All" || item.category === categoryFilter;
//     return matchesSearch && matchesCategory;
//   });

//   const openAdd = () => {
//     setForm(EMPTY_FORM);
//     setFormError("");
//     setModal({ mode: "add" });
//   };

//   const openEdit = (item: MenuItem) => {
//     setForm({
//       name: item.name,
//       description: item.description,
//       category: item.category,
//       price: String(item.price),
//       imageUrl: item.imageUrl,
//       available: item.available,
//     });
//     setFormError("");
//     setModal({ mode: "edit", item });
//   };

//   const toggleAvailability = (id: string) => {
//     setItems((prev) =>
//       prev.map((item) =>
//         item.id === id ? { ...item, available: !item.available } : item,
//       ),
//     );
//   };

//   const deleteItem = (id: string) => {
//     setItems((prev) => prev.filter((item) => item.id !== id));
//   };

//   const handleSave = (event: FormEvent<HTMLFormElement>) => {
//     event.preventDefault();

//     if (!form.name.trim()) {
//       setFormError("Item name is required.");
//       return;
//     }
//     const price = Number(form.price);
//     if (Number.isNaN(price) || price < 0) {
//       setFormError("Enter a valid price.");
//       return;
//     }

//     if (modal.mode === "add") {
//       const newItem: MenuItem = {
//         id: crypto.randomUUID(),
//         name: form.name.trim(),
//         description: form.description.trim(),
//         category: form.category,
//         price,
//         imageUrl: form.imageUrl.trim(),
//         available: form.available,
//       };
//       setItems((prev) => [newItem, ...prev]);
//     } else if (modal.mode === "edit") {
//       setItems((prev) =>
//         prev.map((item) =>
//           item.id === modal.item.id
//             ? {
//                 ...item,
//                 name: form.name.trim(),
//                 description: form.description.trim(),
//                 category: form.category,
//                 price,
//                 imageUrl: form.imageUrl.trim(),
//                 available: form.available,
//               }
//             : item,
//         ),
//       );
//     }

//     setModal({ mode: "closed" });
//   };

//   const inputClass =
//     "w-full rounded-xl border border-orange-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

//   const labelClass = "mb-1.5 block text-sm font-semibold text-slate-700";

//   return (
//     <>
//       <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
//         <div>
//           <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
//             Menu
//           </h1>
//           <p className="mt-1 text-base text-slate-600">
//             Manage your restaurant&apos;s menu items
//           </p>
//         </div>
//         <button
//           type="button"
//           onClick={openAdd}
//           className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
//         >
//           <Plus className="h-4 w-4" />
//           Add Item
//         </button>
//       </div>

//       {/* Filters */}
//       <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
//         <div className="relative flex-1">
//           <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
//           <input
//             type="text"
//             value={search}
//             onChange={(event) => setSearch(event.target.value)}
//             placeholder="Search menu items..."
//             className="w-full rounded-xl border border-orange-100 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
//             aria-label="Search menu items"
//           />
//         </div>
//         <div className="flex flex-wrap gap-2">
//           {(["All", ...CATEGORIES] as const).map((category) => (
//             <button
//               key={category}
//               type="button"
//               onClick={() => setCategoryFilter(category)}
//               className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
//                 categoryFilter === category
//                   ? "bg-orange-500 text-white shadow-sm"
//                   : "border border-orange-100 bg-white text-slate-600 hover:bg-orange-50"
//               }`}
//             >
//               {category}
//             </button>
//           ))}
//         </div>
//       </div>

//       {/* Item cards */}
//       {filtered.length === 0 ? (
//         <div className="mt-8 rounded-2xl border border-orange-100 bg-white p-10 text-center shadow-sm">
//           <UtensilsCrossed className="mx-auto h-10 w-10 text-orange-200" />
//           <p className="mt-3 text-sm font-semibold text-slate-500">
//             No menu items found.
//           </p>
//         </div>
//       ) : (
//         <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
//           {filtered.map((item) => (
//             <article
//               key={item.id}
//               className="rounded-2xl border border-orange-100 bg-white p-5 shadow-sm transition hover:shadow-md"
//             >
//               <div className="flex items-start justify-between gap-3">
//                 <div className="min-w-0">
//                   <span
//                     className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${CATEGORY_STYLES[item.category]}`}
//                   >
//                     {item.category}
//                   </span>
//                   <h3 className="mt-2 truncate text-lg font-extrabold text-slate-900">
//                     {item.name}
//                   </h3>
//                   <p className="mt-0.5 truncate text-sm text-slate-500">
//                     {item.description || "No description"}
//                   </p>
//                 </div>
//                 <button
//                   type="button"
//                   onClick={() => toggleAvailability(item.id)}
//                   aria-label={
//                     item.available
//                       ? `Mark ${item.name} as unavailable`
//                       : `Mark ${item.name} as available`
//                   }
//                   aria-pressed={item.available}
//                   className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${
//                     item.available
//                       ? "bg-emerald-500"
//                       : "bg-slate-300"
//                   }`}
//                 >
//                   <span
//                     className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
//                       item.available ? "left-5" : "left-0.5"
//                     }`}
//                   />
//                 </button>
//               </div>

//               <div className="mt-4 flex items-center justify-between border-t border-orange-50 pt-3">
//                 <span className="text-lg font-extrabold text-slate-900">
//                   ₹{item.price}
//                 </span>
//                 <div className="flex items-center gap-2">
//                   <button
//                     type="button"
//                     onClick={() => openEdit(item)}
//                     aria-label={`Edit ${item.name}`}
//                     className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-orange-50 hover:text-orange-600"
//                   >
//                     <Pencil className="h-4 w-4" />
//                   </button>
//                   <button
//                     type="button"
//                     onClick={() => deleteItem(item.id)}
//                     aria-label={`Delete ${item.name}`}
//                     className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"
//                   >
//                     <Trash2 className="h-4 w-4" />
//                   </button>
//                 </div>
//               </div>

//               <p className="mt-2 text-xs font-semibold text-slate-400">
//                 {item.available ? "Available" : "Unavailable"}
//               </p>
//             </article>
//           ))}
//         </div>
//       )}

//       {/* Add / Edit modal */}
//       {modal.mode !== "closed" && (
//         <div
//           role="dialog"
//           aria-modal="true"
//           aria-label={modal.mode === "add" ? "Add menu item" : "Edit menu item"}
//           className="fixed inset-0 z-50 flex items-center justify-center p-4"
//         >
//           <div
//             className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
//             onClick={() => setModal({ mode: "closed" })}
//             aria-hidden="true"
//           />

//           <div className="relative z-10 w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
//             <h2 className="text-xl font-extrabold text-slate-900">
//               {modal.mode === "add" ? "Add Menu Item" : "Edit Menu Item"}
//             </h2>

//             <form onSubmit={handleSave} className="mt-5 space-y-4">
//               <div>
//                 <label htmlFor="item-name" className={labelClass}>
//                   Item name
//                 </label>
//                 <input
//                   id="item-name"
//                   type="text"
//                   required
//                   value={form.name}
//                   onChange={(event) =>
//                     setForm((prev) => ({ ...prev, name: event.target.value }))
//                   }
//                   placeholder="e.g. Butter Chicken"
//                   className={inputClass}
//                 />
//               </div>

//               <div>
//                 <label htmlFor="item-description" className={labelClass}>
//                   Description
//                 </label>
//                 <textarea
//                   id="item-description"
//                   rows={2}
//                   value={form.description}
//                   onChange={(event) =>
//                     setForm((prev) => ({
//                       ...prev,
//                       description: event.target.value,
//                     }))
//                   }
//                   placeholder="Short description of the item"
//                   className={inputClass}
//                 />
//               </div>

//               <div className="grid grid-cols-2 gap-4">
//                 <div>
//                   <label htmlFor="item-category" className={labelClass}>
//                     Category
//                   </label>
//                   <select
//                     id="item-category"
//                     value={form.category}
//                     onChange={(event) =>
//                       setForm((prev) => ({
//                         ...prev,
//                         category: event.target.value as MenuCategory,
//                       }))
//                     }
//                     className={inputClass}
//                   >
//                     {CATEGORIES.map((category) => (
//                       <option key={category} value={category}>
//                         {category}
//                       </option>
//                     ))}
//                   </select>
//                 </div>
//                 <div>
//                   <label htmlFor="item-price" className={labelClass}>
//                     Price (₹)
//                   </label>
//                   <input
//                     id="item-price"
//                     type="number"
//                     min="0"
//                     required
//                     value={form.price}
//                     onChange={(event) =>
//                       setForm((prev) => ({ ...prev, price: event.target.value }))
//                     }
//                     placeholder="0"
//                     className={inputClass}
//                   />
//                 </div>
//               </div>

//               <div>
//                 <label htmlFor="item-image" className={labelClass}>
//                   Image URL
//                 </label>
//                 <input
//                   id="item-image"
//                   type="url"
//                   value={form.imageUrl}
//                   onChange={(event) =>
//                     setForm((prev) => ({ ...prev, imageUrl: event.target.value }))
//                   }
//                   placeholder="https://..."
//                   className={inputClass}
//                 />
//               </div>

//               <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-orange-100 bg-orange-50/50 p-3">
//                 <input
//                   type="checkbox"
//                   checked={form.available}
//                   onChange={(event) =>
//                     setForm((prev) => ({
//                       ...prev,
//                       available: event.target.checked,
//                     }))
//                   }
//                   className="h-5 w-5 rounded border-orange-300 text-orange-600 focus:ring-orange-200"
//                 />
//                 <span className="text-sm font-semibold text-slate-700">
//                   Available
//                 </span>
//               </label>

//               {formError && (
//                 <p role="alert" className="text-sm font-medium text-red-600">
//                   {formError}
//                 </p>
//               )}

//               <div className="flex gap-3 border-t border-orange-50 pt-4">
//                 <button
//                   type="button"
//                   onClick={() => setModal({ mode: "closed" })}
//                   className="flex-1 rounded-xl border border-orange-200 bg-white py-2.5 text-sm font-bold text-slate-700 transition hover:bg-orange-50"
//                 >
//                   Cancel
//                 </button>
//                 <button
//                   type="submit"
//                   className="flex-1 rounded-xl bg-orange-500 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
//                 >
//                   {modal.mode === "add" ? "Add Item" : "Save Changes"}
//                 </button>
//               </div>
//             </form>
//           </div>
//         </div>
//       )}
//     </>
//   );
// };

// export default MenuPage;


// import {
//   useEffect,
//   useRef,
//   useState,
//   type ChangeEvent,
//   type FormEvent,
// } from "react";
// import {
//   Camera,
//   Image as ImageIcon,
//   Pencil,
//   Plus,
//   Search,
//   Trash2,
//   UtensilsCrossed,
//   X,
// } from "lucide-react";

// // ── Types ─────────────────────────────────────────────────────────────────

// type MenuCategory = "Starters" | "Main Course" | "Drinks" | "Desserts";

// type MenuItem = {
//   id: string;
//   name: string;
//   description: string;
//   category: MenuCategory;
//   price: number;
//   imageUrl: string;
//   available: boolean;
// };

// type ModalState =
//   | { mode: "closed" }
//   | { mode: "add" }
//   | { mode: "edit"; item: MenuItem };

// type FormState = {
//   name: string;
//   description: string;
//   category: MenuCategory;
//   price: string;
//   imageUrl: string;
//   imageFile: File | null;
//   available: boolean;
// };

// const CATEGORIES: MenuCategory[] = [
//   "Starters",
//   "Main Course",
//   "Drinks",
//   "Desserts",
// ];

// const CATEGORY_STYLES: Record<MenuCategory, string> = {
//   Starters: "bg-emerald-50 text-emerald-700",
//   "Main Course": "bg-orange-50 text-orange-700",
//   Drinks: "bg-sky-50 text-sky-700",
//   Desserts: "bg-pink-50 text-pink-700",
// };

// // ── Sample data ───────────────────────────────────────────────────────────

// const initialItems: MenuItem[] = [
//   {
//     id: "1",
//     name: "Paneer Tikka",
//     description: "Char-grilled cottage cheese skewers with mint chutney",
//     category: "Starters",
//     price: 280,
//     imageUrl: "",
//     available: true,
//   },
//   {
//     id: "2",
//     name: "Butter Chicken",
//     description: "Tandoori chicken simmered in rich tomato-butter gravy",
//     category: "Main Course",
//     price: 320,
//     imageUrl: "",
//     available: true,
//   },
//   {
//     id: "3",
//     name: "Chicken Biryani",
//     description: "Fragrant basmati rice layered with spiced chicken",
//     category: "Main Course",
//     price: 280,
//     imageUrl: "",
//     available: true,
//   },
//   {
//     id: "4",
//     name: "Masala Dosa",
//     description: "Crispy rice crepe with spiced potato filling",
//     category: "Starters",
//     price: 140,
//     imageUrl: "",
//     available: false,
//   },
//   {
//     id: "5",
//     name: "Mango Lassi",
//     description: "Creamy yogurt shake with fresh Alphonso mango",
//     category: "Drinks",
//     price: 120,
//     imageUrl: "",
//     available: true,
//   },
//   {
//     id: "6",
//     name: "Gulab Jamun",
//     description: "Golden dumplings soaked in rose-scented syrup",
//     category: "Desserts",
//     price: 90,
//     imageUrl: "",
//     available: true,
//   },
// ];

// const EMPTY_FORM: FormState = {
//   name: "",
//   description: "",
//   category: "Starters",
//   price: "",
//   imageUrl: "",
//   imageFile: null,
//   available: true,
// };

// // ── Page ──────────────────────────────────────────────────────────────────

// const MenuPage = () => {
//   const [items, setItems] = useState<MenuItem[]>(initialItems);
//   const [search, setSearch] = useState("");
//   const [categoryFilter, setCategoryFilter] = useState<MenuCategory | "All">("All");
//   const [modal, setModal] = useState<ModalState>({ mode: "closed" });
//   const [form, setForm] = useState<FormState>(EMPTY_FORM);
//   const [formError, setFormError] = useState("");

//   const galleryInputRef = useRef<HTMLInputElement | null>(null);
//   const cameraInputRef = useRef<HTMLInputElement | null>(null);

//   useEffect(() => {
//     return () => {
//       if (form.imageUrl.startsWith("blob:")) {
//         URL.revokeObjectURL(form.imageUrl);
//       }
//     };
//   }, [form.imageUrl]);

//   const filtered = items.filter((item) => {
//     const matchesSearch = item.name
//       .toLowerCase()
//       .includes(search.toLowerCase());
//     const matchesCategory =
//       categoryFilter === "All" || item.category === categoryFilter;
//     return matchesSearch && matchesCategory;
//   });

//   const resetFileInputs = () => {
//     if (galleryInputRef.current) galleryInputRef.current.value = "";
//     if (cameraInputRef.current) cameraInputRef.current.value = "";
//   };

//   const openAdd = () => {
//     resetFileInputs();
//     setForm(EMPTY_FORM);
//     setFormError("");
//     setModal({ mode: "add" });
//   };

//   const openEdit = (item: MenuItem) => {
//     resetFileInputs();
//     setForm({
//       name: item.name,
//       description: item.description,
//       category: item.category,
//       price: String(item.price),
//       imageUrl: item.imageUrl,
//       imageFile: null,
//       available: item.available,
//     });
//     setFormError("");
//     setModal({ mode: "edit", item });
//   };

//   const handlePhotoSelect = (event: ChangeEvent<HTMLInputElement>) => {
//     const file = event.target.files?.[0];
//     if (!file) return;

//     if (!file.type.startsWith("image/")) {
//       setFormError("Please select a valid image file.");
//       return;
//     }

//     if (form.imageUrl.startsWith("blob:")) {
//       URL.revokeObjectURL(form.imageUrl);
//     }

//     const previewUrl = URL.createObjectURL(file);
//     setFormError("");
//     setForm((prev) => ({
//       ...prev,
//       imageFile: file,
//       imageUrl: previewUrl,
//     }));
//   };

//   const handleRemovePhoto = () => {
//     if (form.imageUrl.startsWith("blob:")) {
//       URL.revokeObjectURL(form.imageUrl);
//     }
//     resetFileInputs();
//     setForm((prev) => ({
//       ...prev,
//       imageFile: null,
//       imageUrl: "",
//     }));
//   };

//   const toggleAvailability = (id: string) => {
//     setItems((prev) =>
//       prev.map((item) =>
//         item.id === id ? { ...item, available: !item.available } : item,
//       ),
//     );
//   };

//   const deleteItem = (id: string) => {
//     setItems((prev) => prev.filter((item) => item.id !== id));
//   };

//   const handleSave = (event: FormEvent<HTMLFormElement>) => {
//     event.preventDefault();

//     if (!form.name.trim()) {
//       setFormError("Item name is required.");
//       return;
//     }
//     const price = Number(form.price);
//     if (Number.isNaN(price) || price < 0) {
//       setFormError("Enter a valid price.");
//       return;
//     }

//     // Backend upload ke waqt yahan form.imageFile ko FormData mein bhej kar
//     // permanent URL lena hoga; filhaal local preview URL store ho raha hai.
//     const resolvedImageUrl = form.imageUrl.trim();

//     if (modal.mode === "add") {
//       const newItem: MenuItem = {
//         id: crypto.randomUUID(),
//         name: form.name.trim(),
//         description: form.description.trim(),
//         category: form.category,
//         price,
//         imageUrl: resolvedImageUrl,
//         available: form.available,
//       };
//       setItems((prev) => [newItem, ...prev]);
//     } else if (modal.mode === "edit") {
//       setItems((prev) =>
//         prev.map((item) =>
//           item.id === modal.item.id
//             ? {
//                 ...item,
//                 name: form.name.trim(),
//                 description: form.description.trim(),
//                 category: form.category,
//                 price,
//                 imageUrl: resolvedImageUrl,
//                 available: form.available,
//               }
//             : item,
//         ),
//       );
//     }

//     setModal({ mode: "closed" });
//   };

//   const inputClass =
//     "w-full rounded-xl border border-orange-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

//   const labelClass = "mb-1.5 block text-sm font-semibold text-slate-700";

//   return (
//     <>
//       <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
//         <div>
//           <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
//             Menu
//           </h1>
//           <p className="mt-1 text-base text-slate-600">
//             Manage your restaurant&apos;s menu items
//           </p>
//         </div>
//         <button
//           type="button"
//           onClick={openAdd}
//           className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
//         >
//           <Plus className="h-4 w-4" />
//           Add Item
//         </button>
//       </div>

//       {/* Filters */}
//       <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
//         <div className="relative flex-1">
//           <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
//           <input
//             type="text"
//             value={search}
//             onChange={(event) => setSearch(event.target.value)}
//             placeholder="Search menu items..."
//             className="w-full rounded-xl border border-orange-100 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
//             aria-label="Search menu items"
//           />
//         </div>
//         <div className="flex flex-wrap gap-2">
//           {(["All", ...CATEGORIES] as const).map((category) => (
//             <button
//               key={category}
//               type="button"
//               onClick={() => setCategoryFilter(category)}
//               className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
//                 categoryFilter === category
//                   ? "bg-orange-500 text-white shadow-sm"
//                   : "border border-orange-100 bg-white text-slate-600 hover:bg-orange-50"
//               }`}
//             >
//               {category}
//             </button>
//           ))}
//         </div>
//       </div>

//       {/* Item cards */}
//       {filtered.length === 0 ? (
//         <div className="mt-8 rounded-2xl border border-orange-100 bg-white p-10 text-center shadow-sm">
//           <UtensilsCrossed className="mx-auto h-10 w-10 text-orange-200" />
//           <p className="mt-3 text-sm font-semibold text-slate-500">
//             No menu items found.
//           </p>
//         </div>
//       ) : (
//         <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
//           {filtered.map((item) => (
//             <article
//               key={item.id}
//               className="overflow-hidden rounded-2xl border border-orange-100 bg-white p-5 shadow-sm transition hover:shadow-md"
//             >
//               {item.imageUrl && (
//                 <img
//                   src={item.imageUrl}
//                   alt={item.name}
//                   className="mb-4 h-40 w-full rounded-xl object-cover"
//                 />
//               )}

//               <div className="flex items-start justify-between gap-3">
//                 <div className="min-w-0">
//                   <span
//                     className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${CATEGORY_STYLES[item.category]}`}
//                   >
//                     {item.category}
//                   </span>
//                   <h3 className="mt-2 truncate text-lg font-extrabold text-slate-900">
//                     {item.name}
//                   </h3>
//                   <p className="mt-0.5 truncate text-sm text-slate-500">
//                     {item.description || "No description"}
//                   </p>
//                 </div>
//                 <button
//                   type="button"
//                   onClick={() => toggleAvailability(item.id)}
//                   aria-label={
//                     item.available
//                       ? `Mark ${item.name} as unavailable`
//                       : `Mark ${item.name} as available`
//                   }
//                   aria-pressed={item.available}
//                   className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${
//                     item.available ? "bg-emerald-500" : "bg-slate-300"
//                   }`}
//                 >
//                   <span
//                     className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
//                       item.available ? "left-5" : "left-0.5"
//                     }`}
//                   />
//                 </button>
//               </div>

//               <div className="mt-4 flex items-center justify-between border-t border-orange-50 pt-3">
//                 <span className="text-lg font-extrabold text-slate-900">
//                   ₹{item.price}
//                 </span>
//                 <div className="flex items-center gap-2">
//                   <button
//                     type="button"
//                     onClick={() => openEdit(item)}
//                     aria-label={`Edit ${item.name}`}
//                     className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-orange-50 hover:text-orange-600"
//                   >
//                     <Pencil className="h-4 w-4" />
//                   </button>
//                   <button
//                     type="button"
//                     onClick={() => deleteItem(item.id)}
//                     aria-label={`Delete ${item.name}`}
//                     className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"
//                   >
//                     <Trash2 className="h-4 w-4" />
//                   </button>
//                 </div>
//               </div>

//               <p className="mt-2 text-xs font-semibold text-slate-400">
//                 {item.available ? "Available" : "Unavailable"}
//               </p>
//             </article>
//           ))}
//         </div>
//       )}

//       {/* Add / Edit modal */}
//       {modal.mode !== "closed" && (
//         <div
//           role="dialog"
//           aria-modal="true"
//           aria-label={modal.mode === "add" ? "Add menu item" : "Edit menu item"}
//           className="fixed inset-0 z-50 flex items-center justify-center p-4"
//         >
//           <div
//             className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
//             onClick={() => setModal({ mode: "closed" })}
//             aria-hidden="true"
//           />

//           <div className="relative z-10 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
//             <h2 className="text-xl font-extrabold text-slate-900">
//               {modal.mode === "add" ? "Add Menu Item" : "Edit Menu Item"}
//             </h2>

//             <form onSubmit={handleSave} className="mt-5 space-y-4">
//               <div>
//                 <label htmlFor="item-name" className={labelClass}>
//                   Item name
//                 </label>
//                 <input
//                   id="item-name"
//                   type="text"
//                   required
//                   value={form.name}
//                   onChange={(event) =>
//                     setForm((prev) => ({ ...prev, name: event.target.value }))
//                   }
//                   placeholder="e.g. Butter Chicken"
//                   className={inputClass}
//                 />
//               </div>

//               <div>
//                 <label htmlFor="item-description" className={labelClass}>
//                   Description
//                 </label>
//                 <textarea
//                   id="item-description"
//                   rows={2}
//                   value={form.description}
//                   onChange={(event) =>
//                     setForm((prev) => ({
//                       ...prev,
//                       description: event.target.value,
//                     }))
//                   }
//                   placeholder="Short description of the item"
//                   className={inputClass}
//                 />
//               </div>

//               <div className="grid grid-cols-2 gap-4">
//                 <div>
//                   <label htmlFor="item-category" className={labelClass}>
//                     Category
//                   </label>
//                   <select
//                     id="item-category"
//                     value={form.category}
//                     onChange={(event) =>
//                       setForm((prev) => ({
//                         ...prev,
//                         category: event.target.value as MenuCategory,
//                       }))
//                     }
//                     className={inputClass}
//                   >
//                     {CATEGORIES.map((category) => (
//                       <option key={category} value={category}>
//                         {category}
//                       </option>
//                     ))}
//                   </select>
//                 </div>
//                 <div>
//                   <label htmlFor="item-price" className={labelClass}>
//                     Price (₹)
//                   </label>
//                   <input
//                     id="item-price"
//                     type="number"
//                     min="0"
//                     required
//                     value={form.price}
//                     onChange={(event) =>
//                       setForm((prev) => ({ ...prev, price: event.target.value }))
//                     }
//                     placeholder="0"
//                     className={inputClass}
//                   />
//                 </div>
//               </div>

//               {/* Gallery & Camera Photo Picker */}
//               <div>
//                 <span className={labelClass}>Dish Photo</span>

//                 <input
//                   ref={galleryInputRef}
//                   type="file"
//                   accept="image/*"
//                   onChange={handlePhotoSelect}
//                   className="hidden"
//                   aria-label="Choose photo from gallery"
//                 />
//                 <input
//                   ref={cameraInputRef}
//                   type="file"
//                   accept="image/*"
//                   capture="environment"
//                   onChange={handlePhotoSelect}
//                   className="hidden"
//                   aria-label="Take photo with camera"
//                 />

//                 {form.imageUrl ? (
//                   <div className="relative overflow-hidden rounded-xl border border-orange-100">
//                     <img
//                       src={form.imageUrl}
//                       alt="Selected dish preview"
//                       className="h-44 w-full object-cover"
//                     />
//                     <button
//                       type="button"
//                       onClick={handleRemovePhoto}
//                       className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-bold text-white shadow transition hover:bg-red-700"
//                     >
//                       <X className="h-3.5 w-3.5" />
//                       Remove Photo
//                     </button>
//                   </div>
//                 ) : (
//                   <div className="grid grid-cols-2 gap-3">
//                     <button
//                       type="button"
//                       onClick={() => galleryInputRef.current?.click()}
//                       className="flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-orange-200 bg-orange-50/40 px-3 py-4 text-sm font-bold text-slate-700 transition hover:border-orange-400 hover:bg-orange-50"
//                     >
//                       <ImageIcon className="h-5 w-5 text-orange-500" />
//                       <span>Gallery Photo</span>
//                     </button>

//                     <button
//                       type="button"
//                       onClick={() => cameraInputRef.current?.click()}
//                       className="flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-orange-200 bg-orange-50/40 px-3 py-4 text-sm font-bold text-slate-700 transition hover:border-orange-400 hover:bg-orange-50"
//                     >
//                       <Camera className="h-5 w-5 text-orange-500" />
//                       <span>Camera Photo</span>
//                     </button>
//                   </div>
//                 )}
//               </div>

//               <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-orange-100 bg-orange-50/50 p-3">
//                 <input
//                   type="checkbox"
//                   checked={form.available}
//                   onChange={(event) =>
//                     setForm((prev) => ({
//                       ...prev,
//                       available: event.target.checked,
//                     }))
//                   }
//                   className="h-5 w-5 rounded border-orange-300 text-orange-600 focus:ring-orange-200"
//                 />
//                 <span className="text-sm font-semibold text-slate-700">
//                   Available
//                 </span>
//               </label>

//               {formError && (
//                 <p role="alert" className="text-sm font-medium text-red-600">
//                   {formError}
//                 </p>
//               )}

//               <div className="flex gap-3 border-t border-orange-50 pt-4">
//                 <button
//                   type="button"
//                   onClick={() => setModal({ mode: "closed" })}
//                   className="flex-1 rounded-xl border border-orange-200 bg-white py-2.5 text-sm font-bold text-slate-700 transition hover:bg-orange-50"
//                 >
//                   Cancel
//                 </button>
//                 <button
//                   type="submit"
//                   className="flex-1 rounded-xl bg-orange-500 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
//                 >
//                   {modal.mode === "add" ? "Add Item" : "Save Changes"}
//                 </button>
//               </div>
//             </form>
//           </div>
//         </div>
//       )}
//     </>
//   );
// };

// export default MenuPage;

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  Camera,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  UtensilsCrossed,
  X,
} from "lucide-react";
import {
  getMenuItems,
  createMenuItem,
  updateMenuItem,
  deleteMenuItem,
  updateMenuItemAvailability,
  getMenuCategories,
  createMenuCategory,
  updateMenuCategory,
  reorderMenuCategories,
  deleteMenuCategory,
  toMenuApiError,
  type MenuItem,
  type MenuCategory,
  type MenuCategoryRecord,
} from "../services/menuApi";

// ── Config & Types ────────────────────────────────────────────────────────

/**
 * Base origin for static uploads.
 *
 * The backend serves /uploads via express.static at the root of the server
 * (NOT under the /api prefix that VITE_API_URL points to). VITE_API_URL is
 * the API base (e.g. http://localhost:3001/api) — appending /uploads/... to
 * it would produce http://localhost:3001/api/uploads/..., which 404s because
 * the static mount lives at http://localhost:3001/uploads/....
 *
 * Derive the server origin from the API base: strip any trailing path such as
 * "/api" so uploads resolve against the right origin.
 */
const UPLOADS_BASE = (import.meta.env.VITE_API_URL || "http://localhost:3001").replace(/\/api\/?$/, "");

/** Supported image MIME types for the Gallery/Camera photo pickers. */
const SUPPORTED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

/** Maximum allowed image size in bytes (matches the backend multer cap). */
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

type ModalState =
  | { mode: "closed" }
  | { mode: "add" }
  | { mode: "edit"; item: MenuItem };

type FormState = {
  name: string;
  description: string;
  categoryId: string;
  price: string;
  imageUrl: string;
  imageFile: File | null;
  available: boolean;
};

/** Legacy defaults kept only as a display fallback if the categories
 * endpoint is unreachable; live categories come from the API (Phase 19). */
const LEGACY_CATEGORIES: MenuCategory[] = [
  "Starters",
  "Main Course",
  "Drinks",
  "Desserts",
];

const KNOWN_CATEGORY_STYLES: Record<string, string> = {
  Starters: "bg-emerald-50 text-emerald-700",
  "Main Course": "bg-orange-50 text-orange-700",
  Drinks: "bg-sky-50 text-sky-700",
  Desserts: "bg-pink-50 text-pink-700",
};

const FALLBACK_PALETTE = [
  "bg-violet-50 text-violet-700",
  "bg-teal-50 text-teal-700",
  "bg-rose-50 text-rose-700",
  "bg-amber-50 text-amber-700",
  "bg-indigo-50 text-indigo-700",
];

/** Deterministic badge style for arbitrary category names (Phase 19). */
function categoryStyle(name: string): string {
  const known = KNOWN_CATEGORY_STYLES[name];
  if (known) return known;
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length];
}

const EMPTY_FORM: FormState = {
  name: "",
  description: "",
  categoryId: "",
  price: "",
  imageUrl: "",
  imageFile: null,
  available: true,
};

const resolveImageSrc = (url: string) => {
  if (!url) return "";
  if (url.startsWith("blob:") || url.startsWith("http")) return url;
  // Relative uploads paths (e.g. /uploads/<file>) resolve against the server
  // origin, NOT the /api base.
  return `${UPLOADS_BASE}${url}`;
};

// ── Page ──────────────────────────────────────────────────────────────────

const MenuPage = () => {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [pageError, setPageError] = useState("");
  const [saving, setSaving] = useState(false);

  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("All");
  // Phase 19: dynamic categories from the API (fallback: derived from items).
  const [categories, setCategories] = useState<MenuCategoryRecord[]>([]);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [categoryBusyId, setCategoryBusyId] = useState<string | null>(null);
  const [categoryError, setCategoryError] = useState("");
  const [renameDrafts, setRenameDrafts] = useState<Record<string, string>>({});
  const [reassignDrafts, setReassignDrafts] = useState<Record<string, string>>(
    {},
  );
  const [modal, setModal] = useState<ModalState>({ mode: "closed" });
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [formError, setFormError] = useState("");

  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const fetchMenuItems = useCallback(async () => {
    setLoading(true);
    setPageError("");
    try {
      const [fetchedItems, fetchedCategories] = await Promise.all([
        getMenuItems(),
        getMenuCategories().catch(() => null),
      ]);
      setItems(fetchedItems);
      if (fetchedCategories) {
        setCategories(fetchedCategories);
      } else {
        // Fallback (older backend/no categories yet): derive from items.
        const names = [...new Set(fetchedItems.map((i) => i.category))];
        setCategories(
          names.map((name, idx) => ({
            id: `legacy:${name}`,
            name,
            sortOrder: idx,
            active: true,
            itemCount: fetchedItems.filter((i) => i.category === name).length,
          })),
        );
      }
    } catch (err) {
      setPageError(toMenuApiError(err).message);
    } finally {
      setLoading(false);
    }
  }, []);

  const reloadCategories = useCallback(async () => {
    try {
      setCategories(await getMenuCategories());
    } catch {
      // Keep the last known list; item refetch still runs.
    }
    await fetchMenuItems();
  }, [fetchMenuItems]);

  const categoryNames = useMemo(() => {
    const names = categories.map((c) => c.name);
    for (const item of items) {
      if (!names.includes(item.category)) names.push(item.category);
    }
    return names.length > 0 ? names : LEGACY_CATEGORIES;
  }, [categories, items]);

  // ── Category manager handlers (Phase 19; OWNER only) ──
  const handleCreateCategory = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newCategoryName.trim();
    if (!name) return;
    setCategoryBusyId("new");
    setCategoryError("");
    try {
      await createMenuCategory(name);
      setNewCategoryName("");
      await reloadCategories();
    } catch (err) {
      setCategoryError(toMenuApiError(err).message);
    } finally {
      setCategoryBusyId(null);
    }
  };

  const handleRenameCategory = async (category: MenuCategoryRecord) => {
    const name = (renameDrafts[category.id] ?? "").trim();
    if (!name || name === category.name) return;
    setCategoryBusyId(category.id);
    setCategoryError("");
    try {
      await updateMenuCategory(category.id, { name });
      setRenameDrafts((prev) => ({ ...prev, [category.id]: "" }));
      await reloadCategories();
    } catch (err) {
      setCategoryError(toMenuApiError(err).message);
    } finally {
      setCategoryBusyId(null);
    }
  };

  const handleToggleCategoryActive = async (category: MenuCategoryRecord) => {
    setCategoryBusyId(category.id);
    setCategoryError("");
    try {
      await updateMenuCategory(category.id, { active: !category.active });
      await reloadCategories();
    } catch (err) {
      setCategoryError(toMenuApiError(err).message);
    } finally {
      setCategoryBusyId(null);
    }
  };

  const handleMoveCategory = async (
    category: MenuCategoryRecord,
    direction: -1 | 1,
  ) => {
    const idx = categories.findIndex((c) => c.id === category.id);
    const swapIdx = idx + direction;
    if (idx < 0 || swapIdx < 0 || swapIdx >= categories.length) return;
    const order = categories.map((c) => c.id);
    [order[idx], order[swapIdx]] = [order[swapIdx], order[idx]];
    setCategoryBusyId(category.id);
    setCategoryError("");
    try {
      setCategories(await reorderMenuCategories(order));
    } catch (err) {
      setCategoryError(toMenuApiError(err).message);
    } finally {
      setCategoryBusyId(null);
    }
  };

  const handleDeleteCategory = async (category: MenuCategoryRecord) => {
    const target = reassignDrafts[category.id]?.trim() || undefined;
    if (category.itemCount > 0 && !target) {
      setCategoryError(
        "This category has items. Pick a category to move them to, or delete its items first.",
      );
      return;
    }
    if (!window.confirm(`Delete category "${category.name}"?`)) return;
    setCategoryBusyId(category.id);
    setCategoryError("");
    try {
      await deleteMenuCategory(category.id, target);
      await reloadCategories();
    } catch (err) {
      setCategoryError(toMenuApiError(err).message);
    } finally {
      setCategoryBusyId(null);
    }
  };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [fetchedItems, fetchedCategories] = await Promise.all([
          getMenuItems(),
          getMenuCategories().catch(() => null),
        ]);
        if (!active) return;
        setItems(fetchedItems);
        if (fetchedCategories) {
          setCategories(fetchedCategories);
        } else {
          const names = [...new Set(fetchedItems.map((i) => i.category))];
          setCategories(
            names.map((name, idx) => ({
              id: `legacy:${name}`,
              name,
              sortOrder: idx,
              active: true,
              itemCount: fetchedItems.filter((i) => i.category === name).length,
            })),
          );
        }
      } catch (err) {
        if (active) setPageError(toMenuApiError(err).message);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (form.imageUrl.startsWith("blob:")) {
        URL.revokeObjectURL(form.imageUrl);
      }
    };
  }, [form.imageUrl]);

  const filtered = items.filter((item) => {
    const matchesSearch = item.name
      .toLowerCase()
      .includes(search.toLowerCase());
    const matchesCategory =
      categoryFilter === "All" || item.category === categoryFilter;
    return matchesSearch && matchesCategory;
  });

  const resetFileInputs = () => {
    if (galleryInputRef.current) galleryInputRef.current.value = "";
    if (cameraInputRef.current) cameraInputRef.current.value = "";
  };

  const openAdd = () => {
    resetFileInputs();
    setForm(EMPTY_FORM);
    setFormError("");
    setModal({ mode: "add" });
  };

  const openEdit = (item: MenuItem) => {
    resetFileInputs();
    setForm({
      name: item.name,
      description: item.description,
      categoryId:
        item.categoryId ??
        categories.find(
          (c) => c.name.toLowerCase() === item.category.toLowerCase(),
        )?.id ??
        "",
      price: String(item.price),
      imageUrl: item.imageUrl,
      imageFile: null,
      available: item.available,
    });
    setFormError("");
    setModal({ mode: "edit", item });
  };

  const validateImageFile = (file: File): string | null => {
    if (!SUPPORTED_IMAGE_TYPES.has(file.type.toLowerCase())) {
      return "Please select a valid image file (JPEG, PNG, WebP, or GIF).";
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return "Image must be 5MB or smaller.";
    }
    return null;
  };

  const handlePhotoSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const validationError = validateImageFile(file);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    if (form.imageUrl.startsWith("blob:")) {
      URL.revokeObjectURL(form.imageUrl);
    }

    const previewUrl = URL.createObjectURL(file);
    setFormError("");
    setForm((prev) => ({
      ...prev,
      imageFile: file,
      imageUrl: previewUrl,
    }));
  };

  const handleRemovePhoto = () => {
    if (form.imageUrl.startsWith("blob:")) {
      URL.revokeObjectURL(form.imageUrl);
    }
    resetFileInputs();
    setForm((prev) => ({
      ...prev,
      imageFile: null,
      imageUrl: "",
    }));
  };

  const toggleAvailability = async (target: MenuItem) => {
    const nextAvailable = !target.available;
    setItems((prev) =>
      prev.map((item) =>
        item.id === target.id ? { ...item, available: nextAvailable } : item,
      ),
    );

    try {
      const updated = await updateMenuItemAvailability(
        target.id,
        nextAvailable,
      );
      setItems((prev) =>
        prev.map((item) => (item.id === target.id ? updated : item)),
      );
    } catch {
      // Revert on failure
      setItems((prev) =>
        prev.map((item) =>
          item.id === target.id ? { ...item, available: target.available } : item,
        ),
      );
      setPageError("Could not update item availability.");
    }
  };

  const deleteItem = async (id: string) => {
    setPageError("");
    try {
      await deleteMenuItem(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setPageError(toMenuApiError(err).message);
    }
  };

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!form.name.trim()) {
      setFormError("Item name is required.");
      return;
    }
    if (!form.categoryId) {
      setFormError("Please select a category.");
      return;
    }
    const price = Number(form.price);
    if (Number.isNaN(price) || price < 0) {
      setFormError("Enter a valid price.");
      return;
    }

    setSaving(true);
    setFormError("");

    const isEdit = modal.mode === "edit";
    const payload = {
      name: form.name.trim(),
      description: form.description.trim(),
      categoryId: form.categoryId,
      category: categories.find((c) => c.id === form.categoryId)?.name,
      price,
      available: form.available,
      image: form.imageFile ?? undefined,
      imageUrl: form.imageFile
        ? undefined
        : form.imageUrl.startsWith("blob:")
          ? ""
          : form.imageUrl.trim(),
    };

    try {
      const savedItem = isEdit
        ? await updateMenuItem(modal.item.id, payload)
        : await createMenuItem(payload);

      if (isEdit) {
        setItems((prev) =>
          prev.map((item) => (item.id === savedItem.id ? savedItem : item)),
        );
      } else {
        setItems((prev) => [savedItem, ...prev]);
      }

      setModal({ mode: "closed" });
    } catch (err) {
      setFormError(toMenuApiError(err).message);
    } finally {
      setSaving(false);
    }
  };

  const inputClass =
    "w-full rounded-xl border border-orange-100 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100";

  const labelClass = "mb-1.5 block text-sm font-semibold text-slate-700";

  return (
    <>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight text-slate-900">
            Menu
          </h1>
          <p className="mt-1 text-base text-slate-600">
            Manage your restaurant&apos;s menu items
          </p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center gap-2 rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600"
        >
          <Plus className="h-4 w-4" />
          Add Item
        </button>
      </div>

      {pageError && (
        <div
          role="alert"
          className="mt-4 flex items-center justify-between rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          <span>{pageError}</span>
          <button
            type="button"
            onClick={fetchMenuItems}
            className="ml-4 rounded-lg bg-red-600 px-3 py-1 text-xs font-bold text-white hover:bg-red-700"
          >
            Retry
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search menu items..."
            className="w-full rounded-xl border border-orange-100 bg-white py-2.5 pl-10 pr-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
            aria-label="Search menu items"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          {["All", ...categoryNames].map((category) => (
            <button
              key={category}
              type="button"
              onClick={() => setCategoryFilter(category)}
              className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
                categoryFilter === category
                  ? "bg-orange-500 text-white shadow-sm"
                  : "border border-orange-100 bg-white text-slate-600 hover:bg-orange-50"
              }`}
            >
              {category}
            </button>
          ))}
        </div>
      </div>

      {/* ── Category manager (Phase 19; OWNER) ─────────── */}
      {(
        <section
          aria-label="Menu categories"
          className="mt-6 rounded-2xl border border-orange-100 bg-white p-5 shadow-sm"
        >
          <h2 className="text-base font-extrabold text-slate-900">
            Menu categories
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            Categories appear on the customer menu in this order. Deleting
            a category with items requires moving them first.
          </p>

          {categoryError && (
            <p role="alert" className="mt-3 text-sm font-medium text-red-600">
              {categoryError}
            </p>
          )}

          <form onSubmit={handleCreateCategory} className="mt-4 flex gap-2">
            <input
              aria-label="New category name"
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="New category name"
              maxLength={40}
              className="w-full max-w-xs rounded-xl border border-orange-100 bg-white px-3 py-2 text-sm outline-none focus:border-orange-400"
            />
            <button
              type="submit"
              disabled={categoryBusyId === "new" || !newCategoryName.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-orange-500 px-3.5 py-2 text-sm font-bold text-white transition hover:bg-orange-600 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" /> Add category
            </button>
          </form>

          <ul className="mt-4 divide-y divide-orange-50">
            {categories.map((category, idx) => (
              <li
                key={category.id}
                className="flex flex-wrap items-center gap-2 py-2.5"
              >
                <input
                  aria-label={`Rename ${category.name}`}
                  defaultValue={category.name}
                  onChange={(e) =>
                    setRenameDrafts((prev) => ({
                      ...prev,
                      [category.id]: e.target.value,
                    }))
                  }
                  className="w-44 rounded-lg border border-orange-100 px-2.5 py-1.5 text-sm outline-none focus:border-orange-400"
                />
                <button
                  type="button"
                  disabled={categoryBusyId === category.id}
                  onClick={() => void handleRenameCategory(category)}
                  className="rounded-lg border border-orange-200 px-2.5 py-1.5 text-xs font-bold text-slate-700 transition hover:bg-orange-50 disabled:opacity-50"
                >
                  Rename
                </button>
                <span className="text-xs text-slate-400">
                  {category.itemCount} item{category.itemCount === 1 ? "" : "s"}
                  {category.active ? "" : " · inactive"}
                </span>
                <span className="ml-auto inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={categoryBusyId === category.id || idx === 0}
                    onClick={() => void handleMoveCategory(category, -1)}
                    aria-label={`Move ${category.name} up`}
                    className="rounded-lg border border-orange-200 px-2 py-1 text-xs font-bold text-slate-600 transition hover:bg-orange-50 disabled:opacity-40"
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    disabled={
                      categoryBusyId === category.id ||
                      idx === categories.length - 1
                    }
                    onClick={() => void handleMoveCategory(category, 1)}
                    aria-label={`Move ${category.name} down`}
                    className="rounded-lg border border-orange-200 px-2 py-1 text-xs font-bold text-slate-600 transition hover:bg-orange-50 disabled:opacity-40"
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    disabled={categoryBusyId === category.id}
                    onClick={() => void handleToggleCategoryActive(category)}
                    className="rounded-lg border border-orange-200 px-2.5 py-1 text-xs font-bold text-slate-600 transition hover:bg-orange-50 disabled:opacity-50"
                  >
                    {category.active ? "Deactivate" : "Activate"}
                  </button>
                  {category.itemCount > 0 && (
                    <select
                      aria-label={`Move items from ${category.name} to`}
                      value={reassignDrafts[category.id] ?? ""}
                      onChange={(e) =>
                        setReassignDrafts((prev) => ({
                          ...prev,
                          [category.id]: e.target.value,
                        }))
                      }
                      className="rounded-lg border border-orange-200 px-2 py-1 text-xs outline-none focus:border-orange-400"
                    >
                      <option value="">Move items to…</option>
                      {categories
                        .filter((c) => c.id !== category.id && c.active)
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                    </select>
                  )}
                  <button
                    type="button"
                    disabled={categoryBusyId === category.id}
                    onClick={() => void handleDeleteCategory(category)}
                    aria-label={`Delete ${category.name}`}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1 text-xs font-bold text-red-600 transition hover:bg-red-50 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </button>
                </span>
              </li>
            ))}
          </ul>
          {categories.length === 0 && (
            <p className="mt-3 text-sm text-slate-500">
              No categories yet — add your first one above.
            </p>
          )}
        </section>
      )}

      {/* Item cards */}
      {loading ? (
        <div className="mt-8 flex items-center justify-center rounded-2xl border border-orange-100 bg-white p-12 shadow-sm">
          <Loader2 className="h-6 w-6 animate-spin text-orange-500" />
          <span className="ml-2.5 text-sm font-semibold text-slate-500">
            Loading menu items...
          </span>
        </div>
      ) : filtered.length === 0 ? (
        <div className="mt-8 rounded-2xl border border-orange-100 bg-white p-10 text-center shadow-sm">
          <UtensilsCrossed className="mx-auto h-10 w-10 text-orange-200" />
          <p className="mt-3 text-sm font-semibold text-slate-500">
            No menu items found.
          </p>
        </div>
      ) : (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((item) => {
            const imgSrc = resolveImageSrc(item.imageUrl);
            return (
              <article
                key={item.id}
                className="overflow-hidden rounded-2xl border border-orange-100 bg-white p-5 shadow-sm transition hover:shadow-md"
              >
                {imgSrc && (
                  <img
                    src={imgSrc}
                    alt={item.name}
                    className="mb-4 h-40 w-full rounded-xl object-cover"
                  />
                )}

                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${categoryStyle(item.category)}`}
                    >
                      {item.category}
                    </span>
                    <h3 className="mt-2 truncate text-lg font-extrabold text-slate-900">
                      {item.name}
                    </h3>
                    <p className="mt-0.5 truncate text-sm text-slate-500">
                      {item.description || "No description"}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleAvailability(item)}
                    aria-label={
                      item.available
                        ? `Mark ${item.name} as unavailable`
                        : `Mark ${item.name} as available`
                    }
                    aria-pressed={item.available}
                    className={`relative h-6 w-10 shrink-0 rounded-full transition-colors ${
                      item.available ? "bg-emerald-500" : "bg-slate-300"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        item.available ? "left-5" : "left-0.5"
                      }`}
                    />
                  </button>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-orange-50 pt-3">
                  <span className="text-lg font-extrabold text-slate-900">
                    ₹{item.price}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(item)}
                      aria-label={`Edit ${item.name}`}
                      className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-orange-50 hover:text-orange-600"
                    >
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteItem(item.id)}
                      aria-label={`Delete ${item.name}`}
                      className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <p className="mt-2 text-xs font-semibold text-slate-400">
                  {item.available ? "Available" : "Unavailable"}
                </p>
              </article>
            );
          })}
        </div>
      )}

      {/* Add / Edit modal */}
      {modal.mode !== "closed" && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={modal.mode === "add" ? "Add menu item" : "Edit menu item"}
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div
            className="absolute inset-0 bg-slate-900/60 backdrop-blur-sm"
            onClick={() => !saving && setModal({ mode: "closed" })}
            aria-hidden="true"
          />

          <div className="relative z-10 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <h2 className="text-xl font-extrabold text-slate-900">
              {modal.mode === "add" ? "Add Menu Item" : "Edit Menu Item"}
            </h2>

            <form onSubmit={handleSave} className="mt-5 space-y-4">
              <div>
                <label htmlFor="item-name" className={labelClass}>
                  Item name
                </label>
                <input
                  id="item-name"
                  type="text"
                  required
                  value={form.name}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, name: event.target.value }))
                  }
                  placeholder="e.g. Butter Chicken"
                  className={inputClass}
                />
              </div>

              <div>
                <label htmlFor="item-description" className={labelClass}>
                  Description
                </label>
                <textarea
                  id="item-description"
                  rows={2}
                  value={form.description}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      description: event.target.value,
                    }))
                  }
                  placeholder="Short description of the item"
                  className={inputClass}
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="item-category" className={labelClass}>
                    Category
                  </label>
                  <select
                    id="item-category"
                    value={form.categoryId}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        categoryId: event.target.value,
                      }))
                    }
                    className={inputClass}
                  >
                    <option value="" disabled>
                      Select a category…
                    </option>
                    {categories
                      .filter((c) => c.active || c.id === form.categoryId)
                      .map((category) => (
                        <option key={category.id} value={category.id}>
                          {category.name}
                          {category.active ? "" : " (inactive)"}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="item-price" className={labelClass}>
                    Price (₹)
                  </label>
                  <input
                    id="item-price"
                    type="number"
                    min="0"
                    required
                    value={form.price}
                    onChange={(event) =>
                      setForm((prev) => ({ ...prev, price: event.target.value }))
                    }
                    placeholder="0"
                    className={inputClass}
                  />
                </div>
              </div>

              {/* Gallery & Camera Photo Picker */}
              <div>
                <span className={labelClass}>Dish Photo</span>

                <input
                  ref={galleryInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoSelect}
                  className="hidden"
                  aria-label="Choose photo from gallery"
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhotoSelect}
                  className="hidden"
                  aria-label="Take photo with camera"
                />

                {form.imageUrl ? (
                  <div className="relative overflow-hidden rounded-xl border border-orange-100">
                    <img
                      src={resolveImageSrc(form.imageUrl)}
                      alt="Selected dish preview"
                      className="h-44 w-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={handleRemovePhoto}
                      className="absolute right-2.5 top-2.5 inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-bold text-white shadow transition hover:bg-red-700"
                    >
                      <X className="h-3.5 w-3.5" />
                      Remove Photo
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => galleryInputRef.current?.click()}
                      className="flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-orange-200 bg-orange-50/40 px-3 py-4 text-sm font-bold text-slate-700 transition hover:border-orange-400 hover:bg-orange-50"
                    >
                      <ImageIcon className="h-5 w-5 text-orange-500" />
                      <span>Gallery Photo</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => cameraInputRef.current?.click()}
                      className="flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-orange-200 bg-orange-50/40 px-3 py-4 text-sm font-bold text-slate-700 transition hover:border-orange-400 hover:bg-orange-50"
                    >
                      <Camera className="h-5 w-5 text-orange-500" />
                      <span>Camera Photo</span>
                    </button>
                  </div>
                )}
              </div>

              <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-orange-100 bg-orange-50/50 p-3">
                <input
                  type="checkbox"
                  checked={form.available}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      available: event.target.checked,
                    }))
                  }
                  className="h-5 w-5 rounded border-orange-300 text-orange-600 focus:ring-orange-200"
                />
                <span className="text-sm font-semibold text-slate-700">
                  Available
                </span>
              </label>

              {formError && (
                <p role="alert" className="text-sm font-medium text-red-600">
                  {formError}
                </p>
              )}

              <div className="flex gap-3 border-t border-orange-50 pt-4">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModal({ mode: "closed" })}
                  className="flex-1 rounded-xl border border-orange-200 bg-white py-2.5 text-sm font-bold text-slate-700 transition hover:bg-orange-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-orange-500 py-2.5 text-sm font-bold text-white shadow-lg shadow-orange-200 transition hover:bg-orange-600 disabled:opacity-50"
                >
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  {saving
                    ? "Saving..."
                    : modal.mode === "add"
                      ? "Add Item"
                      : "Save Changes"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};

export default MenuPage;