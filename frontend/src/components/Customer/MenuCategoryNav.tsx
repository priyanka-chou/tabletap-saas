import type { MenuCategory } from "./types";

type MenuCategoryNavProps = {
  categories: MenuCategory[];
};

const MenuCategoryNav = ({ categories }: MenuCategoryNavProps) => (
  <nav aria-label="Menu categories" className="mt-5">
    <div className="flex gap-2 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {categories.map(({ id, name, icon: Icon }) => (
        <button
          key={id}
          type="button"
          onClick={() =>
            document.getElementById(id)?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            })
          }
          className="inline-flex shrink-0 items-center gap-2 rounded-full border border-orange-100 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition hover:border-orange-300 hover:bg-orange-50 hover:text-orange-600"
        >
          <Icon className="h-4 w-4 text-orange-500" strokeWidth={1.8} />
          {name}
        </button>
      ))}
    </div>
  </nav>
);

export default MenuCategoryNav;
