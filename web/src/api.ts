// Thin client for the Twiggy REST API. The session lives in an httpOnly cookie.
export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export interface Profile {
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
}
export interface CartLine {
  dish_id: string;
  name: string;
  price: number;
  quantity: number;
  line_total: number;
  veg_type: string;
  spice_level: number;
  allergens: string[];
  added_by?: string;
}
export interface Cart {
  restaurant: { id: string; name: string; cuisine: string; is_open: boolean } | null;
  items: CartLine[];
  item_count: number;
  total: number;
  eta_minutes: number | null;
  budget?: number;
  warnings: string[];
}
export interface Order {
  order_id: string;
  status: string;
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; price: number; quantity: number }[];
  total: number;
  delivery_address: string;
  eta_minutes: number;
  placed_at: string;
  cancellable: boolean;
  timeline: { status: string; at: string }[];
}
export interface Preview {
  confirmation_id: string;
  restaurant: { name: string } | null;
  items: { dish_id: string; name: string; price: number; quantity: number; line_total: number }[];
  total: number;
  eta_minutes: number;
  delivery_address: string;
  required_acknowledgements: string[];
  warnings?: string[];
  expires_at: string;
}

export class ApiError extends Error {
  constructor(public code: string, message: string, public status: number) {
    super(message);
  }
}

export async function api<T = any>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body ? "POST" : "GET"),
    headers: init.body ? { "content-type": "application/json" } : undefined,
    body: init.body ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data?.error?.code ?? "ERROR", data?.error?.message ?? `Request failed (${res.status})`, res.status);
  return data as T;
}

/** POST a chat message and stream Genie's events back. */
export async function streamChat(body: { message: string; conversation_id?: string }, onEvent: (e: any) => void, signal?: AbortSignal) {
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    credentials: "same-origin",
    signal,
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data?.error?.code ?? "ERROR", data?.error?.message ?? `Chat failed (${res.status})`, res.status);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      for (const line of chunk.split("\n")) {
        if (line.startsWith("data:")) {
          try {
            onEvent(JSON.parse(line.slice(5)));
          } catch {
            /* ignore */
          }
        }
      }
    }
  }
}

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;
export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
export const ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"];
export const DIET_LABEL: Record<Diet, string> = { veg: "Vegetarian", jain: "Jain", eggetarian: "Eggetarian", nonveg: "Non-veg" };
export const STATUS_LABEL: Record<string, string> = {
  PLACED: "Placed",
  ACCEPTED: "Accepted",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};
