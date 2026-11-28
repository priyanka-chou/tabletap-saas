import MenuItemCard from "./MenuItemCard";
import type { Cart, MenuCategory as MenuCategoryData } from "./types";

type MenuCategoryProps = {
  category: MenuCategoryData;
  cart: Cart;
  onIncrease: (id: string) => void;
  onDecrease: (id: string) => void;
};

const MenuCategory = ({
  category,
  cart,
  onIncrease,
  onDecrease,
}: MenuCategoryProps) => {
  const { id, name, description, icon: Icon, items } = category;

  return (
    <section id={id} aria-labelledby={`${id}-heading`} className="scroll-mt-32">
      <div className="mb-4 flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-orange-100 text-orange-600">
          <Icon className="h-5 w-5" strokeWidth={1.8} />
        </span>
        <div>
          <h2
            id={`${id}-heading`}
            className="text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl"
          >
            {name}
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">{description}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => (
          <MenuItemCard
            key={item.id}
            item={item}
            quantity={cart[item.id] ?? 0}
            onIncrease={onIncrease}
            onDecrease={onDecrease}
          />
        ))}
      </div>
    </section>
  );
};

export default MenuCategory;
