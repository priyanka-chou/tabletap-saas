import type { LucideIcon } from "lucide-react";

export type MenuItem = {
  id: string;
  name: string;
  description: string;
  price: number;
  image: string;
  prepTime: string;
  isVeg?: boolean;
  badge?: "popular" | "new";
};

export type MenuCategory = {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
  items: MenuItem[];
};

export type Cart = Record<string, number>;

export type CartItem = MenuItem & {
  quantity: number;
};
