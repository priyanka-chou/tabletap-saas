import { Coffee, Flame, Salad, UtensilsCrossed } from "lucide-react";
import type { MenuCategory } from "./types";

export const RESTAURANT_NAME = "The Food Corner";
export const TABLE_NUMBER = "12";

export const menuCategories: MenuCategory[] = [
  {
    id: "recommended",
    name: "Recommended",
    description: "Guest favourites, handpicked for you",
    icon: Flame,
    items: [
      {
        id: "butter-chicken",
        name: "Butter Chicken",
        description:
          "Tandoori chicken simmered in a silky tomato, butter and cashew gravy.",
        price: 420,
        image:
          "https://images.unsplash.com/photo-1603894584373-5ac82b2ae398?auto=format&fit=crop&w=640&q=80",
        prepTime: "20 min",
        badge: "popular",
      },
      {
        id: "margherita-pizza",
        name: "Margherita Pizza",
        description:
          "Hand-stretched crust, tangy tomato sauce, fresh mozzarella and basil.",
        price: 360,
        image:
          "https://images.unsplash.com/photo-1574071318508-1cdbab80d002?auto=format&fit=crop&w=640&q=80",
        prepTime: "18 min",
        isVeg: true,
        badge: "popular",
      },
      {
        id: "chicken-biryani",
        name: "Chicken Biryani",
        description:
          "Fragrant basmati rice layered with spiced chicken and crispy onions.",
        price: 390,
        image:
          "https://images.unsplash.com/photo-1563379091339-03246963d96c?auto=format&fit=crop&w=640&q=80",
        prepTime: "25 min",
      },
    ],
  },
  {
    id: "mains",
    name: "Mains",
    description: "Hearty plates made to satisfy",
    icon: UtensilsCrossed,
    items: [
      {
        id: "paneer-tikka",
        name: "Paneer Tikka Masala",
        description:
          "Char-grilled paneer cubes in a smoky, creamy tomato masala sauce.",
        price: 380,
        image:
          "https://images.unsplash.com/photo-1567188040759-fb8a883dc6d8?auto=format&fit=crop&w=640&q=80",
        prepTime: "20 min",
        isVeg: true,
      },
      {
        id: "masala-dosa",
        name: "Masala Dosa",
        description:
          "Golden crispy dosa with spiced potato filling, sambar and chutneys.",
        price: 240,
        image:
          "https://images.unsplash.com/photo-1668236543090-82eba5ee5976?auto=format&fit=crop&w=640&q=80",
        prepTime: "15 min",
        isVeg: true,
        badge: "new",
      },
      {
        id: "veggie-burger",
        name: "Classic Veggie Burger",
        description:
          "Crunchy vegetable patty, lettuce, tomato and house cheese sauce.",
        price: 280,
        image:
          "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=640&q=80",
        prepTime: "15 min",
        isVeg: true,
      },
    ],
  },
  {
    id: "sides",
    name: "Sides & Snacks",
    description: "Little bites, big flavour",
    icon: Salad,
    items: [
      {
        id: "garlic-bread",
        name: "Garlic Bread",
        description:
          "Toasted sourdough with garlic butter, herbs and melted cheese.",
        price: 180,
        image:
          "https://images.unsplash.com/photo-1573140247632-f8fd74997d5c?auto=format&fit=crop&w=640&q=80",
        prepTime: "10 min",
        isVeg: true,
      },
      {
        id: "spring-rolls",
        name: "Crispy Spring Rolls",
        description:
          "Four golden rolls packed with crunchy vegetables and sweet chilli dip.",
        price: 220,
        image:
          "https://images.unsplash.com/photo-1541014741259-de529411b96a?auto=format&fit=crop&w=640&q=80",
        prepTime: "12 min",
        isVeg: true,
      },
    ],
  },
  {
    id: "drinks-desserts",
    name: "Drinks & Desserts",
    description: "Something sweet to finish",
    icon: Coffee,
    items: [
      {
        id: "cold-coffee",
        name: "Cold Coffee",
        description:
          "Chilled espresso blended with milk and a generous swirl of cream.",
        price: 160,
        image:
          "https://images.unsplash.com/photo-1461023058943-07fcbe16d735?auto=format&fit=crop&w=640&q=80",
        prepTime: "8 min",
      },
      {
        id: "chocolate-brownie",
        name: "Chocolate Brownie",
        description:
          "Warm, fudgy chocolate brownie served with vanilla ice cream.",
        price: 200,
        image:
          "https://images.unsplash.com/photo-1606313564200-e75d5e30476c?auto=format&fit=crop&w=640&q=80",
        prepTime: "10 min",
        isVeg: true,
        badge: "popular",
      },
      {
        id: "fresh-lemonade",
        name: "Fresh Lemonade",
        description: "Hand-squeezed lemons, chilled soda and a hint of mint.",
        price: 140,
        image:
          "https://images.unsplash.com/photo-1513558161293-cdaf765ed2fd?auto=format&fit=crop&w=640&q=80",
        prepTime: "5 min",
        isVeg: true,
      },
    ],
  },
];

export const formatPrice = (amount: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
