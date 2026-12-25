export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export const DIETS: Diet[] = ["veg", "jain", "eggetarian", "nonveg"];
export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"] as const;
export const ORDER_FLOW = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type OrderStatus = (typeof ORDER_FLOW)[number] | "CANCELLED";

export interface Profile {
  user_id: string;
  diet: Diet;
  allergens: string[];
  city: string;
  address: string;
  lat: number | null;
  lng: number | null;
  budget: number;
}

export interface User {
  id: string;
  email: string;
  name: string;
  is_eval: boolean;
}

export interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

/** Extra, per-request constraints a user states in chat ("no peanuts", "under 300"). */
export interface ExtraConstraints {
  avoid_allergens?: string[];
  diet?: Diet;
  max_total?: number;
}
